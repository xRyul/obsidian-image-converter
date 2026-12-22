import { Modal, Notice, App, Setting, ButtonComponent, DropdownComponent, TextComponent } from "obsidian";
import {
    ImageConverterSettings,
    ConversionPreset,
    FilenamePreset,
    FolderPreset,
    GlobalPreset
} from "./settings/types";
import { AvailableVariablesModal } from "./settings/modals/AvailableVariablesModal";
import { LinkFormatPreset } from "./settings/LinkFormatSettings";
import { NonDestructiveResizePreset } from "./settings/NonDestructiveResizeSettings";
import { VariableProcessor } from "./VariableProcessor";
import { hasCounter, validateFolderTemplate } from "./FolderAndFilenameManagement";
import ImageConverterPlugin from "./main";

export class PresetSelectionModal extends Modal {
    private variableProcessor: VariableProcessor;

    private selectedConversionPreset: ConversionPreset;
    private selectedFilenamePreset: FilenamePreset;
    private selectedFolderPreset: FolderPreset;
    private selectedLinkFormatPreset: LinkFormatPreset;
    private selectedResizePreset: NonDestructiveResizePreset;

    private conversionQualitySetting: Setting | null = null;

    private selectedGlobalPreset: GlobalPreset | null = null;

    private folderPresetDropdown!: Setting;
    private filenamePresetDropdown!: Setting;
    private conversionPresetDropdown!: Setting;
    private linkFormatPresetDropdown!: Setting;
    private resizePresetDropdown!: Setting;

    private customFilenameText: TextComponent | null = null;
    private customFolderText: TextComponent | null = null;
    /** The caption field, there only while captions are on */
    private captionText: TextComponent | null = null;
    /** The address the window shows its image from, until it closes */
    private imageUrl: string | null = null;

    private previewContainer: HTMLDivElement | null = null;
    private updateTimeout: number | null = null;

    // Processing card toggle state
    private isProcessingCardExpanded = false;
    private processingCardContent: HTMLElement | null = null;
    private processingCardPreview: HTMLElement | null = null;
    private processingCardChevron: HTMLElement | null = null;

    // Session-only custom template overrides (NOT saved to presets)
    // These store user-entered custom text that temporarily overrides preset templates
    // without modifying the original preset objects stored in settings
    private temporaryCustomFolderOverride = "";      // Custom folder path typed by user this session
    private temporaryCustomFilenameOverride = "";    // Custom filename template typed by user this session
    private applied = false;

    constructor(
        app: App,
        private settings: ImageConverterSettings,
        /** The dropped or pasted image the window is for. Several dropped together each open one. */
        private image: File,
        private onApply: (
            conversionPreset: ConversionPreset,
            filenamePreset: FilenamePreset,
            folderPreset: FolderPreset,
            linkFormatPreset: LinkFormatPreset,
            resizePreset: NonDestructiveResizePreset,
            /** As typed, or "" for none */
            caption: string
        ) => void,
        private plugin: ImageConverterPlugin,
        variableProcessor: VariableProcessor,
        /** Called when the window closes without Apply: Escape, its close button or Edit presets. */
        private onCancel?: () => void,
        /**
         * Whether the image is saved without conversion: "Toggle conversion on drop/paste" has it off,
         * or "Skip conversion for next drop/paste" skips its drop or paste. The format and quality are then greyed out.
         */
        private conversionOff = false
    ) {
        super(app);
        this.variableProcessor = variableProcessor;

        this.selectedGlobalPreset = this.settings.globalPresets.find(
            (preset) => preset.name === this.settings.selectedGlobalPreset
        ) || null;

        // Initialize selected presets with current settings or defaults
        this.selectedConversionPreset = this.plugin.getPresetByName(
            this.settings.selectedConversionPreset,
            this.settings.conversionPresets,
            'Conversion'
        );

        this.selectedFilenamePreset = this.plugin.getPresetByName(
            this.settings.selectedFilenamePreset,
            this.settings.filenamePresets,
            'Filename'
        );

        this.selectedFolderPreset = this.plugin.getPresetByName(
            this.settings.selectedFolderPreset,
            this.settings.folderPresets,
            'Folder'
        );

        this.selectedLinkFormatPreset = this.plugin.getPresetByName(
            this.settings.linkFormatSettings.selectedLinkFormatPreset,
            this.settings.linkFormatSettings.linkFormatPresets,
            'LinkFormat'
        );

        this.selectedResizePreset = this.plugin.getPresetByName(
            this.settings.nonDestructiveResizeSettings.selectedResizePreset,
            this.settings.nonDestructiveResizeSettings.resizePresets,
            'Resize'
        );

        // Initialize session state from saved state (if available) or from current preset templates
        this.initializeSessionState();
    }

