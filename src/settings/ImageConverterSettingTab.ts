import { App, Notice, PluginSettingTab, Setting, ButtonComponent, setIcon } from "obsidian";
import Sortable from "sortablejs";
import ImageConverterPlugin from "../main";
import { LinkFormatPreset } from "./LinkFormatSettings";
import { NonDestructiveResizePreset } from "./NonDestructiveResizeSettings";
import { SettingsPreviewContext } from "./SettingsPreviewContext";
import { DEFAULT_SETTINGS } from "./defaults";
import { AvailableVariablesModal } from "./modals/AvailableVariablesModal";
import { ConfirmDialog } from "./modals/ConfirmDialog";
import { PresetUIState, PresetCategoryUIState } from "./presetUIState";
import { ConversionPresetForm } from "./presets/ConversionPresetForm";
import { FilenamePresetForm } from "./presets/FilenamePresetForm";
import { FolderPresetForm } from "./presets/FolderPresetForm";
import { LinkFormatPresetForm } from "./presets/LinkFormatPresetForm";
import { PresetSummaries } from "./presets/PresetSummaries";
import { ResizePresetForm } from "./presets/ResizePresetForm";
import { addSkipPatternsSetting } from "./presets/skipPatternsSetting";
import { GeneralSettingsSection } from "./sections/GeneralSettingsSection";
import { GlobalPresetSelector } from "./sections/GlobalPresetSelector";
import { ImageAlignmentSection } from "./sections/ImageAlignmentSection";
import { ImageCaptionSection } from "./sections/ImageCaptionSection";
import { ImageDragResizeSection } from "./sections/ImageDragResizeSection";
import { ActivePresetSetting, FolderPreset, FilenamePreset, ConversionPreset, GlobalPreset } from "./types";

export class ImageConverterSettingTab extends PluginSettingTab {
    activeTab: "folder" | "filename" | "conversion" | "linkformat" | "resize" = "folder";
    readonly presetUIState: PresetUIState;
    editingPresetKey: string | null = null;
    formContainer!: HTMLElement;

    private readonly previewContext: SettingsPreviewContext;
    private readonly globalPresetSelector: GlobalPresetSelector;
    private readonly imageAlignmentSection: ImageAlignmentSection;
    private readonly imageDragResizeSection: ImageDragResizeSection;
    private readonly imageCaptionSection: ImageCaptionSection;
    private readonly generalSettingsSection: GeneralSettingsSection;
    private readonly presetSummaries: PresetSummaries;
    private readonly folderPresetForm: FolderPresetForm;
    private readonly filenamePresetForm: FilenamePresetForm;
    private readonly conversionPresetForm: ConversionPresetForm;
    private readonly linkFormatPresetForm: LinkFormatPresetForm;
    private readonly resizePresetForm: ResizePresetForm;

    constructor(app: App, private plugin: ImageConverterPlugin) {
        super(app, plugin);
        // Initialize UI state with everything collapsed
        this.presetUIState = {
            folder: { editingPreset: null, newPreset: null },
            filename: { editingPreset: null, newPreset: null },
            conversion: { editingPreset: null, newPreset: null },
            linkformat: { editingPreset: null, newPreset: null },
            globalPresetVisible: true,
            resize: { editingPreset: null, newPreset: null },
            imageAlignmentSectionCollapsed: true,
            imageDragResizeSectionCollapsed: true,
            imageCaptionSectionCollapsed: true // ADDED: Initialize caption section collapse state
        };

        const refresh = () => this.renderSettings();
        this.previewContext = new SettingsPreviewContext(app);
        this.globalPresetSelector = new GlobalPresetSelector(app, plugin, this.presetUIState, refresh);
        this.imageAlignmentSection = new ImageAlignmentSection(plugin, this.presetUIState, refresh);
        this.imageDragResizeSection = new ImageDragResizeSection(plugin, this.presetUIState, refresh);
        this.imageCaptionSection = new ImageCaptionSection(plugin, this.presetUIState, refresh);
        this.generalSettingsSection = new GeneralSettingsSection(plugin);
        this.presetSummaries = new PresetSummaries(plugin, this.previewContext);
        this.folderPresetForm = new FolderPresetForm(plugin, this.presetUIState, this.previewContext);
        this.filenamePresetForm = new FilenamePresetForm(plugin, this.previewContext);
        this.conversionPresetForm = new ConversionPresetForm(app, plugin);
        this.linkFormatPresetForm = new LinkFormatPresetForm();
        this.resizePresetForm = new ResizePresetForm();
    }

    display(): void {
        this.renderSettings();
    }

