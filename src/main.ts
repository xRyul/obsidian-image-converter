import {
    Plugin,
    Editor,
    Platform,
    Notice,
    TFile,
    TFolder,
    EditorPosition,
    MarkdownView
} from "obsidian";
import { SupportedImageFormats } from "./SupportedImageFormats";
import { FolderAndFilenameManagement } from "./FolderAndFilenameManagement";
import { ImageProcessor } from "./ImageProcessor";
import { VariableProcessor } from "./VariableProcessor";
import { LinkFormatPreset } from "./settings/LinkFormatSettings";
import { LinkFormatter } from "./LinkFormatter";
import { NonDestructiveResizePreset } from "./settings/NonDestructiveResizeSettings";
import { ContextMenu } from "./ContextMenu";
// import { ImageAlignment } from './ImageAlignment';
import { ImageAlignmentManager } from './ImageAlignmentManager';
import { indentedLines } from './ImageAlignmentIndentedLines';
import { ImageResizer } from "./ImageResizer";
import { BatchImageProcessor } from "./BatchImageProcessor";
import { ConvertTarget, ConvertWindow } from "./window/ConvertWindow";
import { ImageCaptionManager } from "./ImageCaptionManager"
import { transferMetadata } from "./metadata/transferMetadata";
import { describeSmallSaving, getRevertPolicy, reasonToKeepOriginal } from "./utils/keepOriginal";
import { migrateConversionWindows, migrateExecutablePaths, migrateRevertToOriginal } from "./settings/migrations";
import { loadOsAndPath } from "./utils/nodeModules";
import { isInMarkdownTable } from "./utils/markdownTables";
import { escapeUnescapedPipes } from "./utils/markdownPipes";
import { forgetSavedImageAddresses } from "./utils/refreshImageInView";

// Settings tab and all DEFAULTS
import {
    ImageConverterSettings,
    ConversionPreset,
    FilenamePreset
} from "./settings/types";
import { DEFAULT_SETTINGS } from "./settings/defaults";
import { ImageConverterSettingTab } from "./settings/ImageConverterSettingTab";
import { ConfirmDialog } from "./settings/modals/ConfirmDialog";

import { AddImageWindow } from "./window/AddImageWindow";
import type { ChosenPresets } from "./window/newImageOptions";
import { convertImage } from "./utils/convertImage";
import { ConversionSkip } from "./ConversionSkip";
import { toggleBodyClass } from './utils/windowBodies';

export default class ImageConverterPlugin extends Plugin {
    declare settings: ImageConverterSettings;

    // Check supported image formats
    supportedImageFormats!: SupportedImageFormats;
    // Handle image management
    folderAndFilenameManagement!: FolderAndFilenameManagement;
    // Handle image processing
    imageProcessor!: ImageProcessor;
    // Handle variable processing
    variableProcessor!: VariableProcessor;
    // linkFormatSettings: LinkFormatSettings;     // Link format - it is initialised via ImageConverterSettings
    // Link formatter
    linkFormatter!: LinkFormatter;
    // Context menu
    contextMenu: ContextMenu | null = null;
    // Alignment
    // imageAlignment: ImageAlignment | null = null;
    ImageAlignmentManager: ImageAlignmentManager | null = null;
    // drag-resize
    imageResizer: ImageResizer | null = null;
    // batch processing
    batchImageProcessor!: BatchImageProcessor;
    private convertWindow?: ConvertWindow;
    // captions
    captionManager?: ImageCaptionManager;
    
    /** "Skip conversion for next drop/paste", armed until the next drop or paste uses it. */
    private conversionSkip = new ConversionSkip();

    private updateBodyStateClasses() {
        toggleBodyClass(this.app, 'image-converter-disable-native-image-selection', this.settings.disableObsidianImageSelectionOnClick);
    }

    private attachImageResizerToMarkdownView(markdownView: MarkdownView, refreshLayout = false) {
        if (!this.settings.isImageResizeEnbaled || !this.imageResizer) return;

        if (refreshLayout) {
            this.imageResizer.onLayoutChange(markdownView);
            return;
        }

        this.imageResizer.onActiveViewChange(markdownView);
    }

    private attachImageResizerToActiveView(refreshLayout = false) {
        if (!this.settings.isImageResizeEnbaled || !this.imageResizer) return;

        const activeView = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (activeView) {
            this.attachImageResizerToMarkdownView(activeView, refreshLayout);
            return;
        }

        this.imageResizer.detachView();
    }

    private registerImageResizerWorkspaceEvents() {
        if (!this.settings.isImageResizeEnbaled) return;

        this.registerEvent(
            this.app.workspace.on('file-open', (file) => {
                if (!file) {
                    this.imageResizer?.detachView();
                    return;
                }

                this.attachImageResizerToActiveView();
            })
        );

        this.registerEvent(
            this.app.workspace.on('active-leaf-change', (leaf: { view?: unknown } | null) => {
                const markdownView = leaf?.view instanceof MarkdownView
                    ? leaf.view
                    : this.app.workspace.getActiveViewOfType(MarkdownView);

                if (markdownView) {
                    this.attachImageResizerToMarkdownView(markdownView);
                    return;
                }

                this.imageResizer?.detachView();
            })
        );
    }

