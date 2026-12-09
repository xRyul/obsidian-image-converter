// BatchImageProcessor.ts
import { App, TFile, TFolder, Notice } from 'obsidian';
import ImageConverterPlugin from './main';
import {
    ResizeMode,
    EnlargeReduce,
    ImageProcessor,
} from './ImageProcessor';
import { FolderAndFilenameManagement } from "./FolderAndFilenameManagement";
import { getVaultConfigBoolean } from "./utils/vaultConfig";
import {
    KeepOriginalReason,
    BatchWindow,
    RevertPolicy,
    getBatchWindowRevertValues,
    getRevertPolicy,
    reasonToKeepOriginal,
    isInOutputFormat,
} from "./utils/keepOriginal";
import { extensionMatchesFormat, processedImageName } from "./utils/imageExtension";

/** Represents a node in an Obsidian canvas file. */
interface CanvasNode {
    type?: string;
    file?: string;
    children?: CanvasNode[];
}

/** Represents parsed Obsidian canvas file data. */
interface CanvasData {
    nodes?: CanvasNode[];
}

/** The formats that the batch windows can ask the image processor for. */
type BatchOutputFormat = 'WEBP' | 'JPEG' | 'PNG' | 'ORIGINAL';

/** How many images a run left unchanged, for each reason. */
type KeptOriginals = Record<KeepOriginalReason, number>;

export interface NoteImagePathPlan {
    source: string;
    originalTarget?: string;
    convertedTarget?: string;
    reason?: string;
}

export class BatchImageProcessor {
    constructor(
        private app: App,
        private plugin: ImageConverterPlugin,
        private imageProcessor: ImageProcessor,
        private folderAndFilenameManagement: FolderAndFilenameManagement
    ) { }

    /** Extracts a human-readable message from an error of unknown type. */
    private getErrorMessage(error: unknown): string {
        return error instanceof Error ? error.message : String(error);
    }

    /**
     * Retrieves a TFile by path, throwing if not found or not a file.
     * @throws Error if the path does not resolve to a TFile.
     */
    private getFileOrThrow(path: string): TFile {
        const file = this.app.vault.getAbstractFileByPath(path);
        if (!(file instanceof TFile)) {
            throw new Error(`Failed to find file: ${path}`);
        }
        return file;
    }

    /**
     * Gives the format to ask the image processor for.
     * @param convertTo - The "Convert to" choice of a batch window.
     */
    private toOutputFormat(convertTo: string): BatchOutputFormat {
        if (convertTo === 'disabled') {
            return 'ORIGINAL';
        }
        // The windows save "jpg". The image processor knows this format as JPEG.
        if (convertTo.toLowerCase() === 'jpg') {
            return 'JPEG';
        }
        return convertTo.toUpperCase() as BatchOutputFormat;
    }

    /**
     * Reads when a run keeps the original image, from the window that started it:
     * the note, canvas and folder windows share one value, the vault window has its own.
     */
    private getRevertPolicy(window: BatchWindow): RevertPolicy {
        return getRevertPolicy(getBatchWindowRevertValues(this.plugin.settings, window));
    }

    /** Tells the user how many images a run left unchanged, and why. */
    private notifyKeptOriginals(kept: KeptOriginals, convertTo: string, minSavingsKB: number): void {
        const leftUnchanged = (count: number) => `${count} ${count === 1 ? 'image' : 'images'} left unchanged`;

        if (kept.notConverted > 0) {
            new Notice(`${leftUnchanged(kept.notConverted)}: the conversion to ${convertTo.toUpperCase()} did not work.`);
        }
        if (kept.smallSaving > 0) {
            const reason = minSavingsKB > 0
                ? `the conversion saved less than ${minSavingsKB} KB`
                : 'the converted file was larger';
            new Notice(`${leftUnchanged(kept.smallSaving)}: ${reason}.`);
        }
    }