    /** Renders the whole tab; called again whenever its structure changes. */
    private renderSettings(): void {
        const { containerEl } = this;
        containerEl.empty();
        containerEl.addClass("image-converter-settings-tab");

        // Add or remove the 'global-presets-visible' class based on visibility state
        if (this.presetUIState.globalPresetVisible) {
            containerEl.addClass("global-presets-visible");
        } else {
            containerEl.removeClass("global-presets-visible");
        }

        this.globalPresetSelector.renderGlobalPresetSelector(containerEl);

        // No need to check or update isFormExpanded here
        this.renderTabs();

        // Initialize the form container before rendering preset groups
        this.initializeFormContainer();

        // Only render preset groups if globalPresetVisible is true
        if (this.presetUIState.globalPresetVisible) {
            switch (this.activeTab) {
                case "folder":
                    this.renderPresetGroup(
                        "Folder presets",
                        this.plugin.settings.folderPresets,
                        "selectedFolderPreset",
                        this.presetUIState.folder
                    );
                    break;
                case "filename":
                    this.renderPresetGroup(
                        "Filename presets",
                        this.plugin.settings.filenamePresets,
                        "selectedFilenamePreset",
                        this.presetUIState.filename
                    );
                    break;
                case "conversion":
                    this.renderPresetGroup(
                        "Conversion presets",
                        this.plugin.settings.conversionPresets,
                        "selectedConversionPreset",
                        this.presetUIState.conversion
                    );
                    break;
                case "linkformat":
                    this.renderPresetGroup(
                        "Link format presets",
                        this.plugin.settings.linkFormatSettings.linkFormatPresets,
                        "selectedLinkFormatPreset",
                        this.presetUIState.linkformat
                    );
                    break;
                case "resize":
                    this.renderPresetGroup(
                        "Resize presets",
                        this.plugin.settings.nonDestructiveResizeSettings.resizePresets, // Correct type
                        "selectedResizePreset",
                        this.presetUIState.resize
                    );
                    break;
            }
        }

        // Set the form container to visible if editingPresetKey is not null
        if (this.editingPresetKey && this.formContainer) {
            this.formContainer.addClass("visible");
        }


        // --- Image Alignment Settings Section ---
        this.imageAlignmentSection.renderImageAlignmentSettingsSection(containerEl);


        // --- Image Drag and scroll resize Section--- 
        this.imageDragResizeSection.renderImageDragResizeSettingsSection(containerEl);

        // --- Image Captions Settings Section ---  // ADDED: Call renderImageCaptionSettingsSection here
        this.imageCaptionSection.renderImageCaptionSettingsSection(containerEl);

        this.generalSettingsSection.renderGeneralSettings(containerEl);
    }

    initializeFormContainer(): void {
        // Find the tab content wrapper
        const tabContentWrapper = this.containerEl.querySelector(".image-converter-tab-content-wrapper") as HTMLElement;

        // Check if the form container already exists to avoid duplicates
        this.formContainer = this.containerEl.querySelector(".image-converter-form-container") as HTMLElement;
        if (!this.formContainer) {
            this.formContainer = this.containerEl.createDiv("image-converter-form-container");
        }

        // Append the form container to the tab content wrapper if it's not already there
        if (tabContentWrapper && !tabContentWrapper.contains(this.formContainer)) {
            tabContentWrapper.appendChild(this.formContainer);
        }

    }

    renderTabs(): void {
        const { containerEl } = this;
        // Check if tabs container already exists to avoid duplicates
        let tabContainer = containerEl.querySelector(".image-converter-setting-tabs") as HTMLElement;
        if (!tabContainer) {
            tabContainer = containerEl.createDiv("image-converter-setting-tabs");
        }
        // Only add tabs if they haven't been already
        if (tabContainer.children.length === 0) {
            // Correct the type of the first argument
            this.createTab("folder", "folder", "Folder");
            this.createTab("filename", "pencil", "Filename");
            this.createTab("conversion", "settings", "Conversion");
            this.createTab("linkformat", "link", "Link format");
            this.createTab("resize", "frame", "Resize");
        }

        // Highlight active tab 
        const tabs = tabContainer.querySelectorAll(".image-converter-tab");
        tabs.forEach((tab) => tab.removeClass("image-converter-tab-active"));

        const activeTab = tabContainer.querySelector(`.image-converter-tab-${this.activeTab}`);
        if (activeTab) {
            activeTab.addClass("image-converter-tab-active");
        }

    }

