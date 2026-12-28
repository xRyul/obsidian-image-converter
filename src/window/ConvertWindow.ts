import { App, Notice, TFile, setIcon } from "obsidian";
import { BatchScope, BatchSkipOptions, conversionWouldChangeNothing, findBatchImages, selectBatchImages } from "../batch/batchImages";
import ImageConverterPlugin from "../main";
import { ConversionModule } from "../modules/ConversionModule";
import { getChangedRows, summarizeConversion, useSupportedSpeed } from "../modules/conversionOptions";
import { PreviewModule } from "../modules/PreviewModule";
import { ScopeModule } from "../modules/ScopeModule";
import { SkipModule } from "../modules/SkipModule";
import { ConversionToolSettings } from "../settings/presets/ConversionToolSettings";
import { ConversionOptions, ConversionWindowKey } from "../settings/types";
import { getMissingTool } from "../utils/convertImage";
import { ImageWindow, WindowFooter, WindowModule } from "./ImageWindow";
import { PresetChoice, PresetChoices, getPresetChoices, getStartingChoice, rememberLastUsed, resolvePreset } from "./presetChoices";

/** The images the window converts: one, or those of a batch run */
export type ConvertTarget = { type: "image"; file: TFile } | BatchScope;

const TITLES: Record<ConvertTarget["type"], string> = {
    image: "Convert image",
    note: "Convert images in note",
    folder: "Convert images in folder",
    vault: "Convert images in vault",
};

/** Converts images that are already in the vault. */
export class ConvertWindow extends ImageWindow {
    protected readonly heading: string;
    protected readonly modules: WindowModule[];
    protected choice: PresetChoice;

    private readonly target: ConvertTarget;
    private readonly windowKey: ConversionWindowKey;
    private readonly skip: BatchSkipOptions;
    private readonly conversionModule: WindowModule;
    private readonly preview: PreviewModule | null;

    private options!: ConversionOptions;
    private baseline!: ConversionOptions;
    private patterns = "";

    /** Null while the images are being counted */
    private found: TFile[] | null = null;
    private latestSearch = 0;
    private isConverting = false;
    private detailEl!: HTMLElement;

    constructor(app: App, plugin: ImageConverterPlugin, target: ConvertTarget) {
        super(app, plugin);
        this.target = { ...target };
        this.heading = TITLES[target.type];
        if (target.type === "image") this.windowKey = "image";
        else this.windowKey = target.type === "vault" ? "vault" : "noteOrFolder";

        const { settings } = plugin;
        this.skip = { ...settings.batchSkipOptions[this.windowKey === "vault" ? "vault" : "noteOrFolder"] };
        this.preview = target.type === "image" ? new PreviewModule(app, plugin, target.file, () => this.options) : null;
        this.conversionModule = {
            title: "Conversion",
            summary: () => summarizeConversion(this.options),
            changes: () => this.countChanges(),
            render: (containerEl) => this.renderConversion(containerEl),
        };
        this.modules = [
            ...(this.preview ? [this.preview] : []),
            ...(this.target.type === "folder" ? [new ScopeModule(this.target, () => void this.findImages())] : []),
            this.conversionModule,
            ...(target.type === "image" ? [] : [new SkipModule(app, this.skip, () => this.patterns, () => this.refresh())]),
        ];
        this.choice = getStartingChoice(settings, this.windowKey);
        this.pickPreset(this.choice);
    }

    onOpen(): void {
        super.onOpen();
        this.showMissingTool();
        void this.findImages();
    }

    onClose(): void {
        this.latestSearch++;
        super.onClose();
    }

    protected getChoices(): PresetChoices {
        return getPresetChoices(this.plugin.settings, this.windowKey);
    }

    protected pickPreset(choice: PresetChoice): void {
        this.choice = choice;
        const { options, patterns } = resolvePreset(this.plugin.settings, this.windowKey, choice);
        this.baseline = options;
        this.options = { ...options };
        this.patterns = patterns;
        this.showMissingTool();
        this.preview?.refresh();
    }

    protected resetToPreset(): void {
        this.options = { ...this.baseline };
        this.preview?.refresh();
    }

    private countChanges(): number {
        return getChangedRows(this.options, this.baseline).length;
    }

    /** Opens Conversion when the selected format needs a tool path. */
    private showMissingTool(): void {
        if (this.getMissingTool()) this.openModule(this.conversionModule);
    }

    private getMissingTool(): string | null {
        return getMissingTool(this.options, this.plugin.settings);
    }

    private renderConversion(containerEl: HTMLElement): void {
        const { options, baseline } = this;
        const tools = new ConversionToolSettings(this.app, this.plugin, options, null, () => {
            baseline.detectedEncoder = options.detectedEncoder;
            useSupportedSpeed(baseline);
            conversion.refreshFormatOptions();
            this.refresh();
        });
        const conversion = new ConversionModule(options, {
            baseline,
            revertDefaults: this.plugin.settings,
            renderTools: (toolsEl) => { if (this.getMissingTool()) tools.render(toolsEl); },
            onChange: () => {
                this.preview?.refresh();
                this.refresh();
            },
        });
        conversion.render(containerEl);
    }

