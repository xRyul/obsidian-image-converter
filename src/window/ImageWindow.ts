import { App, ButtonComponent, ExtraButtonComponent, Modal, setIcon } from "obsidian";
import ImageConverterPlugin from "../main";
import { PresetChoice, PresetChoices } from "./presetChoices";

/** A collapsible section with a title, summary and optional change count. */
export interface WindowModule {
    title: string;
    summary: () => string;
    /** How many of its options differ from the preset */
    changes?: () => number;
    render: (containerEl: HTMLElement) => void;
    unload?: () => void;
    /** Disables the section and keeps its body closed. */
    isLocked?: boolean;
    getMissingTool?: () => string | null;
}

/** What the window is for: one image, or a group of them. */
export interface WindowSubject {
    name: string;
    /** The address of the image to show. Without one, an icon for several images is shown. */
    imageUrl?: string;
}

export interface WindowFooter {
    status: string;
    isWarning?: boolean;
    action: string;
    disabled?: boolean;
}

interface DrawnModule {
    module: WindowModule;
    headerEl: HTMLElement;
    summaryEl: HTMLElement;
    changesEl: HTMLElement;
    bodyEl: HTMLElement;
}

// Several image windows can be open at once, so preset list ids must be unique.
let lastSelectId = 0;

const openWindows = new Set<ImageWindow>();

/** Shows the presets as they are now in the image windows left open behind the settings. */
export function refreshImageWindows(): void {
    for (const imageWindow of openWindows) imageWindow.refreshPresets();
}

const countChanges = (count: number) => `${count} ${count === 1 ? "change" : "changes"}`;

/**
 * The frame every image window shares: the title, the preset list, what the window is for, the folded
 * modules, and a footer with one main button.
 */
export abstract class ImageWindow extends Modal {
    private presetEl!: HTMLElement;
    private presetSelectEl!: HTMLSelectElement;
    private detailEl!: HTMLElement;
    private drawnModules: DrawnModule[] = [];
    private statusEl!: HTMLElement;
    private actionButton!: ButtonComponent;
    private totalEl!: HTMLElement;
    private resetAllButton!: ButtonComponent;
    private isSubmitting = false;

    protected constructor(app: App, protected readonly plugin: ImageConverterPlugin) {
        super(app);
    }

    protected abstract readonly heading: string;
    protected abstract readonly modules: WindowModule[];
    protected abstract choice: PresetChoice;
    protected abstract getChoices(): PresetChoices;
    protected abstract pickPreset(choice: PresetChoice): void;
    protected abstract resetToPreset(): void;
    /** Reads the picked preset again after the presets were edited, keeping what was changed in this window. */
    protected abstract updatePreset(): void;
    protected abstract getSubject(): WindowSubject;
    /** The line under the subject's name */
    protected abstract getDetail(): string;
    protected onImageLoad?(imageEl: HTMLImageElement): void;
    protected renderFields?(containerEl: HTMLElement): void;
    protected countFieldChanges?(): number;
    protected abstract getFooter(): WindowFooter;
    protected abstract submit(): void | Promise<void>;

    onOpen(): void {
        const { contentEl } = this;
        this.titleEl.setText(this.heading);
        contentEl.empty();
        contentEl.addClass("image-converter-window");
        this.containerEl.addClass("image-converter-window-container");

        this.presetEl = contentEl.createDiv("image-converter-window-preset");
        this.renderPreset();
        this.renderSubject(contentEl.createDiv("image-converter-window-subject"));
        this.renderFields?.(contentEl);
        this.drawnModules = this.modules.map((module) => this.drawModule(contentEl, module));
        this.renderFooter(contentEl.createDiv("image-converter-window-footer"));
        openWindows.add(this);
        this.refresh();
        this.showMissingTool();
    }

    onClose(): void {
        openWindows.delete(this);
        for (const { module } of this.drawnModules) module.unload?.();
        this.drawnModules = [];
        this.contentEl.empty();
    }

    private renderPreset(): void {
        const labelRow = this.presetEl.createDiv("image-converter-window-preset-label");
        const selectId = `image-converter-preset-list-${++lastSelectId}`;
        labelRow.createEl("label", { text: "Preset", attr: { for: selectId } });
        this.totalEl = labelRow.createSpan("image-converter-changes flair");
        this.resetAllButton = new ButtonComponent(labelRow)
            .setButtonText("Reset all")
            .setClass("image-converter-reset")
            .onClick(() => {
                this.resetToPreset();
                this.redrawModules();
            });

        const pickerRow = this.presetEl.createDiv("image-converter-window-preset-picker");
        const select = pickerRow.createEl("select", { cls: "dropdown", attr: { id: selectId } });
        this.presetSelectEl = select;
        this.fillPresetList();
        select.addEventListener("change", () => {
            this.pickPreset(select.value as PresetChoice);
            this.showMissingTool();
            this.redrawModules();
        });

        new ExtraButtonComponent(pickerRow)
            .setIcon("sliders-horizontal")
            .setTooltip("Edit presets")
            // The window stays open behind the settings, which refresh it when they close.
            .onClick(() => void this.plugin.commandOpenSettingsTab());
    }

    private fillPresetList(): void {
        const select = this.presetSelectEl;
        select.empty();
        const { last, presets, conversions } = this.getChoices();
        if (last) select.createEl("option", { value: "last", text: last });
        for (const [label, choices] of [["Presets", presets], ["Conversion only", conversions]] as const) {
            if (choices.length === 0) continue;
            const group = select.createEl("optgroup", { attr: { label } });
            for (const { value, name } of choices) group.createEl("option", { value, text: name });
        }
        select.value = this.choice;
    }