    createTab(tabId: "folder" | "filename" | "conversion" | "linkformat" | "resize", icon: string, label: string) {
        const { containerEl } = this;
        // Check if tabs container already exists to avoid duplicates
        let tabContainer = containerEl.querySelector(".image-converter-setting-tabs") as HTMLElement;
        if (!tabContainer) {
            tabContainer = containerEl.createDiv("image-converter-setting-tabs");
        }
        const tab = tabContainer.createDiv(`image-converter-tab image-converter-tab-${tabId}`);
        setIcon(tab, icon);
        tab.createSpan({ text: label, cls: "image-converter-tab-label" });
        tab.onclick = () => {
            // Close form before switching tabs
            if (this.formContainer) {
                this.formContainer.removeClass("visible");
                this.formContainer.empty();
            }
            this.editingPresetKey = null;

            // Reset relevant UI state
            this.presetUIState[tabId].editingPreset = null;
            this.presetUIState[tabId].newPreset = null;

            this.activeTab = tabId;
            this.renderSettings();
        };
    }

    renderPresetGroup<
        T extends FolderPreset | FilenamePreset | ConversionPreset | LinkFormatPreset | NonDestructiveResizePreset
    >(
        title: string,
        presets: T[],
        activePresetSetting: ActivePresetSetting,
        uiState: PresetCategoryUIState<T>
    ): void {
        const { containerEl } = this;

        // 1. Create a wrapper for each tab's content:
        const tabContentWrapper = containerEl.createDiv("image-converter-tab-content-wrapper");
        const groupContainer = tabContentWrapper.createDiv(
            "image-converter-preset-group"
        );

        const headerContainer = groupContainer.createDiv(
            "image-converter-preset-group-header" // Add a wrapper for header and description
        );

        const heading = new Setting(headerContainer).setName(title).setHeading();
        const description = this.getPresetGroupDescription(activePresetSetting);
        if (description) {
            heading.setDesc(description);
        }

        const cardsContainer = groupContainer.createDiv(
            "image-converter-preset-cards"
        );

        // Initialize SortableJS for drag and drop
        new Sortable(cardsContainer, {
            animation: 150, // Add a smooth animation
            handle: ".image-converter-preset-card-header", // Make the card header the drag handle
            draggable: ".image-converter-preset-card", // Only allow preset cards to be dragged
            ghostClass: 'image-converter-sortable-ghost',
            onEnd: (evt) => {
                if (evt.oldIndex !== undefined && evt.newIndex !== undefined) {
                    if (activePresetSetting === "selectedFolderPreset") {
                        const reorderedPresets = this.arrayMove(
                            this.plugin.settings.folderPresets,
                            evt.oldIndex,
                            evt.newIndex
                        );
                        this.plugin.settings.folderPresets = reorderedPresets;
                        void this.plugin.saveSettings().then(() => this.renderSettings());
                    } else if (activePresetSetting === "selectedFilenamePreset") {
                        // Duplicate the logic for filename presets
                        const reorderedPresets = this.arrayMove(
                            this.plugin.settings.filenamePresets,
                            evt.oldIndex,
                            evt.newIndex
                        );
                        this.plugin.settings.filenamePresets = reorderedPresets;
                        void this.plugin.saveSettings().then(() => this.renderSettings());
                    } else if (activePresetSetting === "selectedConversionPreset") {
                        // Duplicate the logic for conversion presets
                        const reorderedPresets = this.arrayMove(
                            this.plugin.settings.conversionPresets,
                            evt.oldIndex,
                            evt.newIndex
                        );
                        this.plugin.settings.conversionPresets = reorderedPresets;
                        void this.plugin.saveSettings().then(() => this.renderSettings());
                    } else if (activePresetSetting === "selectedLinkFormatPreset") {
                        const reorderedPresets = this.arrayMove(
                            this.plugin.settings.linkFormatSettings.linkFormatPresets,
                            evt.oldIndex,
                            evt.newIndex
                        );
                        this.plugin.settings.linkFormatSettings.linkFormatPresets = reorderedPresets;
                        void this.plugin.saveSettings().then(() => this.renderSettings());
                    } else if (activePresetSetting === "selectedResizePreset") {
                        const reorderedPresets = this.arrayMove(
                            this.plugin.settings.nonDestructiveResizeSettings.resizePresets,
                            evt.oldIndex,
                            evt.newIndex
                        );
                        this.plugin.settings.nonDestructiveResizeSettings.resizePresets = reorderedPresets;
                        void this.plugin.saveSettings().then(() => this.renderSettings());
                    }
                }
            },
        });

        // Add all default cards
        for (const preset of presets) {
            const isActive = preset.name === this.getSelectedPresetName(activePresetSetting); // Use helper function here
            this.renderPresetCard(
                cardsContainer,
                preset,
                activePresetSetting,
                isActive,
                uiState
            );
        }

        // Append the form container after the cards if it's a valid Node
        if (this.formContainer?.instanceOf(Node)) {
            tabContentWrapper.appendChild(this.formContainer);
        }

        // "Add New" card and Form Rendering
        if (!uiState.newPreset) {
            this.addAddNewPresetCard(
                cardsContainer,
                activePresetSetting,
                uiState
            );
        } else {
            // Check if form should be expanded
            // const isNewExpanded = this.isFormExpanded && this.editingPresetKey === "new";
            this.renderPresetForm(
                this.formContainer,
                uiState.newPreset,
                true,
                activePresetSetting,
                uiState
            );
            this.formContainer.addClass("visible");
        }

        // Editing uses the separate form below the grid; the card remains usable.
        const editingPreset = uiState.editingPreset ?? presets.find(
            preset => this.editingPresetKey === this.getPresetKey(preset)
        );
        if (!uiState.newPreset && editingPreset) {
            this.renderPresetForm(this.formContainer, editingPreset, false, activePresetSetting, uiState);
            this.formContainer.addClass("visible");
        }
    }