    async processImagesInNote(noteFile: TFile, applyPathPresets = false, plan?: NoteImagePathPlan[]): Promise<void> {

        if (applyPathPresets) {
            await this.processNoteWithPathPresets(noteFile, plan);
            return;
        }

        try {
            const {
                ProcessCurrentNoteconvertTo: convertTo,
                ProcessCurrentNotequality: quality,
                ProcessCurrentNoteResizeModalresizeMode: resizeMode,
                ProcessCurrentNoteresizeModaldesiredWidth: desiredWidth,
                ProcessCurrentNoteresizeModaldesiredHeight: desiredHeight,
                ProcessCurrentNoteresizeModaldesiredLength: desiredLength,
                ProcessCurrentNoteEnlargeOrReduce: enlargeOrReduce,
                allowLargerFiles,
                ProcessCurrentNoteSkipFormats: processCurrentNoteSkipFormats,
                ProcessCurrentNoteskipImagesInTargetFormat: processCurrentNoteSkipImagesInTargetFormat,
                ProcessCurrentNoteIgnoreFolders: processCurrentNoteIgnoreFolders = ""
            } = this.plugin.settings;

            const isKeepOriginalFormat = convertTo === 'disabled';
            const noCompression = quality === 1;
            const noResize = resizeMode === 'None';
            const targetFormat = convertTo;
            const outputFormat = this.toOutputFormat(convertTo);
            const colorDepth = 1; // Assuming full color depth for now, adjust if needed

            // Parse skip formats
            const skipFormats = processCurrentNoteSkipFormats
                .toLowerCase()
                .split(',')
                .map(format => format.trim())
                .filter(format => format.length > 0);

            // Get all image files in the note
            let linkedFiles: TFile[] = [];

            if (noteFile.extension === 'canvas') {
                // Handle canvas file
                linkedFiles = await this.getImageFilesFromCanvas(noteFile);
            } else {
                // Handle markdown file
                linkedFiles = this.getLinkedImageFiles(noteFile);
            }

            // De-duplicate by path while preserving order
            const seen = new Set<string>();
            linkedFiles = linkedFiles.filter((file) => {
                if (seen.has(file.path)) return false;
                seen.add(file.path);
                return true;
            });

            // Filter out ignored folders
            if (processCurrentNoteIgnoreFolders.trim()) {
                linkedFiles = linkedFiles.filter(
                    (file) => !this.folderAndFilenameManagement.matchesPathPatterns(file.path, processCurrentNoteIgnoreFolders)
                );
            }

            // If no images found at all
            if (linkedFiles.length === 0) {
                new Notice('No images found in the note.');
                return;
            }

            // Check if all images are either in target format or in skip list
            const allImagesSkippable = linkedFiles.every(file =>
                (isKeepOriginalFormat || extensionMatchesFormat(file.extension, targetFormat)) ||
                skipFormats.includes(file.extension.toLowerCase())
            );

            // Early return with appropriate message if no processing is needed
            if (allImagesSkippable && noCompression && noResize) {
                if (isKeepOriginalFormat) {
                    new Notice('No processing needed: all images are either in skip list or kept in original format with no compression or resizing.');
                } else {
                    new Notice(`No processing needed: All images are either in skip list or already in ${targetFormat.toUpperCase()} format with no compression or resizing.`);
                }
                return;
            }

            // Early return if no processing is needed
            if (isKeepOriginalFormat && noCompression && noResize) {
                new Notice('No processing needed: original format selected with no compression or resizing.');
                return;
            }

            // Filter files that actually need processing
            const filesToProcess = linkedFiles.filter(file =>
                this.shouldProcessImage(file, isKeepOriginalFormat, targetFormat, skipFormats, processCurrentNoteSkipImagesInTargetFormat)
            );

            if (filesToProcess.length === 0) {
                if (processCurrentNoteSkipImagesInTargetFormat) {
                    new Notice(`No processing needed: All images are already in ${isKeepOriginalFormat ? 'their original' : targetFormat.toUpperCase()} format.`);
                } else {
                    new Notice('No images found that need processing.');
                }
                return;
            }

            let imageCount = 0;
            const revertPolicy = this.getRevertPolicy("noteOrFolder");
            const keptOriginals: KeptOriginals = { notConverted: 0, smallSaving: 0 };
            const statusBarItemEl = this.plugin.addStatusBarItem();
            const startTime = Date.now();

            const totalImages = filesToProcess.length;

            for (const linkedFile of filesToProcess) {
                imageCount++;

                // Capture paths up-front so we can safely revert if needed
                const oldPath = linkedFile.path;
                // The name changes only with the format: ORIGINAL, or .jpeg saved as JPEG, keeps it
                const newFileName = processedImageName(linkedFile.name, linkedFile.extension, outputFormat);
                const newFilePath = newFileName === linkedFile.name ? linkedFile.path : linkedFile.path.replace(linkedFile.name, newFileName);

                let didRename = false;
                let didWrite = false;

                try {
                    const imageData = await this.app.vault.readBinary(linkedFile);
                    const imageBlob = new Blob([imageData], { type: `image/${linkedFile.extension}` });

                    const processedImageData = await this.imageProcessor.processImage(
                        imageBlob,
                        outputFormat,
                        quality,
                        colorDepth,
                        resizeMode as ResizeMode,
                        desiredWidth,
                        desiredHeight,
                        desiredLength,
                        enlargeOrReduce as EnlargeReduce,
                        allowLargerFiles,
                        undefined,
                        this.plugin.settings
                    );

                    // Leave the file as it is when it was not converted, or when the
                    // conversion saves too little. Its name and its links stay valid.
                    const keepReason = reasonToKeepOriginal(imageData.byteLength, processedImageData, outputFormat, revertPolicy);
                    if (keepReason) {
                        keptOriginals[keepReason]++;
                        continue;
                    }

                    // Rename first so the extension matches the processed bytes
                    if (oldPath !== newFilePath) {
                        await this.app.fileManager.renameFile(linkedFile, newFilePath);
                        didRename = true;
                    }

                    const targetPath = didRename ? newFilePath : oldPath;
                    const targetFile = this.getFileOrThrow(targetPath);

                    await this.app.vault.modifyBinary(targetFile, processedImageData);
                    didWrite = true;

                    // Update links only if the file was renamed (best-effort; do not fail the run)
                    if (didRename) {
                        try {
                            await this.updateLinksInNote(noteFile, oldPath, newFilePath);
                        } catch (linkError) {
                            console.error('Error updating links in note:', linkError);
                            new Notice(`Failed to update links in note for "${linkedFile.name}". Check console for details.`);
                        }
                    }
                } catch (error) {
                    console.error('Error processing image in current note:', error);

                    // If we renamed but did not successfully write, revert rename to avoid breaking existing links.
                    if (didRename && !didWrite) {
                        try {
                            await this.app.fileManager.renameFile(linkedFile, oldPath);
                        } catch (revertError) {
                            console.error('Failed to revert rename after error:', revertError);
                        }
                    }

                    new Notice(`Error processing image "${linkedFile.name}": ${this.getErrorMessage(error)}`);
                } finally {
                    const elapsedTime = ((Date.now() - startTime) / 1000).toFixed(2);
                    statusBarItemEl.setText(
                        `Processing image ${imageCount} of ${totalImages}, elapsed time: ${elapsedTime} seconds`
                    );
                }
            }

            const totalTime = ((Date.now() - startTime) / 1000).toFixed(2);
            statusBarItemEl.setText(`Finished processing ${imageCount} images, total time: ${totalTime} seconds`);
            this.notifyKeptOriginals(keptOriginals, targetFormat, revertPolicy.minSavingsKB);
            window.setTimeout(() => {
                statusBarItemEl.remove();
            }, 5000);

        } catch (error) {
            console.error('Error processing images in current note:', error);
            new Notice(`Error processing images: ${this.getErrorMessage(error)}`);
        }
    }