    async onload() {
        // FFmpeg path handling reads Node's os and path modules synchronously (desktop only)
        await loadOsAndPath();
        await this.loadSettings();
        this.updateBodyStateClasses();
        // On the mobile apps, the first image a dialog saves over gives Obsidian's addresses of saved images a
        // "?" part (#384). Take that away when the plugin unloads.
        this.register(() => forgetSavedImageAddresses(this.app));
        this.addSettingTab(new ImageConverterSettingTab(this.app, this));

        // Initialize core components immediately
        this.supportedImageFormats = new SupportedImageFormats(this.app);

        // Captions are time-sensitive
        if (this.settings.enableImageCaptions) {
            this.captionManager = new ImageCaptionManager(this);
            this.register(() => this.captionManager?.cleanup());
            // Web images in Reading view, callouts and tables, which Obsidian draws without an embed (#321)
            // Obsidian then draws open notes again, so they get it too, and again once it is unregistered
            this.registerMarkdownPostProcessor((el, ctx) => this.captionManager?.wrapWebImages(el, ctx));
        } else {
            // A class an earlier version left on a window as it unloaded would still show the captions
            toggleBodyClass(this.app, 'image-captions-enabled', false);
        }


        // Initialize ImageAlignment early since it's time-sensitive
        if (this.settings.isImageAlignmentEnabled) {
            this.ImageAlignmentManager = new ImageAlignmentManager(
                this.app,
                this,
                this.supportedImageFormats,
            );
            await this.ImageAlignmentManager.initialize();
            // Marks lines that start with tabs or spaces, which the alignment CSS lays out like list lines
            this.registerEditorExtension(indentedLines);

            // This helps when opening into note with alignments set and fires less often than e.g. active-leaf-change
            this.registerEvent(
                this.app.workspace.on('file-open', (file) => {
                    if (file) {
                        this.ImageAlignmentManager?.applyAlignmentsToNote(file.path)
                            .catch((err) => {
                                const errorMessage = err instanceof Error ? err.message : String(err);
                                console.error('Failed to apply alignments on file-open:', errorMessage);
                            });

                        if (this.settings.enableImageCaptions) {
                            this.captionManager?.refresh();
                        }
                    }
                })
            );
        }



        // Wait for layout to be ready before initializing view-dependent components
        this.app.workspace.onLayoutReady(() => {
            this.initializeComponents().catch((err) => {
                console.error('Failed to initialize components:', err);
                new Notice('Image Converter: Failed to initialize. Check console for details.');
            });

            this.registerImageResizerWorkspaceEvents();

            // Apply Image Alignment and Resizing when switching Live to Reading mode etc.
            if (this.settings.isImageAlignmentEnabled || this.settings.isImageResizeEnbaled) {
                this.registerEvent(
                    this.app.workspace.on('layout-change', () => {
                        if (this.settings.isImageAlignmentEnabled) {
                            const currentFile = this.app.workspace.getActiveFile();
                            if (currentFile) {
                                this.ImageAlignmentManager?.applyAlignmentsToNote(currentFile.path)
                                    .catch((err) => {
                                        const errorMessage = err instanceof Error ? err.message : String(err);
                                        console.error('Failed to apply alignments on layout-change:', errorMessage);
                                    });
                            }
                        }

                        if (this.settings.isImageResizeEnbaled) {
                            this.attachImageResizerToActiveView(true);
                        }

                        if (this.settings.enableImageCaptions) {
                            this.captionManager?.refresh();
                        }
                        
                    })
                );
            }
            
            // // Prevent link from showing up
            // const activeView = this.app.workspace.getActiveViewOfType(MarkdownView);
            // if (!activeView) return;

            // this.registerDomEvent(activeView.contentEl, 'click', (evt: MouseEvent) => {
            //     const target = evt.target as HTMLElement;
            //     if (target.tagName === 'IMG') {
            //         evt.preventDefault();
            //         evt.stopPropagation();
            //     }
            // }, true);

        });
    }

