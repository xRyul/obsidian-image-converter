import { App, ButtonComponent, Platform, setIcon } from "obsidian";
import type ImageConverterPlugin from "../main";
import { NewImageModule } from "../modules/NewImageModule";
import { AvailableVariablesModal } from "../settings/modals/AvailableVariablesModal";
import type { ConversionPreset, PresetReference } from "../settings/types";
import { ConversionSection } from "./ConversionSection";
import { ImageWindow, WindowFooter, WindowModule } from "./ImageWindow";
import { ChosenPresets, NewImageState, getNewImagePreset } from "./newImageOptions";
import { PresetChoice, PresetChoices, getPresetChoices, resolvePreset } from "./presetChoices";

const PATH_DELAY_MS = 150;
const RESELECT_DELAY_MS = 300;

// Several images can have a window open at once, so field ids must be unique.
let lastFieldId = 0;

/** Asks how to save one dropped or pasted image. */
export class AddImageWindow extends ImageWindow {
    protected readonly heading = "Add image";
    protected readonly modules: WindowModule[];
    protected choice: PresetReference;

    private readonly state: NewImageState;
    private readonly conversion: ConversionSection;
    private chosen: ChosenPresets | null = null;
    private caption = "";

    private imageUrl: string | null = null;
    private filenameEl!: HTMLInputElement;
    private openedFilename = "";
    private filenameFieldEl!: HTMLElement;
    private filenameResetEl!: HTMLElement;

    private path = "…";
    private pathTimer: number | null = null;
    /** Invalidates a path preview when the options change or the window closes. */
    private pathVersion = 0;

    constructor(
        app: App,
        plugin: ImageConverterPlugin,
        private readonly image: File,
        private readonly conversionOff: boolean,
        /** Resolves with the choices, or null when the window is cancelled. */
        private readonly onDone: (chosen: ChosenPresets | null) => void
    ) {
        super(app, plugin);
        const { settings } = plugin;
        this.choice = getNewImagePreset(settings);
        this.state = new NewImageState(settings, this.choice);
        this.state.useKeptText();
        const refresh = () => this.refresh();
        this.conversion = new ConversionSection(app, plugin, resolvePreset(settings, "image", this.choice), refresh);

        this.modules = [
            {
                title: this.conversion.title,
                summary: () => this.getConversionSummary(),
                changes: () => (this.conversionOff ? 0 : this.conversion.changes()),
                render: this.conversion.render,
                isLocked: this.conversionOff,
            },
            new NewImageModule("Save to", () => this.path, this.state, [
                { row: "filenamePreset", name: "Name pattern" },
                { row: "folderPreset", name: "Folder" },
                { row: "folder", name: "Folder path", placeholder: () => "e.g. assets/{YYYY}/{MM}" },
            ], refresh),
            new NewImageModule("In the note", () => this.getLinkSummary(), this.state, [
                { row: "linkPreset", name: "Link format" },
                { row: "sizePreset", name: "Display size", desc: "The file is not changed." },
            ], refresh),
        ];
    }

    /** Focus and select the filename after Obsidian opens the window. A timer can let a window behind this one steal the focus. */
    open(): void {
        super.open();
        this.openedFilename = this.filenameEl.value;
        this.filenameEl.focus();
        this.filenameEl.select();
        if (Platform.isMobile) window.setTimeout(() => this.reselectFilename(), RESELECT_DELAY_MS);
    }

    /** Android drops the selection as its keyboard opens. Leaves the field alone once it is used or loses the focus. */
    private reselectFilename(): void {
        const { filenameEl } = this;
        const { value, selectionStart } = filenameEl;
        if (filenameEl.ownerDocument.activeElement === filenameEl && value === this.openedFilename && selectionStart === value.length) {
            filenameEl.select();
        }
    }

    onOpen(): void {
        super.onOpen();
        this.showMissingTool();
        this.scope.register([], "Enter", (event: KeyboardEvent) => {
            // Don't submit while an IME composition is in progress.
            if (event.isComposing) return;
            if (!(event.target as HTMLElement | null)?.matches?.('input[type="text"]')) return;
            this.clickAction();
            return false;
        });
    }

