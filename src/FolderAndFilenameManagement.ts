// FolderAndFilenameManagement.ts
import { TFile, TFolder, App, normalizePath, Notice, FileSystemAdapter, Platform } from "obsidian";
// Required for path manipulation; Obsidian runs on Electron with Node.js support
import { joinVaultPath, vaultBasename, vaultDirname } from "./utils/vaultPath";
import {
    ImageConverterSettings,
    FolderPreset,
    FilenamePreset,
    ConversionPreset,
} from "./settings/types";
import { VariableProcessor, VariableContext, COUNTER_PATTERN } from "./VariableProcessor";
import { SupportedImageFormats } from "./SupportedImageFormats";
import { getVaultConfigString } from "./utils/vaultConfig";
import { extensionForFormat } from "./utils/imageExtension";

const WINDOWS_MAX_PATH = 260;

/** A piece of a folder path or file name, as a preset's card shows it. */
export interface PreviewPart {
    text: string;
    /** What the piece came from, such as `{notename}`, when it changes from image to image or note to note. */
    source?: string;
}

/** The folder a folder preset saves to, in pieces (none for the vault root), or why it has none. */
export type FolderPresetPreview = { parts: PreviewPart[] } | { error: string };

/**
 * The name a filename preset gives an image, in pieces, and the extension the conversion preset
 * gives it, or why it has none. `keptOriginal` says the image matched the preset's skip patterns.
 */
export type FilenamePresetPreview =
    | { parts: PreviewPart[]; extension: string; keptOriginal?: boolean }
    | { error: string };

const NOTE_FOLDER_SOURCE = "the note's folder";

/** Where a folder template starts: the vault root (a custom folder) or the note's folder (a subfolder). */
export type FolderTemplateBase = "vault" | "note";

/**
 * Why a "." or ".." folder in a folder template is refused: saving cleans them out of the path
 * instead of following them, so "../images" would save to "images" in the vault root.
 */
function dotFolderErrors(template: string, base: FolderTemplateBase): string[] {
    const dots = new Set(splitTemplatePath(template)
        .map(segment => segment.trim())
        .filter(segment => segment === "." || segment === ".."));
    return [...dots].map(dot => {
        if (base === "note") {
            return dot === ".."
                ? `Cannot use ".." in a subfolder template. For a folder above the note, use a custom folder with {directory:N}.`
                : `Cannot use "." in a subfolder template - it starts at the note's folder already.`;
        }
        return dot === ".."
            ? `Cannot use ".." in a folder template - it starts at the vault root. For a folder above the note, use {directory:N}.`
            : `Cannot use "." in a folder template - it starts at the vault root. For the note's folder, use {directory}.`;
    });
}

/** Whether a template has `{counter:N}`. */
export function hasCounter(template: string): boolean {
    // search() ignores the pattern's lastIndex, which test() and exec() would carry over
    return template.search(COUNTER_PATTERN) !== -1;
}

/**
 * Why `{counter:N}` is refused in a folder template: it numbers the images that have one name in
 * one folder, and a folder template is worked out before there is a folder to count in.
 */
function counterFolderErrors(template: string): string[] {
    const tokens = new Set([...template.matchAll(COUNTER_PATTERN)].map(([token]) => token));
    return [...tokens].map(token => `Cannot use ${token} in a folder template - it numbers the images in a folder. Use it in the filename template.`);
}

/** A folder template's errors: those of its variables, any "." or ".." folder in it, and any {counter:N}. */
export function validateFolderTemplate(
    variableProcessor: VariableProcessor,
    template: string,
    context: VariableContext,
    base: FolderTemplateBase
): { valid: boolean; errors: string[] } {
    const errors = [
        ...variableProcessor.validateTemplate(template, context).errors,
        ...dotFolderErrors(template, base),
        ...counterFolderErrors(template),
    ];
    return { valid: errors.length === 0, errors };
}

/** Splits a folder template at its slashes, except those inside a variable such as `{date:YYYY/MM}`. */
function splitTemplatePath(template: string): string[] {
    const segments: string[] = [];
    let depth = 0;
    let current = "";
    for (const char of template) {
        if (char === "{") depth++;
        else if (char === "}" && depth > 0) depth--;
        if (char === "/" && depth === 0) {
            segments.push(current);
            current = "";
        } else {
            current += char;
        }
    }
    segments.push(current);
    return segments.filter(segment => segment.trim() !== "");
}

/** A folder path as one plain piece, or no pieces for the vault root. */
function plainParts(folder: string): PreviewPart[] {
    const normalized = normalizePath(folder);
    return normalized === "" || normalized === "/" ? [] : [{ text: normalized }];
}

/** A file's path without its extension, in lower case, to compare names whatever their format. */
function nameKey(file: TFile): string {
    const path = file.extension ? file.path.slice(0, -(file.extension.length + 1)) : file.path;
    return path.toLowerCase();
}

export class FolderAndFilenameManagement {
    /**
     * The names `{counter:N}` gave images that are still being saved, as {@link nameKey} writes
     * them. Images dropped or pasted together are saved at the same time, and each must take a
     * number of its own before any of them is in the vault.
     */
    private readonly pendingCounterNames = new Set<string>();

    constructor(
        private app: App,
        private settings: ImageConverterSettings,
        private supportedImageFormats: SupportedImageFormats,
        private variableProcessor: VariableProcessor
    ) { }

    /**
     * Validates templates to ensure variables won't resolve to empty strings that would cause issues
     * @param file The file being processed
     * @param activeFile The current active file
     * @param selectedFilenamePreset The filename preset to validate
     * @param selectedFolderPreset The folder preset to validate
     * @throws Error if validation fails with descriptive message
     */
    private validateTemplates(
        file: File,
        activeFile: TFile,
        selectedFilenamePreset: FilenamePreset,
        selectedFolderPreset: FolderPreset
    ): void {
        const context = { file, activeFile };
        
        // Validate folder template if it's a custom template
        if (selectedFolderPreset?.type === "CUSTOM" && selectedFolderPreset.customTemplate) {
            const folderValidation = this.validateFolderTemplate(selectedFolderPreset.customTemplate, context, "vault");
            if (!folderValidation.valid) {
                new Notice(`Folder template validation failed: ${folderValidation.errors.join(', ')}`);
                throw new Error(`Folder template validation failed: ${folderValidation.errors.join(', ')}`);
            }
        }

        // Validate subfolder template if using SUBFOLDER type
        if (selectedFolderPreset?.type === "SUBFOLDER" && this.settings.subfolderTemplate) {
            const subfolderValidation = this.validateFolderTemplate(this.settings.subfolderTemplate, context, "note");
            if (!subfolderValidation.valid) {
                new Notice(`Subfolder template validation failed: ${subfolderValidation.errors.join(', ')}`);
                throw new Error(`Subfolder template validation failed: ${subfolderValidation.errors.join(', ')}`);
            }
        }

        // Validate filename template if it's a custom template
        if (selectedFilenamePreset?.customTemplate) {
            const filenameValidation = this.variableProcessor.validateTemplate(selectedFilenamePreset.customTemplate, context);
            if (!filenameValidation.valid) {
                new Notice(`Filename template validation failed: ${filenameValidation.errors.join(', ')}`);
                throw new Error(`Filename template validation failed: ${filenameValidation.errors.join(', ')}`);
            }
        }
    }