    async initializeComponents() {

        // Initialize base components first
        this.variableProcessor = new VariableProcessor(this.app, this.settings);
        this.linkFormatter = new LinkFormatter(this.app);
        this.imageProcessor = new ImageProcessor(this.supportedImageFormats);

        if (this.settings.isImageResizeEnbaled) {
            this.imageResizer = new ImageResizer(this);
            this.addChild(this.imageResizer);
            this.attachImageResizerToActiveView();
        }

        // Initialize components that depend on others
        this.folderAndFilenameManagement = new FolderAndFilenameManagement(
            this.app,
            this.settings,
            this.supportedImageFormats,
            this.variableProcessor
        );

        this.batchImageProcessor = new BatchImageProcessor(
            this.app,
            this,
            this.imageProcessor,
            this.folderAndFilenameManagement
        );

        // Initialize context menu if enabled
        if (this.settings.enableContextMenu) {
            this.contextMenu = new ContextMenu(
                this.app,
                this,
                this.folderAndFilenameManagement,
                this.variableProcessor
            );
            this.addChild(this.contextMenu);
        }

        // REDUNDANT as it is already initialized inside ImageConverterSettings %%Initialize NonDestructiveResizeSettings if needed%%
        // if (!this.settings.nonDestructiveResizeSettings) {
        //     this.settings.nonDestructiveResizeSettings = new NonDestructiveResizeSettings();
        // }

        // Register PASTE/DROP events
        this.dropPasteRegisterEvents();

        // Register file menu events
        this.registerEvent(
            this.app.workspace.on("file-menu", (menu, file) => {
                if (file instanceof TFile && this.supportedImageFormats.isSupported(undefined, file.name)) {
                    menu.addItem((item) => {
                        item.setTitle("Process image")
                            .setIcon("cog")
                            .onClick(() => {
                                this.openConvertWindow({ type: "image", file });
                            });
                    });
                } else if (file instanceof TFolder) {
                    menu.addItem((item) => {
                        item.setTitle("Process all images in Folder")
                            .setIcon("cog")
                            .onClick(() => {
                                this.openConvertWindow({ type: "folder", path: file.path, recursive: false, source: "direct" });
                            });
                    });
                } else if (file instanceof TFile && (file.extension === 'md' || file.extension === 'canvas')) {
                    menu.addItem((item) => {
                        item.setTitle(`Process all images in ${file.extension === 'md' ? 'note' : 'canvas'}`)
                            .setIcon("cog")
                            .onClick(() => {
                                this.openConvertWindow({ type: "note", file });
                            });
                    });
                }
            })
        );

        // Register commands
        this.addCommand({
            id: 'process-all-vault-images',
            name: 'Process all vault images',
            callback: () => {
                this.openConvertWindow({ type: "vault" });
            }
        });

        this.addCommand({
            id: 'toggle-drop-paste',
            name: 'Toggle drop/paste',
            callback: () => this.toggleDropPaste()
        });

        this.addCommand({
            id: 'toggle-drop-paste-conversion',
            name: 'Toggle conversion on drop/paste',
            callback: () => this.toggleDropPasteConversion()
        });

        this.addCommand({
            id: 'skip-conversion-next-drop-paste',
            name: 'Skip conversion for next drop/paste',
            callback: () => this.toggleConversionSkip()
        });

        this.addCommand({
            id: 'process-all-images-current-note',
            name: 'Process all images in current note',
            callback: () => {
                const activeFile = this.app.workspace.getActiveFile();
                if (!activeFile) {
                    new Notice('No active file detected');
                } else if (activeFile.extension === 'md' || activeFile.extension === 'canvas') {
                    this.openConvertWindow({ type: "note", file: activeFile });
                } else {
                    new Notice('Error: active file must be a markdown or canvas file.');
                }
            }
        });

        this.addCommand({
            id: 'toggle-wrap-all-images-current-note',
            name: 'Wrap/unwrap all aligned images in current note',
            callback: async () => {
                if (!this.settings.isImageAlignmentEnabled || !this.ImageAlignmentManager) {
                    new Notice('Image alignment is disabled');
                    return;
                }
                const activeFile = this.app.workspace.getActiveFile();
                if (!activeFile) {
                    new Notice('No active file detected');
                    return;
                }
                try {
                    const { wrapped, count } = await this.ImageAlignmentManager.toggleWrapForNote(activeFile.path);
                    if (count === 0) {
                        new Notice('No images aligned left or right in the current note');
                    } else {
                        new Notice(`${wrapped ? 'Wrapped' : 'Unwrapped'} text around ${count} image${count === 1 ? '' : 's'} in the note`);
                    }
                } catch (error) {
                    console.error('Failed to wrap or unwrap the images in the note:', error);
                    new Notice('Failed to wrap or unwrap the images in the note. Check console for details.');
                }
            }
        });

        this.addCommand({
            id: 'open-image-converter-settings',
            // Keeps the plugin name: renaming the command would break users' hotkey bindings.
            name: 'Open Image Converter Settings',
            callback: () => this.commandOpenSettingsTab()
        });

        this.addReloadCommand();
    }


    onunload() {
        // Clean up alignment related components first
        if (this.ImageAlignmentManager) {
            this.ImageAlignmentManager.onunload();
            this.ImageAlignmentManager = null;
        }

        if (this.imageResizer) {
            const { imageResizer } = this;
            this.imageResizer = null;
            this.removeChild(imageResizer);
        }

        // Clean up UI components registered as child components so their registerDomEvent() disposers run now.
        if (this.contextMenu) {
            const { contextMenu } = this;
            this.contextMenu = null;
            this.removeChild(contextMenu);
        }

        this.convertWindow?.close();
        this.convertWindow = undefined;

        if (this.captionManager) {
            this.captionManager.cleanup();
            this.captionManager = undefined;
        }

        // From every window, not only the one that had the focus last
        toggleBodyClass(this.app, 'image-captions-enabled', false);
        toggleBodyClass(this.app, 'image-converter-disable-native-image-selection', false);
    }


    // Load settings method
    async loadSettings() {
        const loadedSettings = (await this.loadData()) as Partial<ImageConverterSettings> | null;
        this.settings = { ...DEFAULT_SETTINGS, ...loadedSettings };

        const isFreshInstall = !loadedSettings || Object.keys(loadedSettings).length === 0;
        if (isFreshInstall) {
            const defaultGlobalPreset = this.settings.globalPresets.find((preset) => preset.name === "WebP 75");
            if (defaultGlobalPreset) {
                this.settings.selectedGlobalPreset = defaultGlobalPreset.name;
                this.settings.selectedFolderPreset = defaultGlobalPreset.folderPreset;
                this.settings.selectedFilenamePreset = defaultGlobalPreset.filenamePreset;
                this.settings.selectedConversionPreset = defaultGlobalPreset.conversionPreset;
                this.settings.linkFormatSettings.selectedLinkFormatPreset = defaultGlobalPreset.linkFormatPreset;
                this.settings.nonDestructiveResizeSettings.selectedResizePreset = defaultGlobalPreset.resizePreset;
            }
        } else {
            const revertMigrated = migrateRevertToOriginal(loadedSettings, this.settings);
            const pathsMigrated = migrateExecutablePaths(loadedSettings, this.settings);
            const windowsMigrated = migrateConversionWindows(loadedSettings, this.settings);
            if (revertMigrated || pathsMigrated || windowsMigrated) await this.saveSettings();
        }

        // Legacy stored value, kept for migration; this is not used as a path.
        const legacyCacheLocation = ".obsidian";
        if ((this.settings.imageAlignmentCacheLocation as string) === legacyCacheLocation) {
            this.settings.imageAlignmentCacheLocation = "config";
            await this.saveSettings();
        }
    }