    onClose(): void {
        if (this.pathTimer !== null) window.clearTimeout(this.pathTimer);
        this.pathVersion++;
        if (this.imageUrl) URL.revokeObjectURL(this.imageUrl);
        this.imageUrl = null;
        super.onClose();
        this.onDone(this.chosen);
    }

    protected getChoices(): PresetChoices {
        const { presets, conversions } = getPresetChoices(this.plugin.settings, "image");
        return { presets, conversions };
    }

    protected pickPreset(choice: PresetChoice): void {
        if (choice === "last") return;
        this.choice = choice;
        if (choice.startsWith("preset:")) this.state.usePreset(choice);
        this.conversion.usePreset(resolvePreset(this.plugin.settings, "image", choice));
        this.showMissingTool();
    }

    protected resetToPreset(): void {
        this.state.resetAll();
        this.conversion.reset();
    }

    protected updatePreset(): void {
        const { settings } = this.plugin;
        if (this.isChoiceListed()) {
            this.state.updatePreset();
        } else {
            this.choice = getNewImagePreset(settings);
            this.state.updatePreset(this.choice);
        }
        this.conversion.updatePreset(resolvePreset(settings, "image", this.choice));
        this.showMissingTool();
    }

    private showMissingTool(): void {
        if (this.getMissingTool()) this.openModule(this.modules[0]);
    }

    private getMissingTool(): string | null {
        return this.conversionOff || this.isSkippedByPreset() ? null : this.conversion.getMissingTool();
    }

    private isSkippedByPreset(): boolean {
        return this.plugin.folderAndFilenameManagement.matchesPatterns(this.image.name, this.conversion.patterns);
    }

    private getConversionSummary(): string {
        if (this.conversionOff) return "Off: the image is saved as it is";
        if (this.isSkippedByPreset()) return "Skipped: the preset leaves this image as it is";
        return this.conversion.summary();
    }

    private getLinkSummary(): string {
        const { linkPreset, sizePreset } = this.state.options;
        return `${linkPreset} · ${sizePreset}`;
    }

    protected renderSubject(containerEl: HTMLElement): void {
        const { image } = this;
        this.imageUrl = URL.createObjectURL(image);
        const pictureEl = containerEl.createDiv("image-converter-window-picture");
        const imageEl = pictureEl.createEl("img", { attr: { src: this.imageUrl, alt: "" } });
        const textEl = containerEl.createDiv("image-converter-window-subject-text");
        textEl.createDiv({ text: image.name, cls: "image-converter-window-subject-name" });
        const size = this.plugin.formatFileSize(image.size);
        const detailEl = textEl.createDiv({ text: size, cls: "image-converter-window-subject-detail" });

        imageEl.onload = () => detailEl.setText(`${imageEl.naturalWidth} × ${imageEl.naturalHeight} · ${size}`);
        // Obsidian cannot draw HEIC or TIFF
        imageEl.onerror = () => {
            pictureEl.empty();
            setIcon(pictureEl, "image");
        };
    }

    protected renderFields(containerEl: HTMLElement): void {
        const filename = this.addField(containerEl, "Filename");
        this.filenameFieldEl = filename.fieldEl;
        this.filenameEl = filename.inputEl;
        this.filenameEl.setAttr("spellcheck", "false");
        this.filenameEl.addEventListener("input", () => {
            this.state.set("filename", this.filenameEl.value);
            this.refresh();
        });
        this.filenameResetEl = new ButtonComponent(filename.buttonsEl)
            .setButtonText("Reset")
            .setClass("image-converter-reset")
            .onClick(() => {
                this.state.reset("filename");
                this.refresh();
            }).buttonEl;
        this.filenameResetEl.setAttr("aria-label", "Reset filename");
        const variablesEl = new ButtonComponent(filename.buttonsEl)
            .setButtonText("{Variables}")
            .setClass("image-converter-reset")
            .onClick(() => new AvailableVariablesModal(this.app, this.plugin.variableProcessor).open()).buttonEl;
        variablesEl.setAttr("aria-label", "Show the variables for the filename and folder");

        // As in the image's right-click menu, whose caption field shows only while captions are on
        if (!this.plugin.settings.enableImageCaptions) return;
        const { inputEl } = this.addField(containerEl, "Caption");
        inputEl.placeholder = "Shown under the image";
        inputEl.addEventListener("input", () => { this.caption = inputEl.value; });
    }