    /** A folder template's errors: those of its variables, and any "." or ".." folder in it. */
    validateFolderTemplate(
        template: string,
        context: VariableContext,
        base: FolderTemplateBase
    ): { valid: boolean; errors: string[] } {
        return validateFolderTemplate(this.variableProcessor, template, context, base);
    }

    /**
     * Where a dropped or pasted image is saved, and under what name.
     *
     * @param convert - Whether the image is converted. When it is not, its name keeps its own
     * extension, whatever the conversion preset's format.
     */
    async determineDestination(
        file: File,
        activeFile: TFile,
        selectedConversionPreset: ConversionPreset,
        selectedFilenamePreset: FilenamePreset,
        selectedFolderPreset: FolderPreset,
        convert = true
    ): Promise<{ destinationPath: string; newFilename: string; counterName?: string }> {
        // Step 0: Validate templates before processing
        this.validateTemplates(file, activeFile, selectedFilenamePreset, selectedFolderPreset);

        // Step 1: Determine the target directory based on folder preset
        const destinationDir = await this.getDestinationDirectory(
            selectedFolderPreset,
            file,
            activeFile,
            selectedConversionPreset,
            convert
        );

        let newFilename: string;
        let shouldSkipRename = false;
        let counterName: string | undefined;

        // Step 2: Handle filename generation based on whether we should skip renaming
        if (selectedFilenamePreset && this.shouldSkipRename(file.name, selectedFilenamePreset)) {
            // Skip rename case - use the original name without extension
            newFilename = this.originalName(file);
            shouldSkipRename = true; // Set the flag

        } else {
            // Normal case - generate a new filename according to preset
            ({ name: newFilename, counterName } = await this.generateFilename(
                selectedFilenamePreset,
                file,
                activeFile,
                destinationDir
            ));
        }

        try {
            // Apply conflict resolution (only if NOT skipping rename)
            if (!shouldSkipRename) {
                newFilename = await this.handleNameConflicts(
                    destinationDir,
                    newFilename,
                    selectedFilenamePreset?.conflictResolution || "reuse"
                );
            }

            // Step 3: Add the appropriate file extension based on conversion settings
            newFilename = this.addCorrectExtension(newFilename, file, selectedConversionPreset, convert);
        } catch (error) {
            // The caller gets no name to free when this fails, so it is freed here
            if (counterName) this.releaseCounterName(counterName);
            throw error;
        }


        // Step 4: Return both the destination path and final filename, and the name {counter:N}
        // reserved, which the caller frees with releaseCounterName once the image is saved or has failed
        return {
            destinationPath: destinationDir,
            newFilename,
            ...(counterName ? { counterName } : {}),
        };
    }

    /** Frees a name {@link determineDestination} reserved for `{counter:N}`, once its image is saved or has failed. */
    releaseCounterName(name: string): void {
        this.pendingCounterNames.delete(name);
    }

    /**
     * Plan an existing image's location without import's reuse/overwrite policy.
     * Counter templates are refused: importing reserves a new number, but moving
     * an existing image must not acquire another number on each run.
     */
    async planExistingImageDestination(
        file: File,
        activeFile: TFile,
        filenamePreset: FilenamePreset,
        folderPreset: FolderPreset,
        extension: string
    ): Promise<string> {
        if (filenamePreset.customTemplate && hasCounter(filenamePreset.customTemplate)) {
            throw new Error("Counter templates cannot safely rename an existing image.");
        }
        const nameTemplate = filenamePreset.customTemplate ?? "";
        const otherNameVariables = nameTemplate.replace(/\{notename\}/gi, "");
        if (otherNameVariables.includes("{") && otherNameVariables !== "{imagename}") {
            throw new Error("This filename template cannot be safely repeated for an existing image.");
        }
        const folderTemplate = folderPreset.type === "CUSTOM" ? folderPreset.customTemplate
            : folderPreset.type === "SUBFOLDER" ? this.settings.subfolderTemplate : "";
        if ((folderTemplate ?? "").replace(/\{notename\}/gi, "").includes("{")) {
            throw new Error("This folder template cannot be safely repeated for an existing image.");
        }
        this.validateTemplates(file, activeFile, filenamePreset, folderPreset);
        const folderPreview = await this.previewDestinationDirectory(folderPreset, file, activeFile);
        if ("error" in folderPreview) throw new Error(folderPreview.error);
        const folder = folderPreview.parts.map(part => part.text).join("/");
        const name = this.shouldSkipRename(file.name, filenamePreset)
            ? this.originalName(file)
            : await this.generateNewFilename(filenamePreset, file, activeFile);
        if (!name || /[/\\:\0]/.test(name) || !/^[A-Za-z0-9]+$/.test(extension) ||
            /[:\0]/.test(folder) || folder.split("/").some(part => part === "." || part === "..")) {
            throw new Error("Invalid image destination.");
        }
        return this.combinePath(folder, `${name}.${extension}`);
    }

    /** Check again immediately before a move; import reuse is not safe here. */
    async existingImageDestinationIsAvailable(sourcePath: string, targetPath: string): Promise<boolean> {
        if (sourcePath === targetPath) return true;
        if (sourcePath.toLowerCase() === targetPath.toLowerCase()) return false;
        if (this.app.vault.getAllLoadedFiles().some(file => file.path.toLowerCase() === targetPath.toLowerCase())) return false;
        return !(await this.app.vault.adapter.exists(targetPath));
    }

    /**
     * The number `{counter:N}` gives an image that the filename template names in `folder`: one
     * more than the highest number a file there has in that place of the name. So each name counts
     * from 1, the count goes on after Obsidian restarts, and a deleted image's number is not given
     * again while higher ones are there. Names are compared without their extension, so an image
     * converted to another format goes on from the others, and names reserved for images still
     * being saved count as taken. Nothing changes: the settings call it to show the next name.
     * Undefined for a template without `{counter:N}`.
     */
    async nextCounter(template: string, context: VariableContext, folder: string): Promise<number | undefined> {
        if (!hasCounter(template)) return undefined;
        return (await this.counterName(template, context, folder)).counter;
    }

