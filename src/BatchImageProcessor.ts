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
import { renameTogether } from "./utils/renameTogether";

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
                const results = await this.convert(images, options, (done) => {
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

    /** Converts sequentially, continuing after failures, then renames the converted files together. */
    async convert(images: TFile[], options: ConversionOptions, onProgress?: (done: number) => void): Promise<ImageResult[]> {
        const results: ImageResult[] = [];
        for (const image of images) {
            results.push(await this.convertFile(image, options));
            onProgress?.(results.length);
        }

        const converted = results.filter(({ outcome }) => outcome === "converted");
        await this.renameConverted(converted, options);
        for (const { file } of converted) this.refreshInView(file);
        return results;
    }

    private async convertFile(file: TFile, options: ConversionOptions): Promise<ImageResult> {
        const result: ImageResult = { file, name: file.name, outcome: "failed", originalSize: 0, convertedSize: 0 };
        try {
            const original = await this.app.vault.readBinary(file);
            result.originalSize = original.byteLength;
            // A failed rename can leave converted bytes under the old file extension.
            const newName = processedImageName(file.name, file.extension, options.outputFormat);
            const isAlreadyConverted = newName !== file.name
                && isInOutputFormat(original, options.outputFormat);
            const canSkipConversion = options.resizeMode === "None"
                && options.outputFormat !== "PNGQUANT"
                && this.plugin.settings.metadataMode === "keep-all";
            if (isAlreadyConverted && canSkipConversion) {
                result.convertedSize = original.byteLength;
                result.outcome = "converted";
                return result;
            }

            const image = new File([original], file.name, { type: `image/${file.extension}` });
            const converted = await convertImage(this.imageProcessor, image, options, this.plugin.settings);
            result.convertedSize = converted.byteLength;

            const keepReason = reasonToKeepOriginal(original.byteLength, converted, options.outputFormat, this.getRevertPolicy(options));
            if (keepReason === "smallSaving" && isAlreadyConverted) {
                result.convertedSize = original.byteLength;
                result.outcome = "converted";
            } else if (keepReason) {
                result.outcome = keepReason;
            } else {
                await this.app.vault.modifyBinary(file, converted);
                result.outcome = "converted";
            }
        } catch (error) {
            console.error(`Error processing image "${file.name}":`, error);
            result.error = error instanceof Error ? error : new Error(String(error));
        }
        return result;
    }

    private async renameConverted(converted: ImageResult[], { outputFormat }: ConversionOptions): Promise<void> {
        const toRename = converted
            .map((result) => ({ result, newName: processedImageName(result.file.name, result.file.extension, outputFormat) }))
            .filter(({ result, newName }) => newName !== result.file.name);
        if (toRename.length === 0) return;

        await renameTogether(this.app, async (rename) => {
            for (const { result, newName } of toRename) {
                const { file } = result;
                try {
                    const folder = file.path.slice(0, -file.name.length);
                    const freeName = await this.folderAndFilenameManagement.handleNameConflicts(folder, newName, "increment");
                    await rename(file, folder + freeName);
                } catch (error) {
                    console.error(`Error renaming image "${result.name}":`, error);
                    result.error = new Error(`It was converted to ${outputFormat}, but could not be renamed to "${newName}": ${this.getErrorMessage(error)}`);
                }
            }
        });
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