    // Save settings method
    async saveSettings() {
        await this.saveData(this.settings);
        this.updateBodyStateClasses();
    }

    openConvertWindow(target: ConvertTarget): void {
        this.convertWindow?.close();
        this.convertWindow = new ConvertWindow(this.app, this, target);
        this.convertWindow.open();
    }

    // Command to open settings tab
    async commandOpenSettingsTab() {
        const { setting } = this.app;
        if (setting) {
            await setting.open();
            setting.openTabById(this.manifest.id);
        } else {
            new Notice('Unable to open settings. Please check if the settings plugin is enabled.');
        }
    }

    addReloadCommand() {

        this.addCommand({
            id: 'reload-plugin',
            name: 'Reload plugin',
            callback: async () => {
                new Notice('Reloading Image Converter...');
                const { plugins } = this.app;

                try {
                    // 1. Disable the plugin
                    if (plugins?.disablePlugin) {
                        await plugins.disablePlugin(this.manifest.id);
                    } else {
                        console.error("Plugins API is not accessible.");
                        new Notice('Failed to reload: plugins API unavailable');
                        return;
                    }

                    // add some delay as disabling takes some time.
                    await new Promise(resolve => window.setTimeout(resolve, 500)); // even 100ms would be enough.

                    // 2. Re-enable the plugin
                    if (plugins?.enablePlugin) {
                        await plugins.enablePlugin(this.manifest.id);
                    } else {
                        console.error("Plugins API is not accessible.");
                        new Notice('Failed to reload: plugins API unavailable');
                        return;
                    }

                    new Notice('Image Converter reloaded!');
                } catch (error) {
                    console.error("Error reloading plugin:", error);
                    new Notice('Failed to reload plugin, see console');
                }
            },
        });
    }

    private validateAttachmentPath(vaultPath: string): boolean {
        const violation = this.folderAndFilenameManagement.getWindowsPathLengthViolation(vaultPath);
        if (!violation) {
            return true;
        }
        new Notice(
            `Image not added: the destination path is too long for Windows (${violation.length} characters). Paths must be shorter than ${violation.limit} characters. Shorten the destination folder or filename.\n${violation.absolutePath}`,
            15000
        );
        return false;
    }

    /**
     * Saves the original image in place of the converted one. The file gets
     * the extension of the original, so that its name matches its content.
     *
     * @param convertedFilename - The name that the converted image would get.
     * @returns The vault path to link to, or null when the path is not safe to write.
     */
    private async saveOriginalImage(
        file: File,
        destinationPath: string,
        convertedFilename: string,
        selectedFilenamePreset?: FilenamePreset
    ): Promise<string | null> {
        let filename = this.folderAndFilenameManagement.getFilenameForOriginal(convertedFilename, file);

        // The conflict rule was applied to the converted name. A name with
        // another extension is a new name, so apply the rule to it too.
        const isNewName = filename !== convertedFilename;
        if (isNewName && selectedFilenamePreset?.conflictResolution === "increment") {
            filename = await this.folderAndFilenameManagement.handleNameConflicts(destinationPath, filename, "increment");
        }

        const fullPath = this.folderAndFilenameManagement.combinePath(destinationPath, filename);
        if (isNewName && selectedFilenamePreset?.conflictResolution === "reuse") {
            const existingFile = this.app.vault.getAbstractFileByPath(fullPath);
            if (existingFile) {
                return existingFile.path;
            }
        }

        if (!this.validateAttachmentPath(fullPath)) {
            return null;
        }

        // The original keeps only the metadata that the setting allows.
        const fileBuffer = await transferMetadata(file, await file.arrayBuffer(), true, this.settings.metadataMode);
        const tfile = await this.createImageFile(fullPath, fileBuffer);
        return tfile ? tfile.path : null;
    }

    /**
     * Writes a dropped or pasted image to the vault and gives its file, or null, with a notice
     * that says why, when Obsidian gives none. Obsidian leaves a folder whose name starts with a
     * dot out of the vault, unless a plugin such as Unhide shows it: an image saved there is
     * written, but there is no file to link to (#305).
     */
    private async createImageFile(path: string, data: ArrayBuffer): Promise<TFile | null> {
        // Typed as a TFile, but null when Obsidian leaves the file out of the vault
        const tfile: TFile | null = await this.app.vault.createBinary(path, data);
        if (tfile) {
            return tfile;
        }
        const segments = path.split("/");
        const hiddenIndex = segments.findIndex((segment) => segment.startsWith("."));
        const name = segments[segments.length - 1];
        if (hiddenIndex === -1) {
            new Notice(`"${name}" was saved to "${path}", but Obsidian did not add it to the vault, so it can't be linked in the note.`, 15000);
        } else {
            const hidden = segments.slice(0, hiddenIndex + 1).join("/");
            const what = hiddenIndex === segments.length - 1 ? "files" : "folders";
            new Notice(`"${name}" was saved to "${hidden}", but Obsidian hides ${what} whose names start with a dot, so it can't be linked in the note. Save images to another folder, or turn on a plugin that shows hidden ${what}, such as Unhide.`, 15000);
        }
        return null;
    }