    /** Read-only plan; the dialog retains these names until submission. */
    async previewNotePathPresets(noteFile: TFile): Promise<NoteImagePathPlan[]> {
        const files = noteFile.extension === 'canvas'
            ? await this.getImageFilesFromCanvas(noteFile)
            : this.getLinkedImageFiles(noteFile);
        const { settings } = this.plugin;
        const folder = settings.folderPresets.find(preset => preset.name === settings.selectedFolderPreset);
        const filename = settings.filenamePresets.find(preset => preset.name === settings.selectedFilenamePreset);
        let canvases: unknown[];
        try {
            canvases = await Promise.all(this.app.vault.getFiles().filter(file => file.extension === 'canvas')
                .map(async file => JSON.parse(await this.app.vault.read(file)) as unknown));
        } catch {
            return files.map(file => ({ source: file.path, reason: 'Canvas references could not be checked' }));
        }
        const skipFormats = settings.ProcessCurrentNoteSkipFormats.toLowerCase().split(',').map(format => format.trim());
        const reserved = new Set<string>();
        const plans: NoteImagePathPlan[] = [];
        for (const image of files) {
            const source = image.path;
            const item: NoteImagePathPlan = { source };
            plans.push(item);
            if (skipFormats.includes(image.extension.toLowerCase()) ||
                this.folderAndFilenameManagement.matchesPathPatterns(source, settings.ProcessCurrentNoteIgnoreFolders ?? '') ||
                this.folderAndFilenameManagement.matchesPatterns(image.name, settings.neverProcessFilenames ?? '')) {
                item.reason = 'ignored by exclusion settings';
            } else if (noteFile.extension !== 'md') {
                item.reason = 'Canvas note references are not verified';
            } else if (!getVaultConfigBoolean(this.app, 'alwaysUpdateLinks')) {
                item.reason = 'automatic link updates are disabled';
            } else if (!folder || !filename) {
                item.reason = 'selected folder or filename preset is unavailable';
            } else if (Object.entries(this.app.metadataCache.resolvedLinks).some(([path, refs]) => path !== noteFile.path && !!refs[source]) ||
                canvases.some(canvas => this.containsCanvasPath(canvas, source))) {
                item.reason = 'shared or Canvas reference';
            } else {
                try {
                    const bytes = await this.app.vault.readBinary(image);
                    const input = new File([bytes], image.name, { type: `image/${image.extension}` });
                    item.originalTarget = await this.folderAndFilenameManagement.planExistingImageDestination(input, noteFile, filename, folder, image.extension);
                    const format = settings.ProcessCurrentNoteconvertTo.toLowerCase();
                    const skipEncoding = settings.ProcessCurrentNoteskipImagesInTargetFormat &&
                        (format === 'disabled' || extensionMatchesFormat(image.extension, format));
                    const convertedName = processedImageName(image.name, image.extension, this.toOutputFormat(format));
                    const extension = convertedName.substring(convertedName.lastIndexOf('.') + 1);
                    item.convertedTarget = format === 'disabled' || skipEncoding
                        ? item.originalTarget
                        : `${item.originalTarget.substring(0, item.originalTarget.lastIndexOf('.') + 1)}${extension}`;
                    const targets = [...new Set([item.originalTarget, item.convertedTarget])];
                    for (const target of targets) {
                        if (reserved.has(target.toLowerCase()) ||
                            !await this.folderAndFilenameManagement.existingImageDestinationIsAvailable(source, target)) {
                            item.reason = `destination already exists or is reserved: ${target}`;
                            break;
                        }
                    }
                    if (!item.reason) targets.forEach(target => reserved.add(target.toLowerCase()));
                } catch (error) {
                    item.reason = this.getErrorMessage(error);
                }
            }
        }
        return plans;
    }

    private containsCanvasPath(value: unknown, path: string): boolean {
        if (typeof value === 'string') return value === path;
        if (Array.isArray(value)) return value.some(item => this.containsCanvasPath(item, path));
        return typeof value === 'object' && value !== null &&
            Object.values(value).some(item => this.containsCanvasPath(item, path));
    }

    private async processNoteWithPathPresets(noteFile: TFile, plan?: NoteImagePathPlan[]): Promise<void> {
        if (!plan) {
            new Notice('A path preview is required before organizing images.');
            return;
        }
        // Recheck exclusions and references, but never recompute variable-based names.
        const fresh = await this.previewNotePathPresets(noteFile);
        const { settings } = this.plugin;
        const policy = this.getRevertPolicy("noteOrFolder");
        for (const entry of plan) {
            const check = fresh.find(item => item.source === entry.source);
            if (entry.reason || !check || check.reason || !getVaultConfigBoolean(this.app, 'alwaysUpdateLinks')) {
                new Notice(`Skipped "${entry.source}": ${entry.reason ?? check?.reason ?? 'reference changed'}.`);
                continue;
            }
            const image = this.app.vault.getAbstractFileByPath(entry.source);
            if (!(image instanceof TFile)) continue;
            let renamed = false;
            let writeAttempted = false;
            let original: ArrayBuffer | undefined;
            try {
                original = await this.app.vault.readBinary(image);
                const input = new File([original], image.name, { type: `image/${image.extension}` });
                const format = settings.ProcessCurrentNoteconvertTo.toLowerCase();
                const output = this.toOutputFormat(format);
                const skipEncoding = (settings.ProcessCurrentNoteskipImagesInTargetFormat &&
                    (format === 'disabled' || extensionMatchesFormat(image.extension, format))) ||
                    (format === 'disabled' && settings.ProcessCurrentNotequality === 1 &&
                        settings.ProcessCurrentNoteResizeModalresizeMode === 'None');
                let bytes: ArrayBuffer | null = null;
                let convertedFormat = false;
                if (!skipEncoding) {
                    const converted = await this.imageProcessor.processImage(input, output, settings.ProcessCurrentNotequality, 1,
                        settings.ProcessCurrentNoteResizeModalresizeMode as ResizeMode,
                        settings.ProcessCurrentNoteresizeModaldesiredWidth, settings.ProcessCurrentNoteresizeModaldesiredHeight,
                        settings.ProcessCurrentNoteresizeModaldesiredLength, settings.ProcessCurrentNoteEnlargeOrReduce as EnlargeReduce,
                        settings.allowLargerFiles, undefined, settings);
                    if (!reasonToKeepOriginal(original.byteLength, converted, output, policy)) {
                        const originalFormat = image.extension.toLowerCase() === 'jpg' || image.extension.toLowerCase() === 'jpeg'
                            ? 'JPEG' : image.extension.toUpperCase();
                        if (output !== 'ORIGINAL' || isInOutputFormat(converted, originalFormat as BatchOutputFormat)) {
                            bytes = converted;
                            convertedFormat = output !== 'ORIGINAL' && !extensionMatchesFormat(image.extension, format);
                        }
                    }
                }
                const target = convertedFormat ? entry.convertedTarget : entry.originalTarget;
                if (!target) throw new Error('Missing preview target.');
                if (!await this.folderAndFilenameManagement.existingImageDestinationIsAvailable(entry.source, target)) {
                    throw new Error(`Destination already exists: ${target}`);
                }
                if (entry.source !== target) {
                    const slash = target.lastIndexOf('/');
                    if (slash > 0) await this.folderAndFilenameManagement.ensureFolderExists(target.substring(0, slash));
                    if (!await this.folderAndFilenameManagement.existingImageDestinationIsAvailable(entry.source, target)) {
                        throw new Error(`Destination already exists: ${target}`);
                    }
                    await this.app.fileManager.renameFile(image, target);
                    renamed = true;
                }
                if (bytes) {
                    writeAttempted = true;
                    await this.app.vault.modifyBinary(image, bytes);
                }
            } catch (error) {
                if (writeAttempted && original) {
                    try { await this.app.vault.modifyBinary(image, original); }
                    catch (restoreError) { new Notice(`Could not restore image data at "${image.path}": ${this.getErrorMessage(restoreError)}`); }
                }
                if (renamed) {
                    try { await this.app.fileManager.renameFile(image, entry.source); }
                    catch (rollbackError) { new Notice(`Could not restore "${entry.source}": ${this.getErrorMessage(rollbackError)}`); }
                }
                new Notice(`Skipped "${entry.source}": ${this.getErrorMessage(error)}`);
            }
        }
    }