    // Helper method to get descriptions
    getPresetGroupDescription(activePresetSetting: ActivePresetSetting): string {
        switch (activePresetSetting) {
            case "selectedFolderPreset":
                return "Define where converted images will be stored. Choose from predefined locations or create custom paths using variables.";
            case "selectedFilenamePreset":
                return "Control how converted images are named. Use variables like {notename}, {timestamp}, {uuid}, or {MD5:filename} to create unique filenames.";
            case "selectedConversionPreset":
                return "Control the output format, quality, and resizing options for converted images. This allows to significantly reduce file size and keep vault size small.";
            case "selectedLinkFormatPreset":
                return "Determine how image links are inserted into notes. Choose between Wikilinks and Markdown links, and specify how the file path should be formatted. This allows to use a different link style for images than your vault's default, offering better cross-compatibility with other applications.";
            case "selectedResizePreset":
                return "Configure non-destructive resizing options for images directly within the editor. This allows to adjust the display size without altering the original file.";
            default:
                return "";
        }
    }

    // Helper to get a unique key for a preset
    getPresetKey<
        T extends FolderPreset | FilenamePreset | ConversionPreset | LinkFormatPreset | NonDestructiveResizePreset
    >(preset: T): string {
        if ('type' in preset) { // Check if the property exists to narrow down the type
            return `${preset.name}-${preset.type}`;
        }
        if ('linkFormat' in preset) {
            return `${preset.name}-${preset.linkFormat}`;
        }
        return `${preset.name}`;
    }

    getTabContentWrapper(): HTMLElement {
        const { containerEl } = this;
        const tabContentWrapper = containerEl.querySelector(".image-converter-tab-content-wrapper") as HTMLElement;
        return tabContentWrapper;
    }

    private arrayMove<T>(array: T[], fromIndex: number, toIndex: number): T[] {
        const newArray = array.slice();
        const [movedItem] = newArray.splice(fromIndex, 1);
        newArray.splice(toIndex, 0, movedItem);
        return newArray;
    }