    /** "Toggle drop/paste": turns "Enable drop/paste" off or on. Off, Obsidian adds dropped and pasted images itself. */
    private async toggleDropPaste(): Promise<void> {
        this.settings.enableDropPaste = !this.settings.enableDropPaste;
        await this.saveSettings();
        new Notice(this.settings.enableDropPaste
            ? "Drop/paste turned on."
            : "Drop/paste turned off. Obsidian will handle dropped and pasted images.");
    }

    /** "Toggle conversion on drop/paste": turns conversion of dropped and pasted images off or on. */
    private async toggleDropPasteConversion(): Promise<void> {
        this.settings.enableDropPasteConversion = !this.settings.enableDropPasteConversion;
        await this.saveSettings();
        new Notice(this.settings.enableDropPasteConversion
            ? "Conversion turned on."
            : "Conversion turned off. Dropped and pasted images are saved as they are. Folder, filename and link presets still apply.");
    }

    /** "Skip conversion for next drop/paste": arms the skip, or cancels it when it is armed. */
    private toggleConversionSkip(): void {
        if (!this.conversionSkip.isArmed) {
            if (!this.settings.enableDropPaste) {
                new Notice("Drop/paste is off.");
                return;
            }
            if (!this.settings.enableDropPasteConversion) {
                new Notice("Conversion is already off.");
                return;
            }
        }
        new Notice(this.conversionSkip.toggle()
            ? "The next drop or paste will be saved without conversion."
            : "Skip cancelled.");
    }

    /**
     * Uses up "Skip conversion for next drop/paste" for a drop or paste the plugin takes, when it
     * is armed and the drop or paste holds an image that will be saved. Text, tables, files that
     * "Never process these filenames" names and empty images leave it armed. The handlers call it
     * before their first await, so two drops or pastes close together cannot both take it.
     */
    private takeConversionSkip(files: { type: string; file: File }[]): boolean {
        if (!this.conversionSkip.isArmed) return false;
        const savesAnImage = files.some(({ type, file }) =>
            file.size > 0 &&
            this.supportedImageFormats.isSupported(type, file.name) &&
            !this.folderAndFilenameManagement.matchesPatterns(file.name, this.settings.neverProcessFilenames)
        );
        if (!savesAnImage) return false;
        this.conversionSkip.consume();
        new Notice("Conversion skipped for this drop/paste.");
        return true;
    }

    /**
     * Whether a dropped or pasted image is converted, compressed and resized. Not while "Toggle
     * conversion on drop/paste" has conversion off, nor for a drop or paste that "Skip conversion
     * for next drop/paste" skips, nor when the conversion preset's skip patterns name the image.
     * The name the image is saved under and the bytes saved both follow this answer, so its
     * extension always fits.
     */
    private convertsImage(file: File, conversionPreset: ConversionPreset | undefined, skipConversion: boolean): boolean {
        if (!this.settings.enableDropPasteConversion || skipConversion) return false;
        return !(conversionPreset && this.folderAndFilenameManagement.shouldSkipConversion(file.name, conversionPreset));
    }

    private dropPasteRegisterEvents() {
        // On mobile DROP events are not supported, but lets still check as a precaution
        if (Platform.isMobile) return;

        // Drop event (Obsidian editor - primary handlers)
        this.registerEvent(
            this.app.workspace.on("editor-drop", async (evt: DragEvent, editor: Editor) => {
                // Read on each drop, so turning drop/paste off or on needs no reload
                if (evt.defaultPrevented || !this.settings.enableDropPaste) return;

                if (!evt.dataTransfer) {
                    console.warn("DataTransfer object is null initially. Cannot process drop event.");
                    return;
                }

                const fileData: { name: string, type: string, file: File }[] = [];
                for (let i = 0; i < evt.dataTransfer.files.length; i++) {
                    const file = evt.dataTransfer.files[i];
                    fileData.push({ name: file.name, type: file.type, file });
                }

                // Check if we should process these files
                const hasSupportedFiles = fileData.some(data =>
                    this.supportedImageFormats.isSupported(data.type, data.name) &&
                    !this.folderAndFilenameManagement.matchesPatterns(data.name, this.settings.neverProcessFilenames)
                );

                if (hasSupportedFiles) {
                    const pos = editor.posAtMouse(evt);
                    if (!pos) {
                        console.warn("Could not determine drop position");
                        return;
                    }
                    evt.preventDefault(); // Prevent default behavior

                    // We don't need setTimeout anymore since we're using the drop position
                    const skipConversion = this.takeConversionSkip(fileData);
                    await this.handleDrop(fileData, editor, evt, pos, skipConversion);
                }
            })
        );

        // --- Paste event handler ---
        this.registerEvent(
            this.app.workspace.on("editor-paste", async (evt: ClipboardEvent, editor: Editor) => {
                if (evt.defaultPrevented || !this.settings.enableDropPaste) return;

                if (!evt.clipboardData) {
                    console.warn("ClipboardData object is null. Cannot process paste event.");
                    return;
                }

                // Extract Clipboard Item Information
                const itemData: { kind: string, type: string, file: File | null }[] = [];
                for (let i = 0; i < evt.clipboardData.items.length; i++) {
                    const item = evt.clipboardData.items[i];
                    const file = item.kind === "file" ? item.getAsFile() : null;
                    itemData.push({ kind: item.kind, type: item.type, file });
                }

                // Check if we should process these items
                const hasSupportedItems = itemData.some(data =>
                    data.kind === "file" &&
                    data.file &&
                    this.supportedImageFormats.isSupported(data.type, data.file.name) &&
                    !this.folderAndFilenameManagement.matchesPatterns(data.file.name, this.settings.neverProcessFilenames)
                );

                if (hasSupportedItems) {
                    // Spreadsheet copies (Excel, Numbers, Google Sheets) put a rendered
                    // image AND the table itself on the clipboard. Let those fall through
                    // to the default paste so they become text/Markdown instead of an image.
                    const html = evt.clipboardData.getData?.("text/html") ?? "";
                    const plainText = evt.clipboardData.getData?.("text/plain") ?? "";
                    const hasTableContent = html.includes("<table") || plainText.includes("\t");

                    if (!hasTableContent) {
                        const cursor = editor.getCursor();
                        evt.preventDefault();
                        const skipConversion = this.takeConversionSkip(
                            itemData.flatMap(({ kind, type, file }) => (kind === "file" && file ? [{ type, file }] : []))
                        );
                        await this.handlePaste(itemData, editor, cursor, skipConversion);
                    }
                }
            })
        );
    }

