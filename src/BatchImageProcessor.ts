import { App, Notice, TFile } from "obsidian";
import { BatchScope, BatchSkipOptions, findBatchImages, selectBatchImages } from "./batch/batchImages";
import { FolderAndFilenameManagement } from "./FolderAndFilenameManagement";
import { ImageProcessor } from "./ImageProcessor";
import ImageConverterPlugin from "./main";
import { ConversionOptions } from "./settings/types";
import { convertImage, getMissingTool } from "./utils/convertImage";
import { processedImageName } from "./utils/imageExtension";
import { KeepOriginalReason, RevertPolicy, describeSmallSaving, getRevertPolicy, isInOutputFormat, reasonToKeepOriginal } from "./utils/keepOriginal";
import { refreshImageInView } from "./utils/refreshImageInView";

export interface ImageResult {
    file: TFile;
    /** Original file name, for notices after a rename. */
    name: string;
    outcome: "converted" | "failed" | KeepOriginalReason;
    originalSize: number;
    convertedSize: number;
    /** Conversion or rename failure. */
    error?: Error;
}

const STATUS_LINGER_MS = 5000;

export class BatchImageProcessor {
    constructor(
        private app: App,
        private plugin: ImageConverterPlugin,
        private imageProcessor: ImageProcessor,
        private folderAndFilenameManagement: FolderAndFilenameManagement
    ) { }

    /** Converts the images in a scope and shows progress in the status bar. */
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
            const images = selectBatchImages(found, options, skip, this.folderAndFilenameManagement, this.plugin.settings.metadataMode);
            if (images.length === 0) {
                new Notice("No images found that need processing.");
                return;
            }