    private async getImageFilesFromCanvas(canvasFile: TFile): Promise<TFile[]> {
        const canvasContent = await this.app.vault.read(canvasFile);
        const canvasData = JSON.parse(canvasContent) as CanvasData;
        const linkedFiles: TFile[] = [];

        const getImagesFromNodes = (nodes: CanvasNode[]): void => {
            for (const node of nodes) {
                if (node.type === 'file' && node.file) {
                    const file = this.app.vault.getAbstractFileByPath(node.file);
                    if (file instanceof TFile && this.plugin.supportedImageFormats.isSupported(undefined, file.name)) {
                        linkedFiles.push(file);
                    }
                }
                if (node.children && Array.isArray(node.children)) {
                    getImagesFromNodes(node.children);
                }
            }
        };

        if (canvasData.nodes && Array.isArray(canvasData.nodes)) {
            getImagesFromNodes(canvasData.nodes);
        }

        return linkedFiles;
    }

    private getLinkedImageFiles(noteFile: TFile): TFile[] {
        const { resolvedLinks } = this.app.metadataCache;
        const linksInCurrentNote = resolvedLinks[noteFile.path] ?? {};

        return Object.keys(linksInCurrentNote)
            .map(link => this.app.vault.getAbstractFileByPath(link))
            .filter((file): file is TFile => file instanceof TFile && this.plugin.supportedImageFormats.isSupported(undefined, file.name));
    }


    async processImagesInFolder(folderPath: string, recursive: boolean): Promise<void> {
        // ... (logic from old processFolderImages, updated to use imageProcessor.processImage)
        try {
            const folder = this.app.vault.getAbstractFileByPath(folderPath);
            if (!(folder instanceof TFolder)) {
                new Notice('Error: invalid folder path.');
                return;
            }

            // Get settings from the modal
            const {
                ProcessCurrentNoteconvertTo: convertTo,
                ProcessCurrentNotequality: quality,
                ProcessCurrentNoteResizeModalresizeMode: resizeMode,
                ProcessCurrentNoteresizeModaldesiredWidth: desiredWidth,
                ProcessCurrentNoteresizeModaldesiredHeight: desiredHeight,
                ProcessCurrentNoteresizeModaldesiredLength: desiredLength,
                ProcessCurrentNoteEnlargeOrReduce: enlargeOrReduce,
                allowLargerFiles,
                ProcessCurrentNoteSkipFormats: processCurrentNoteSkipFormats,
                ProcessCurrentNoteskipImagesInTargetFormat: skipTargetFormat,
            } = this.plugin.settings;

            const isKeepOriginalFormat = convertTo === 'disabled';
            const targetFormat = convertTo;
            const outputFormat = this.toOutputFormat(convertTo);
            const colorDepth = 1; // Assuming full color depth for now, adjust if needed

            const skipFormats = processCurrentNoteSkipFormats
                .toLowerCase()
                .split(',')
                .map(format => format.trim())
                .filter(format => format.length > 0);

            const images = this.getImageFiles(folder, recursive);
            if (images.length === 0) {
                new Notice('No images found in the folder.');
                return;
            }

            // Filter files that actually need processing (respect skip formats and skip target)
            const filesToProcess = images.filter(file =>
                this.shouldProcessImage(file, isKeepOriginalFormat, targetFormat, skipFormats, skipTargetFormat)
            );

            if (filesToProcess.length === 0) {
                new Notice('No images found that need processing.');
                return;
            }

            let imageCount = 0;
            const revertPolicy = this.getRevertPolicy("noteOrFolder");
            const keptOriginals: KeptOriginals = { notConverted: 0, smallSaving: 0 };
            const statusBarItemEl = this.plugin.addStatusBarItem();
            const startTime = Date.now();
            const totalImages = filesToProcess.length;

            for (const image of filesToProcess) {
                imageCount++;

                const oldPath = image.path;
                // The name changes only with the format: ORIGINAL, or .jpeg saved as JPEG, keeps it
                const newFileName = processedImageName(image.name, image.extension, outputFormat);
                const newFilePath = newFileName === image.name ? image.path : image.path.replace(image.name, newFileName);

                let didRename = false;
                let didWrite = false;

                try {
                    const imageData = await this.app.vault.readBinary(image);
                    const imageBlob = new Blob([imageData], { type: `image/${image.extension}` });

                    const processedImageData = await this.imageProcessor.processImage(
                        imageBlob,
                        outputFormat,
                        quality,
                        colorDepth,
                        resizeMode as ResizeMode,
                        desiredWidth,
                        desiredHeight,
                        desiredLength,
                        enlargeOrReduce as EnlargeReduce,
                        allowLargerFiles,
                        undefined,
                        this.plugin.settings
                    );

                    // Leave the file as it is when it was not converted, or when the
                    // conversion saves too little.
                    const keepReason = reasonToKeepOriginal(imageData.byteLength, processedImageData, outputFormat, revertPolicy);
                    if (keepReason) {
                        keptOriginals[keepReason]++;
                        continue;
                    }

                    if (oldPath !== newFilePath) {
                        await this.app.fileManager.renameFile(image, newFilePath);
                        didRename = true;
                    }

                    const targetPath = didRename ? newFilePath : oldPath;
                    const targetFile = this.getFileOrThrow(targetPath);

                    await this.app.vault.modifyBinary(targetFile, processedImageData);
                    didWrite = true;

                    // No need to update links in notes when processing a whole folder (DIRECT mode)
                } catch (error) {
                    console.error('Error processing image in folder:', error);

                    if (didRename && !didWrite) {
                        try {
                            await this.app.fileManager.renameFile(image, oldPath);
                        } catch (revertError) {
                            console.error('Failed to revert rename after error:', revertError);
                        }
                    }

                    new Notice(`Error processing image "${image.name}": ${this.getErrorMessage(error)}`);
                } finally {
                    const elapsedTime = ((Date.now() - startTime) / 1000).toFixed(2);
                    statusBarItemEl.setText(
                        `Processing image ${imageCount} of ${totalImages}, elapsed time: ${elapsedTime} seconds`
                    );
                }
            }

            const totalTime = ((Date.now() - startTime) / 1000).toFixed(2);
            statusBarItemEl.setText(`Finished processing ${imageCount} images, total time: ${totalTime} seconds`);
            this.notifyKeptOriginals(keptOriginals, targetFormat, revertPolicy.minSavingsKB);
            window.setTimeout(() => {
                statusBarItemEl.remove();
            }, 5000);

        } catch (error) {
            console.error('Error processing images in folder:', error);
            new Notice(`Error processing images: ${this.getErrorMessage(error)}`);
        }
    }