    /**
     * Initializes session state for custom overrides without modifying original presets.
     * This restores any previously saved custom text from the modalSessionState or uses preset defaults.
     */
    private initializeSessionState(): void {
        // Load from saved session state if available, otherwise use current preset templates
        const sessionState = this.settings.modalSessionState;
        
        // Initialize folder override
        if (sessionState?.customFolderOverride !== undefined) {
            this.temporaryCustomFolderOverride = sessionState.customFolderOverride;
        } else if (this.selectedFolderPreset.customTemplate) {
            this.temporaryCustomFolderOverride = this.selectedFolderPreset.customTemplate;
        }

        // Initialize filename override  
        if (sessionState?.customFilenameOverride !== undefined) {
            this.temporaryCustomFilenameOverride = sessionState.customFilenameOverride;
        } else if (this.selectedFilenamePreset.customTemplate) {
            this.temporaryCustomFilenameOverride = this.selectedFilenamePreset.customTemplate;
        }
    }

    /**
     * Saves current session state to settings for persistence across modal sessions.
     * This allows custom text to be preserved when reopening the modal.
     */
    private saveSessionState(): void {
        // Ensure modalSessionState object exists
        if (!this.settings.modalSessionState) {
            this.settings.modalSessionState = {
                customFolderOverride: "",
                customFilenameOverride: ""
            };
        }

        // Save current session overrides to settings
        this.settings.modalSessionState.customFolderOverride = this.temporaryCustomFolderOverride;
        this.settings.modalSessionState.customFilenameOverride = this.temporaryCustomFilenameOverride;

        // Save settings to persist the state
        void this.plugin.saveSettings();
    }

    /**
     * Opens the window with the text of its filename field selected, so a name can be typed at once. Obsidian
     * gives the focus to the window's first button as it opens, so the field takes it straight after, not on a
     * timer: images dropped together each open a window, and one behind that took the focus later sent it to
     * the first button of the window in front. When that one closes, Obsidian gives this field the focus back.
     */
    open() {
        super.open();
        this.customFilenameText?.inputEl.focus();
        this.customFilenameText?.inputEl.select();
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass("image-converter-preset-selection-modal");

        // Compact single-column layout
        const mainContainer = contentEl.createDiv("image-converter-compact-container");
        
        // Compact header with title and mini global preset
        this.createCompactHeader(mainContainer);

        this.createImageRow(mainContainer);
        
        // Input section with inline presets
        this.createCompactInputSection(mainContainer);

        // As in the right-click menu, whose caption field shows only while captions are on
        if (this.settings.enableImageCaptions) this.createCaptionInput(mainContainer);
        
        // Processing options in compact grid
        this.createCompactProcessingSection(mainContainer);
        
        // Compact preview
        this.createCompactPreview(mainContainer);
        
        // Action buttons
        this.createActionButtons(mainContainer);

        // Initialize preview
        void this.updatePreviews();
    }

    private createCompactHeader(container: HTMLElement) {
        const header = container.createDiv("image-converter-compact-header");
        
        // Title on the left
        header.createEl("h2", { 
            text: "Image Converter",
            cls: "image-converter-compact-title"
        });
        
        // Variables button in the middle
        const variablesButton = header.createDiv("image-converter-variables-header");
        new Setting(variablesButton)
            .addButton((button) => {
                button
                    .setButtonText("{Variables}")
                    .setTooltip("Show available variables")
                    .onClick(() => this.showAvailableVariables());
                button.buttonEl.addClass("image-converter-variables-header-btn");
            });
        
        // Global preset dropdown on the right
        const globalMini = header.createDiv("image-converter-global-mini");
        this.createGlobalPresetDropdown(globalMini);
    }