    /**
     * The number {@link nextCounter} gives in the folder a folder preset saves the image to, the
     * selected one by default, worked out as the preset's card does, without changing the vault.
     * For the settings and the drop dialog, which show the name before there is an image to save.
     */
    async previewCounter(template: string, context: VariableContext, folderPreset?: FolderPreset): Promise<number | undefined> {
        if (!hasCounter(template)) return undefined;
        const preset = folderPreset ?? this.settings.folderPresets.find(folder => folder.name === this.settings.selectedFolderPreset);
        if (!preset) return undefined;
        const preview = await this.previewDestinationDirectory(preset, context.file, context.activeFile);
        if ("error" in preview) return undefined;
        const folder = preview.parts.length ? preview.parts.map(part => part.text).join("/") : "/";
        return this.nextCounter(template, context, folder);
    }

    /**
     * A filename template with `{counter:N}`, worked out for `folder`: the number, the name it gives
     * (as {@link generateFilename} returns it, without extension) and that name's key. The other
     * variables are worked out once, so a {timestamp} or {randomHex} is the same for each number tried.
     * With `reserve`, the name is reserved in the same step as its number is chosen, with no await
     * between them, so an image saved at the same time cannot choose it too.
     */
    private async counterName(
        template: string,
        context: VariableContext,
        folder: string,
        reserve = false
    ): Promise<{ counter: number; name: string; key: string }> {
        const pieces = await this.variableProcessor.resolveTemplatePieces(template, context);
        const join = (counter: number) => pieces.map(piece => {
            const digits = piece.variable?.match(/^\{counter:(\d+)\}$/)?.[1];
            return digits === undefined ? piece.text : String(counter).padStart(digits.length, "0");
        }).join("");
        // As saving makes the name: cleaned up as a path, and an extension typed in the template
        // taken off. Whether that extension is taken off does not depend on the number.
        const first = this.cleanUpPath(join(1), "file");
        const extensionLength = first.length - (await this.validateAndRemoveExtension(first, context.file)).length;
        const nameAt = (counter: number) => {
            const name = this.cleanUpPath(join(counter), "file");
            return name.slice(0, name.length - extensionLength);
        };
        const keyAt = (counter: number) => normalizePath(this.combinePath(folder, nameAt(counter))).toLowerCase();

        // A name longer than 250 characters is cut (see sanitizeFilename), and the counter can be
        // cut off with it. Every number then gives the same name, so there is no number to look
        // for: the name is used as it is, as a template without {counter:N} would be.
        if (keyAt(1) === keyAt(2)) {
            const key = keyAt(1);
            if (reserve) this.pendingCounterNames.add(key);
            return { counter: 1, name: nameAt(1), key };
        }

        // The names already taken in the folder the name is in (a filename template can add folders)
        const firstPath = normalizePath(this.combinePath(folder, nameAt(1)));
        const slash = firstPath.lastIndexOf("/");
        const parent = this.app.vault.getAbstractFileByPath(slash === -1 ? "/" : firstPath.slice(0, slash));
        const taken = new Set(this.pendingCounterNames);
        if (parent instanceof TFolder) {
            for (const child of parent.children) {
                if (child instanceof TFile) taken.add(nameKey(child));
            }
        }

        // A number in a taken name is the counter's when the template gives that name for it
        let highest = 0;
        for (const key of taken) {
            const name = key.slice(key.lastIndexOf("/") + 1);
            for (const [digits] of name.matchAll(/\d+/g)) {
                const number = Number(digits);
                if (number > highest && Number.isSafeInteger(number) && keyAt(number) === key) highest = number;
            }
        }
        // The first number after the highest whose name is free. While each number gives a name
        // of its own, one of the next taken.size + 1 numbers is free. When the cut leaves only the
        // first digits of a longer number, as when 249 characters come before {counter:1},
        // numbers from 10 on give the names of 1 to 9 again: the search then stops at the last
        // of those tries, and saving handles the taken name as for any other template.
        let counter = highest + 1;
        const last = highest + taken.size + 1;
        while (counter < last && taken.has(keyAt(counter))) counter++;
        const key = keyAt(counter);
        if (reserve) this.pendingCounterNames.add(key);
        return { counter, name: nameAt(counter), key };
    }

    private async getDestinationDirectory(
        selectedFolderPreset: FolderPreset,
        file: File,
        activeFile: TFile,
        selectedConversionPreset?: ConversionPreset,
        convert = true
    ): Promise<string> {
        let destinationDir = "";

        switch (selectedFolderPreset?.type) {
            case "DEFAULT":
                destinationDir = await this.getObsidianAttachmentFolderPath(
                    file,
                    activeFile,
                    selectedConversionPreset,
                    convert
                );
                break;
            case "ROOT":
                destinationDir = this.app.vault.getRoot().path;
                break;
            case "CURRENT":
                destinationDir = activeFile.parent?.path || "";
                break;
            case "SUBFOLDER": {
                // Use the custom template if provided, otherwise use activeFile.basename
                const subfolderName = this.settings.subfolderTemplate
                    ? await this.processSubfolderVariables(
                        this.settings.subfolderTemplate,
                        file,
                        activeFile
                    )
                    : activeFile.basename;

                destinationDir = activeFile.parent
                    ? normalizePath(`${activeFile.parent.path}/${subfolderName}`)
                    : subfolderName;
                break;
            }
            case "CUSTOM":
                if (selectedFolderPreset.customTemplate) {
                    destinationDir = await this.processSubfolderVariables(
                        selectedFolderPreset.customTemplate,
                        file,
                        activeFile
                    );
                } else {
                    new Notice("Custom folder template is not defined.");
                    destinationDir = this.getDefaultAttachmentFolderPath(
                        activeFile
                    );
                }
                break;
            default:
                destinationDir = this.getDefaultAttachmentFolderPath(
                    activeFile
                );
        }
        return destinationDir;
    }

    /**
     * The folder a folder preset saves an image to, for the preset's card in the settings. It
     * follows {@link getDestinationDirectory}, in pieces that say which came from the note or a
     * variable, and changes nothing in the vault: for the Obsidian default it reads the attachment
     * folder setting, because `getAvailablePathForAttachment` creates the folder it returns.
     */
    async previewDestinationDirectory(
        preset: FolderPreset,
        file: File | TFile,
        activeFile: TFile
    ): Promise<FolderPresetPreview> {
        const noteFolder = this.noteFolderParts(activeFile);

        switch (preset.type) {
            case "DEFAULT": {
                const attachmentPath = getVaultConfigString(this.app, "attachmentFolderPath");
                if (attachmentPath.startsWith("./")) {
                    return { parts: [...noteFolder, ...plainParts(attachmentPath.substring(2))] };
                }
                return { parts: plainParts(attachmentPath) };
            }
            case "ROOT":
                return { parts: [] };
            case "CURRENT":
                return { parts: noteFolder };
            case "SUBFOLDER": {
                const template = this.settings.subfolderTemplate;
                if (!template) {
                    return { parts: [...noteFolder, { text: activeFile.basename, source: "{notename}" }] };
                }
                const subfolder = await this.previewTemplate(template, file, activeFile, "note");
                return "error" in subfolder ? subfolder : { parts: [...noteFolder, ...subfolder.parts] };
            }
            case "CUSTOM":
                if (!preset.customTemplate) return { error: "No folder template" };
                return this.previewTemplate(preset.customTemplate, file, activeFile, "vault");
            default:
                return { error: "Unknown location" };
        }
    }