    async processLinkedImagesInFolder(folderPath: string, recursive: boolean): Promise<void> {
        try {
            const folder = this.app.vault.getAbstractFileByPath(folderPath);
            if (!(folder instanceof TFolder)) {
                new Notice('Error: invalid folder path.');
                return;
            }

            const {
                ProcessCurrentNoteconvertTo: convertTo,
                ProcessCurrentNotequality: quality,
                ProcessCurrentNoteResizeModalresizeMode: resizeMode,
                ProcessCurrentNoteresizeModaldesiredWidth: desiredWidth,
                ProcessCurrentNoteresizeModaldesiredHeight: desiredHeight,
                ProcessCurrentNoteresizeModaldesiredLength: desiredLength,
                ProcessCurrentNoteEnlargeOrReduce: enlargeOrReduce,
                allowLargerFiles,
                ProcessCurrentNoteSkipFormats: processCurrentNoteSkipFormats,
                ProcessCurrentNoteskipImagesInTargetFormat: skipTargetFormat,
            } = this.plugin.settings;

            const isKeepOriginalFormat = convertTo === 'disabled';
            const targetFormat = convertTo;
            const outputFormat = this.toOutputFormat(convertTo);
            const colorDepth = 1;

            const skipFormats = processCurrentNoteSkipFormats
                .toLowerCase()
                .split(',')
                .map((format) => format.trim())
                .filter((format) => format.length > 0);

            // Collect notes (md and canvas) within the folder
            const allFiles = this.app.vault.getFiles();
            const folderPathNorm = folder.path.replace(/\\/g, '/').replace(/\/$/, '');
            const prefix = folderPathNorm === '' || folderPathNorm === '/' ? '' : `${folderPathNorm}/`;

            const isImmediateChild = (filePath: string) => {
                if (!prefix) {
                    return filePath.indexOf('/') === -1;
                }
                if (!filePath.startsWith(prefix)) return false;
                const remainder = filePath.slice(prefix.length);
                return remainder.indexOf('/') === -1;
            };

            const inScope = (filePath: string) => {
                const normalized = filePath.replace(/\\/g, '/');
                return recursive ? (prefix === '' ? true : normalized.startsWith(prefix)) : isImmediateChild(normalized);
            };

            const noteFiles = allFiles.filter((file) => (file.extension === 'md' || file.extension === 'canvas') && inScope(file.path));

            // Build image set and reverse index of references
            const imageMap = new Map<string, TFile>();
            const refsMd = new Map<string, Set<TFile>>();
            const refsCanvas = new Map<string, Set<TFile>>();

            for (const note of noteFiles) {
                let linked: TFile[] = [];
                if (note.extension === 'canvas') {
                    linked = await this.getImageFilesFromCanvas(note);
                    for (const img of linked) {
                        imageMap.set(img.path, img);
                        if (!refsCanvas.has(img.path)) refsCanvas.set(img.path, new Set());
                        refsCanvas.get(img.path)!.add(note);
                    }
                } else {
                    linked = this.getLinkedImageFiles(note);
                    for (const img of linked) {
                        imageMap.set(img.path, img);
                        if (!refsMd.has(img.path)) refsMd.set(img.path, new Set());
                        refsMd.get(img.path)!.add(note);
                    }
                }
            }

            const linkedImages = Array.from(imageMap.values());

            if (linkedImages.length === 0) {
                new Notice('No images found in the folder.');
                return;
            }

            const filesToProcess = linkedImages.filter((file) =>
                this.shouldProcessImage(file, isKeepOriginalFormat, targetFormat, skipFormats, skipTargetFormat)
            );

            if (filesToProcess.length === 0) {
                new Notice('No images found that need processing.');
                return;
            }

            let imageCount = 0;
            const revertPolicy = this.getRevertPolicy("noteOrFolder");
            const keptOriginals: KeptOriginals = { notConverted: 0, smallSaving: 0 };
            const statusBarItemEl = this.plugin.addStatusBarItem();
            const startTime = Date.now();
            const totalImages = filesToProcess.length;

            for (const image of filesToProcess) {
                imageCount++;

                const oldPath = image.path;
                // The name changes only with the format: ORIGINAL, or .jpeg saved as JPEG, keeps it
                const targetName = processedImageName(image.name, image.extension, outputFormat);
                let targetPath = targetName === image.name ? image.path : image.path.replace(image.name, targetName);

                let didRename = false;
                let didWrite = false;

                try {
                    const imageData = await this.app.vault.readBinary(image);
                    const imageBlob = new Blob([imageData], { type: `image/${image.extension}` });

                    const processedImageData = await this.imageProcessor.processImage(
                        imageBlob,
                        outputFormat,
                        quality,
                        colorDepth,
                        resizeMode as ResizeMode,
                        desiredWidth,
                        desiredHeight,
                        desiredLength,
                        enlargeOrReduce as EnlargeReduce,
                        allowLargerFiles,
                        undefined,
                        this.plugin.settings
                    );

                    // Leave the file as it is when it was not converted, or when the
                    // conversion saves too little. Its name and its links stay valid.
                    const keepReason = reasonToKeepOriginal(imageData.byteLength, processedImageData, outputFormat, revertPolicy);
                    if (keepReason) {
                        keptOriginals[keepReason]++;
                        continue;
                    }

                    // Resolve conflicts similar to vault-wide behavior
                    if (image.path !== targetPath && this.app.vault.getAbstractFileByPath(targetPath)) {
                        targetPath = await this.folderAndFilenameManagement.handleNameConflicts(image.parent?.path || '', targetName);
                    }

                    if (oldPath !== targetPath) {
                        await this.app.fileManager.renameFile(image, targetPath);
                        didRename = true;
                    }

                    const fileAfterRenamePath = didRename ? targetPath : oldPath;
                    const targetFile = this.getFileOrThrow(fileAfterRenamePath);

                    await this.app.vault.modifyBinary(targetFile, processedImageData);
                    didWrite = true;

                    // Update links only in notes within this folder that referenced this image
                    if (didRename) {
                        const mdNotes = refsMd.get(oldPath);
                        if (mdNotes) {
                            for (const note of mdNotes) {
                                try {
                                    await this.updateLinksInNote(note, oldPath, targetPath);
                                } catch (linkErr) {
                                    console.error('Error updating note links:', linkErr);
                                }
                            }
                        }
                        const canvasNotes = refsCanvas.get(oldPath);
                        if (canvasNotes) {
                            for (const canvas of canvasNotes) {
                                try {
                                    await this.updateCanvasFileLinks(canvas, oldPath, targetPath);
                                } catch (linkErr) {
                                    console.error('Error updating canvas links:', linkErr);
                                }
                            }
                        }
                    }
                } catch (error) {
                    console.error('Error processing linked image in folder:', error);

                    if (didRename && !didWrite) {
                        try {
                            await this.app.fileManager.renameFile(image, oldPath);
                        } catch (revertError) {
                            console.error('Failed to revert rename after error:', revertError);
                        }
                    }

                    new Notice(`Error processing image "${image.name}": ${this.getErrorMessage(error)}`);
                } finally {
                    const elapsedTime = ((Date.now() - startTime) / 1000).toFixed(2);
                    statusBarItemEl.setText(`Processing image ${imageCount} of ${totalImages}, elapsed time: ${elapsedTime} seconds`);
                }
            }

            const totalTime = ((Date.now() - startTime) / 1000).toFixed(2);
            statusBarItemEl.setText(`Finished processing ${imageCount} images, total time: ${totalTime} seconds`);
            this.notifyKeptOriginals(keptOriginals, targetFormat, revertPolicy.minSavingsKB);
            window.setTimeout(() => { statusBarItemEl.remove(); }, 5000);
        } catch (error) {
            console.error('Error processing linked images in folder:', error);
            new Notice(`Error processing images: ${this.getErrorMessage(error)}`);
        }
    }

