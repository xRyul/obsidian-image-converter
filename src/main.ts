import {
    Plugin,
    Editor,
    Platform,
    Notice,
    TFile,
    TFolder,
    EditorPosition,
    MarkdownFileInfo,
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
import { ProcessSingleImageModal } from "./ProcessSingleImageModal";
import { ProcessFolderModal } from "./ProcessFolderModal";
import { ProcessCurrentNote } from "./ProcessCurrentNote";
import { ProcessAllVaultModal } from "./ProcessAllVaultModal"
import { ImageCaptionManager } from "./ImageCaptionManager"
import { transferMetadata } from "./metadata/transferMetadata";
import { getRevertPolicy, reasonToKeepOriginal } from "./utils/keepOriginal";
import { migrateExecutablePaths, migrateRevertToOriginal } from "./settings/migrations";
import { loadOsAndPath } from "./utils/nodeModules";
import { isInMarkdownTable } from "./utils/markdownTables";
import { escapeUnescapedPipes } from "./utils/markdownPipes";
import { forgetSavedImageAddresses } from "./utils/refreshImageInView";
import { insertBeforeCursor, isInView, replaceRangeWithoutScrolling, viewOf } from "./utils/editorWithoutScrolling";

// Settings tab and all DEFAULTS
import {
    ImageConverterSettings,
    ConversionPreset,
    FilenamePreset,
    FolderPreset
} from "./settings/types";
import { DEFAULT_SETTINGS } from "./settings/defaults";
import { ImageConverterSettingTab } from "./settings/ImageConverterSettingTab";
import { ConfirmDialog } from "./settings/modals/ConfirmDialog";

import { PresetSelectionModal } from "./PresetSelectionModal";
import { ConversionSkip } from "./ConversionSkip";
import { PastePlace, PastePlaces } from "./PastePlaces";
import { toggleBodyClass } from './utils/windowBodies';

/** The presets a dropped or pasted image is saved with, and its caption. */
interface ChosenPresets {
    selectedConversionPreset: ConversionPreset;
    selectedFilenamePreset: FilenamePreset;
    selectedFolderPreset: FolderPreset;
    selectedLinkFormatPreset: LinkFormatPreset;
    selectedResizePreset: NonDestructiveResizePreset;
    /** The caption typed in the preset window, or "" for none. */
    caption: string;
}

/** A saved image's link, before it is put in the note. */
interface ImageLink {
    path: string;
    linkFormatPreset?: LinkFormatPreset;
    resizePreset?: NonDestructiveResizePreset;
    caption?: string;
}

/** Where the links of dropped or pasted images go. */
interface LinkTarget {
    place: PastePlace;
    /** Whether the editor is that of the note's tab, and not of a canvas card, say. */
    inTab: boolean;
}

export default class ImageConverterPlugin extends Plugin {
    declare settings: ImageConverterSettings;
    private readonly pastePlaces = new PastePlaces();
    /** The last links being put in a note. The next ones wait for them. */
    private linksInserted: Promise<void> = Promise.resolve();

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
    // Single Image Modal
    processSingleImageModal?: ProcessSingleImageModal;
    // Process whole fodler
    processFolderModal?: ProcessFolderModal;
    // Processcurrent note/canvas
    processCurrentNote?: ProcessCurrentNote;
    // ProcessAllVault
    processAllVaultModal?: ProcessAllVaultModal;
    // captions
    captionManager?: ImageCaptionManager;
    
    private processedImage: ArrayBuffer | null = null;
    private temporaryBuffers: (ArrayBuffer | Blob | null)[] = [];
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
                                new ProcessSingleImageModal(this.app, this, file).open();
                            });
                    });
                } else if (file instanceof TFolder) {
                    menu.addItem((item) => {
                        item.setTitle("Process all images in Folder")
                            .setIcon("cog")
                            .onClick(() => {
                                new ProcessFolderModal(this.app, this, file.path, this.batchImageProcessor).open();
                            });
                    });
                } else if (file instanceof TFile && (file.extension === 'md' || file.extension === 'canvas')) {
                    menu.addItem((item) => {
                        item.setTitle(`Process all images in ${file.extension === 'md' ? 'note' : 'canvas'}`)
                            .setIcon("cog")
                            .onClick(() => {
                                new ProcessCurrentNote(this.app, this, file, this.batchImageProcessor).open();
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
                new ProcessAllVaultModal(this.app, this, this.batchImageProcessor).open();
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
                if (activeFile) {
                    new ProcessCurrentNote(this.app, this, activeFile, this.batchImageProcessor).open();
                } else {
                    new Notice('No active file detected');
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

        // Clean up any open modals
        [
            this.processSingleImageModal,
            this.processFolderModal,
            this.processCurrentNote,
            this.processAllVaultModal
        ].forEach(modal => {
            if (modal?.close) modal.close();
        });

        this.processSingleImageModal = undefined;
        this.processFolderModal = undefined;
        this.processCurrentNote = undefined;
        this.processAllVaultModal = undefined;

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
            // Both steps run: each changes what it finds out of date
            const revertMigrated = migrateRevertToOriginal(loadedSettings, this.settings);
            const pathsMigrated = migrateExecutablePaths(loadedSettings, this.settings);
            if (revertMigrated || pathsMigrated) await this.saveSettings();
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
     * @param ownPaths - The paths the images of the same drop or paste are saved to.
     * @returns The vault path to link to, or null when the path is not safe to write.
     */
    private async saveOriginalImage(
        file: File,
        destinationPath: string,
        convertedFilename: string,
        ownPaths: Set<string>,
        selectedFilenamePreset?: FilenamePreset
    ): Promise<string | null> {
        let filename = this.folderAndFilenameManagement.getFilenameForOriginal(convertedFilename, file);

        // The conflict rule was applied to the converted name. A name with
        // another extension is a new name, so apply the rule to it too.
        const isNewName = filename !== convertedFilename;
        if (isNewName && selectedFilenamePreset) {
            filename = await this.folderAndFilenameManagement.handleNameConflicts(destinationPath, filename, selectedFilenamePreset.conflictResolution, ownPaths);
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

        this.registerEditorExtension(this.pastePlaces.extension);

        // Drop event (Obsidian editor - primary handlers)
        this.registerEvent(
            this.app.workspace.on("editor-drop", async (evt: DragEvent, editor: Editor, info: MarkdownView | MarkdownFileInfo) => {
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
                    await this.handleDrop(fileData, editor, evt, pos, skipConversion, info?.file);
                }
            })
        );

        // --- Paste event handler ---
        this.registerEvent(
            this.app.workspace.on("editor-paste", async (evt: ClipboardEvent, editor: Editor, info: MarkdownView | MarkdownFileInfo) => {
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
                        await this.handlePaste(itemData, editor, cursor, skipConversion, info?.file);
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
     * The presets one dropped or pasted image is saved with: those picked in the preset window
     * when "Show window" shows it, else the selected ones. Null when the image's question or preset
     * window closes without going on (Cancel, Escape, or the window closed without Apply): the
     * image is then not saved, and its drop or paste goes on with its other images.
     *
     * @param image - The dropped or pasted image, which the preset window shows.
     * @param conversionOff - Whether the image is saved without conversion, so the preset window
     * shows its conversion choices greyed out.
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
                new PresetSelectionModal(
                    this.app,
                    this.settings,
                    image,
                    (conversionPreset, filenamePreset, folderPreset, linkFormatPreset, resizePreset, caption) => {
                        resolve({
                            selectedConversionPreset: conversionPreset,
                            selectedFilenamePreset: filenamePreset,
                            selectedFolderPreset: folderPreset,
                            selectedLinkFormatPreset: linkFormatPreset,
                            selectedResizePreset: resizePreset,
                            caption,
                        });
                    },
                    this,
                    this.variableProcessor,
                    () => resolve(null),
                    conversionOff
                ).open();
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

    /**
     * @param skipConversion - Whether "Skip conversion for next drop/paste" skips this drop.
     * @param note - The note the editor shows. A drop can be on a pane that is not the active one.
     */
    private async handleDrop(fileData: { name: string; type: string; file: File }[], editor: Editor, evt: DragEvent, cursor: EditorPosition, skipConversion = false, note?: TFile | null) {

        // Step 1: Filter Supported Files
        // - Filter the incoming `fileData` to keep only the files that are supported by the plugin (using `isSupported`).
        const supportedFiles = fileData
            .filter(data => {
                // console.log(`Dropped file: ${data.name}, file.type: ${data.type}`);
                return this.supportedImageFormats.isSupported(data.type, data.name)
            })
            .map(data => data.file)
            .filter(file => this.isNotEmpty(file, "drop"));

        // Step 2: Check for Active File
        // - Return early if no supported files are found or if there's no active file in the Obsidian workspace.
        if (supportedFiles.length === 0) return;

        const activeFile = note ?? this.app.workspace.getActiveFile();
        if (!activeFile) {
            new Notice('No active file detected');
            return;
        }

        // Where the links go, also when another note is shown before all images are saved
        const target = this.linkTarget(editor, cursor, activeFile);
        // The link of each image that got one, at the image's own place, whichever is saved first
        const links: ImageLink[] = [];
        // The paths these images are saved to, so that no two images take the same one
        const ownPaths = new Set<string>();

        // Step 3: Map Files to Processing Promises
        // - Create an array of promises, each responsible for processing one file.
        // - This allows for sequential processing, avoiding concurrency issues.
        const filePromises = supportedFiles.map(async (file, index) => {
            // The name {counter:N} reserves for this image, freed as soon as it is saved or has
            // failed, not once the whole drop is done
            let counterName: string | undefined;
            try {
                // The presets this image is saved with. Without any, its question or preset window was
                // closed without going on, and the image is not saved.
                const presets = await this.choosePresets(file, !this.settings.enableDropPasteConversion || skipConversion);
                if (!presets) return;
                const {
                    selectedConversionPreset,
                    selectedFilenamePreset,
                    selectedFolderPreset,
                    selectedLinkFormatPreset,
                    selectedResizePreset,
                    caption,
                } = presets;
                const convert = this.convertsImage(file, selectedConversionPreset, skipConversion);

                // Step 3.2: Determine Destination and Filename
                // - Use the `determineDestination` function to calculate the destination path and new filename for the current file.
                let destinationPath: string;
                let newFilename: string;

                try {
                    ({ destinationPath, newFilename, counterName } = await this.folderAndFilenameManagement.determineDestination(
                        file,
                        activeFile,
                        selectedConversionPreset,
                        selectedFilenamePreset,
                        selectedFolderPreset,
                        convert
                    ));
                } catch (error) {
                    const errorMessage = error instanceof Error ? error.message : String(error);
                    console.error("Error determining destination and filename:", errorMessage);
                    new Notice(`Failed to determine destination or filename for "${file.name}". Check console for details.`);
                    return; // Resolve this promise (no further processing for this file)
                }

                // Step 3.3: Handle Filename Conflicts
                // - Check if a file with the same name already exists at the destination.
                // - Apply conflict resolution rules based on the selected filename preset (e.g., increment, reuse, or skip).
                const fullPath = `${destinationPath}/${newFilename}`;
                let existingFile = this.app.vault.getAbstractFileByPath(fullPath);
                let skipFurtherProcessing = false;

                if (selectedFilenamePreset && this.folderAndFilenameManagement.shouldSkipRename(file.name, selectedFilenamePreset)) {
                    new Notice(
                        `Skipped renaming/conversion of image "${file.name}" due to skip pattern match.`
                    );
                    skipFurtherProcessing = true;
                } else if (selectedFilenamePreset) {
                    try {
                        newFilename = await this.folderAndFilenameManagement.handleNameConflicts(
                            destinationPath,
                            newFilename,
                            selectedFilenamePreset.conflictResolution,
                            ownPaths
                        );
                        existingFile = this.app.vault.getAbstractFileByPath(
                            `${destinationPath}/${newFilename}`
                        );
                    } catch (error) {
                        const errorMessage = error instanceof Error ? error.message : String(error);
                        console.error("Error handling filename conflicts:", errorMessage);
                        new Notice(`Error incrementing filename for "${file.name}". Check console for details.`);
                        return; // Resolve this promise
                    }
                }

                const newFullPath = this.folderAndFilenameManagement.combinePath(destinationPath, newFilename);

                // Step 3.4: Reject unsafe paths before creating folders or writing the image.
                if (!this.validateAttachmentPath(newFullPath)) {
                    return;
                }

                try {
                    await this.folderAndFilenameManagement.ensureFolderExists(destinationPath);
                } catch (error) {
                    // Ignore "Folder already exists" error, but handle other errors.
                    const errorMessage = error instanceof Error ? error.message : String(error);
                    if (!errorMessage.startsWith('Folder already exists')) {
                        console.error("Error creating folder:", errorMessage);
                        new Notice(`Failed to create folder "${destinationPath}". Check console for details.`);
                        return; // Resolve this promise
                    }
                }

                // Step 3.5: Process, Reuse, or Skip
                if (!skipFurtherProcessing) {

                    // Step 3.5.1: Reuse Existing File (if applicable)
                    // - If a file exists and the preset is set to "reuse," link to the existing file and skip processing.
                    if (existingFile && selectedFilenamePreset && selectedFilenamePreset.conflictResolution === "reuse") {
                        links[index] = { path: existingFile.path, linkFormatPreset: selectedLinkFormatPreset, resizePreset: selectedResizePreset, caption };
                        return; // Resolve this promise
                    }


                    // Step 3.5.2: Save the image as it is when it is not converted: conversion is off,
                    // "Skip conversion for next drop/paste" skips this drop, or a skip pattern of the
                    // conversion preset names the image.
                    if (!convert) {
                        if (this.settings.enableDropPasteConversion && !skipConversion) {
                            new Notice(`Skipped conversion of image "${file.name}" due to skip pattern match in the conversion preset.`);
                        }

                        // Save the original file directly to the vault without any processing.
                        // const originalSize = file.size;
                        const fileBuffer = await file.arrayBuffer();
                        const tfile = await this.createImageFile(newFullPath, fileBuffer);
                        if (!tfile) return; // Resolve this promise

                        // Link to the newly created (but unprocessed) file.
                        links[index] = { path: tfile.path, linkFormatPreset: selectedLinkFormatPreset, resizePreset: selectedResizePreset, caption };

                    } else {
                        // Step 3.5.3: Process the Image (ONLY if not skipped)
                        // - Call the `processImage` function to perform image conversion based on the selected preset or default settings.
                        try {
                            const originalSize = file.size;  // Store original size
                            this.processedImage = await this.imageProcessor.processImage(
                                file,
                                selectedConversionPreset
                                    ? selectedConversionPreset.outputFormat
                                    : this.settings.outputFormat,
                                selectedConversionPreset
                                    ? selectedConversionPreset.quality / 100
                                    : this.settings.quality / 100,
                                selectedConversionPreset
                                    ? selectedConversionPreset.colorDepth
                                    : this.settings.colorDepth,
                                selectedConversionPreset
                                    ? selectedConversionPreset.resizeMode
                                    : this.settings.resizeMode,
                                selectedConversionPreset
                                    ? selectedConversionPreset.desiredWidth
                                    : this.settings.desiredWidth,
                                selectedConversionPreset
                                    ? selectedConversionPreset.desiredHeight
                                    : this.settings.desiredHeight,
                                selectedConversionPreset
                                    ? selectedConversionPreset.desiredLongestEdge
                                    : this.settings.desiredLongestEdge,
                                selectedConversionPreset
                                    ? selectedConversionPreset.enlargeOrReduce
                                    : this.settings.enlargeOrReduce,
                                selectedConversionPreset
                                    ? selectedConversionPreset.allowLargerFiles
                                    : this.settings.allowLargerFiles,
                                selectedConversionPreset, // Pass preset to ImageProcessor
                                this.settings
                            );


                            let linkPath: string;

                            // Step 3.5.4: Create the Image File in Vault
                            // - Create the new image file in the Obsidian vault using `createBinary`.
                            // Keep the original when the image was not converted, or when the
                            // conversion saves less than the minimum savings.
                            const outputFormat = selectedConversionPreset
                                ? selectedConversionPreset.outputFormat
                                : this.settings.outputFormat;
                            const revertPolicy = getRevertPolicy(this.settings, selectedConversionPreset);
                            const keepReason = reasonToKeepOriginal(originalSize, this.processedImage, outputFormat, revertPolicy);

                            // "Show size change" in the Drop/paste settings turns this notice off
                            if (keepReason !== "notConverted" && this.settings.showSpaceSavedNotification) {
                                this.showSizeComparisonNotification(originalSize, this.processedImage.byteLength);
                            }
                            if (keepReason) {
                                if (keepReason === "notConverted") {
                                    new Notice(`"${file.name}" could not be converted to ${outputFormat}. The original image is used.`);
                                } else {
                                    new Notice(`Using original image for "${file.name}" because size reduction was less than ${revertPolicy.minSavingsKB} KB.`);
                                }

                                // The original is saved with its own extension, not that of the converted image.
                                const originalPath = await this.saveOriginalImage(file, destinationPath, newFilename, ownPaths, selectedFilenamePreset);
                                if (originalPath === null) {
                                    return; // Resolve this promise
                                }
                                linkPath = originalPath;
                            } else {
                                // The converted image is used
                                const tfile = await this.createImageFile(newFullPath, this.processedImage);
                                if (!tfile) return; // Resolve this promise
                                linkPath = tfile.path;
                            }

                            // Step 3.5.5: Link to the newly created image file
                            links[index] = { path: linkPath, linkFormatPreset: selectedLinkFormatPreset, resizePreset: selectedResizePreset, caption };
                        } catch (error) {
                            // Step 3.5.6: Handle Image Processing Errors
                            // - Catch and display errors that occur during image processing.
                            const errorMessage = error instanceof Error ? error.message : String(error);
                            console.error("Image processing failed:", errorMessage);
                            if (error instanceof Error) {
                                if (error.message.includes("File already exists")) {
                                    new Notice(`Failed to process image: File "${newFilename}" already exists.`);
                                } else if (error.message.includes("Invalid input file type")) {
                                    new Notice(`Failed to process image: Invalid input file type for "${file.name}".`);
                                } else {
                                    new Notice(`Failed to process image "${file.name}": ${error.message}. Check console for details.`);
                                }
                            } else {
                                new Notice(`Failed to process image "${file.name}". Check console for details.`);
                            }
                            return; // Resolve this promise
                        } finally {
                            // Clear memory after processing
                            this.clearMemory();
                        }
                    }
                } else {
                    // Step 3.6: Handle Skipped Processing
                    // - If further processing is skipped due to filename conflict resolution, link to an existing file (if applicable).
                    if (existingFile) {
                        links[index] = { path: existingFile.path, linkFormatPreset: selectedLinkFormatPreset, resizePreset: selectedResizePreset, caption };
                    }
                }
            } catch (error) {
                // Step 3.7: Handle Unexpected Errors
                // - Catch and display any other unexpected errors that might occur.
                const errorMessage = error instanceof Error ? error.message : String(error);
                console.error("An unexpected error occurred:", errorMessage);
                new Notice('An unexpected error occurred. Check console for details.');
            } finally {
                if (counterName) this.folderAndFilenameManagement.releaseCounterName(counterName);
            }
        });

        // Step 4: Wait for All Promises to Complete
        // - Use `Promise.all` to wait for all the file processing promises to settle (either fulfilled or rejected).
        try {
            await Promise.all(filePromises);
        } finally {
            this.folderAndFilenameManagement.releasePaths(ownPaths);
        }

        // Step 5: Insert the Links
        // - Only now, so that they are in the order of the images, however long each one took.
        await this.insertLinks(links.filter(Boolean), target);

        if (this.settings.enableImageCaptions) {
            this.captionManager?.refresh();
        }
    }

    /** @param skipConversion - Whether "Skip conversion for next drop/paste" skips this paste. */
    private async handlePaste(itemData: { kind: string; type: string; file: File | null }[], editor: Editor, cursor: EditorPosition, skipConversion = false, note?: TFile | null) {
        // Step 1: Filter Supported Image Files
        // - Filter the pasted `itemData` to keep only supported image files.
        const supportedFiles = itemData
            .filter(data => data.kind === "file" && data.file &&
                this.supportedImageFormats.isSupported(data.type, data.file.name))
            .map(data => data.file!)
            .filter((file): file is File => file !== null)
            .filter(file => this.isNotEmpty(file, "paste"));

        // Step 2: Check for Active File
        // - Return early if no supported files are found or if there's no active file.
        if (supportedFiles.length === 0) return;

        const activeFile = note ?? this.app.workspace.getActiveFile();
        if (!activeFile) {
            new Notice('No active file detected');
            return;
        }

        // Where the links go, also when another note is shown before all images are saved
        const target = this.linkTarget(editor, cursor, activeFile);
        // The link of each image that got one, at the image's own place, whichever is saved first
        const links: ImageLink[] = [];
        // The paths these images are saved to, so that no two images take the same one
        const ownPaths = new Set<string>();

        // Step 3: Map Files to Processing Promises
        // - Create an array of promises, each responsible for processing one pasted file.
        const filePromises = supportedFiles.map(async (file, index) => {
            // The name {counter:N} reserves for this image, freed as soon as it is saved or has
            // failed, not once the whole paste is done
            let counterName: string | undefined;
            // The presets this image is saved with. Without any, its question or preset window was
            // closed without going on, and the image is not saved.
            const presets = await this.choosePresets(file, !this.settings.enableDropPasteConversion || skipConversion);
            if (!presets) return;
            const {
                selectedConversionPreset,
                selectedFilenamePreset,
                selectedFolderPreset,
                selectedLinkFormatPreset,
                selectedResizePreset,
                caption,
            } = presets;
            const convert = this.convertsImage(file, selectedConversionPreset, skipConversion);
            // Step 3.2: Determine Destination and Filename
            // - Calculate the destination path and new filename for the current file.
            try {
                let destinationPath: string;
                let newFilename: string;

                try {
                    ({ destinationPath, newFilename, counterName } = await this.folderAndFilenameManagement.determineDestination(
                        file,
                        activeFile,
                        selectedConversionPreset,
                        selectedFilenamePreset,
                        selectedFolderPreset,
                        convert
                    ));
                } catch (error) {
                    const errorMessage = error instanceof Error ? error.message : String(error);
                    console.error("Error determining destination and filename:", errorMessage);
                    new Notice(`Failed to determine destination or filename for "${file.name}". Check console for details.`);
                    return; // Resolve this promise
                }

                // Step 3.3: Handle Filename Conflicts
                // - Check for filename conflicts and apply conflict resolution rules.
                const fullPath = `${destinationPath}/${newFilename}`;
                let existingFile = this.app.vault.getAbstractFileByPath(fullPath);
                let skipFurtherProcessing = false;

                if (
                    selectedFilenamePreset &&
                    this.folderAndFilenameManagement.shouldSkipRename(
                        file.name,
                        selectedFilenamePreset
                    )
                ) {
                    new Notice(
                        `Skipped renaming/conversion of image "${file.name}" due to skip pattern match.`
                    );
                    skipFurtherProcessing = true;
                } else if (selectedFilenamePreset) {
                    try {
                        newFilename = await this.folderAndFilenameManagement.handleNameConflicts(
                            destinationPath,
                            newFilename,
                            selectedFilenamePreset.conflictResolution,
                            ownPaths
                        );
                        existingFile = this.app.vault.getAbstractFileByPath(
                            `${destinationPath}/${newFilename}`
                        );
                    } catch (error) {
                        const errorMessage = error instanceof Error ? error.message : String(error);
                        console.error("Error handling filename conflicts:", errorMessage);
                        new Notice(`Error incrementing filename for "${file.name}". Check console for details.`);
                        return; // Resolve this promise
                    }
                }

                const newFullPath = this.folderAndFilenameManagement.combinePath(destinationPath, newFilename);

                // Step 3.4: Reject unsafe paths before creating folders or writing the image.
                if (!this.validateAttachmentPath(newFullPath)) {
                    return;
                }

                try {
                    await this.folderAndFilenameManagement.ensureFolderExists(destinationPath);
                } catch (error) {
                    const errorMessage = error instanceof Error ? error.message : String(error);
                    if (!errorMessage.startsWith('Folder already exists')) {
                        console.error("Error creating folder:", errorMessage);
                        new Notice(`Failed to create folder "${destinationPath}". Check console for details.`);
                        return; // Resolve this promise
                    }
                }

                // Step 3.5: Process, Reuse, or Skip
                if (!skipFurtherProcessing) {
                    // Step 3.5.1: Reuse Existing File (if applicable)
                    // - If the file exists and the preset is set to "reuse," link to the existing file.
                    if (existingFile && selectedFilenamePreset && selectedFilenamePreset.conflictResolution === "reuse") {
                        links[index] = { path: existingFile.path, linkFormatPreset: selectedLinkFormatPreset, resizePreset: selectedResizePreset, caption };
                        return;
                    }

                    // Step 3.5.2: Save the image as it is when it is not converted: conversion is off,
                    // "Skip conversion for next drop/paste" skips this paste, or a skip pattern of the
                    // conversion preset names the image.
                    if (!convert) {
                        if (this.settings.enableDropPasteConversion && !skipConversion) {
                            new Notice(`Skipped conversion of image "${file.name}" due to skip pattern match in the conversion preset.`);
                        }

                        // Save the original file directly to the vault without any processing.
                        // const originalSize = file.size;
                        const fileBuffer = await file.arrayBuffer();
                        const tfile = await this.createImageFile(newFullPath, fileBuffer);
                        if (!tfile) return; // Resolve this promise

                        // Link to the newly created (unprocessed) file.
                        links[index] = { path: tfile.path, linkFormatPreset: selectedLinkFormatPreset, resizePreset: selectedResizePreset, caption };
                    } else {
                        // Step 3.5.3: Process the Image (ONLY if not skipped)
                        // - Process the image using the selected or default settings.
                        try {
                            const originalSize = file.size;
                            this.processedImage = await this.imageProcessor.processImage(
                                file,
                                selectedConversionPreset
                                    ? selectedConversionPreset.outputFormat
                                    : this.settings.outputFormat,
                                selectedConversionPreset
                                    ? selectedConversionPreset.quality / 100
                                    : this.settings.quality / 100,
                                selectedConversionPreset
                                    ? selectedConversionPreset.colorDepth
                                    : this.settings.colorDepth,
                                selectedConversionPreset
                                    ? selectedConversionPreset.resizeMode
                                    : this.settings.resizeMode,
                                selectedConversionPreset
                                    ? selectedConversionPreset.desiredWidth
                                    : this.settings.desiredWidth,
                                selectedConversionPreset
                                    ? selectedConversionPreset.desiredHeight
                                    : this.settings.desiredHeight,
                                selectedConversionPreset
                                    ? selectedConversionPreset.desiredLongestEdge
                                    : this.settings.desiredLongestEdge,
                                selectedConversionPreset
                                    ? selectedConversionPreset.enlargeOrReduce
                                    : this.settings.enlargeOrReduce,
                                selectedConversionPreset
                                    ? selectedConversionPreset.allowLargerFiles
                                    : this.settings.allowLargerFiles,
                                selectedConversionPreset, // Pass preset to ImageProcessor
                                this.settings
                            );

                            let linkPath: string;
                            // Step 3.5.4: Create the Image File in Vault
                            // - Create the new image file in the Obsidian vault using `createBinary`.
                            // Keep the original when the image was not converted, or when the
                            // conversion saves less than the minimum savings.
                            const outputFormat = selectedConversionPreset
                                ? selectedConversionPreset.outputFormat
                                : this.settings.outputFormat;
                            const revertPolicy = getRevertPolicy(this.settings, selectedConversionPreset);
                            const keepReason = reasonToKeepOriginal(originalSize, this.processedImage, outputFormat, revertPolicy);

                            // "Show size change" in the Drop/paste settings turns this notice off
                            if (keepReason !== "notConverted" && this.settings.showSpaceSavedNotification) {
                                this.showSizeComparisonNotification(originalSize, this.processedImage.byteLength);
                            }
                            if (keepReason) {
                                if (keepReason === "notConverted") {
                                    new Notice(`"${file.name}" could not be converted to ${outputFormat}. The original image is used.`);
                                } else {
                                    new Notice(`Using original image for "${file.name}" because size reduction was less than ${revertPolicy.minSavingsKB} KB.`);
                                }

                                // The original is saved with its own extension, not that of the converted image.
                                const originalPath = await this.saveOriginalImage(file, destinationPath, newFilename, ownPaths, selectedFilenamePreset);
                                if (originalPath === null) {
                                    return; // Resolve this promise
                                }
                                linkPath = originalPath;
                            } else {
                                // The converted image is used
                                const tfile = await this.createImageFile(newFullPath, this.processedImage);
                                if (!tfile) return; // Resolve this promise
                                linkPath = tfile.path;
                            }

                            // Step 3.5.5: Link to the new image
                            links[index] = { path: linkPath, linkFormatPreset: selectedLinkFormatPreset, resizePreset: selectedResizePreset, caption };
                        } catch (error) {
                            // Step 3.5.6: Handle Image Processing Errors
                            // - Handle errors during image processing.
                            const errorMessage = error instanceof Error ? error.message : String(error);
                            console.error("Image processing failed:", errorMessage);
                            if (error instanceof Error) {
                                if (error.message.includes("File already exists")) {
                                    new Notice(`Failed to process image: File "${newFilename}" already exists.`);
                                } else if (error.message.includes("Invalid input file type")) {
                                    new Notice(`Failed to process image: Invalid input file type for "${file.name}".`);
                                } else {
                                    new Notice(`Failed to process image "${file.name}": ${error.message}. Check console for details.`);
                                }
                            } else {
                                new Notice(`Failed to process image "${file.name}". Check console for details.`);
                            }
                            return; // Resolve this promise
                        }
                    }
                } else {
                    // Step 3.6: Handle Skipped Processing
                    // - If skipping, link to an existing file or do nothing.
                    if (existingFile) {
                        links[index] = { path: existingFile.path, linkFormatPreset: selectedLinkFormatPreset, resizePreset: selectedResizePreset, caption };
                    }
                }
            } catch (error) {
                // Step 3.7: Handle Unexpected Errors
                const errorMessage = error instanceof Error ? error.message : String(error);
                console.error("An unexpected error occurred:", errorMessage);
                new Notice('An unexpected error occurred. Check console for details.');
            } finally {
                if (counterName) this.folderAndFilenameManagement.releaseCounterName(counterName);
                // Clear memory after processing
                this.clearMemory();
            }
        });

        // Step 4: Wait for All Promises to Complete
        // - Wait for all file processing promises to settle.
        try {
            await Promise.all(filePromises);
        } finally {
            this.folderAndFilenameManagement.releasePaths(ownPaths);
        }

        // Step 5: Insert the Links
        // - Only now, so that they are in the order of the images, however long each one took.
        await this.insertLinks(links.filter(Boolean), target);

        if (this.settings.enableImageCaptions) {
            this.captionManager?.refresh();
        }
    }

    /** The editor of a tab that shows the note for editing: `preferred` if it does, or else another's, or null. */
    private editorShowing(note: TFile, preferred: Editor): Editor | null {
        const editors = this.app.workspace.getLeavesOfType("markdown")
            .map(({ view }) => view)
            .filter((view) => view instanceof MarkdownView && view.file === note && view.getMode() === "source")
            .map((view) => (view as MarkdownView).editor);
        return editors.includes(preferred) ? preferred : editors[0] ?? null;
    }

    private linkTarget(editor: Editor, cursor: EditorPosition, note: TFile): LinkTarget {
        const inTab = this.editorShowing(note, editor) === editor;
        const place = this.pastePlaces.add(editor, note, cursor, () => !inTab || this.editorShowing(note, editor) === editor);
        return { place, inTab };
    }

    /** Inserts the links of a drop or paste, after those of any other that are going in. */
    private insertLinks(links: ImageLink[], target: LinkTarget): Promise<void> {
        const inserted = this.linksInserted
            .then(() => this.insertLinksNow(links, target))
            .finally(() => this.pastePlaces.delete(target.place));
        this.linksInserted = inserted.catch(() => undefined);
        return inserted;
    }

    /**
     * Inserts the links one after the other, in their order, where the images were dropped or pasted, in one change:
     * the cell of an open Live Preview table is drawn anew after each, and takes no other.
     */
    private async insertLinksNow(links: ImageLink[], { place, inTab }: LinkTarget) {
        const { editor, note } = place;
        // All links are ready before they go in, so that nothing typed meanwhile gets between them
        const formattedLinks = await Promise.all(links.map((link) => this.formatImageLink(link, note)));
        const inserted = links.filter((_, index) => formattedLinks[index] !== null);
        if (!inserted.length) return;
        const text = formattedLinks.join("");

        try {
            // The tab may show another note by now, and its editor would put the links in that one
            const shownIn = inTab ? this.editorShowing(note, editor) : editor;
            const together = this.pastePlaces.togetherWith(place);
            if (shownIn) {
                const written = await this.insertInEditor(shownIn, text, place);
                this.pastePlaces.keepOrder(place, together, written, (line) => shownIn.getLine(line));
            } else {
                await this.app.vault.process(note, (content) => {
                    const lines = content.split("\n");
                    // Without the end of a Windows line ending
                    const getLine = (line: number) => (lines[line] ?? "").replace(/\r$/, "");
                    // At the end of a line or a note that got shorter meanwhile
                    const line = Math.min(place.at.line, lines.length - 1);
                    const ch = Math.min(line === place.at.line ? place.at.ch : Infinity, getLine(line).length);
                    const written = this.escapedForTable(text, { getLine, lineCount: () => lines.length }, line);
                    lines[line] = lines[line].slice(0, ch) + written + lines[line].slice(ch);
                    this.pastePlaces.keepOrder(place, together, written, getLine);
                    return lines.join("\n");
                });
            }
        } catch (error) {
            this.reportLinkFailure(error);
            return;
        }

        for (const { path } of inserted) {
            await this.applyDefaultAlignment(path, note);
        }
    }

    /** In a table a "|" ends the cell, and a size's "|" would cut the link in two (#568): Obsidian reads "\|" there. */
    private escapedForTable(text: string, note: Pick<Editor, "getLine" | "lineCount">, line: number): string {
        return text.includes("|") && isInMarkdownTable((at) => note.getLine(at), note.lineCount(), line) ? escapeUnescapedPipes(text) : text;
    }

    /**
     * Puts the links in the note an editor shows, and gives them as the note has them. The text cursor goes after
     * them if it is set to, unless it was moved meanwhile, and the note is not scrolled if it was scrolled away.
     */
    private async insertInEditor(editor: Editor, text: string, place: PastePlace): Promise<string> {
        const { at } = place;
        const written = this.escapedForTable(text, editor, at.line);
        const moveCursor = this.settings.dropPasteCursorLocation === "back" && editor === place.editor && place.hasCursorStayed();
        // Not in Obsidian's API: whether a cell of a Live Preview table is open, which has an editor of its own
        const isCellOpen = Boolean((editor as unknown as { inTableCell?: boolean }).inTableCell);
        const view = viewOf(editor);
        const before = view?.state.doc;

        if (isCellOpen && moveCursor && place.isAtCursor()) {
            // Into the cell's own editor, which moves the cursor and escapes each "|" itself
            editor.replaceSelection(text);
        } else if (moveCursor && !isCellOpen) {
            insertBeforeCursor(editor, written, at, isInView(editor, at));
        } else {
            replaceRangeWithoutScrolling(editor, written, at);
        }

        if (isCellOpen) {
            // The note has what goes in an open cell only a moment later, and the next links have to wait for it
            for (let i = 0; i < 100 && view && view.state.doc === before; i++) await sleep(10);
            if (view && view.state.doc === before) throw new Error("The table cell did not take the links.");
        }
        return written;
    }

    private reportLinkFailure(error: unknown) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        console.error('Failed to insert image link:', errorMessage);
        new Notice('Failed to insert image link. Check console for details.');
    }

    /** The link as it goes into the note, or null, with a notice, when it can't be made. */
    private async formatImageLink(link: ImageLink, note: TFile): Promise<string | null> {
        // Use the passed presets or fall back to the plugin settings
        const linkFormatPresetToUse = link.linkFormatPreset || this.settings.linkFormatSettings.linkFormatPresets.find(
            (preset) => preset.name === this.settings.linkFormatSettings.selectedLinkFormatPreset
        );

        const resizePresetToUse = link.resizePreset || this.settings.nonDestructiveResizeSettings.resizePresets.find(
            (preset) => preset.name === this.settings.nonDestructiveResizeSettings.selectedResizePreset
        );

        try {
            // Await the result of formatLink
            return await this.linkFormatter.formatLink(
                link.path, // Pass the original linkPath
                linkFormatPresetToUse?.linkFormat || "wikilink",
                linkFormatPresetToUse?.pathFormat || "shortest",
                note,
                resizePresetToUse, // Now using the selected resize preset
                link.caption
            );
        } catch (error) {
            this.reportLinkFailure(error);
            return null;
        }
    }

    private async applyDefaultAlignment(linkPath: string, note: TFile) {
        // Apply default alignment if enabled
        const defaultAlignment = this.ImageAlignmentManager?.getDefaultAlignment();
        if (defaultAlignment && this.ImageAlignmentManager) {
            try {
                const alignmentAdded = await this.ImageAlignmentManager.ensureDefaultAlignment(
                    note.path,
                    linkPath,
                    defaultAlignment.position,
                    defaultAlignment.wrap
                );

                // If alignment was added, refresh the view to apply it
                if (alignmentAdded) {
                    window.setTimeout(() => {
                        const currentFile = this.app.workspace.getActiveFile();
                        if (currentFile?.path === note.path) {
                            this.ImageAlignmentManager?.applyAlignmentsToNote(note.path)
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

    private formatFileSize(bytes: number): string {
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

    private clearMemory() {
        // Clear the processed image buffer
        if (this.processedImage) {
            this.processedImage = null;
        }

        // Following might be pointless, but lets do it still  - clear any ArrayBuffers or Blobs in memory
        if (this.temporaryBuffers) {
            for (let i = 0; i < this.temporaryBuffers.length; i++) {
                this.temporaryBuffers[i] = null;
            }
            this.temporaryBuffers = [];
        }
    }
}