    renderPresetCard<
        T extends
        | FolderPreset
        | FilenamePreset
        | ConversionPreset
        | LinkFormatPreset
        | NonDestructiveResizePreset
    >(
        containerEl: HTMLElement,
        preset: T,
        activePresetSetting: ActivePresetSetting,
        isActive: boolean,
        uiState: PresetCategoryUIState<T>
    ): void {

        const card = containerEl.createDiv({
            cls: `image-converter-preset-card ${this.isDefaultPreset(preset, activePresetSetting)
                ? "image-converter-default-preset"
                : ""
                } ${isActive ? "image-converter-active-preset" : ""}`,
        });

        // Preset Name and Summary
        const cardHeader = card.createDiv("image-converter-preset-card-header");
        cardHeader.createSpan({
            text: preset.name,
            cls: "image-converter-preset-card-title",
            title: preset.name, // Add the full name as a tooltip
        });

        if (!this.isDefaultPreset(preset, activePresetSetting)) {
            const actionsContainer = cardHeader.createDiv("image-converter-preset-card-actions");
            actionsContainer.onClickEvent(event => event.stopPropagation());

            // Edit Button
            new ButtonComponent(actionsContainer)
                .setIcon("pencil")
                .setTooltip("Edit")
                .onClick(() => {
                    let correctActivePresetSetting = activePresetSetting;
                    if (Object.prototype.hasOwnProperty.call(preset, 'linkFormat')) { // Check if it's a Link Format preset
                        correctActivePresetSetting = "selectedLinkFormatPreset";
                    }

                    uiState.editingPreset = preset;
                    this.showPresetForm(preset, false, correctActivePresetSetting, uiState);
                });

            // Delete Button
            new ButtonComponent(actionsContainer)
                .setIcon("trash")
                .setClass("danger")
                .setTooltip("Delete")
                .onClick(() => {
                    new ConfirmDialog(
                        this.app,
                        "Confirm Delete",
                        `Are you sure you want to delete the preset "${preset.name}"?`,
                        "Delete",
                        () => {
                            if (activePresetSetting === "selectedFolderPreset") {
                                this.plugin.settings.folderPresets = this.plugin.settings.folderPresets.filter(
                                    (presetItem) => presetItem.name !== preset.name
                                );
                                this.plugin.settings.selectedFolderPreset = DEFAULT_SETTINGS.selectedFolderPreset;
                            } else if (activePresetSetting === "selectedFilenamePreset") {
                                this.plugin.settings.filenamePresets = this.plugin.settings.filenamePresets.filter(
                                    (presetItem) => presetItem.name !== preset.name
                                );
                                this.plugin.settings.selectedFilenamePreset = DEFAULT_SETTINGS.selectedFilenamePreset;
                            } else if (activePresetSetting === "selectedConversionPreset") {
                                this.plugin.settings.conversionPresets = this.plugin.settings.conversionPresets.filter(
                                    (presetItem) => presetItem.name !== preset.name
                                );
                                this.plugin.settings.selectedConversionPreset = DEFAULT_SETTINGS.selectedConversionPreset;
                            } else if (activePresetSetting === "selectedLinkFormatPreset") {
                                    this.plugin.settings.linkFormatSettings.linkFormatPresets =
                                        this.plugin.settings.linkFormatSettings.linkFormatPresets.filter(
                                            (presetItem) => presetItem.name !== preset.name
                                        );
                                if (this.plugin.settings.linkFormatSettings.selectedLinkFormatPreset === preset.name) {
                                    this.plugin.settings.linkFormatSettings.selectedLinkFormatPreset =
                                        DEFAULT_SETTINGS.linkFormatSettings.selectedLinkFormatPreset;
                                }
                            } else if (activePresetSetting === "selectedResizePreset") { // Add this case
                                this.plugin.settings.nonDestructiveResizeSettings.resizePresets =
                                    this.plugin.settings.nonDestructiveResizeSettings.resizePresets.filter(
                                        (presetItem) => presetItem.name !== preset.name
                                    );
                                // Reset to default if the deleted preset was the active one
                                if (this.plugin.settings.nonDestructiveResizeSettings.selectedResizePreset === preset.name) {
                                    this.plugin.settings.nonDestructiveResizeSettings.selectedResizePreset =
                                        DEFAULT_SETTINGS.nonDestructiveResizeSettings.selectedResizePreset;
                                }
                            }

                            void this.plugin.saveSettings().then(() => this.renderSettings());
                        }
                    ).open();
                });
        }

        // Card Body (Summary)
        const cardBody = card.createDiv("image-converter-preset-card-body");
        if (activePresetSetting === "selectedFolderPreset") {
            void this.presetSummaries.generateFolderPresetSummary(cardBody, preset as FolderPreset);
        } else if (activePresetSetting === "selectedFilenamePreset") {
            void this.presetSummaries.generateFilenamePresetSummary(cardBody, preset as FilenamePreset);
        } else if (activePresetSetting === "selectedLinkFormatPreset") {
            cardBody.createEl("p", {
                text: this.presetSummaries.getLinkFormatPresetSummary(preset as LinkFormatPreset),
            });
        } else if (activePresetSetting === "selectedResizePreset") {
            cardBody.appendChild(this.presetSummaries.getResizePresetSummary(preset as NonDestructiveResizePreset));
        } else {
            cardBody.appendChild(
                this.presetSummaries.getConversionPresetSummary(preset as ConversionPreset)
            );
        }

        // Activate Preset on Click
        card.onClickEvent(async () => {
            const globalPresetChanged = this.updateSelectedGlobalPreset(activePresetSetting, preset.name);
            if (preset.name !== this.getSelectedPresetName(activePresetSetting) || globalPresetChanged) {
                switch (activePresetSetting) {
                    case "selectedFolderPreset":
                        this.plugin.settings.selectedFolderPreset = preset.name;
                        break;
                    case "selectedFilenamePreset":
                        this.plugin.settings.selectedFilenamePreset = preset.name;
                        break;
                    case "selectedConversionPreset":
                        this.plugin.settings.selectedConversionPreset = preset.name;
                        break;
                    case "selectedLinkFormatPreset":
                        this.plugin.settings.linkFormatSettings.selectedLinkFormatPreset = preset.name;
                        break;
                    case "selectedResizePreset":
                        this.plugin.settings.nonDestructiveResizeSettings.selectedResizePreset = preset.name;
                        break;
                }
                // Preserve the grid, previews and edit form instead of rebuilding the tab.
                containerEl.querySelectorAll(".image-converter-active-preset").forEach(
                    activeCard => activeCard.removeClass("image-converter-active-preset")
                );
                card.addClass("image-converter-active-preset");
                await this.plugin.saveSettings();
            }
        });
    }