    /** The folder the note is in, as one piece, or no pieces when the note is in the vault root. */
    private noteFolderParts(activeFile: TFile): PreviewPart[] {
        const folder = activeFile.parent?.path;
        return !folder || folder === "/" ? [] : [{ text: folder, source: NOTE_FOLDER_SOURCE }];
    }

    /** A folder template's folder, a piece for each segment between its slashes. */
    private async previewTemplate(
        template: string,
        file: File | TFile,
        activeFile: TFile,
        base: FolderTemplateBase
    ): Promise<FolderPresetPreview> {
        const validation = this.validateFolderTemplate(template, { file, activeFile }, base);
        if (!validation.valid) return { error: validation.errors.join(" ") };

        const parts: PreviewPart[] = [];
        for (const segment of splitTemplatePath(template)) {
            const text = await this.processSubfolderVariables(segment, file, activeFile);
            if (text === "" || text === "/") continue;
            parts.push(segment.includes("{") ? { text, source: segment } : { text });
        }

        // The pieces must add up to the folder that saving uses. Where they don't, such as a
        // variable that resolves differently on a second call, the card shows that folder whole.
        const whole = await this.processSubfolderVariables(template, file, activeFile);
        if (parts.map(part => part.text).join("/") !== whole) return { parts: plainParts(whole) };
        return { parts };
    }

    /**
     * The name a filename preset gives an image, for the preset's card in the settings: the name
     * as {@link determineDestination} makes it before checking for a file that already has it, in
     * pieces that say which came from a variable, and the extension the conversion preset gives it.
     */
    async previewFilename(
        preset: FilenamePreset,
        file: File | TFile,
        activeFile: TFile,
        conversionPreset?: ConversionPreset
    ): Promise<FilenamePresetPreview> {
        const extension = this.addCorrectExtension("", file, conversionPreset);
        const originalName = this.originalName(file);

        if (this.shouldSkipRename(file.name, preset)) {
            return { parts: [{ text: originalName }], extension, keptOriginal: true };
        }
        const template = preset.customTemplate;
        if (!template) return { parts: [{ text: originalName }], extension };

        const validation = this.variableProcessor.validateTemplate(template, { file, activeFile });
        if (!validation.valid) return { error: validation.errors.join(" ") };

        // {counter:N} shows the number the next image saved with the selected folder preset gets
        const context: VariableContext = { file, activeFile, counter: await this.previewCounter(template, { file, activeFile }) };
        const pieces = (await this.variableProcessor.resolveTemplatePieces(template, context))
            .filter(piece => piece.text !== "");
        const resolved = pieces.map(piece => piece.text).join("");
        const name = await this.validateAndRemoveExtension(this.cleanUpPath(resolved, "file"), file);

        // Saving makes the name safe, such as replacing characters a file name can't have. Where
        // that changes it, the pieces no longer match, so the card shows the safe name whole.
        if (name !== resolved) return { parts: [{ text: name }], extension };
        return {
            parts: pieces.map(piece => (piece.variable ? { text: piece.text, source: piece.variable } : { text: piece.text })),
            extension,
        };
    }

    /**
     * Combines a base path and a filename, handling root paths correctly.
     * @param basePath The base path.
     * @param filename The filename.
     * @returns The combined path.
     */
    combinePath(basePath: string, filename: string): string {
        if (basePath === "/") {
            return normalizePath(`/${filename}`);
        }
        return normalizePath(`${basePath}/${filename}`);
    }