    refreshPresets(): void {
        this.updatePreset();
        this.showMissingTool();
        this.fillPresetList();
        this.redrawModules();
    }

    /** Whether the picked preset is still in the list. It can be renamed or deleted in the settings. */
    protected isChoiceListed(): boolean {
        const { last, presets, conversions } = this.getChoices();
        if (this.choice === "last") return last !== undefined;
        return [...presets, ...conversions].some(({ value }) => value === this.choice);
    }

    private renderSubject(containerEl: HTMLElement): void {
        const { name, imageUrl } = this.getSubject();
        const pictureEl = containerEl.createDiv("image-converter-window-picture");
        if (imageUrl) {
            const imageEl = pictureEl.createEl("img", { attr: { src: imageUrl, alt: "" } });
            imageEl.onload = () => {
                this.onImageLoad?.(imageEl);
                this.showDetail();
            };
            // Obsidian cannot draw HEIC or TIFF
            imageEl.onerror = () => {
                pictureEl.empty();
                setIcon(pictureEl, "image");
            };
        } else {
            setIcon(pictureEl, "images");
        }

        const textEl = containerEl.createDiv("image-converter-window-subject-text");
        textEl.createDiv({ text: name, cls: "image-converter-window-subject-name" });
        this.detailEl = textEl.createDiv("image-converter-window-subject-detail");
    }

    private showDetail(): void {
        this.detailEl.setText(this.getDetail());
    }

    private drawModule(containerEl: HTMLElement, module: WindowModule): DrawnModule {
        const sectionEl = containerEl.createDiv("image-converter-module");
        const headerEl = sectionEl.createEl("button", {
            cls: "image-converter-module-header",
            attr: { type: "button", "aria-expanded": "false" },
        });
        headerEl.disabled = module.isLocked ?? false;
        const textEl = headerEl.createDiv("image-converter-module-text");
        const titleEl = textEl.createDiv("image-converter-module-title");
        titleEl.createSpan({ text: module.title });
        const changesEl = titleEl.createSpan("image-converter-changes flair");
        const summaryEl = textEl.createDiv("image-converter-module-summary");
        setIcon(headerEl.createSpan("image-converter-module-chevron"), "chevron-right");
        const bodyEl = sectionEl.createDiv("image-converter-module-body");

        const drawn: DrawnModule = { module, headerEl, summaryEl, changesEl, bodyEl };
        headerEl.addEventListener("click", () => this.setModuleOpen(drawn, !this.isModuleOpen(drawn)));
        return drawn;
    }

    private isModuleOpen({ headerEl }: DrawnModule): boolean {
        return headerEl.getAttribute("aria-expanded") === "true";
    }

    private setModuleOpen(drawn: DrawnModule, isOpen: boolean): void {
        const { module, headerEl, bodyEl } = drawn;
        module.unload?.();
        bodyEl.empty();
        headerEl.setAttribute("aria-expanded", String(isOpen));
        if (isOpen) module.render(bodyEl);
    }

    /** Opens the section that needs a tool path, so the path can be set there. */
    private showMissingTool(): void {
        for (const drawn of this.drawnModules) {
            if (drawn.module.getMissingTool?.() && !this.isModuleOpen(drawn)) this.setModuleOpen(drawn, true);
        }
    }

    /** The footer while a section needs a tool path, or null when none does. */
    protected getMissingToolFooter(action: string): WindowFooter | null {
        for (const module of this.modules) {
            const tool = module.getMissingTool?.();
            if (tool) return { status: `Set the path to ${tool} under ${module.title}.`, action, disabled: true };
        }
        return null;
    }

    /** Draws the open modules again after their options were replaced. */
    private redrawModules(): void {
        for (const drawn of this.drawnModules) {
            if (this.isModuleOpen(drawn)) this.setModuleOpen(drawn, true);
        }
        this.refresh();
    }

    private renderFooter(containerEl: HTMLElement): void {
        this.statusEl = containerEl.createDiv({ cls: "image-converter-window-status", attr: { "aria-live": "polite" } });
        const buttonsEl = containerEl.createDiv("image-converter-window-buttons");
        new ButtonComponent(buttonsEl)
            .setButtonText("Cancel")
            .onClick(() => this.close());
        this.actionButton = new ButtonComponent(buttonsEl)
            .setCta()
            .onClick(() => void this.submitOnce());
    }

    protected clickAction(): void {
        this.actionButton.buttonEl.click();
    }

    /** Ignores further clicks until the first one is dealt with. */
    private async submitOnce(): Promise<void> {
        if (this.isSubmitting) return;
        this.isSubmitting = true;
        try {
            await this.submit();
        } finally {
            this.isSubmitting = false;
        }
    }

    protected refresh(): void {
        if (this.drawnModules.length === 0) return;
        this.showDetail();
        let total = this.countFieldChanges?.() ?? 0;
        for (const { module, summaryEl, changesEl } of this.drawnModules) {
            summaryEl.setText(module.summary());
            const changes = module.changes?.() ?? 0;
            total += changes;
            this.showChanges(changesEl, changes);
        }
        this.showChanges(this.totalEl, total);
        this.resetAllButton.buttonEl.classList.toggle("image-converter-hidden", total === 0);

        const { status, isWarning = false, action, disabled = false } = this.getFooter();
        this.statusEl.setText(status);
        this.statusEl.classList.toggle("mod-warning", isWarning);
        this.actionButton.setButtonText(action).setDisabled(disabled);
    }

    private showChanges(el: HTMLElement, count: number): void {
        el.setText(countChanges(count));
        el.classList.toggle("image-converter-hidden", count === 0);
    }
}