    showAvailableVariables() {
        new AvailableVariablesModal(this.app, this.plugin.variableProcessor).open();
    }

    showPresetForm<T extends FolderPreset | FilenamePreset | ConversionPreset | LinkFormatPreset | NonDestructiveResizePreset>(
        preset: T,
        isNew: boolean,
        activePresetSetting: ActivePresetSetting,
        uiState: PresetCategoryUIState<T>
    ) {
        // Ensure form container is initialized
        if (!this.formContainer) {
            this.initializeFormContainer();
        }

        // Add the 'visible' class to show the form
        this.formContainer.addClass("visible");

        // No need to set isFormExpanded here
        this.editingPresetKey = isNew ? "new" : this.getPresetKey(preset);
        uiState.editingPreset = isNew ? null : preset;
        uiState.newPreset = isNew ? preset : null;

        // Clear and render the form
        this.formContainer.empty();
        this.renderPresetForm(this.formContainer, preset, isNew, activePresetSetting, uiState);

        // Scroll the form into view
        this.formContainer.scrollIntoView({ behavior: "smooth", block: "start" });
    }

    // This renders the form to create OR edit preset
    renderPresetForm<
        T extends
        | FolderPreset
        | FilenamePreset
        | ConversionPreset
        | LinkFormatPreset
        | NonDestructiveResizePreset
    >(
        containerEl: HTMLElement,
        preset: T,
        isNew: boolean,
        activePresetSetting: ActivePresetSetting,
        uiState: PresetCategoryUIState<T>
    ): void {

        containerEl.empty(); // Clear the form container before rendering

        const isDefault = isNew ? false : this.isDefaultPreset(preset, activePresetSetting);

        // Render form directly into the container
        const formContainer = containerEl.createDiv("image-converter-preset-form");


        // Name Input
        new Setting(formContainer)
            .setName("Preset name")
            .addText((text) => {
                text.setValue(preset.name).onChange((value) => {
                    preset.name = value;
                });
                text.inputEl.setAttr('spellcheck', 'false'); // Disable spellcheck
                // Disable name input only when editing a default preset
                if (!isNew && isDefault) text.setDisabled(true);
            });

        // Render form fields based on preset type
        if (activePresetSetting === "selectedFolderPreset") {
            this.folderPresetForm.renderFolderPresetFormFields(
                formContainer,
                preset as FolderPreset,
                isDefault,
                () => this.showAvailableVariables()
            );
        } else if (activePresetSetting === "selectedFilenamePreset") {
            // Directly add Custom Template Setting
            this.filenamePresetForm.addCustomTemplateSetting(
                formContainer,
                preset as FilenamePreset,
                () => this.showAvailableVariables()
            );

            // Add Skip Rename Patterns Setting for Filename Preset
            addSkipPatternsSetting(formContainer, preset as FilenamePreset, 'skipRenamePatterns', 'Skip rename patterns');
        } else if (activePresetSetting === "selectedLinkFormatPreset") {
            this.linkFormatPresetForm.renderLinkFormatFormFields(formContainer, preset as LinkFormatPreset);
        } else if (activePresetSetting === "selectedResizePreset") {
            this.resizePresetForm.renderResizePresetFormFields(formContainer, preset as NonDestructiveResizePreset);
        } else {
            this.conversionPresetForm.renderConversionPresetFormFields(
                formContainer,
                preset as ConversionPreset
            );
            // Add Skip Patterns Setting for Conversion Preset
            addSkipPatternsSetting(formContainer, preset as ConversionPreset, 'skipConversionPatterns', 'Skip conversion patterns');

        }

        // Save/Cancel Buttons
        const buttonContainer = formContainer.createDiv("image-converter-form-buttons");
        this.addSaveButton(buttonContainer, preset, isNew, activePresetSetting, uiState);
        this.addCancelButton(buttonContainer, uiState, isNew);
    }

    renderLinkFormatSettings(): void {
        const { containerEl } = this;
        containerEl.createDiv("image-converter-tab-content-wrapper");

        // 1. Preset Management:
        this.renderPresetGroup(
            "Link format presets",
            this.plugin.settings.linkFormatSettings.linkFormatPresets,
            "selectedLinkFormatPreset",
            this.presetUIState.linkformat
        );
    }