    /**
     * Tells whether a dropped or pasted image has any bytes. An empty one is
     * not saved, and a notice says so: saved, it would be a 0-byte image behind
     * a broken link. On Windows the clipboard can give a screenshot as an empty
     * file (#398). The notice stays until it is clicked, so that a paste in the
     * middle of a meeting is not lost unseen.
     */
    private isNotEmpty(file: File, source: "drop" | "paste"): boolean {
        if (file.size > 0) {
            return true;
        }
        // A pasted image is named image.png whatever it is, so its name says nothing.
        new Notice(source === "paste"
            ? "The pasted image is empty (0 bytes), so it was not saved. Paste again, or take the screenshot again."
            : `"${file.name}" is empty (0 bytes), so it was not saved.`, 0);
        return false;
    }

    /**
     * The presets for one dropped or pasted image, or null when its question or window is cancelled.
     * The window supplies them when enabled; otherwise the current settings do.
     *
     * @param conversionOff - Whether the image is saved without conversion, so the window locks its conversion options.
     */
    private async choosePresets(image: File, conversionOff = false): Promise<ChosenPresets | null> {
        const { modalBehavior } = this.settings;
        let showModal = modalBehavior === "always";

        if (modalBehavior === "ask") {
            showModal = await new Promise<boolean>((resolve) => {
                new ConfirmDialog(
                    this.app,
                    "Show Preset Selection Modal?",
                    "Do you want to select presets for this image?",
                    "Yes",
                    () => resolve(true),
                    () => resolve(false)
                ).open();
            });
            if (!showModal) return null;
        }

        if (showModal) {
            return new Promise<ChosenPresets | null>((resolve) => {
                new AddImageWindow(this.app, this, image, conversionOff, resolve).open();
            });
        }

        // Use default presets from settings using the generic getter
        return {
            selectedConversionPreset: this.getPresetByName(
                this.settings.selectedConversionPreset,
                this.settings.conversionPresets,
                'Conversion'
            ),
            selectedFilenamePreset: this.getPresetByName(
                this.settings.selectedFilenamePreset,
                this.settings.filenamePresets,
                'Filename'
            ),
            selectedFolderPreset: this.getPresetByName(
                this.settings.selectedFolderPreset,
                this.settings.folderPresets,
                'Folder'
            ),
            selectedLinkFormatPreset: this.getPresetByName(
                this.settings.linkFormatSettings.selectedLinkFormatPreset,
                this.settings.linkFormatSettings.linkFormatPresets,
                'Link Format'
            ),
            selectedResizePreset: this.getPresetByName(
                this.settings.nonDestructiveResizeSettings.selectedResizePreset,
                this.settings.nonDestructiveResizeSettings.resizePresets,
                'Resize'
            ),
            caption: "",
        };
    }

    private async handleDrop(fileData: { name: string; type: string; file: File }[], editor: Editor, _evt: DragEvent, cursor: EditorPosition, skipConversion = false) {
        const images = fileData
            .filter(({ type, name }) => this.supportedImageFormats.isSupported(type, name))
            .map(({ file }) => file)
            .filter((file) => this.isNotEmpty(file, "drop"));
        await this.addImages(images, editor, cursor, skipConversion);
    }

    private async handlePaste(itemData: { kind: string; type: string; file: File | null }[], editor: Editor, cursor: EditorPosition, skipConversion = false) {
        const images = itemData
            .flatMap(({ kind, type, file }) => (kind === "file" && file && this.supportedImageFormats.isSupported(type, file.name) ? [file] : []))
            .filter((file) => this.isNotEmpty(file, "paste"));
        await this.addImages(images, editor, cursor, skipConversion);
    }