            const statusBarItemEl = this.plugin.addStatusBarItem();
            const startTime = Date.now();
            const elapsed = () => ((Date.now() - startTime) / 1000).toFixed(2);
            try {
                const results = await this.convertAll(images, options, (done) => {
                    statusBarItemEl.setText(`Processing image ${done} of ${images.length}, elapsed time: ${elapsed()} seconds`);
                });
                this.notifyResults(results, options);
                statusBarItemEl.setText(`Finished processing ${images.length} images, total time: ${elapsed()} seconds`);
            } finally {
                window.setTimeout(() => statusBarItemEl.remove(), STATUS_LINGER_MS);
            }
        } catch (error) {
            console.error("Error processing images:", error);
            new Notice(`Error processing images: ${this.getErrorMessage(error)}`);
        }
    }

    /** Converts images one after another, continuing after failures. */
    private async convertAll(images: TFile[], options: ConversionOptions, onProgress: (done: number) => void): Promise<ImageResult[]> {
        const results: ImageResult[] = [];
        for (const image of images) {
            results.push(await this.convertImageFile(image, options));
            onProgress(results.length);
        }
        return results;
    }

    /**
     * Converts one image in the vault. The image is converted in memory first, then the file is renamed
     * and only then written, so a failed conversion or rename leaves the original as it was.
     */
    async convertImageFile(file: TFile, options: ConversionOptions): Promise<ImageResult> {
        const result: ImageResult = { file, name: file.name, outcome: "failed", originalSize: 0, convertedSize: 0 };
        try {
            const original = await this.app.vault.readBinary(file);
            result.originalSize = original.byteLength;
            const newName = processedImageName(file.name, file.extension, options.outputFormat);
            // The content can already be in the output format under another format's extension.
            const isAlreadyConverted = newName !== file.name
                && isInOutputFormat(original, options.outputFormat);

            const image = new File([original], file.name, { type: `image/${file.extension}` });
            const converted = await convertImage(this.imageProcessor, image, options, this.plugin.settings);
            result.convertedSize = converted.byteLength;

            const keepReason = reasonToKeepOriginal(original.byteLength, converted, options.outputFormat, this.getRevertPolicy(options));
            if (keepReason === "smallSaving" && isAlreadyConverted) {
                // Keep the bytes, but give the image the name that matches them.
                result.convertedSize = original.byteLength;
                await this.replaceImage(file, newName, original, null);
            } else if (keepReason) {
                result.outcome = keepReason;
                return result;
            } else {
                await this.replaceImage(file, newName, original, converted);
            }
            result.outcome = "converted";
        } catch (error) {
            console.error(`Error processing image "${result.name}":`, error);
            result.error = error instanceof Error ? error : new Error(String(error));
            return result;
        }
        this.refreshInView(file);
        return result;
    }

    /** Renames an image, then writes its converted content, if any. Puts back its content and name when either fails. */
    private async replaceImage(file: TFile, newName: string, original: ArrayBuffer, converted: ArrayBuffer | null): Promise<void> {
        const oldPath = file.path;
        let isWriteStarted = false;
        try {
            if (newName !== file.name) await this.renameImage(file, newName);
            if (converted) {
                isWriteStarted = true;
                await this.app.vault.modifyBinary(file, converted);
            }
        } catch (error) {
            const problems = [this.getErrorMessage(error)];
            // The content goes first: until it is back, the original is only in memory, and a rename can wait
            // for the user to answer whether to update the links.
            if (isWriteStarted && !await this.restoreContent(file, original)) {
                problems.push("Its original content could not be written back, so the file may be damaged");
            }
            // The name can have changed after a failed rename too: when only updating the links failed.
            if (file.path !== oldPath && !await this.restoreName(file, oldPath)) {
                problems.push(`It is now named "${file.path}", and could not be renamed back to "${oldPath}"`);
            }
            throw problems.length > 1 ? new Error(problems.join(". ")) : error;
        }
    }

    /** Obsidian updates the links to the image once the file has its new name. */
    private async renameImage(file: TFile, newName: string): Promise<void> {
        const folder = file.path.slice(0, -file.name.length);
        const newPath = folder + await this.folderAndFilenameManagement.handleNameConflicts(folder, newName, "increment");
        await this.app.fileManager.renameFile(file, newPath);
        if (file.path !== newPath) throw new Error(`It could not be renamed to "${newPath}"`);
    }

    /** A write that failed partway, as on a full disk, can leave the file cut short. */
    private async restoreContent(file: TFile, original: ArrayBuffer): Promise<boolean> {
        try {
            await this.app.vault.modifyBinary(file, original);
            return true;
        } catch (error) {
            console.error(`Could not restore the content of "${file.path}":`, error);
            return false;
        }
    }

    private async restoreName(file: TFile, oldPath: string): Promise<boolean> {
        try {
            await this.app.fileManager.renameFile(file, oldPath);
        } catch (error) {
            console.error(`Could not rename "${file.path}" back to "${oldPath}":`, error);
        }
        return file.path === oldPath;
    }

    private refreshInView(file: TFile): void {
        try {
            refreshImageInView(this.app, file);
        } catch (error) {
            console.error(`Could not refresh "${file.name}" in the note:`, error);
        }
    }

    getRevertPolicy({ revertToOriginalIfLarger, minimumCompressionSavingsInKB }: ConversionOptions): RevertPolicy {
        const { settings } = this.plugin;
        return getRevertPolicy({
            revertToOriginalIfLarger: revertToOriginalIfLarger ?? settings.revertToOriginalIfLarger,
            minimumCompressionSavingsInKB: minimumCompressionSavingsInKB ?? settings.minimumCompressionSavingsInKB,
        });
    }

    private notifyResults(results: ImageResult[], options: ConversionOptions): void {
        for (const { name, error } of results) {
            if (error) new Notice(`Error processing image "${name}": ${error.message}`);
        }

        const count = (outcome: ImageResult["outcome"]) => results.filter((result) => result.outcome === outcome).length;
        const leftUnchanged = (images: number) => `${images} ${images === 1 ? "image" : "images"} left unchanged`;
        const notConverted = count("notConverted");
        if (notConverted > 0) {
            new Notice(`${leftUnchanged(notConverted)}: the conversion to ${options.outputFormat} did not work.`);
        }
        const smallSaving = count("smallSaving");
        if (smallSaving > 0) {
            new Notice(`${leftUnchanged(smallSaving)}: ${describeSmallSaving(this.getRevertPolicy(options))}.`);
        }
    }

    private getErrorMessage(error: unknown): string {
        return error instanceof Error ? error.message : String(error);
    }
}