    isDefaultPreset<
        T extends
        | FolderPreset
        | FilenamePreset
        | ConversionPreset
        | LinkFormatPreset
        | NonDestructiveResizePreset
    >(preset: T, activePresetSetting: ActivePresetSetting): boolean {
        const defaultPresetNames: Record<ActivePresetSetting, string[]> = {
            selectedFolderPreset: [
                "Default (Obsidian setting)",
                "Root folder",
                "Same folder as current note",
            ],
            selectedFilenamePreset: ["Keep original name", "NoteName-Timestamp"],
            selectedConversionPreset: ["None", "WEBP (75, no resizing)"],
            selectedLinkFormatPreset: [
                "Default (Wikilink, Shortest)",
                "Markdown, Relative",
            ],
            selectedResizePreset: ["Default (No Resize)"], // Add this line
        };

        return defaultPresetNames[activePresetSetting]?.includes(preset.name);
    }

    // this renders the + Add New preset card
    addAddNewPresetCard<T extends FolderPreset | FilenamePreset | ConversionPreset | LinkFormatPreset | NonDestructiveResizePreset>(
        containerEl: HTMLElement,
        activePresetSetting: ActivePresetSetting,
        uiState: PresetCategoryUIState<T>
    ): void {
        const card = containerEl.createDiv({
            cls: "image-converter-preset-card image-converter-add-new-preset",
        });
        card.createDiv({
            text: "+ Add new",
            cls: "image-converter-add-new-preset-text",
        });

        card.onClickEvent(() => {
            if (activePresetSetting === "selectedFolderPreset") {
                uiState.newPreset = { name: "", type: "SUBFOLDER" } as T;
            } else if (activePresetSetting === "selectedFilenamePreset") {
                uiState.newPreset = {
                    name: "",
                    customTemplate: "",
                    skipRenamePatterns: "",
                } as T;
            } else if (activePresetSetting === "selectedLinkFormatPreset") {
                uiState.newPreset = {
                    name: "",
                    linkFormat: "wikilink",
                    pathFormat: "shortest",
                } as T;
            } else if (activePresetSetting === "selectedConversionPreset") {
                uiState.newPreset = {
                    name: "",
                    outputFormat: "NONE",
                    quality: 100,
                    colorDepth: 1,
                    resizeMode: "None",
                    desiredWidth: 800,
                    desiredHeight: 600,
                    desiredLongestEdge: 1000,
                    enlargeOrReduce: "Auto",
                    allowLargerFiles: false,
                    revertToOriginalIfLarger: false,
                    minimumCompressionSavingsInKB: 30,
                    skipConversionPatterns: "",
                    ffmpegExecutablePath: this.plugin.settings.ffmpegExecutablePath || "",
                    ffmpegCrf: 23,
                    ffmpegPreset: "medium",
                } as T;
            } else if (activePresetSetting === "selectedResizePreset") {
                // Add this case
                uiState.newPreset = {
                    name: "",
                    resizeDimension: "none",
                } as T;
            }

            // Check if uiState.newPreset is not null before passing it to showPresetForm
            if (uiState.newPreset !== null) {
                // Ensure formContainer is initialized before showing the form
                if (!this.formContainer) {
                    this.initializeFormContainer();
                }

                this.showPresetForm(uiState.newPreset, true, activePresetSetting, uiState);
            } else {
                // Handle the case where newPreset is null, e.g., show an error message
                console.error("Error: newPreset is null.");
            }
        });
    }

    /** Update only the clicked category in the selected global preset, leaving other combinations unchanged. */
    private updateSelectedGlobalPreset(activePresetSetting: ActivePresetSetting, presetName: string): boolean {
        const { settings } = this.plugin;
        const globalPreset = settings.globalPresets.find(preset => preset.name === settings.selectedGlobalPreset);
        if (!settings.selectedGlobalPreset || !globalPreset) return false;

        const globalPresetKeys: Record<ActivePresetSetting, keyof Omit<GlobalPreset, "name">> = {
            selectedFolderPreset: "folderPreset",
            selectedFilenamePreset: "filenamePreset",
            selectedConversionPreset: "conversionPreset",
            selectedLinkFormatPreset: "linkFormatPreset",
            selectedResizePreset: "resizePreset",
        };
        const key = globalPresetKeys[activePresetSetting];
        if (globalPreset[key] === presetName) return false;
        globalPreset[key] = presetName;
        return true;
    }

    private getSelectedPresetName(activePresetSetting: ActivePresetSetting): string | undefined {
        switch (activePresetSetting) {
            case "selectedFolderPreset":
                return this.plugin.settings.selectedFolderPreset;
            case "selectedFilenamePreset":
                return this.plugin.settings.selectedFilenamePreset;
            case "selectedConversionPreset":
                return this.plugin.settings.selectedConversionPreset;
            case "selectedLinkFormatPreset":
                return this.plugin.settings.linkFormatSettings.selectedLinkFormatPreset;
            case "selectedResizePreset":
                return this.plugin.settings.nonDestructiveResizeSettings.selectedResizePreset;
            default:
                return undefined;
        }
    }