    // Add helper methods like getImageFiles, shouldProcessImage, etc. (update accordingly)
    private getImageFiles(folder: TFolder, recursive: boolean): TFile[] {
        // Derive images by path prefix rather than relying on TFolder.children,
        // so tests using thin fakes don't need to wire children relationships.
        const allFiles = this.app.vault.getFiles();
        const folderPath = folder.path.replace(/\\/g, '/').replace(/\/$/, '');
        const prefix = folderPath === '' || folderPath === '/' ? '' : `${folderPath}/`;

        const isImmediateChild = (filePath: string) => {
            if (!prefix) {
                // Root folder: immediate children have no '/'
                return filePath.indexOf('/') === -1;
            }
            if (!filePath.startsWith(prefix)) return false;
            const remainder = filePath.slice(prefix.length);
            return remainder.indexOf('/') === -1;
        };

        return allFiles.filter((file) => {
            if (!this.plugin.supportedImageFormats.isSupported(undefined, file.name)) return false;
            const normalized = file.path.replace(/\\/g, '/');
            if (recursive) {
                return prefix === '' ? true : normalized.startsWith(prefix);
            }
            return isImmediateChild(normalized);
        });
    }



    async processAllVaultImages(): Promise<void> {
        try {
            const {
                ProcessAllVaultconvertTo: convertTo,
                ProcessAllVaultquality: quality,
                ProcessAllVaultResizeModalresizeMode: resizeMode,
                ProcessAllVaultResizeModaldesiredWidth: desiredWidth,
                ProcessAllVaultResizeModaldesiredHeight: desiredHeight,
                ProcessAllVaultResizeModaldesiredLength: desiredLength,
                ProcessAllVaultEnlargeOrReduce: enlargeOrReduce,
                allowLargerFiles,
                ProcessAllVaultSkipFormats: skipFormatsSetting,
                ProcessAllVaultskipImagesInTargetFormat: skipTargetFormat,
            } = this.plugin.settings;

            const isKeepOriginalFormat = convertTo === 'disabled';
            const noCompression = quality === 1;
            const noResize = resizeMode === 'None';
            const targetFormat = convertTo;

            const outputFormat = this.toOutputFormat(convertTo);
            const colorDepth = 1;

            const skipFormats = skipFormatsSetting
                .toLowerCase()
                .split(",")
                .map((format) => format.trim())
                .filter((format) => format.length > 0);

            const imageFiles = await this.getAllImageFiles();

            // If no images found at all
            if (imageFiles.length === 0) {
                new Notice('No images found in the vault.');
                return;
            }

            // Check if all images are either in target format or in skip list
            const allImagesSkippable = imageFiles.every(file =>
                (isKeepOriginalFormat || extensionMatchesFormat(file.extension, targetFormat)) ||
                skipFormats.includes(file.extension.toLowerCase())
            );

            // Early return with appropriate message if no processing is needed
            if (allImagesSkippable && noCompression && noResize) {
                if (isKeepOriginalFormat) {
                    new Notice('No processing needed: all vault images are either in skip list or kept in original format with no compression or resizing.');
                } else {
                    new Notice(`No processing needed: all vault images are either in skip list or already in ${targetFormat.toUpperCase()} format with no compression or resizing.`);
                }
                return;
            }

            // Filter files that actually need processing
            const filesToProcess = imageFiles.filter(file =>
                this.shouldProcessImage(file, isKeepOriginalFormat, targetFormat, skipFormats, skipTargetFormat)
            );

            if (filesToProcess.length === 0) {
                if (skipTargetFormat) {
                    new Notice(`No processing needed: All vault images are either in ${isKeepOriginalFormat ? 'their original' : targetFormat.toUpperCase()} format or in skip list.`);
                } else {
                    new Notice('No images found that need processing.');
                }
                return;
            }

            let imageCount = 0;
            const revertPolicy = this.getRevertPolicy("vault");
            const keptOriginals: KeptOriginals = { notConverted: 0, smallSaving: 0 };
            const statusBarItemEl = this.plugin.addStatusBarItem();
            const startTime = Date.now();
            const totalImages = filesToProcess.length;

            for (const image of filesToProcess) {
                imageCount++;

                const oldPath = image.path;

                let didRename = false;
                let didWrite = false;

                try {
                    const imageData = await this.app.vault.readBinary(image);
                    const imageBlob = new Blob([imageData], {
                        type: `image/${image.extension}`,
                    });

                    const processedImageData = await this.imageProcessor.processImage(
                        imageBlob,
                        outputFormat,
                        quality,
                        colorDepth,
                        resizeMode as ResizeMode,
                        desiredWidth,
                        desiredHeight,
                        desiredLength,
                        enlargeOrReduce as EnlargeReduce,
                        allowLargerFiles,
                        undefined,
                        this.plugin.settings
                    );

                    // Leave the file as it is when it was not converted, or when the
                    // conversion saves too little. Its name and its links stay valid.
                    const keepReason = reasonToKeepOriginal(imageData.byteLength, processedImageData, outputFormat, revertPolicy);
                    if (keepReason) {
                        keptOriginals[keepReason]++;
                        continue;
                    }

                    // Construct the new file path based on conversion settings
                    // The name changes only with the format: ORIGINAL, or .jpeg saved as JPEG, keeps it
                    const newFileName = processedImageName(image.name, image.extension, outputFormat);
                    let newFilePath = newFileName === image.name ? image.path : image.path.replace(image.name, newFileName);

                    // Check for conflicts and generate unique name if necessary using FolderAndFilenameManagement
                    if (
                        image.path !== newFilePath &&
                        this.app.vault.getAbstractFileByPath(newFilePath)
                    ) {
                        newFilePath = await this.folderAndFilenameManagement.handleNameConflicts(
                            image.parent?.path || "",
                            newFileName
                        );
                    }

                    if (oldPath !== newFilePath) {
                        await this.app.fileManager.renameFile(image, newFilePath);
                        didRename = true;
                    }

                    const fileAfterRenamePath = didRename ? newFilePath : oldPath;
                    const targetFile = this.getFileOrThrow(fileAfterRenamePath);

                    await this.app.vault.modifyBinary(targetFile, processedImageData);
                    didWrite = true;

                    // Update links in all notes to point to the renamed file (best-effort)
                    if (didRename) {
                        try {
                            await this.updateLinksInAllNotes(oldPath, newFilePath);
                        } catch (linkErr) {
                            console.error('Error updating links in all notes:', linkErr);
                            new Notice(`Failed to update links for "${image.name}". Check console for details.`);
                        }
                    }
                } catch (error) {
                    console.error('Error processing image in vault:', error);

                    if (didRename && !didWrite) {
                        try {
                            await this.app.fileManager.renameFile(image, oldPath);
                        } catch (revertError) {
                            console.error('Failed to revert rename after error:', revertError);
                        }
                    }

                    new Notice(`Error processing image "${image.name}": ${this.getErrorMessage(error)}`);
                } finally {
                    const elapsedTime = ((Date.now() - startTime) / 1000).toFixed(2);
                    statusBarItemEl.setText(
                        `Processing image ${imageCount} of ${totalImages}, elapsed time: ${elapsedTime} seconds`
                    );
                }
            }

            const totalTime = ((Date.now() - startTime) / 1000).toFixed(2);
            statusBarItemEl.setText(
                `Finished processing ${imageCount} images, total time: ${totalTime} seconds`
            );
            this.notifyKeptOriginals(keptOriginals, targetFormat, revertPolicy.minSavingsKB);
            window.setTimeout(() => {
                statusBarItemEl.remove();
            }, 5000);
        } catch (error) {
            console.error("Error processing images:", error);
            new Notice(`Error processing images: ${this.getErrorMessage(error)}`);
        }
    }