    /** Saves and links each image; a failure does not stop the others. */
    private async addImages(images: File[], editor: Editor, cursor: EditorPosition, skipConversion: boolean): Promise<void> {
        if (images.length === 0) return;
        const activeFile = this.app.workspace.getActiveFile();
        if (!activeFile) {
            new Notice('No active file detected');
            return;
        }

        await Promise.all(images.map(async (image) => {
            try {
                await this.addImage(image, activeFile, editor, cursor, skipConversion);
            } catch (error) {
                console.error("An unexpected error occurred:", this.getErrorMessage(error));
                new Notice('An unexpected error occurred. Check console for details.');
            }
        }));

        if (this.settings.enableImageCaptions) {
            this.captionManager?.refresh();
        }
    }

    private async addImage(file: File, activeFile: TFile, editor: Editor, cursor: EditorPosition, skipConversion: boolean): Promise<void> {
        // Closing the question or window cancels this image.
        const presets = await this.choosePresets(file, !this.settings.enableDropPasteConversion || skipConversion);
        if (!presets) return;
        const convert = this.convertsImage(file, presets.selectedConversionPreset, skipConversion);

        let destination: Awaited<ReturnType<FolderAndFilenameManagement["determineDestination"]>>;
        try {
            destination = await this.folderAndFilenameManagement.determineDestination(
                file,
                activeFile,
                presets.selectedConversionPreset,
                presets.selectedFilenamePreset,
                presets.selectedFolderPreset,
                convert
            );
        } catch (error) {
            console.error("Error determining destination and filename:", this.getErrorMessage(error));
            new Notice(`Failed to determine destination or filename for "${file.name}". Check console for details.`);
            return;
        }

        try {
            const linkPath = await this.saveImage(file, presets, destination, convert, skipConversion);
            if (linkPath === null) return;
            await this.insertLinkAtCursorPosition(editor, linkPath, cursor, presets.selectedLinkFormatPreset, presets.selectedResizePreset, presets.caption);
        } finally {
            // Release the reserved counter name whether saving or linking succeeded.
            if (destination.counterName) this.folderAndFilenameManagement.releaseCounterName(destination.counterName);
        }
    }

    /** Returns the path to link to, or null when there is nothing to add. */
    private async saveImage(
        file: File,
        { selectedConversionPreset, selectedFilenamePreset }: ChosenPresets,
        { destinationPath, newFilename: chosenFilename }: { destinationPath: string; newFilename: string },
        convert: boolean,
        skipConversion: boolean
    ): Promise<string | null> {
        const management = this.folderAndFilenameManagement;
        const { conflictResolution } = selectedFilenamePreset;
        const isRenameSkipped = management.shouldSkipRename(file.name, selectedFilenamePreset);
        let filename = chosenFilename;

        if (isRenameSkipped) {
            new Notice(`Skipped renaming/conversion of image "${file.name}" due to skip pattern match.`);
        } else if (conflictResolution === "increment") {
            try {
                filename = await management.handleNameConflicts(destinationPath, filename, "increment");
            } catch (error) {
                console.error("Error handling filename conflicts:", this.getErrorMessage(error));
                new Notice(`Error incrementing filename for "${file.name}". Check console for details.`);
                return null;
            }
        }

        // Reject an overlong path before creating its folder.
        const path = management.combinePath(destinationPath, filename);
        if (!this.validateAttachmentPath(path)) return null;
        try {
            await management.ensureFolderExists(destinationPath);
        } catch (error) {
            const message = this.getErrorMessage(error);
            if (!message.startsWith('Folder already exists')) {
                console.error("Error creating folder:", message);
                new Notice(`Failed to create folder "${destinationPath}". Check console for details.`);
                return null;
            }
        }

        const existingFile = this.app.vault.getAbstractFileByPath(path);
        if (isRenameSkipped) return existingFile?.path ?? null;
        if (existingFile && conflictResolution === "reuse") return existingFile.path;

        if (!convert) {
            if (this.settings.enableDropPasteConversion && !skipConversion) {
                new Notice(`Skipped conversion of image "${file.name}" due to skip pattern match in the conversion preset.`);
            }
            return (await this.createImageFile(path, await file.arrayBuffer()))?.path ?? null;
        }

        try {
            return await this.saveConvertedImage(file, destinationPath, filename, selectedConversionPreset, selectedFilenamePreset);
        } catch (error) {
            const message = this.getErrorMessage(error);
            console.error("Image processing failed:", message);
            if (message.includes("File already exists")) {
                new Notice(`Failed to process image: File "${filename}" already exists.`);
            } else if (message.includes("Invalid input file type")) {
                new Notice(`Failed to process image: Invalid input file type for "${file.name}".`);
            } else {
                new Notice(`Failed to process image "${file.name}": ${message}. Check console for details.`);
            }
            return null;
        }
    }

    /** Saves the converted image, or the original when conversion fails or saves too little. */
    private async saveConvertedImage(
        file: File,
        destinationPath: string,
        filename: string,
        conversionPreset: ConversionPreset | undefined,
        filenamePreset: FilenamePreset
    ): Promise<string | null> {
        const options = conversionPreset ?? this.settings;
        const converted = await convertImage(this.imageProcessor, file, options, this.settings);
        const revertPolicy = getRevertPolicy(this.settings, conversionPreset);
        const keepReason = reasonToKeepOriginal(file.size, converted, options.outputFormat, revertPolicy);

        // "Show size change" controls this notice for drop and paste.
        if (keepReason !== "notConverted" && this.settings.showSpaceSavedNotification) {
            this.showSizeComparisonNotification(file.size, converted.byteLength);
        }
        if (!keepReason) {
            const path = this.folderAndFilenameManagement.combinePath(destinationPath, filename);
            return (await this.createImageFile(path, converted))?.path ?? null;
        }

        if (keepReason === "notConverted") {
            new Notice(`"${file.name}" could not be converted to ${options.outputFormat}. The original image is used.`);
        } else {
            new Notice(`Using original image for "${file.name}" because ${describeSmallSaving(revertPolicy)}.`);
        }
        return this.saveOriginalImage(file, destinationPath, filename, filenamePreset);
    }