    /** Which image the window is for: a pasted image is always named "image.png", so a small picture of it too. */
    private createImageRow(container: HTMLElement) {
        const row = container.createDiv("image-converter-modal-image");
        this.imageUrl = URL.createObjectURL(this.image);
        const picture = row.createEl("img", {
            cls: "image-converter-modal-image-picture",
            attr: { src: this.imageUrl, alt: "" },
        });
        // Obsidian cannot draw HEIC or TIFF: the image's name alone then, not a broken picture
        picture.onerror = () => picture.remove();
        row.createSpan({ text: this.image.name, cls: "image-converter-modal-image-name" });
    }

    /**
     * The caption that goes in the image's link. Unlike the folder and filename, it is not remembered for the
     * next image: it describes this one.
     */
    private createCaptionInput(container: HTMLElement) {
        // A label around its field, not one for its id: the windows of images dropped together would share the id
        const group = container.createEl("label", { cls: "image-converter-compact-input-group image-converter-caption-input-group" });
        group.createDiv("image-converter-label-dropdown-row").createDiv({ text: "💬 Caption", cls: "image-converter-group-label" });
        const setting = new Setting(group.createDiv("image-converter-input-row"))
            .setClass("image-converter-text-setting")
            .addText((text) => {
                this.captionText = text;
                text.setPlaceholder("Shown under the image");
                text.inputEl.addClass("image-converter-full-width-input");
                text.inputEl.addClass("image-converter-modal-caption");
            });
        setting.settingEl.addClass("image-converter-text-setting-item");
        setting.settingEl.addClass("image-converter-hide-name-desc");
    }

    private createCompactInputSection(container: HTMLElement) {
        const inputSection = container.createDiv("image-converter-compact-inputs");
        
        // Folder input with inline preset
        this.createCompactInputWithPreset(
            inputSection,
            "📂 Folder",
            "Temporarily overwrite path defined in selected preset e.g.: assets/{YYYY}/{MM}",
            this.selectedFolderPreset,
            this.settings.folderPresets,
            (text) => { this.customFolderText = text; },
            (value) => {
                this.selectedFolderPreset = this.settings.folderPresets.find(preset => preset.name === value) || this.settings.folderPresets[0];
                
                // Update session override and UI when preset changes
                this.temporaryCustomFolderOverride = this.selectedFolderPreset.customTemplate || "";
                if (this.customFolderText) {
                    this.customFolderText.setValue(this.temporaryCustomFolderOverride);
                }
                void this.updatePreviews();
            },
            (setting) => { this.folderPresetDropdown = setting; }
        );

        // Filename input with inline preset
        this.createCompactInputWithPreset(
            inputSection,
            "📄 Filename", 
            "e.g., {imagename}-{timestamp}",
            this.selectedFilenamePreset,
            this.settings.filenamePresets,
            (text) => { this.customFilenameText = text; },
            (value) => {
                this.selectedFilenamePreset = this.settings.filenamePresets.find(preset => preset.name === value) || this.settings.filenamePresets[0];
                
                // Update session override and UI when preset changes
                this.temporaryCustomFilenameOverride = this.selectedFilenamePreset.customTemplate || "";
                if (this.customFilenameText) {
                    this.customFilenameText.setValue(this.temporaryCustomFilenameOverride);
                }
                void this.updatePreviews();
            },
            (setting) => { this.filenamePresetDropdown = setting; }
        );

    }