    // Add helper methods like getAllImageFiles, shouldProcessImage, etc. (update accordingly)
    async getAllImageFiles(): Promise<TFile[]> {
        const allFiles = this.app.vault.getFiles();
        const imageFiles = allFiles.filter(file =>
            this.plugin.supportedImageFormats.isSupported(undefined, file.name)
        );

        // Get images from canvas files
        const canvasFiles = allFiles.filter(file =>
            file instanceof TFile &&
            file.extension === 'canvas'
        );

        // Process canvas files and collect image paths
        for (const canvasFile of canvasFiles) {
            const canvasImages = await this.getImagesFromCanvas(canvasFile);
            for (const imagePath of canvasImages) {
                const imageFile = this.app.vault.getAbstractFileByPath(imagePath);
                if (imageFile instanceof TFile && this.plugin.supportedImageFormats.isSupported(undefined, imageFile.name)) {
                    if (!imageFiles.find(existing => existing.path === imageFile.path)) {
                        imageFiles.push(imageFile);
                    }
                }
            }
        }

        return imageFiles;
    }

    async getImagesFromCanvas(file: TFile): Promise<string[]> {
        const images: string[] = [];
        const content = await this.app.vault.read(file);
        const canvasData = JSON.parse(content) as CanvasData;

        if (canvasData.nodes && Array.isArray(canvasData.nodes)) {
            for (const node of canvasData.nodes) {
                if (node.type === "file" && node.file) {
                    images.push(node.file);
                }
            }
        }

        return images;
    }