    private getErrorMessage(error: unknown): string {
        return error instanceof Error ? error.message : String(error);
    }

    // Helper function to insert link at the specified cursor position
    private async insertLinkAtCursorPosition(
        editor: Editor,
        linkPath: string,
        cursor: EditorPosition,
        selectedLinkFormatPreset?: LinkFormatPreset,
        selectedResizePreset?: NonDestructiveResizePreset,
        caption = ""
    ) {
        const activeFile = this.app.workspace.getActiveFile();

        // Use the passed presets or fall back to the plugin settings
        const linkFormatPresetToUse = selectedLinkFormatPreset || this.settings.linkFormatSettings.linkFormatPresets.find(
            (preset) => preset.name === this.settings.linkFormatSettings.selectedLinkFormatPreset
        );

        const resizePresetToUse = selectedResizePreset || this.settings.nonDestructiveResizeSettings.resizePresets.find(
            (preset) => preset.name === this.settings.nonDestructiveResizeSettings.selectedResizePreset
        );

        let formattedLink: string;
        try {
            // Await the result of formatLink
            formattedLink = await this.linkFormatter.formatLink(
                linkPath, // Pass the original linkPath
                linkFormatPresetToUse?.linkFormat || "wikilink",
                linkFormatPresetToUse?.pathFormat || "shortest",
                activeFile,
                resizePresetToUse, // Now using the selected resize preset
                caption
            );

            // In a table a "|" ends the cell, and a size's "|" would cut the link in two (#568): Obsidian reads
            // "\|" there. Live Preview's table editor escapes what goes in while its cell is open, but the link
            // goes in once the image is saved, and the cell may have closed by then.
            if (formattedLink.includes("|") && isInMarkdownTable((line) => editor.getLine(line), editor.lineCount(), cursor.line)) {
                formattedLink = escapeUnescapedPipes(formattedLink);
            }

            // ----- FRONT or BACK ---------
            // Insert the link at the saved cursor position
            // - FRONT:Keeps the cursor at the front by default (by doing nothing) when cursorLocation is "front"
            editor.replaceRange(formattedLink, cursor);

            // Use positive check for "back"
            // - We have to be carefull not to place it to the back 2 times.
            if (this.settings.dropPasteCursorLocation === "back") {
                editor.setCursor({
                    line: cursor.line,
                    ch: cursor.ch + formattedLink.length,
                });
            }
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            console.error('Failed to insert image link:', errorMessage);
            new Notice('Failed to insert image link. Check console for details.');
            return;
        }

        // Apply default alignment if enabled
        const defaultAlignment = this.ImageAlignmentManager?.getDefaultAlignment();
        if (defaultAlignment && activeFile && this.ImageAlignmentManager) {
            try {
                const alignmentAdded = await this.ImageAlignmentManager.ensureDefaultAlignment(
                    activeFile.path,
                    linkPath,
                    defaultAlignment.position,
                    defaultAlignment.wrap
                );

                // If alignment was added, refresh the view to apply it
                if (alignmentAdded) {
                    window.setTimeout(() => {
                        const currentFile = this.app.workspace.getActiveFile();
                        if (currentFile?.path === activeFile.path) {
                            this.ImageAlignmentManager?.applyAlignmentsToNote(activeFile.path)
                                .catch((err) => {
                                    const errorMessage = err instanceof Error ? err.message : String(err);
                                    console.error('Failed to apply alignments:', errorMessage);
                                });
                        }
                    }, 0);
                }
            } catch (error) {
                const errorMessage = error instanceof Error ? error.message : String(error);
                console.error('Failed to apply default alignment after insert:', errorMessage);
            }
        }
    }

    formatFileSize(bytes: number): string {
        if (bytes < 1024) {
            return `${bytes} bytes`;
        }
        if (bytes < 1024 * 1024) {
            return `${(bytes / 1024).toFixed(1)} KB`;
        }
        return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    }

    /**
     * Shows the image's size before and after processing. Drop and paste show it only while
     * "Show size change" is on; the Convert/compress and Process image windows always show it.
     */
    showSizeComparisonNotification(originalSize: number, newSize: number) {
        const originalSizeFormatted = this.formatFileSize(originalSize);
        const newSizeFormatted = this.formatFileSize(newSize);

        const percentChange = ((newSize - originalSize) / originalSize * 100).toFixed(1);
        const changeSymbol = newSize > originalSize ? '+' : '';

        const message = `${originalSizeFormatted} → ${newSizeFormatted} (${changeSymbol}${percentChange}%)`;
        new Notice(message);
    }

    getPresetByName<T extends { name: string }>(
        presetName: string,
        presetArray: T[],
        presetType: string
    ): T {
        const preset = presetArray.find(candidate => candidate.name === presetName);
        if (!preset) {
            console.warn(`${presetType} preset "${presetName}" not found, using default`);
            return presetArray[0];
        }
        return preset;
    }
}