    private addSaveButton<
        T extends
        | FolderPreset
        | FilenamePreset
        | ConversionPreset
        | LinkFormatPreset
        | NonDestructiveResizePreset
    >(
        buttonContainer: HTMLElement,
        preset: T,
        isNew: boolean,
        activePresetSetting: ActivePresetSetting,
        uiState: PresetCategoryUIState<T>
    ): void {
        new ButtonComponent(buttonContainer)
            .setButtonText(isNew ? "Add" : "Save")
            .setCta()
            .onClick(async () => {
                if (!preset.name) {
                    new Notice("Preset name cannot be empty.");
                    return;
                }

                // Check for duplicate names
                if (
                    !this.isDefaultPreset(preset, activePresetSetting) &&
                    (
                        (activePresetSetting === "selectedFolderPreset" &&
                            this.plugin.settings.folderPresets.some(
                                (presetItem) => presetItem.name === preset.name && presetItem !== preset
                            )) ||
                        (activePresetSetting === "selectedFilenamePreset" &&
                            this.plugin.settings.filenamePresets.some(
                                (presetItem) => presetItem.name === preset.name && presetItem !== preset
                            )) ||
                        (activePresetSetting === "selectedConversionPreset" &&
                            this.plugin.settings.conversionPresets.some(
                                (presetItem) => presetItem.name === preset.name && presetItem !== preset
                            )) ||
                        (activePresetSetting === "selectedLinkFormatPreset" &&
                            this.plugin.settings.linkFormatSettings.linkFormatPresets.some(
                                (presetItem) => presetItem.name === preset.name && presetItem !== preset
                            )) ||
                        (activePresetSetting === "selectedResizePreset" && // Add this check
                            this.plugin.settings.nonDestructiveResizeSettings.resizePresets.some(
                                (presetItem) => presetItem.name === preset.name && presetItem !== preset
                            ))
                    )
                ) {
                    new Notice("A preset with this name already exists.");
                    return;
                }

                if (isNew) {
                    if (activePresetSetting === "selectedFolderPreset") {
                        this.plugin.settings.folderPresets.push(preset as FolderPreset);
                    } else if (activePresetSetting === "selectedFilenamePreset") {
                        this.plugin.settings.filenamePresets.push(preset as FilenamePreset);
                    } else if (activePresetSetting === "selectedConversionPreset") {
                        this.plugin.settings.conversionPresets.push(preset as ConversionPreset);
                    } else if (activePresetSetting === "selectedLinkFormatPreset") {
                        this.plugin.settings.linkFormatSettings.linkFormatPresets.push(preset as LinkFormatPreset);
                    } else if (activePresetSetting === "selectedResizePreset") { // Add this case
                        this.plugin.settings.nonDestructiveResizeSettings.resizePresets.push(preset as NonDestructiveResizePreset);
                    }
                } else {
                    // Update existing preset (handled by reference)
                }

                await this.plugin.saveSettings();

                // Reset UI state
                uiState.editingPreset = null;
                uiState.newPreset = null;
                this.editingPresetKey = null;

                this.renderSettings();
            });
    }

    private addCancelButton<T extends FolderPreset | FilenamePreset | ConversionPreset | LinkFormatPreset | NonDestructiveResizePreset>(
        buttonContainer: HTMLElement,
        uiState: PresetCategoryUIState<T>,
        isNew: boolean
    ): void {
        new ButtonComponent(buttonContainer)
            .setButtonText("Cancel")
            .onClick(() => {
                uiState.editingPreset = null;
                uiState.newPreset = null;

                // Reset the expanded state
                this.editingPresetKey = null;

                // Hide the form container by removing the 'visible' class - visbility and opacity
                this.formContainer.removeClass("visible");

                this.renderSettings();
            });
    }

    onClose() {
        // Reset the form state when settings are closed
        if (this.formContainer) {
            this.formContainer.removeClass("visible"); // Hide the form
            this.formContainer.empty(); // Clear any form content
        }

        // Reset UI state
        this.editingPresetKey = null;
        Object.assign(this.presetUIState, {
            folder: { editingPreset: null, newPreset: null },
            filename: { editingPreset: null, newPreset: null },
            conversion: { editingPreset: null, newPreset: null },
            linkformat: { editingPreset: null, newPreset: null },
            resize: { editingPreset: null, newPreset: null },
            globalPresetVisible: true,
            imageAlignmentSectionCollapsed: false,
            imageDragResizeSectionCollapsed: false,
            imageCaptionSectionCollapsed: false // ADDED: Reset caption section collapse state
        });
    }
}