    private createCompactInputWithPreset<T extends { name: string, customTemplate?: string }>(
        container: HTMLElement,
        label: string,
        placeholder: string,
        selectedPreset: T,
        presets: T[],
        onTextCreated: (text: TextComponent) => void,
        onPresetChange: (value: string) => void,
        onSettingCreated: (setting: Setting) => void
    ) {
        const group = container.createDiv("image-converter-compact-input-group");
        
        // Row 1: Label and Dropdown
        const labelRow = group.createDiv("image-converter-label-dropdown-row");
        
        // Label on the left
        labelRow.createDiv({
            text: label,
            cls: "image-converter-group-label"
        });
          // Preset dropdown on the right
        const presetContainer = labelRow.createDiv("image-converter-preset-dropdown-container");
        const setting = new Setting(presetContainer)
            .setClass("image-converter-preset-dropdown-setting")
            .addDropdown((dropdown) => {
                presets.forEach((preset) => {
                    dropdown.addOption(preset.name, preset.name);
                });
                dropdown.setValue(selectedPreset.name);
                dropdown.onChange(onPresetChange);
                
                // Apply compact styling to the dropdown using CSS classes
                dropdown.selectEl.addClass("image-converter-compact-dropdown");
                
                // Extract the preset type from the label for data attribute
                const presetType = label.replace("📂 ", "").replace("📄 ", "");
                dropdown.selectEl.setAttribute('data-preset-type', presetType.toLowerCase());
            });
        
        // Remove default setting styling
        setting.settingEl.addClass("image-converter-preset-dropdown-setting-item");
        setting.settingEl.addClass("image-converter-hide-name-desc");
        
        // Row 2: Full-width input field
        const inputRow = group.createDiv("image-converter-input-row");
        const textSetting = new Setting(inputRow)
            .setClass("image-converter-text-setting")
            .addText((text) => {
                onTextCreated(text);
                
                // Use session override value instead of directly modifying preset
                let initialValue = "";
                if (label.includes("📂")) {
                    // Folder field - use session override
                    initialValue = this.temporaryCustomFolderOverride;
                } else if (label.includes("📄")) {
                    // Filename field - use session override
                    initialValue = this.temporaryCustomFilenameOverride;
                } else {
                    // Fallback to preset template
                    initialValue = selectedPreset.customTemplate || "";
                }
                
                text.setPlaceholder(placeholder)
                    .setValue(initialValue)
                    .onChange((value) => {
                        // Update session override instead of modifying preset
                        if (label.includes("📂")) {
                            this.temporaryCustomFolderOverride = value;
                        } else if (label.includes("📄")) {
                            this.temporaryCustomFilenameOverride = value;
                        }
                        void this.updatePreviews();
                    });
                text.inputEl.setAttr("spellcheck", "false");
                text.inputEl.addClass("image-converter-full-width-input");
                return text;
            });
        
        // Remove default setting styling
        textSetting.settingEl.addClass("image-converter-text-setting-item");
        textSetting.settingEl.addClass("image-converter-hide-name-desc");
        
        onSettingCreated(setting);
    }