    shouldProcessImage(image: TFile, isKeepOriginalFormat: boolean, targetFormat: string, skipFormats: string[], skipImagesInTargetFormat: boolean): boolean {
        const effectiveTargetFormat = isKeepOriginalFormat
            ? image.extension
            : targetFormat;

        // Skip files with extensions in the skip list
        if (skipFormats.includes(image.extension.toLowerCase())) {
        console.debug(`Skipping ${image.name}: Format ${image.extension} is in skip list`);
            return false;
        }

        // Skip images already in target format (or original format if disabled): .jpeg is JPG
        if (skipImagesInTargetFormat &&
            extensionMatchesFormat(image.extension, effectiveTargetFormat)) {
        console.debug(`Skipping ${image.name}: Already in ${effectiveTargetFormat} format`);
            return false;
        }

        return true;
    }

    async updateLinksInAllNotes(
        oldPath: string,
        newPath: string
    ): Promise<void> {
        const allMarkdownFiles = this.app.vault.getMarkdownFiles();
        for (const note of allMarkdownFiles) {
            await this.updateLinksInNote(note, oldPath, newPath);
        }

        // Update links in canvas files as well
        const canvasFiles = this.app.vault
            .getFiles()
            .filter((file) => file.extension === "canvas");
        for (const canvasFile of canvasFiles) {
            await this.updateCanvasFileLinks(canvasFile, oldPath, newPath);
        }
    }

    async updateLinksInNote(
        noteFile: TFile,
        oldPath: string,
        newPath: string
    ): Promise<void> {
        const oldLinkText = this.escapeRegexCharacters(oldPath);
        const content = await this.app.vault.read(noteFile);
        // Use direct replacement string to avoid escaping characters in the new path
        const newContent = content.replace(new RegExp(oldLinkText, "g"), newPath);

        if (content !== newContent) {
            await this.app.vault.modify(noteFile, newContent);
            console.debug(`Links updated in ${noteFile.path}`);
        }
    }

    private escapeRegexCharacters(text: string): string {
        return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }

    async updateCanvasFileLinks(
        canvasFile: TFile,
        oldPath: string,
        newPath: string
    ) {
            try {
                const content = await this.app.vault.read(canvasFile);
                const canvasData = JSON.parse(content) as CanvasData;
    
                /**
                 * Recursively updates file paths in canvas nodes.
                 * @mutates nodes - Modifies node.file properties in place.
                 */
                const updateNodePaths = (nodes: CanvasNode[]): void => {
                    for (const node of nodes) {
                        if (node.type === 'file' && node.file === oldPath) {
                            node.file = newPath;
                        }
                        if (node.children && Array.isArray(node.children)) {
                            updateNodePaths(node.children);
                        }
                    }
                };
    
                if (canvasData.nodes && Array.isArray(canvasData.nodes)) {
                    updateNodePaths(canvasData.nodes);
                    await this.app.vault.modify(canvasFile, JSON.stringify(canvasData, null, 2));
                }
            } catch (error) {
                console.error('Error updating canvas file links:', error);
            }
        }

    // private async updateMarkdownLinks(noteFile: TFile, oldPath: string, newPath: string): Promise<void> {
    //     const oldLinkText = this.escapeRegexCharacters(oldPath);
    //     const newLinkText = this.escapeRegexCharacters(newPath);

    //     const content = await this.app.vault.read(noteFile);
    //     const newContent = content.replace(new RegExp(oldLinkText, 'g'), newLinkText);

    //     if (content !== newContent) {
    //         await this.app.vault.modify(noteFile, newContent);
    //         console.log(`Links updated in ${noteFile.path}`);
    //     }
    // }

    // private async updateCanvasLinks(canvasFile: TFile, oldPath: string, newPath: string): Promise<void> {
    //     try {
    //         const content = await this.app.vault.read(canvasFile);
    //         const canvasData = JSON.parse(content);

    //         let changesMade = false;
    //         for (const node of canvasData.nodes) {
    //             if (node.type === 'file' && node.file === oldPath) {
    //                 node.file = newPath;
    //                 changesMade = true;
    //             }
    //         }

    //         if (changesMade) {
    //             await this.app.vault.modify(canvasFile, JSON.stringify(canvasData, null, 2));
    //             console.log(`Links updated in canvas file ${canvasFile.path}`);
    //         }
    //     } catch (error) {
    //         console.error('Error updating canvas file links:', error);
    //     }
    // }
}