    private addField(containerEl: HTMLElement, name: string) {
        const id = `image-converter-field-${++lastFieldId}`;
        const fieldEl = containerEl.createDiv("image-converter-window-field");
        const labelRowEl = fieldEl.createDiv("image-converter-window-field-label");
        labelRowEl.createEl("label", { text: name, attr: { for: id } });
        const buttonsEl = labelRowEl.createDiv("image-converter-window-field-buttons");
        const inputEl = fieldEl.createEl("input", { type: "text", attr: { id } });
        return { fieldEl, inputEl, buttonsEl };
    }

    protected countFieldChanges(): number {
        return this.state.getChanged().includes("filename") ? 1 : 0;
    }

    protected refresh(): void {
        const { filename } = this.state.options;
        if (this.filenameEl.value !== filename) this.filenameEl.value = filename;
        const isChanged = this.countFieldChanges() > 0;
        this.filenameFieldEl.classList.toggle("image-converter-changed", isChanged);
        this.filenameResetEl.classList.toggle("image-converter-hidden", !isChanged);
        super.refresh();

        if (this.pathTimer !== null) window.clearTimeout(this.pathTimer);
        const version = ++this.pathVersion;
        this.pathTimer = window.setTimeout(() => {
            this.pathTimer = null;
            void this.showPath(version);
        }, PATH_DELAY_MS);
    }

    private getActiveFile() {
        return this.app.workspace.getActiveFile() ?? this.app.vault.getFiles()[0];
    }

    private getConversionPreset(): ConversionPreset {
        const { options, patterns } = this.conversion;
        const name = this.choice.slice(this.choice.indexOf(":") + 1);
        return { ...options, name, skipConversionPatterns: patterns };
    }

    private async showPath(version: number): Promise<void> {
        const { selectedFilenamePreset, selectedFolderPreset } = this.state.getPresets();
        let path: string;
        try {
            const preview = await this.plugin.folderAndFilenameManagement.previewPath(
                this.image, this.getActiveFile(), this.getConversionPreset(), selectedFilenamePreset, selectedFolderPreset, !this.conversionOff
            );
            path = "error" in preview ? preview.error : preview.path;
        } catch (error) {
            console.error("Path preview error:", error);
            path = "Couldn't work out the path";
        }
        if (version !== this.pathVersion) return;
        this.path = path;
        super.refresh();
    }

    protected getFooter(): WindowFooter {
        const action = "Add image";
        const { selectedFilenamePreset, selectedFolderPreset } = this.state.getPresets();
        const [problem] = this.plugin.folderAndFilenameManagement.findTemplateErrors(this.image, this.getActiveFile(), selectedFilenamePreset, selectedFolderPreset);
        if (problem) return { status: problem.errors.join(" "), isWarning: true, action, disabled: true };
        if (selectedFolderPreset.type === "CUSTOM" && !selectedFolderPreset.customTemplate?.trim()) {
            return { status: "Enter a folder path under Save to, or pick another folder.", isWarning: true, action, disabled: true };
        }
        const missingTool = this.getMissingTool();
        if (missingTool) return { status: `Set the path to ${missingTool} under Conversion.`, action, disabled: true };
        return { status: "", action };
    }

    protected submit(): void {
        this.state.keepText();
        void this.plugin.saveSettings();
        this.chosen = {
            selectedConversionPreset: this.getConversionPreset(),
            ...this.state.getPresets(),
            caption: this.caption.trim(),
        };
        this.close();
    }
}