    private createCompactProcessingSection(container: HTMLElement) {
        // Bordered card container
        const card = container.createDiv("image-converter-processing-card");
        
        // Persistent clickable header (always visible)
        const cardHeader = card.createDiv("image-converter-processing-card-header");
        cardHeader.addClass("image-converter-processing-card-header-clickable");
        
        // Header content container
        const headerContent = cardHeader.createDiv("image-converter-processing-card-header-content");
        
        // Preview text (will be updated by updateProcessingPreview)
        this.processingCardPreview = headerContent.createDiv("image-converter-processing-preview-text");
        
        // Chevron icon (moved to the right)
        this.processingCardChevron = headerContent.createSpan({
            text: "▶",
            cls: "image-converter-processing-card-chevron"
        });
        
        // Initialize preview content
        this.updateProcessingPreview();

        // Full content (shown when expanded)
        this.processingCardContent = card.createDiv("image-converter-processing-card-content");
        this.processingCardContent.addClass("image-converter-collapsed"); // Start collapsed
        
        // Column Header Row 1: Format and Link
        const headerRow1 = this.processingCardContent.createDiv("image-converter-grid-header-row");
        headerRow1.createDiv({ text: this.conversionOff ? "Format (conversion is off)" : "Format", cls: "image-converter-grid-header" });
        headerRow1.createDiv({ text: "Link", cls: "image-converter-grid-header" });
        
        // Component Row 1: Format dropdown and Link dropdown
        const componentRow1 = this.processingCardContent.createDiv("image-converter-grid-component-row");

        // Format dropdown
        const formatDiv = componentRow1.createDiv("image-converter-grid-component");
        if (this.conversionOff) formatDiv.addClass("image-converter-conversion-off");
        this.conversionPresetDropdown = new Setting(formatDiv)
            .addDropdown((dropdown) => {
                this.settings.conversionPresets.forEach((preset) => {
                    dropdown.addOption(preset.name, preset.name);
                });
                dropdown.setValue(this.selectedConversionPreset.name);
                dropdown.setDisabled(this.conversionOff);
                dropdown.onChange((value) => {
                    this.selectedConversionPreset = this.settings.conversionPresets.find(preset => preset.name === value) || this.settings.conversionPresets[0];
                    this.updateConversionSettings(card);
                    this.updateProcessingPreview();
                });
                // Pre-fill with "jpeg 1000 ▼" appearance
                dropdown.selectEl.addClass("image-converter-format-dropdown");
            });
        // Remove default setting styling
        this.conversionPresetDropdown.settingEl.addClass("image-converter-grid-dropdown-setting");

        // Link dropdown
        const linkDiv = componentRow1.createDiv("image-converter-grid-component");
        this.linkFormatPresetDropdown = new Setting(linkDiv)
            .addDropdown((dropdown) => {
                this.settings.linkFormatSettings.linkFormatPresets.forEach((preset) => {
                    dropdown.addOption(preset.name, preset.name);
                });
                dropdown.setValue(this.selectedLinkFormatPreset.name);
                dropdown.onChange((value) => {
                    this.selectedLinkFormatPreset = this.settings.linkFormatSettings.linkFormatPresets.find(preset => preset.name === value) || this.settings.linkFormatSettings.linkFormatPresets[0];
                    this.updateProcessingPreview();
                });
                // Pre-fill with "Wiki/Md ▼" appearance
                dropdown.selectEl.addClass("image-converter-link-dropdown");
            });
        // Remove default setting styling
        this.linkFormatPresetDropdown.settingEl.addClass("image-converter-grid-dropdown-setting");

        // Column Header Row 2: Resize and Quality
        const headerRow2 = this.processingCardContent.createDiv("image-converter-grid-header-row");
        headerRow2.createDiv({ text: "Resize", cls: "image-converter-grid-header" });
        const qualityHeader = headerRow2.createDiv({ 
            text: `Quality ${this.selectedConversionPreset.quality}%`, 
            cls: "image-converter-grid-header image-converter-quality-header" 
        });
        if (this.conversionOff) qualityHeader.addClass("image-converter-conversion-off");
        
        // Component Row 2: Resize dropdown and Quality slider
        const componentRow2 = this.processingCardContent.createDiv("image-converter-grid-component-row");
        
        // Resize dropdown
        const resizeDiv = componentRow2.createDiv("image-converter-grid-component");
        this.resizePresetDropdown = new Setting(resizeDiv)
            .addDropdown((dropdown) => {
                this.settings.nonDestructiveResizeSettings.resizePresets.forEach((preset) => {
                    dropdown.addOption(preset.name, preset.name);
                });
                dropdown.setValue(this.selectedResizePreset.name);
                dropdown.onChange((value) => {
                    this.selectedResizePreset = this.settings.nonDestructiveResizeSettings.resizePresets.find(preset => preset.name === value) || this.settings.nonDestructiveResizeSettings.resizePresets[0];
                    this.updateProcessingPreview();
                });
                // Pre-fill with "Default ▼" appearance
                dropdown.selectEl.addClass("image-converter-resize-dropdown");
            });
        // Remove default setting styling
        this.resizePresetDropdown.settingEl.addClass("image-converter-grid-dropdown-setting");

        // Quality slider
        const qualityDiv = componentRow2.createDiv("image-converter-grid-component");
        if (this.conversionOff) qualityDiv.addClass("image-converter-conversion-off");
        this.conversionQualitySetting = new Setting(qualityDiv)
            .addSlider((slider) => {
                slider
                    .setLimits(0, 100, 1)
                    .setValue(this.selectedConversionPreset.quality)
                    .setDisabled(this.conversionOff)
                    .onChange((value) => {
                        this.selectedConversionPreset.quality = value;
                        // Update the quality header text
                        qualityHeader.textContent = `Quality ${value}%`;
                        this.updateProcessingPreview();
                    });
                slider.sliderEl.addClass("image-converter-quality-slider");
            });
        // Remove default setting styling
        this.conversionQualitySetting.settingEl.addClass("image-converter-grid-slider-setting");

        // Add click handler to toggle using DOM onclick (Obsidian-safe pattern)
        cardHeader.onclick = () => {
            this.toggleProcessingCard();
        };
    }

    private createCompactPreview(container: HTMLElement) {
        const previewSection = container.createDiv("image-converter-compact-preview");
        
        const previewHeader = previewSection.createDiv("image-converter-preview-header-compact");
        previewHeader.createSpan({ text: "Preview", cls: "image-converter-preview-title-compact" });
        
        this.previewContainer = previewSection.createDiv("image-converter-preview-content-compact");
    }