    /**
     * Returns the conventional absolute path when a target reaches Windows MAX_PATH.
     * The extended-length namespace prefix is excluded because it is not part of the
     * underlying drive or UNC path evaluated against the legacy safety limit.
     */
    getWindowsPathLengthViolation(vaultRelativePath: string): {
        absolutePath: string;
        length: number;
        limit: number;
    } | null {
        if (!Platform.isWin || !(this.app.vault.adapter instanceof FileSystemAdapter)) {
            return null;
        }

        let basePath = this.app.vault.adapter.getBasePath().replace(/\//g, "\\");
        const extendedUncPrefix = "\\\\?\\UNC\\";
        const extendedPathPrefix = "\\\\?\\";

        if (basePath.startsWith(extendedUncPrefix)) {
            basePath = `\\\\${basePath.substring(extendedUncPrefix.length)}`;
        } else if (basePath.startsWith(extendedPathPrefix)) {
            basePath = basePath.substring(extendedPathPrefix.length);
        }

        basePath = basePath.replace(/\\+$/, "");
        const relativePath = normalizePath(vaultRelativePath)
            .replace(/^\/+/, "")
            .replace(/\//g, "\\");
        const absolutePath = relativePath ? `${basePath}\\${relativePath}` : basePath;

        if (absolutePath.length < WINDOWS_MAX_PATH) {
            return null;
        }

        return {
            absolutePath,
            length: absolutePath.length,
            limit: WINDOWS_MAX_PATH,
        };
    }

    /**
     * Ensures that a folder exists at the given path, creating it if necessary.
     * Handles case sensitivity by first checking for an exact case match, and if not found, 
     * performs a case-insensitive search for an existing folder. If a folder with a different
     * case is found, its path is used instead.
     *
     * @param path - The path where the folder should exist.
     * @async
     * @throws {Error} If there is an error during folder creation.
     * 
     * @example
     * // Assume a folder "/MyNotes/images" exists in the vault.
     * 
     * // User tries to move an image to "/MyNotes/Images" (uppercase "I").
     * await ensureFolderExists("/MyNotes/Images"); 
     * // The existing "/MyNotes/images" folder will be used (no new folder created).
     *
     * // User tries to move an image to "/MyNotes/IMAGES" (all uppercase).
     * await ensureFolderExists("/MyNotes/IMAGES");
     * // The existing "/MyNotes/images" folder will be used (no new folder created).
     *
     * // User tries to move an image to "/NewFolder/Subfolder" (neither folder exists).
     * await ensureFolderExists("/NewFolder/Subfolder");
     * // Folders "/NewFolder" and "/NewFolder/Subfolder" will be created.
     */
    async ensureFolderExists(path: string): Promise<void> {
        const normalizedPath = normalizePath(path);
        if (!(await this.app.vault.adapter.exists(normalizedPath))) {
            const folders = normalizedPath.split('/').filter(Boolean);
            let currentPath = '';

            for (const folder of folders) {
                currentPath += (currentPath ? '/' : '') + folder;

                if (!(await this.app.vault.adapter.exists(currentPath))) {
                    // Folder doesn't exist (exact case), try case-insensitive search
                    const allFiles = this.app.vault.getAllLoadedFiles();
                    const existingFolder = allFiles.find(file =>
                        file.path.toLowerCase() === currentPath.toLowerCase() && file instanceof TFolder
                    );

                    if (existingFolder) {
                        // Found folder with different case, use it
                        currentPath = existingFolder.path;
                    } else {
                        // No folder found (any case), create it
                        await this.app.vault.createFolder(currentPath);
                    }
                } else {
                    // Folder exists (exact case), check and correct case if needed (original logic)
                    const existingFolder = this.app.vault.getAbstractFileByPath(currentPath);
                    if (existingFolder && existingFolder.name !== folder) {
                        const newPath = `${currentPath.substring(0, currentPath.lastIndexOf('/'))}/${existingFolder.name}`;
                        if (await this.app.vault.adapter.exists(newPath)) {
                            currentPath = newPath;  // Use existing folder path
                        } else {
                            // Rare case: renamed folder does not exist, stick to original
                            new Notice(`Warning: Inconsistent folder casing detected. Using original path: ${currentPath}`);
                        }
                    }
                }
            }
        }
    }

    /**
     * Asks Obsidian where an attachment of the note goes, through the public
     * `FileManager.getAvailablePathForAttachment` API, and returns its folder.
     *
     * Plugins that manage attachment locations (for example per-note folders built
     * from templates) answer this API, so the "Default (Obsidian setting)" preset
     * follows them as well as the plain `attachmentFolderPath` setting. Only the
     * folder is used: the file name still comes from the filename preset.
     *
     * Falls back to reading `attachmentFolderPath` when the API is unavailable or fails.
     *
     * @param file - The image being saved; its name is passed to the API, with the
     * extension it will be saved with, since the folder may depend on either.
     * @param activeFile - The note the image is attached to.
     * @param selectedConversionPreset - The conversion preset, which decides the extension.
     * @param convert - Whether the image is converted. When it is not, it keeps its own extension.
     * @returns The vault-relative folder path, `/` for the vault root.
     */
    private async getObsidianAttachmentFolderPath(
        file: File,
        activeFile: TFile,
        selectedConversionPreset?: ConversionPreset,
        convert = true
    ): Promise<string> {
        const fileManager = this.app.fileManager as Partial<App["fileManager"]> | undefined;
        if (typeof fileManager?.getAvailablePathForAttachment !== "function") {
            return this.getDefaultAttachmentFolderPath(activeFile);
        }

        const lastDotIndex = file.name.lastIndexOf(".");
        const baseName = lastDotIndex > 0 ? file.name.substring(0, lastDotIndex) : file.name;
        const probeName = this.addCorrectExtension(baseName || "image", file, selectedConversionPreset, convert);

        try {
            const attachmentPath = normalizePath(
                await fileManager.getAvailablePathForAttachment(probeName, activeFile.path)
            );
            const lastSlashIndex = attachmentPath.lastIndexOf("/");
            return lastSlashIndex > 0 ? attachmentPath.substring(0, lastSlashIndex) : "/";
        } catch (error) {
            console.warn("getAvailablePathForAttachment failed; falling back to the attachmentFolderPath setting.", error);
            return this.getDefaultAttachmentFolderPath(activeFile);
        }
    }

    private getDefaultAttachmentFolderPath(activeFile: TFile): string {
        const attachmentPath = getVaultConfigString(this.app, "attachmentFolderPath");
        if (attachmentPath.startsWith("./")) {
            return activeFile.parent?.path
                ? normalizePath(`${activeFile.parent.path}/${attachmentPath.substring(2)}`)
                : attachmentPath.substring(2);
        }
        return normalizePath(attachmentPath);
    }

    // Handle filename conflicts by adding a number suffix
    async handleNameConflicts(
        destinationDir: string,
        baseFilename: string,
        conflictMode: "reuse" | "increment" = "reuse"
    ): Promise<string> {
        const normalizedDestination = normalizePath(destinationDir);
        const lastDotIndex = baseFilename.lastIndexOf('.');
        const nameWithoutExt = lastDotIndex > -1
            ? baseFilename.substring(0, lastDotIndex)
            : baseFilename;
        const extension = lastDotIndex > -1
            ? baseFilename.substring(lastDotIndex)
            : '';

        let finalFilename = baseFilename;

        // If reuse mode, just return the original filename
        if (conflictMode === "reuse") {
            return finalFilename;
        }

        // Increment mode logic
        if (await this.app.vault.adapter.exists(`${normalizedDestination}/${finalFilename}`)) {
            let conflictCounter = 1;
            while (await this.app.vault.adapter.exists(`${normalizedDestination}/${nameWithoutExt}-${conflictCounter}${extension}`)) {
                conflictCounter++;
            }
            finalFilename = `${nameWithoutExt}-${conflictCounter}${extension}`;
        }

        return finalFilename;
    }

    /**
     * The name, without extension, a filename preset gives an image saved in `folder`. A template
     * with `{counter:N}` takes the next number there, and reserves the name it gives, as `counterName`,
     * until the caller frees it with {@link releaseCounterName}.
     */
    private async generateFilename(
        selectedFilenamePreset: FilenamePreset,
        file: File,
        activeFile: TFile,
        folder: string
    ): Promise<{ name: string; counterName?: string }> {
        const template = selectedFilenamePreset?.customTemplate;
        if (template && hasCounter(template)) {
            const { name, key } = await this.counterName(template, { file, activeFile }, folder, true);
            return { name, counterName: key };
        }
        return { name: await this.generateNewFilename(selectedFilenamePreset, file, activeFile) };
    }

    async generateNewFilename(
        selectedFilenamePreset: FilenamePreset,
        file: File,
        activeFile: TFile
    ): Promise<string> {
        let newFilename = file.name;

        if (selectedFilenamePreset && selectedFilenamePreset.customTemplate) {
            newFilename = await this.processSubfolderVariables(
                selectedFilenamePreset.customTemplate,
                file,
                activeFile,
                "file"
            );

            // Validate and remove extension if necessary
            newFilename = await this.validateAndRemoveExtension(newFilename, file);
        } else {
            // Default behavior (e.g., original filename without extension)
            newFilename = this.originalName(file);
        }

        return newFilename;
    }

    /**
     * The image's own name without its extension, as "Skip rename" and a preset without a template
     * keep it. Leading dots are taken off, as {@link sanitizeFilename} takes them off: Obsidian hides
     * a file whose name starts with one, so the image would not be in the vault (#395).
     */
    private originalName(file: File | TFile): string {
        const dotIndex = file.name.lastIndexOf(".");
        const name = dotIndex > 0 ? file.name.substring(0, dotIndex) : file.name;
        return name.replace(/^\.+/, "");
    }

    private async validateAndRemoveExtension(filename: string, file: File | TFile): Promise<string> {
        const lastDotIndex = filename.lastIndexOf(".");
        if (lastDotIndex === -1) {
            return filename; // No extension found
        }

        const potentialExtension = filename.substring(lastDotIndex + 1).toLowerCase();

        // Check if the potential extension is supported
        if (this.supportedImageFormats.supportedExtensions.has(potentialExtension)) {
            // Get the mime type of the file. The settings preview may name a vault file, which
            // isn't read here, so its type counts as unknown.
            const mimeType = file instanceof Blob
                ? await this.supportedImageFormats.getMimeTypeFromFile(file)
                : "unknown";

            // If mime type is known, validate the extension against it
            if (mimeType !== "unknown") {
                const mimeExtensions = this.supportedImageFormats.getExtensionsFromMimeType(mimeType);
                if (mimeExtensions && mimeExtensions.includes(potentialExtension)) {
                    // Valid extension for the given mime type, remove it
                    return filename.substring(0, lastDotIndex);
                }
                // Invalid extension for the given mime type, keep the original filename
                console.warn(`Mismatched extension for file: ${filename}, based on mime type: ${mimeType}. Keeping original filename.`);
                return filename;
            }
            // Mime type is unknown, remove the extension as a precaution
            console.warn(`Unknown mime type for file: ${filename}. Removing potential extension.`);
            return filename.substring(0, lastDotIndex);
        }

        // Potential extension is not supported, keep the original filename
        return filename;
    }

    private addCorrectExtension(
        filename: string,
        file: File | TFile,
        selectedConversionPreset?: ConversionPreset,
        convert = true
    ): string {
        const originalExtension = file.name
            .substring(file.name.lastIndexOf("."))
            .toLowerCase();

        // An image that is not converted keeps its own extension
        if (!convert || (selectedConversionPreset && this.shouldSkipConversion(file.name, selectedConversionPreset))) {
            return `${filename}${originalExtension}`;
        }

        // If not skipped, proceed with normal conversion logic
        const outputFormat = selectedConversionPreset
            ? selectedConversionPreset.outputFormat
            : this.settings.outputFormat;
        switch (outputFormat) {
            case "WEBP":
            case "JPEG":
            case "PNG":
            case "AVIF":
                return `${filename}.${extensionForFormat(outputFormat)}`;
            case "ORIGINAL":
            case "NONE":
            default:
                return `${filename}${originalExtension}`;
        }
    }

    /**
     * Gives the name to save the original image under, when it is kept in
     * place of the converted one. The name of the converted image gets the
     * extension of the original, so that the name matches the content.
     *
     * @param convertedFilename - The name that the converted image would get.
     * @param file - The original image.
     * @returns The name with the extension of the original, in lowercase.
     */
    getFilenameForOriginal(convertedFilename: string, file: File): string {
        const originalDotIndex = file.name.lastIndexOf(".");
        if (originalDotIndex === -1) {
            return convertedFilename; // The original has no extension to give
        }

        const originalExtension = file.name.substring(originalDotIndex).toLowerCase();
        const convertedDotIndex = convertedFilename.lastIndexOf(".");
        const nameWithoutExt = convertedDotIndex > -1
            ? convertedFilename.substring(0, convertedDotIndex)
            : convertedFilename;

        return `${nameWithoutExt}${originalExtension}`;
    }

    /**
     * Sanitizes a filename by removing or replacing invalid characters, handling reserved names,
     * and ensuring compliance with common filesystem restrictions.
     *
     * @param filename - The filename string to sanitize.
     * @returns The sanitized filename string.
     *
     * **Character Restrictions and Replacements:**
     *
     * - **Invalid Characters:** The following characters are considered invalid and are replaced with underscores (`_`):
     *   - `\ / : * ? " < > |`
     * - **Allowed Characters:** Square brackets `[]` and parentheses `()` are now allowed in filenames.
     *
     * - **Reserved Names (Windows):** If the filename matches one of the following reserved names (case-insensitive),
     *   an underscore (`_`) is appended to the end:
     *   - `CON, PRN, AUX, NUL, COM1, COM2, COM3, COM4, COM5, COM6, COM7, COM8, COM9, LPT1, LPT2, LPT3, LPT4, LPT5, LPT6, LPT7, LPT8, LPT9`
     *
     * - **Leading/Trailing Dots:** Leading and trailing dots (`.`) are removed.
     *
     * - **Leading/Trailing Spaces:** Leading and trailing spaces are removed.
     *
     * - **Multiple Consecutive Dots:** Multiple consecutive dots in the middle of the filename are replaced with a single dot.
     *
     * NOT SAFE for FOLDER creation thus removed!! - **Empty Filename:** If the filename is empty or consists only of whitespace after sanitization, it is replaced with `"unnamed"`.
     *
     * - **Length Truncation (Optional):** By default, the maximum length of the sanitized filename (including extension) is 250 characters.
     * 
     * **Allowed Characters:**
     *
     * After sanitization, the filename will only contain the following characters:
     * - Alphanumeric characters (a-z, A-Z, 0-9)
     * - Underscores (`_`)
     * - Spaces (except leading or trailing)
     * - Dots (`.`) (except leading, trailing, or multiple consecutive dots, and it must have an extension)
     *
     * @example
     * ```typescript
     * sanitizeFilename("  My/File\\Name??**.txt  ");    // Returns: "My_File_Name.txt"
     * sanitizeFilename("...file.name...");           // Returns: "file.name"
     * sanitizeFilename("CON");                       // Returns: "CON_"
     * sanitizeFilename("  ");                         // Returns: "unnamed" NOT SAFE for FOLDER creation thus removed!! 
     * sanitizeFilename("...");                        // Returns: "unnamed" NOT SAFE for FOLDER creation thus removed!! 
     * sanitizeFilename("normal_file.txt");           // Returns: "normal_file.txt"
     * sanitizeFilename("a.very.long.name.with.dots.pdf"); // Returns: "a.very.long.name.with.dots.pdf"
     * sanitizeFilename("");                           // Returns: "unnamed" NOT SAFE for FOLDER creation thus removed!! 
     * sanitizeFilename("  . ");                     // Returns: "unnamed" NOT SAFE for FOLDER creation thus removed!! 
     * sanitizeFilename("LPT9.txt");                  // Returns: "LPT9_.txt"
     * sanitizeFilename(".hiddenfile");               // Returns: "hiddenfile"
     * sanitizeFilename("normal.file.name.with.spaces.txt"); // Returns: "normal.file.name.with.spaces.txt"
     * sanitizeFilename("A".repeat(300) + ".txt");    // Returns: "(truncated to 250 characters).txt"
     * sanitizeFilename("A".repeat(200) + "." + "B".repeat(200)); // Returns: "(truncated to 125 characters).(truncated to 125 characters)
     * ```
     */
    sanitizeFilename(filename: string): string {
        // Leading and trailing spaces are removed using trim() in the beginning of the function.
        const trimmed = filename.trim();

        // Handle the case where there's no extension. A dot at the start does not start one:
        // ".trashed-photo", as Google Photos names a photo in its trash, is a name whose leading
        // dot step 3 removes. Kept, it would hide the file from Obsidian (#395).
        const lastDotIndex = trimmed.lastIndexOf(".");
        const hasExtension = lastDotIndex > 0;
        const extension = hasExtension ? trimmed.substring(lastDotIndex) : "";
        const baseFilename = hasExtension ? trimmed.substring(0, lastDotIndex) : trimmed;

        // 1. Remove/replace invalid characters
        // \ / : * ? " < > | - will be replaced with underscore
        // [ ] ( ) - now allowed per user request
        let sanitizedBase = baseFilename
            .replace(/[\\/:"*?<>|]/g, "_")  // Replace with underscores
            .replace(/^\s+|\s+$/g, '');     // Removes leading and trailing spaces

        // 2. Handle reserved names (Windows)
        // If the filename (after removing invalid characters) matches one of these reserved names (case-insensitively), an underscore (_) is appended to the end.
        const reservedNames = [
            "CON", "PRN", "AUX", "NUL",
            "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
            "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9"
        ];

        if (reservedNames.includes(sanitizedBase.toUpperCase())) {
            sanitizedBase += "_";
        }

        // 3. Remove leading/trailing dots
        // - Leading dots are often used for hidden files on Unix - like systems, but they can cause issues on Windows.
        // - Trailing dots are generally problematic on Windows.
        sanitizedBase = sanitizedBase.replace(/^\.+|\.+$/g, "");

        // @@@@@ NOT SAFE for FOLDER creation thus removed!! 
        // 4. Ensure we have a valid filename after all sanitization
        // If, after all the sanitization steps, the filename is empty, it's set to "unnamed".
        // if (!sanitizedBase) {
        //     sanitizedBase = "unnamed";
        // }

        // 5. Truncate if too long (optional)
        // Filenames longer than 250 characters are truncated to 250 characters to avoid potential issues with filesystem limitations (this is especially relevant on older Windows systems)
        if (sanitizedBase.length > 250) {
            sanitizedBase = sanitizedBase.substring(0, 250);
        }

        // Nor does a name that is all extension, such as "..png", start with a dot (#395)
        return sanitizedBase ? sanitizedBase + extension : extension.replace(/^\.+/, "");
    }

    shouldSkipConversion(filename: string, preset: ConversionPreset): boolean {
        return this.matchesPatterns(filename, preset.skipConversionPatterns);
    }

    shouldSkipRename(
        filename: string,
        preset: FilenamePreset
    ): boolean {
        return this.matchesPatterns(filename, preset.skipRenamePatterns);
    }

    matchesPatterns(
        filename: string,
        patternsString: string
    ): boolean {
        if (!patternsString.trim()) {
            return false;
        }

        const patterns = patternsString
            .split(",")
            .map((part) => part.trim())
            .filter((part) => part.length > 0);

        return patterns.some((pattern) => this.matchesPattern(filename, pattern));
    }

    matchesPathPatterns(path: string, patternsString: string): boolean {
        if (!patternsString.trim()) {
            return false;
        }

        const normalizedPath = normalizePath(path)
            .replace(/^\.[/\\]+/, "")
            .replace(/^\//, "");
        const patterns = patternsString
            .split(",")
            .map((part) => part.trim())
            .filter((part) => part.length > 0);

        return patterns.some((pattern) => {
            const normalizedPattern = this.normalizePathPattern(pattern);

            if (this.matchesFolderPrefixPattern(normalizedPath, normalizedPattern)) {
                return true;
            }

            if (this.matchesPattern(normalizedPath, normalizedPattern)) {
                return true;
            }

            if (this.isPlainFolderPattern(normalizedPattern)) {
                return normalizedPath === normalizedPattern
                    || normalizedPath.startsWith(`${normalizedPattern}/`);
            }

            return false;
        });
    }

    private normalizePathPattern(pattern: string): string {
        if (this.isRegexPattern(pattern)) {
            return pattern;
        }

        return normalizePath(pattern)
            .replace(/^\.[/\\]+/, "")
            .replace(/^\//, "");
    }

    private matchesFolderPrefixPattern(pathValue: string, pattern: string): boolean {
        const normalizedPattern = pattern.replace(/\/\*\*\/?$/, "");
        if (pattern.endsWith("/**") && normalizedPattern.length > 0 && this.isPlainFolderPattern(normalizedPattern)) {
            return pathValue === normalizedPattern || pathValue.startsWith(`${normalizedPattern}/`);
        }
        return false;
    }

    private matchesPattern(filename: string, pattern: string): boolean {
        try {
            // Check if pattern is a regex (enclosed in /)
            if (pattern.startsWith("/") && pattern.endsWith("/")) {
                // Extract regex pattern without the slashes
                const regexPattern = pattern.slice(1, -1);
                const regex = new RegExp(regexPattern, "i");
                return regex.test(filename);
            }
            // Check if pattern is a regex (enclosed in r/)
            if (pattern.startsWith("r/") && pattern.endsWith("/")) {
                // Extract regex pattern without r/ and /
                const regexPattern = pattern.slice(2, -1);
                const regex = new RegExp(regexPattern, "i");
                return regex.test(filename);
            }
            // Check if pattern is a regex (enclosed in regex:)
            if (pattern.startsWith("regex:")) {
                // Extract regex pattern without regex:
                const regexPattern = pattern.slice(6);
                const regex = new RegExp(regexPattern, "i");
                return regex.test(filename);
            }
            // Default to glob pattern
            // Handle ** (match any characters including /) before * (match any characters except /)
            const globPattern = pattern
                .replace(/\./g, "\\.")
                .replace(/\*\*/g, "<!DOUBLESTAR!>")  // Temporarily replace ** with placeholder
                .replace(/\*/g, "[^/]*")             // Single * matches any characters except /
                .replace(/<!DOUBLESTAR!>/g, ".*")    // ** matches any characters including /
                .replace(/\?/g, ".");
            const regex = new RegExp(`^${globPattern}$`, "i");
            return regex.test(filename);
        } catch (e) {
            console.error(`Invalid pattern: ${pattern}`, e);
            return false;
        }
    }

    private isRegexPattern(pattern: string): boolean {
        return (pattern.startsWith("/") && pattern.endsWith("/"))
            || (pattern.startsWith("r/") && pattern.endsWith("/"))
            || pattern.startsWith("regex:");
    }

    private isPlainFolderPattern(pattern: string): boolean {
        if (!pattern) {
            return false;
        }

        return !pattern.includes("*")
            && !pattern.includes("?")
            && !this.isRegexPattern(pattern);
    }

    /**
     * A folder or filename template worked out for the image and note, made safe as a path.
     *
     * @param kind - "file" for a filename template, whose last segment is the image's name.
     */
    async processSubfolderVariables(
        template: string,
        file: File | TFile,
        activeFile: TFile,
        kind: "folder" | "file" = "folder"
    ): Promise<string> {
        const context: VariableContext = {
            file,
            activeFile,
        };

        const result = await this.variableProcessor.processTemplate(
            template,
            context
        );
        return this.cleanUpPath(result, kind);
    }

    /**
     * A processed template made safe as a path: each segment sanitized, without extra slashes.
     * A folder keeps the leading dots it is given: Obsidian hides such a folder, but plugins
     * such as Unhide show it, and people save their images there on purpose (#305). The
     * image's own name, the last segment of a filename template, loses them, as
     * {@link sanitizeFilename} takes them off (#395). A folder of dots alone, such as "..",
     * is taken out of the path, not followed.
     */
    private cleanUpPath(path: string, kind: "folder" | "file"): string {
        const segments = path.replace(/\/+/g, "/").split("/");
        const result = segments
            .map((segment, index) => (kind === "file" && index === segments.length - 1
                ? this.sanitizeFilename(segment)
                : this.sanitizeFolderName(segment)))
            .join("/")
            .replace(/\/{2,}/g, "/")
            .replace(/^\/+|\/+$/g, "");

        return normalizePath(result);
    }

    /** A folder's name made safe as {@link sanitizeFilename} makes a file's, with its leading dots kept. */
    private sanitizeFolderName(name: string): string {
        const trimmed = name.trim();
        const withoutDots = trimmed.replace(/^\.+/, "");
        const dots = trimmed.slice(0, trimmed.length - withoutDots.length);
        const sanitized = this.sanitizeFilename(withoutDots);
        return sanitized ? dots + sanitized : "";
    }

    /**
     * Determines the most likely path of an image file within the Obsidian vault, 
     * handling various URI schemes and path formats.
     *
     * @param img - The HTMLImageElement representing the image.
     * @returns The resolved vault path of the image, or null if the path cannot be determined.
     */
    getImagePath(img: HTMLImageElement): string | null {
        try {
            const srcAttribute = img.getAttribute('src');
            if (!srcAttribute) return null;

            // 1. Try to resolve the path directly using Obsidian's Vault API
            let abstractFile = this.app.vault.getAbstractFileByPath(srcAttribute);
            if (abstractFile instanceof TFile) {
                return abstractFile.path;
            }

            // 2. Handle specific "app://" URI pattern with potential OS path
            if (srcAttribute.startsWith('app://')) {
                const parts = srcAttribute.substring('app://'.length).split('/');
                if (parts.length > 1) {
                    // Handle the forward slash addition right at path construction
                    let potentialOsPathWithQuery = parts.slice(1).join('/');
                    if (process.platform !== 'win32' && !potentialOsPathWithQuery.startsWith('/')) {
                        potentialOsPathWithQuery = `/${potentialOsPathWithQuery}`;
                    }
            
                    const [potentialOsPath] = potentialOsPathWithQuery.split('?'); // Remove query parameters
                    let decodedOsPath = decodeURIComponent(potentialOsPath);
                    // Standardize path separators to forward slashes
                    decodedOsPath = decodedOsPath.replace(/\\/g, '/');
            
                    let basePath: string | null = null;
                    if (this.app.vault.adapter instanceof FileSystemAdapter) {
                        basePath = this.app.vault.adapter.getBasePath();
                        basePath = basePath.replace(/\\/g, '/');
                    }
            
                    if (basePath && decodedOsPath.startsWith(basePath)) {
                        const vaultRelativePath = decodedOsPath.substring(basePath.length);
                        const normalizedVaultRelativePath = normalizePath(vaultRelativePath);
                        return normalizedVaultRelativePath;
                    }
                    return decodedOsPath;
                }
            }

            // 3. Handle "app://local/" URIs (common for embedded images)
            if (srcAttribute.startsWith('app://local/')) {
                const internalPath = decodeURIComponent(srcAttribute.substring('app://local/'.length).split('?')[0]);
                abstractFile = this.app.vault.getAbstractFileByPath(internalPath);
                if (abstractFile instanceof TFile) {
                    return abstractFile.path;
                }
            }

            // 4. If direct resolution fails, consider it as a relative path from the current file
            const activeFile = this.app.workspace.getActiveFile();
            console.debug("activeFile:", activeFile)
            if (activeFile) {
                const parentFolder = activeFile.parent?.path || '';
                const resolvedPath = normalizePath(joinVaultPath(parentFolder, srcAttribute));
                abstractFile = this.app.vault.getAbstractFileByPath(resolvedPath);
                if (abstractFile instanceof TFile) {
                    return abstractFile.path;
                }
            }

            // 5. Consider paths relative to the vault root (less common but possible)
            const vaultRootPath = this.app.vault.getRoot().path;
            const vaultRelativePath = normalizePath(joinVaultPath(vaultRootPath, srcAttribute));
            abstractFile = this.app.vault.getAbstractFileByPath(vaultRelativePath);
            if (abstractFile instanceof TFile) {
                return abstractFile.path;
            }

            console.warn(`Could not resolve image path for src: ${srcAttribute}`);
            return null;

        } catch (error) {
            console.error('Error getting image path:', error);
            return null;
        }
    }

    /**
     * Performs a safe rename operation for a file, especially useful for case-only changes 
     * on case-insensitive file systems. It uses a temporary intermediate rename to ensure 
     * the file system properly updates the file's name and path.
     *
     * @param file - The TFile object representing the file to rename.
     * @param newPath - The new path (including filename) for the file.
     * @returns A Promise that resolves to true if the rename was successful, false otherwise.
     */
    async safeRenameFile(file: TFile, newPath: string): Promise<boolean> {
        const basePath = vaultDirname(newPath);
        const newName = vaultBasename(newPath);
        const tempPath = normalizePath(joinVaultPath(basePath, `temp-${Date.now()}-${newName}`));

        try {
            await this.app.fileManager.renameFile(file, tempPath);
            const tempFile = this.app.vault.getAbstractFileByPath(tempPath);
            if (tempFile instanceof TFile) {
                await this.app.fileManager.renameFile(tempFile, newPath);
                return true; // Indicate success
            }
            new Notice("Error: temporary file not found after renaming.");
            return false; // Indicate failure
        } catch (error) {
            console.error('Error during safe rename:', error);
            const errorMessage = error instanceof Error ? error.message : String(error);
            new Notice(`Error renaming file: ${errorMessage}`);
            return false; // Indicate failure
        }
    }



}