    protected renderSubject(containerEl: HTMLElement): void {
        const { target } = this;
        const pictureEl = containerEl.createDiv("image-converter-window-picture");
        if (target.type === "image") {
            const imageEl = pictureEl.createEl("img", { attr: { src: this.app.vault.getResourcePath(target.file), alt: "" } });
            // Obsidian cannot draw HEIC or TIFF
            imageEl.onerror = () => {
                pictureEl.empty();
                setIcon(pictureEl, "image");
            };
        } else {
            setIcon(pictureEl, "images");
        }

        const textEl = containerEl.createDiv("image-converter-window-subject-text");
        textEl.createDiv({ text: this.getSubjectName(), cls: "image-converter-window-subject-name" });
        this.detailEl = textEl.createDiv("image-converter-window-subject-detail");
    }

    private getSubjectName(): string {
        const { target } = this;
        switch (target.type) {
            case "image":
                return target.file.path;
            case "note":
                return target.file.name;
            case "folder":
                return target.path === "/" ? this.app.vault.getName() : target.path;
            case "vault":
                return this.app.vault.getName();
        }
    }

    private async findImages(): Promise<void> {
        const { target } = this;
        const current = ++this.latestSearch;
        try {
            const found = target.type === "image"
                ? [target.file]
                : await findBatchImages(this.app, this.plugin.supportedImageFormats, target);
            if (current !== this.latestSearch) return;
            this.found = found;
        } catch (error) {
            console.error("Error finding images:", error);
            if (current !== this.latestSearch) return;
            this.found = [];
        }
        this.refresh();
    }

    private getSelected(): TFile[] {
        if (!this.found) return [];
        if (this.target.type === "image") {
            return this.found.filter((image) => !conversionWouldChangeNothing(image, this.options));
        }
        return selectBatchImages(this.found, this.options, { ...this.skip, patterns: this.patterns }, this.plugin.folderAndFilenameManagement);
    }

    protected refresh(): void {
        super.refresh();
        this.detailEl?.setText(this.getDetail());
    }

    private getDetail(): string {
        const { target, found } = this;
        if (target.type === "image") return this.plugin.formatFileSize(target.file.stat.size);
        if (!found) return "Counting images…";
        const skipped = found.length - this.getSelected().length;
        return `${found.length.toLocaleString()} ${found.length === 1 ? "image" : "images"} found${skipped > 0 ? `, ${skipped.toLocaleString()} skipped` : ""}`;
    }

    protected getFooter(): WindowFooter {
        const { target, found } = this;
        const count = this.getSelected().length;
        const action = target.type === "image"
            ? "Convert image"
            : `Convert ${count.toLocaleString()} ${count === 1 ? "image" : "images"}`;

        if (this.isConverting) return { status: "Converting…", action, disabled: true };
        const missingTool = this.getMissingTool();
        if (missingTool) return { status: `Set the path to ${missingTool} under Conversion.`, action, disabled: true };
        if (count > 0) {
            const status = target.type === "image" ? "Replaces the original." : "Replaces the originals. Back up first.";
            return { status, isWarning: true, action };
        }
        return { status: this.getNothingToDo(found), action, disabled: true };
    }

    private getNothingToDo(found: TFile[] | null): string {
        if (!found) return "";
        if (found.length === 0) return "No images found.";
        return found.every((image) => conversionWouldChangeNothing(image, this.options))
            ? "This preset changes nothing here. Pick another."
            : "Every image is skipped.";
    }

    protected async submit(): Promise<void> {
        const { target, options, patterns } = this;
        rememberLastUsed(this.plugin.settings, this.windowKey, this.choice, { options, patterns }, this.countChanges() > 0);
        if (target.type !== "image") {
            this.plugin.settings.batchSkipOptions = {
                ...this.plugin.settings.batchSkipOptions,
                [this.windowKey]: { ...this.skip },
            };
        }
        await this.plugin.saveSettings();

        if (target.type === "image") {
            await this.convertOne(target.file);
            return;
        }
        this.close();
        await this.plugin.batchImageProcessor.run(target, options, { ...this.skip, patterns });
    }

    /** Converts one image and keeps the window open when the conversion fails. */
    private async convertOne(file: TFile): Promise<void> {
        const { options, plugin } = this;
        this.isConverting = true;
        this.refresh();
        try {
            const [result] = await plugin.batchImageProcessor.convert([file], options);
            if (result.error) {
                new Notice(`Failed to process image "${result.name}": ${result.error.message}`);
                return;
            }
            if (result.outcome === "notConverted") {
                new Notice(`"${result.name}" could not be converted to ${options.outputFormat}. The file was not changed.`);
                return;
            }

            plugin.showSizeComparisonNotification(result.originalSize, result.convertedSize);
            if (result.outcome === "smallSaving") {
                const { minSavingsKB } = plugin.batchImageProcessor.getRevertPolicy(options);
                const reason = minSavingsKB > 0 ? `size reduction was less than ${minSavingsKB} KB` : "the converted file was larger";
                new Notice(`Using original image for "${result.name}" because ${reason}.`);
            }
            this.close();
        } catch (error) {
            console.error(`Error processing image "${file.name}":`, error);
            new Notice(`Failed to process image "${file.name}": ${error instanceof Error ? error.message : String(error)}`);
        } finally {
            this.isConverting = false;
            this.refresh();
        }
    }
}