    private updateConversionSettings(_container: HTMLElement): void {
        // This method is now simplified since we don't need to recreate the quality slider
        // The quality slider is already properly positioned in the 2x2 grid
        
        // Only handle color depth for PNG if needed in future updates
        // For now, we keep the 2x2 grid layout clean and simple
    }

    /**
     * Enter in the folder, filename or caption field does what Apply does. Elsewhere it is left alone, so it still
     * presses the button or opens the dropdown that has the focus. The window's own scope goes with the window.
     */
    private applyOnEnter(applyButton: HTMLButtonElement) {
        this.scope.register([], "Enter", (evt: KeyboardEvent) => {
            // This Enter ends an IME composition: it is the field's
            if (evt.isComposing) return;
            const fields: (EventTarget | undefined)[] = [this.customFolderText?.inputEl, this.customFilenameText?.inputEl, this.captionText?.inputEl];
            if (!evt.target || !fields.includes(evt.target)) return;
            applyButton.click();
            return false;
        });
    }

    private createActionButtons(container: HTMLElement) {
        const actionSection = container.createDiv("image-converter-compact-actions");

        new Setting(actionSection)
            .addButton((button: ButtonComponent) => {
                button
                    .setButtonText("Edit presets")
                    .onClick(() => {
                        this.close();
                        const appWithSettings = this.app as { setting?: { open(): void; openTabById(id: string): void } };
                        if (appWithSettings.setting) {
                            appWithSettings.setting.open();
                            appWithSettings.setting.openTabById(this.plugin.manifest.id);
                        } else {
                            new Notice("Unable to open settings.");
                        }
                    });
            })
            .addButton((button) => {
                button
                    .setButtonText("Apply")
                    .setCta()
                    .onClick(() => {
                        // Save current session state to settings for persistence
                        this.saveSessionState();

                        // Create copies of presets with session override values applied
                        // This way we don't modify the original preset objects
                        const filenamePresetCopy = { ...this.selectedFilenamePreset };
                        const folderPresetCopy = { ...this.selectedFolderPreset };

                        // Apply session overrides to the copies
                        filenamePresetCopy.customTemplate = this.temporaryCustomFilenameOverride;
                        folderPresetCopy.customTemplate = this.temporaryCustomFolderOverride;
                        
                        // Set folder preset type to "CUSTOM" when custom text is provided
                        if (this.temporaryCustomFolderOverride && this.temporaryCustomFolderOverride.trim() !== '') {
                            folderPresetCopy.type = "CUSTOM";
                        }

                        this.applied = true;
                        this.onApply(
                            this.selectedConversionPreset,
                            filenamePresetCopy,
                            folderPresetCopy,
                            this.selectedLinkFormatPreset,
                            this.selectedResizePreset,
                            this.captionText?.getValue().trim() ?? ""
                        );
                        this.close();
                    });
                this.applyOnEnter(button.buttonEl);
            });
    }

