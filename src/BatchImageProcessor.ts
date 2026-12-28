import { App, Notice, TFile } from "obsidian";
import { BatchScope, BatchSkipOptions, findBatchImages, selectBatchImages } from "./batch/batchImages";
import { getBatchWindowSettings } from "./batch/batchWindowSettings";
import { FolderAndFilenameManagement } from "./FolderAndFilenameManagement";
import { ImageProcessor } from "./ImageProcessor";
import ImageConverterPlugin from "./main";
import { ConversionOptions } from "./settings/types";
import { convertImage, getMissingTool } from "./utils/convertImage";
import { processedImageName } from "./utils/imageExtension";
import { KeepOriginalReason, getRevertPolicy, reasonToKeepOriginal } from "./utils/keepOriginal";

/** How many images a run left unchanged, for each reason. */
type KeptOriginals = Record<KeepOriginalReason, number>;

const STATUS_LINGER_MS = 5000;

export class BatchImageProcessor {
    constructor(
        private app: App,
        private plugin: ImageConverterPlugin,
        private imageProcessor: ImageProcessor,
        private folderAndFilenameManagement: FolderAndFilenameManagement
    ) { }

    async processImagesInNote(file: TFile): Promise<void> {
        const { options, skip } = getBatchWindowSettings(this.plugin.settings, "noteOrFolder");
        await this.run({ type: "note", file }, options, skip);
    }

    async processImagesInFolder(path: string, recursive: boolean): Promise<void> {
        await this.runInFolder({ type: "folder", path, recursive, source: "direct" });
    }

    async processLinkedImagesInFolder(path: string, recursive: boolean): Promise<void> {
        await this.runInFolder({ type: "folder", path, recursive, source: "linked" });
    }

    async processAllVaultImages(): Promise<void> {
        const { options, skip } = getBatchWindowSettings(this.plugin.settings, "vault");
        await this.run({ type: "vault" }, options, skip);
    }

    private async runInFolder(scope: BatchScope): Promise<void> {
        const { options, skip } = getBatchWindowSettings(this.plugin.settings, "noteOrFolder");
        // Folder runs do not apply the note window's folder exclusions.
        await this.run(scope, options, { ...skip, folders: "" });
    }

    /** Converts the selected images sequentially, continuing after individual failures. */
    async run(scope: BatchScope, options: ConversionOptions, skip: BatchSkipOptions): Promise<void> {
        try {
            const missingTool = getMissingTool(options, this.plugin.settings);
            if (missingTool) {
                new Notice(`The path to ${missingTool} is not set. Set it in the plugin settings.`);
                return;
            }

            const found = await findBatchImages(this.app, this.plugin.supportedImageFormats, scope);
            if (found.length === 0) {
                new Notice(`No images found in the ${scope.type === "note" && scope.file.extension === "canvas" ? "canvas" : scope.type}.`);
                return;
            }
            const images = selectBatchImages(found, options, skip, this.folderAndFilenameManagement);
            if (images.length === 0) {
                new Notice("No images found that need processing.");
                return;
            }

            await this.convertImages(images, options);
        } catch (error) {
            console.error("Error processing images:", error);
            new Notice(`Error processing images: ${this.getErrorMessage(error)}`);
        }
    }

    private async convertImages(images: TFile[], options: ConversionOptions): Promise<void> {
        const kept: KeptOriginals = { notConverted: 0, smallSaving: 0 };
        const statusBarItemEl = this.plugin.addStatusBarItem();
        const startTime = Date.now();
        const elapsed = () => ((Date.now() - startTime) / 1000).toFixed(2);

        for (const [index, image] of images.entries()) {
            const { name } = image;
            try {
                const keepReason = await this.convertFile(image, options);
                if (keepReason) kept[keepReason]++;
            } catch (error) {
                console.error(`Error processing image "${name}":`, error);
                new Notice(`Error processing image "${name}": ${this.getErrorMessage(error)}`);
            }
            statusBarItemEl.setText(`Processing image ${index + 1} of ${images.length}, elapsed time: ${elapsed()} seconds`);
        }

        statusBarItemEl.setText(`Finished processing ${images.length} images, total time: ${elapsed()} seconds`);
        window.setTimeout(() => statusBarItemEl.remove(), STATUS_LINGER_MS);
        this.notifyKeptOriginals(kept, options);
    }

    /** Converts one file, or returns why the original was kept. */
    private async convertFile(image: TFile, options: ConversionOptions): Promise<KeepOriginalReason | null> {
        const original = await this.app.vault.readBinary(image);
        const blob = new Blob([original], { type: `image/${image.extension}` });
        const converted = await convertImage(this.imageProcessor, blob, options, this.plugin.settings);

        const keepReason = reasonToKeepOriginal(original.byteLength, converted, options.outputFormat, this.getRevertPolicy(options));
        if (keepReason) return keepReason;

        const oldPath = image.path;
        const newPath = await this.getNewPath(image, options);
        if (newPath === oldPath) {
            await this.app.vault.modifyBinary(image, converted);
            return null;
        }

        // Let Obsidian update links when its "Automatically update internal links" setting is on.
        await this.app.fileManager.renameFile(image, newPath);
        try {
            await this.app.vault.modifyBinary(this.getFileOrThrow(newPath), converted);
        } catch (error) {
            await this.giveNameBack(image, oldPath);
            throw error;
        }
        return null;
    }

    private async getNewPath(image: TFile, { outputFormat }: ConversionOptions): Promise<string> {
        const newName = processedImageName(image.name, image.extension, outputFormat);
        if (newName === image.name) return image.path;
        const folder = image.path.slice(0, -image.name.length);
        return folder + await this.folderAndFilenameManagement.handleNameConflicts(folder, newName, "increment");
    }

    private async giveNameBack(image: TFile, oldPath: string): Promise<void> {
        try {
            await this.app.fileManager.renameFile(image, oldPath);
        } catch (error) {
            console.error("Failed to revert rename after error:", error);
            new Notice(`"${image.path}" still holds the original image. Rename it to "${oldPath}" so that its name matches its format.`);
        }
    }

    private getFileOrThrow(path: string): TFile {
        const file = this.app.vault.getAbstractFileByPath(path);
        if (!(file instanceof TFile)) throw new Error(`Failed to find file: ${path}`);
        return file;
    }

    private getRevertPolicy({ revertToOriginalIfLarger, minimumCompressionSavingsInKB }: ConversionOptions) {
        const { settings } = this.plugin;
        return getRevertPolicy({
            revertToOriginalIfLarger: revertToOriginalIfLarger ?? settings.revertToOriginalIfLarger,
            minimumCompressionSavingsInKB: minimumCompressionSavingsInKB ?? settings.minimumCompressionSavingsInKB,
        });
    }

    /** Reports how many images were kept unchanged, grouped by reason. */
    private notifyKeptOriginals(kept: KeptOriginals, options: ConversionOptions): void {
        const leftUnchanged = (count: number) => `${count} ${count === 1 ? "image" : "images"} left unchanged`;

        if (kept.notConverted > 0) {
            new Notice(`${leftUnchanged(kept.notConverted)}: the conversion to ${options.outputFormat} did not work.`);
        }
        if (kept.smallSaving > 0) {
            const { minSavingsKB } = this.getRevertPolicy(options);
            const reason = minSavingsKB > 0
                ? `the conversion saved less than ${minSavingsKB} KB`
                : "the converted file was larger";
            new Notice(`${leftUnchanged(kept.smallSaving)}: ${reason}.`);
        }
    }

    private getErrorMessage(error: unknown): string {
        return error instanceof Error ? error.message : String(error);
    }
}
