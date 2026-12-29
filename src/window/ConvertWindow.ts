import { App, Notice, TFile, setIcon } from "obsidian";
import { BatchScope, BatchSkipOptions, conversionWouldChangeNothing, findBatchImages, selectBatchImages } from "../batch/batchImages";
import ImageConverterPlugin from "../main";
import { PreviewModule } from "../modules/PreviewModule";
import { ScopeModule } from "../modules/ScopeModule";
import { SkipModule } from "../modules/SkipModule";
import { ConversionWindowKey } from "../settings/types";
import { describeSmallSaving } from "../utils/keepOriginal";
import { ConversionSection } from "./ConversionSection";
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
    private readonly conversion: ConversionSection;
    private readonly preview: PreviewModule | null;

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
        this.preview = target.type === "image" ? new PreviewModule(app, plugin, target.file, () => this.conversion.options) : null;
        this.choice = getStartingChoice(settings, this.windowKey);
        this.conversion = new ConversionSection(app, plugin, resolvePreset(settings, this.windowKey, this.choice), () => {
            this.preview?.refresh();
            this.refresh();
        });
        this.modules = [
            ...(this.preview ? [this.preview] : []),
            ...(this.target.type === "folder" ? [new ScopeModule(this.target, () => void this.findImages())] : []),
            this.conversion,
            ...(target.type === "image" ? [] : [new SkipModule(app, this.skip, () => this.conversion.patterns, () => this.refresh())]),
        ];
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
        this.conversion.usePreset(resolvePreset(this.plugin.settings, this.windowKey, choice));
        this.showMissingTool();
        this.preview?.refresh();
    }

    protected resetToPreset(): void {
        this.conversion.reset();
        this.preview?.refresh();
    }

    protected updatePreset(): void {
        const { settings } = this.plugin;
        if (!this.isChoiceListed()) this.choice = getStartingChoice(settings, this.windowKey);
        this.conversion.updatePreset(resolvePreset(settings, this.windowKey, this.choice));
        this.showMissingTool();
    }

    private showMissingTool(): void {
        if (this.conversion.getMissingTool()) this.openModule(this.conversion);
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
        const { options, patterns } = this.conversion;
        const { metadataMode } = this.plugin.settings;
        if (this.target.type === "image") {
            return options.outputFormat === "NONE" && options.resizeMode === "None" ? [] : this.found;
        }
        return selectBatchImages(this.found, options, { ...this.skip, patterns }, this.plugin.folderAndFilenameManagement, metadataMode);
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
        const missingTool = this.conversion.getMissingTool();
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
        return found.every((image) => conversionWouldChangeNothing(image, this.conversion.options, this.plugin.settings.metadataMode))
            ? "This preset changes nothing here. Pick another."
            : "Every image is skipped.";
    }

    protected async submit(): Promise<void> {
        const { target, conversion } = this;
        const { options, patterns } = conversion;
        rememberLastUsed(this.plugin.settings, this.windowKey, this.choice, { options, patterns }, conversion.changes() > 0);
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
        const { plugin, conversion } = this;
        const { options } = conversion;
        this.isConverting = true;
        this.refresh();
        try {
            const result = await plugin.batchImageProcessor.convertImageFile(file, options);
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
                const reason = describeSmallSaving(plugin.batchImageProcessor.getRevertPolicy(options));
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