    private createGlobalPresetDropdown(contentEl: HTMLElement): void {
        // Global preset dropdown only (Variables button is now in the header)
        const miniSetting = new Setting(contentEl)
            .addDropdown((dropdown: DropdownComponent) => {
                dropdown.addOption("none", "None");
                this.settings.globalPresets.forEach((preset) => {
                    dropdown.addOption(preset.name, preset.name);
                });
                dropdown.setValue(
                    this.selectedGlobalPreset
                        ? this.selectedGlobalPreset.name
                        : "none"
                );
                dropdown.onChange((value) => {
                    if (value === "none") {
                        this.selectedGlobalPreset = null;
                        // Reset to current settings
                        this.selectedConversionPreset =
                            this.settings.conversionPresets.find(
                                (preset) => preset.name === this.settings.selectedConversionPreset
                            ) || this.settings.conversionPresets[0];
                        this.selectedFilenamePreset =
                            this.settings.filenamePresets.find(
                                (preset) => preset.name === this.settings.selectedFilenamePreset
                            ) || this.settings.filenamePresets[0];
                        this.selectedFolderPreset =
                            this.settings.folderPresets.find(
                                (preset) => preset.name === this.settings.selectedFolderPreset
                            ) || this.settings.folderPresets[0];
                        this.selectedLinkFormatPreset =
                            this.settings.linkFormatSettings.linkFormatPresets.find(
                                (preset) => preset.name === this.settings.linkFormatSettings.selectedLinkFormatPreset
                            ) || this.settings.linkFormatSettings.linkFormatPresets[0];
                        this.selectedResizePreset =
                            this.settings.nonDestructiveResizeSettings.resizePresets.find(
                                (preset) => preset.name === this.settings.nonDestructiveResizeSettings.selectedResizePreset
                            ) || this.settings.nonDestructiveResizeSettings.resizePresets[0];
                    } else {
                        this.selectedGlobalPreset =
                            this.settings.globalPresets.find((preset) => preset.name === value) || null;
                        if (this.selectedGlobalPreset) {
                            // Apply global preset
                            this.selectedConversionPreset =
                                this.settings.conversionPresets.find(
                                    (preset) => preset.name === (this.selectedGlobalPreset?.conversionPreset || '')
                                ) || this.settings.conversionPresets[0];
                            this.selectedFilenamePreset =
                                this.settings.filenamePresets.find(
                                    (preset) => preset.name === (this.selectedGlobalPreset?.filenamePreset || '')
                                ) || this.settings.filenamePresets[0];
                            this.selectedFolderPreset =
                                this.settings.folderPresets.find(
                                    (preset) => preset.name === (this.selectedGlobalPreset?.folderPreset || '')
                                ) || this.settings.folderPresets[0];
                            this.selectedLinkFormatPreset =
                                this.settings.linkFormatSettings.linkFormatPresets.find(
                                    (preset) => preset.name === (this.selectedGlobalPreset?.linkFormatPreset || '')
                                ) || this.settings.linkFormatSettings.linkFormatPresets[0];
                            this.selectedResizePreset =
                                this.settings.nonDestructiveResizeSettings.resizePresets.find(
                                    (preset) => preset.name === (this.selectedGlobalPreset?.resizePreset || '')
                                ) || this.settings.nonDestructiveResizeSettings.resizePresets[0];
                        }
                    }

                    // Update all dropdowns
                    (this.folderPresetDropdown.components[0] as DropdownComponent).setValue(this.selectedFolderPreset.name);
                    (this.filenamePresetDropdown.components[0] as DropdownComponent).setValue(this.selectedFilenamePreset.name);
                    (this.conversionPresetDropdown.components[0] as DropdownComponent).setValue(this.selectedConversionPreset.name);
                    (this.linkFormatPresetDropdown.components[0] as DropdownComponent).setValue(this.selectedLinkFormatPreset.name);
                    (this.resizePresetDropdown.components[0] as DropdownComponent).setValue(this.selectedResizePreset.name);

                    // Update session overrides and input fields
                    this.temporaryCustomFolderOverride = this.selectedFolderPreset.customTemplate || "";
                    this.temporaryCustomFilenameOverride = this.selectedFilenamePreset.customTemplate || "";
                    
                    if (this.customFolderText) {
                        this.customFolderText.setValue(this.temporaryCustomFolderOverride);
                    }
                    if (this.customFilenameText) {
                        this.customFilenameText.setValue(this.temporaryCustomFilenameOverride);
                    }

                    // Update conversion settings
                    const processingSections = contentEl.closest('.image-converter-compact-container')?.querySelectorAll('.image-converter-compact-processing');
                    if (processingSections && processingSections.length > 0) {
                        this.updateConversionSettings(processingSections[0] as HTMLElement);
                    }

                    void this.updatePreviews();
                });
            });

        miniSetting.settingEl.addClass("image-converter-global-mini-setting");
    }

    private updatePreviews = async () => {
        if (!this.previewContainer || !this.customFolderText || !this.customFilenameText) return;

        if (this.updateTimeout) {
            window.clearTimeout(this.updateTimeout);
        }

        this.updateTimeout = window.setTimeout(() => {
            void (async () => {
            if (!this.previewContainer) return;

            // Use session overrides instead of text component values for preview
            const folderTemplate = this.temporaryCustomFolderOverride || "";
            const filenameTemplate = this.temporaryCustomFilenameOverride || "";
            // A later update may have run while this one waited on a slow template, such as
            // {MD5:image} of a large image: it shows the templates as they are now
            const stillCurrent = () => folderTemplate === (this.temporaryCustomFolderOverride || "")
                && filenameTemplate === (this.temporaryCustomFilenameOverride || "");

            try {
                const activeFile = this.app.workspace.getActiveFile();

                const newContent = createDiv();

                const context = { file: this.image, activeFile: activeFile || this.app.vault.getFiles()[0] };
                // What saving would refuse. Apply saves the one-off folder as a custom folder.
                const errors = [
                    ...(folderTemplate ? validateFolderTemplate(this.variableProcessor, folderTemplate, context, "vault").errors : []),
                    ...(filenameTemplate ? this.variableProcessor.validateTemplate(filenameTemplate, context).errors : []),
                ];

                if (errors.length) {
                    newContent.createDiv({
                        text: errors.join(" "),
                        cls: "image-converter-preview-error-compact"
                    });
                } else if (folderTemplate || filenameTemplate) {
                    // An error shown for the templates before would stay on screen while these load
                    if (this.previewContainer.querySelector(".image-converter-preview-error-compact")) {
                        this.previewContainer.empty();
                        this.previewContainer.createDiv({ text: "…", cls: "image-converter-preview-path-compact" });
                    }
                    const folderPath = folderTemplate
                        ? await this.variableProcessor.processTemplate(
                            folderTemplate,
                            context
                        )
                        : "";

                    // {counter:N} shows the number the image gets in the folder it is saved to
                    const counterFolder = folderTemplate
                        ? { type: "CUSTOM" as const, name: "", customTemplate: folderTemplate }
                        : this.selectedFolderPreset;
                    const counter = hasCounter(filenameTemplate)
                        ? await this.plugin.folderAndFilenameManagement.previewCounter(filenameTemplate, context, counterFolder)
                        : undefined;
                    const filename = filenameTemplate
                        ? await this.variableProcessor.processTemplate(filenameTemplate, { ...context, counter })
                        : "";

                    const fullPath = [folderPath, filename].filter(Boolean).join("/");

                    newContent.createDiv({
                        text: fullPath || "No path specified",
                        cls: "image-converter-preview-path-compact"
                    });
                } else {
                    newContent.createDiv({
                        text: "Enter templates to see preview",
                        cls: "image-converter-preview-empty-compact"
                    });
                }

                if (this.previewContainer && stillCurrent()) {
                    this.previewContainer.empty();
                    this.previewContainer.append(newContent);
                }

            } catch (error) {
                console.error("Preview generation error:", error);
                // Logged even when a later update has replaced this one, which then shows nothing of it
                if (!stillCurrent()) return;
                if (this.previewContainer) {
                    this.previewContainer.empty();
                    this.previewContainer.createDiv({
                        text: "Error generating preview",
                        cls: "image-converter-preview-error-compact"
                    });
                }
            }
            })();
        }, 150);
    }

    private showAvailableVariables() {
        new AvailableVariablesModal(this.app, this.variableProcessor).open();
    }

    private updateProcessingPreview() {
        if (!this.processingCardPreview) return;

        // Generate preview text with current settings
        const conversionText = this.conversionOff
            ? "Conversion is off"
            : `${this.selectedConversionPreset.name} ${this.selectedConversionPreset.quality}%`;
        const linkText = this.selectedLinkFormatPreset.name;
        const resizeText = this.selectedResizePreset.name;

        // Create compact preview display
        const previewText = `${conversionText} • ${linkText} • ${resizeText}`;
        
        // Update the text content of the preview div
        this.processingCardPreview.textContent = previewText;
    }

    private toggleProcessingCard() {
        this.isProcessingCardExpanded = !this.isProcessingCardExpanded;

        if (!this.processingCardContent || !this.processingCardChevron) {
            return;
        }

        if (this.isProcessingCardExpanded) {
            // Show full content
            this.processingCardContent.removeClass("image-converter-collapsed");
            this.processingCardChevron.textContent = "▼";
        } else {
            // Hide full content
            this.processingCardContent.addClass("image-converter-collapsed");
            this.processingCardChevron.textContent = "▶";
        }
    }

    onClose() {
        if (this.updateTimeout) {
            window.clearTimeout(this.updateTimeout);
            this.updateTimeout = null;
        }

        this.conversionQualitySetting = null;
        this.customFilenameText = null;
        this.customFolderText = null;
        this.captionText = null;
        this.previewContainer = null;

        const { contentEl } = this;
        contentEl.empty();
        if (this.imageUrl) {
            URL.revokeObjectURL(this.imageUrl);
            this.imageUrl = null;
        }
        if (!this.applied) this.onCancel?.();
    }
}
