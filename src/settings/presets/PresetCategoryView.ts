import { App, ButtonComponent, Notice, Setting, setIcon, setTooltip } from "obsidian";
import ImageConverterPlugin from "../../main";
import { LinkFormatPreset } from "../LinkFormatSettings";
import { NonDestructiveResizePreset } from "../NonDestructiveResizeSettings";
import { DEFAULT_SETTINGS } from "../defaults";
import { ConfirmDialog } from "../modals/ConfirmDialog";
import { PresetCategoryUIState, PresetUIState } from "../presetUIState";
import { ActivePresetSetting, ConversionPreset, FilenamePreset, FolderPreset } from "../types";
import { ConversionPresetForm } from "./ConversionPresetForm";
import { FilenamePresetForm } from "./FilenamePresetForm";
import { FolderPresetForm } from "./FolderPresetForm";
import { LinkFormatPresetForm } from "./LinkFormatPresetForm";
import { PresetSummaries } from "./PresetSummaries";
import { ResizePresetForm } from "./ResizePresetForm";
import { getGlobalPresetChoice, getGlobalPresetsUsing, getSelectedGlobalPreset, renamePresetReferences, replaceDeletedPreset } from "./globalPresets";
import { AnyPreset, PresetCategory, getPresets, getSelectedPresetName, setSelectedPresetName } from "./presetCategories";
import { makeDragReorderable } from "./dragReorder";
import { addSkipPatternsSetting } from "./skipPatternsSetting";

/** What every preset view shares with the settings tab: the forms, the card summaries and the edit state. */
export interface PresetViewContext {
    presetUIState: PresetUIState;
    presetSummaries: PresetSummaries;
    folderPresetForm: FolderPresetForm;
    filenamePresetForm: FilenamePresetForm;
    conversionPresetForm: ConversionPresetForm;
    linkFormatPresetForm: LinkFormatPresetForm;
    resizePresetForm: ResizePresetForm;
    showAvailableVariables: () => void;
}

/**
 * The cards of one preset category, with the form that adds or edits a preset. The preset tabs
 * draw it under their segmented control, into the element they set as its container.
 */
export class PresetCategoryView {
    formContainer!: HTMLElement;
    /** Where the view draws. The preset tabs set it each time they draw the row. */
    containerEl!: HTMLElement;

    constructor(
        private readonly app: App,
        private readonly plugin: ImageConverterPlugin,
        readonly category: PresetCategory,
        private readonly context: PresetViewContext,
        /** Called once a card click or a delete has changed the selected preset. */
        private readonly onSelectionChange: () => void = () => {}
    ) {}

    private get uiState(): PresetCategoryUIState<AnyPreset> {
        return this.context.presetUIState[this.category.uiStateKey];
    }

    display(): void {
        const { containerEl } = this;
        containerEl.empty();
        this.renderPresetGroup(
            getPresets(this.plugin.settings, this.category.setting),
            this.category.setting,
            this.uiState
        );
    }

    /** Closes the form and discards its draft. */
    closeForm(): void {
        this.uiState.editingPreset = null;
        this.uiState.draft = null;
        this.uiState.newPreset = null;
    }

    renderPresetGroup<
        T extends FolderPreset | FilenamePreset | ConversionPreset | LinkFormatPreset | NonDestructiveResizePreset
    >(
        presets: T[],
        activePresetSetting: ActivePresetSetting,
        uiState: PresetCategoryUIState<T>
    ): void {
        const { containerEl } = this;

        const tabContentWrapper = containerEl.createDiv("image-converter-tab-content-wrapper");
        const groupContainer = tabContentWrapper.createDiv(
            "image-converter-preset-group"
        );

        const headerContainer = groupContainer.createDiv(
            "image-converter-preset-group-header"
        );
        headerContainer.createEl("p", { text: this.category.description, cls: "setting-item-description" });

        const cardsContainer = groupContainer.createDiv(
            "image-converter-preset-cards"
        );

        // Dragging a card by its header reorders the presets; its edit and delete buttons stay buttons
        makeDragReorderable(cardsContainer, {
            itemSelector: ".image-converter-preset-card",
            handleSelector: ".image-converter-preset-card-header",
            ignoreSelector: "button",
            onMove: (from, to) => this.movePreset(from, to),
        });

        // Add all default cards
        for (const preset of presets) {
            const isActive = preset.name === getSelectedPresetName(this.plugin.settings, activePresetSetting);
            this.renderPresetCard(
                cardsContainer,
                preset,
                activePresetSetting,
                isActive,
                uiState
            );
        }

        // The add and edit form goes below the cards
        this.formContainer = tabContentWrapper.createDiv("image-converter-form-container");

        // "Add new" goes under the grid, as a bar the width of the cards, so it is never a card
        // alone on its row and dragging reorders presets only
        if (!uiState.newPreset) {
            this.addAddNewPresetCard(
                groupContainer,
                activePresetSetting,
                uiState
            );
        } else {
            this.renderPresetForm(
                this.formContainer,
                uiState.newPreset,
                true,
                activePresetSetting,
                uiState
            );
            this.formContainer.addClass("visible");
        }

        // Redraws reuse the draft instead of reopening the saved preset.
        if (!uiState.newPreset && uiState.editingPreset) {
            uiState.draft ??= { ...uiState.editingPreset };
            this.renderPresetForm(this.formContainer, uiState.draft, false, activePresetSetting, uiState);
            this.formContainer.addClass("visible");
        }
    }

    /** Moves a preset to another place in its category, as dragging its card does. */
    private movePreset(from: number, to: number): void {
        const presets = getPresets(this.plugin.settings, this.category.setting);
        const [moved] = presets.splice(from, 1);
        presets.splice(to, 0, moved);
        void this.plugin.saveSettings().then(() => this.display());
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

        // Folder and filename cards end in a box with the folder or name the preset makes
        const hasResult = activePresetSetting === "selectedFolderPreset" || activePresetSetting === "selectedFilenamePreset";
        const card = containerEl.createDiv({
            cls: `image-converter-preset-card ${this.isDefaultPreset(preset, activePresetSetting)
                ? "image-converter-default-preset"
                : ""
                } ${isActive ? "image-converter-active-preset" : ""} ${hasResult ? "image-converter-result-card" : ""}`,
        });

        // Preset Name and Summary
        const cardHeader = card.createDiv("image-converter-preset-card-header");
        cardHeader.createSpan({
            text: preset.name,
            cls: "image-converter-preset-card-title",
            title: preset.name, // Add the full name as a tooltip
        });
        // One slot, the same size on every card, holds the tick of the selected card and the mark of the
        // card the selected global preset saved. The stylesheet shows the tick on the selected card and
        // the mark while another card is selected, so selecting a card needs no redraw and never
        // changes the size of a card.
        const markerSlot = cardHeader.createSpan({ cls: "image-converter-preset-card-marker" });
        setIcon(markerSlot.createSpan({ cls: "image-converter-preset-card-check" }), "check");
        const globalPreset = getSelectedGlobalPreset(this.plugin.settings);
        if (globalPreset && getGlobalPresetChoice(globalPreset, activePresetSetting) === preset.name) {
            card.addClass("image-converter-saved-preset");
            const savedMark = markerSlot.createSpan({ cls: "image-converter-preset-card-saved-in" });
            setIcon(savedMark, "layers");
            setTooltip(savedMark, `Saved in "${globalPreset.name}"`);
        }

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

                    this.showPresetForm(preset, false, correctActivePresetSetting, uiState);
                });

            // Delete Button
            new ButtonComponent(actionsContainer)
                .setIcon("trash")
                .setClass("danger")
                .setTooltip("Delete")
                .onClick(() => {
                    const users = getGlobalPresetsUsing(this.plugin.settings, activePresetSetting, preset.name).map(({ name }) => `"${name}"`);
                    const type = this.category.name.toLowerCase();
                    const effect = users.length > 0
                        ? ` ${users.length === 1 ? "The preset" : "The presets"} ${users.join(", ")} ${users.length === 1 ? "uses" : "use"} it, and will switch to the ${type} preset "${getSelectedPresetName(DEFAULT_SETTINGS, activePresetSetting) ?? ""}".`
                        : "";
                    new ConfirmDialog(
                        this.app,
                        "Confirm Delete",
                        `Are you sure you want to delete the ${type} preset "${preset.name}"?${effect}`,
                        "Delete",
                        () => {
                            const { settings } = this.plugin;
                            const presets = getPresets(settings, activePresetSetting);
                            const index = presets.findIndex(presetItem => presetItem.name === preset.name);
                            if (index !== -1) presets.splice(index, 1);
                            replaceDeletedPreset(settings, activePresetSetting, preset.name);

                            this.onSelectionChange();
                            void this.plugin.saveSettings().then(() => this.display());
                        }
                    ).open();
                });
        }

        // Card Body (Summary)
        const cardBody = card.createDiv("image-converter-preset-card-body");
        if (activePresetSetting === "selectedFolderPreset") {
            void this.context.presetSummaries.generateFolderPresetSummary(cardBody, preset as FolderPreset);
        } else if (activePresetSetting === "selectedFilenamePreset") {
            void this.context.presetSummaries.generateFilenamePresetSummary(cardBody, preset as FilenamePreset);
        } else if (activePresetSetting === "selectedLinkFormatPreset") {
            cardBody.createEl("p", {
                text: this.context.presetSummaries.getLinkFormatPresetSummary(preset as LinkFormatPreset),
            });
        } else if (activePresetSetting === "selectedResizePreset") {
            cardBody.appendChild(this.context.presetSummaries.getResizePresetSummary(preset as NonDestructiveResizePreset));
        } else {
            cardBody.appendChild(
                this.context.presetSummaries.getConversionPresetSummary(preset as ConversionPreset)
            );
        }

        // Selecting a card changes what new images get, never the global preset: that changes only
        // when the user updates it from the panel's header.
        card.onClickEvent(async () => {
            if (preset.name === getSelectedPresetName(this.plugin.settings, activePresetSetting)) return;
            setSelectedPresetName(this.plugin.settings, activePresetSetting, preset.name);
            // Preserve the grid, previews and edit form instead of rebuilding the view.
            containerEl.querySelectorAll(".image-converter-active-preset").forEach(
                activeCard => activeCard.removeClass("image-converter-active-preset")
            );
            card.addClass("image-converter-active-preset");
            this.onSelectionChange();
            await this.plugin.saveSettings();
        });
    }

    showPresetForm<T extends FolderPreset | FilenamePreset | ConversionPreset | LinkFormatPreset | NonDestructiveResizePreset>(
        preset: T,
        isNew: boolean,
        activePresetSetting: ActivePresetSetting,
        uiState: PresetCategoryUIState<T>
    ) {
        const formPreset = isNew ? preset : { ...preset };
        uiState.editingPreset = isNew ? null : preset;
        uiState.draft = isNew ? null : formPreset;
        uiState.newPreset = isNew ? preset : null;

        this.formContainer.addClass("visible");
        this.formContainer.empty();
        this.renderPresetForm(this.formContainer, formPreset, isNew, activePresetSetting, uiState);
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

        const savedPreset = uiState.editingPreset ?? preset;
        const isDefault = !isNew && this.isDefaultPreset(savedPreset, activePresetSetting);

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
            this.context.folderPresetForm.renderFolderPresetFormFields(
                formContainer,
                preset as FolderPreset,
                isDefault,
                () => this.context.showAvailableVariables()
            );
        } else if (activePresetSetting === "selectedFilenamePreset") {
            // Directly add Custom Template Setting
            this.context.filenamePresetForm.addCustomTemplateSetting(
                formContainer,
                preset as FilenamePreset,
                () => this.context.showAvailableVariables()
            );

            // Add Skip Rename Patterns Setting for Filename Preset
            addSkipPatternsSetting(formContainer, preset as FilenamePreset, 'skipRenamePatterns', 'Skip rename patterns');
        } else if (activePresetSetting === "selectedLinkFormatPreset") {
            this.context.linkFormatPresetForm.renderLinkFormatFormFields(formContainer, preset as LinkFormatPreset);
        } else if (activePresetSetting === "selectedResizePreset") {
            this.context.resizePresetForm.renderResizePresetFormFields(formContainer, preset as NonDestructiveResizePreset);
        } else {
            this.context.conversionPresetForm.renderConversionPresetFormFields(
                formContainer,
                preset as ConversionPreset,
                uiState.editingPreset as ConversionPreset | null
            );
            // Add Skip Patterns Setting for Conversion Preset
            addSkipPatternsSetting(formContainer, preset as ConversionPreset, 'skipConversionPatterns', 'Skip conversion patterns');

        }

        // Save/Cancel Buttons
        const buttonContainer = formContainer.createDiv("image-converter-form-buttons");
        this.addSaveButton(buttonContainer, preset, isNew, activePresetSetting, uiState);
        this.addCancelButton(buttonContainer);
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
                    pngquantExecutablePath: this.plugin.settings.pngquantExecutablePath || "",
                    ffmpegExecutablePath: this.plugin.settings.ffmpegExecutablePath || "",
                    ffmpegCrf: 23,
                    ffmpegPreset: "medium",
                } as T;
            } else if (activePresetSetting === "selectedResizePreset") {
                // Add this case
                uiState.newPreset = {
                    name: "",
                    resizeDimension: "none",
                    // The unit and scale mode an unset one means: the form showed blank dropdowns
                    resizeUnits: "pixels",
                    resizeScaleMode: "auto",
                    // As the presets the plugin comes with. Without it "Width only" would keep the height of
                    // the original image, which stretches the image
                    maintainAspectRatio: true,
                } as T;
            }

            // Check if uiState.newPreset is not null before passing it to showPresetForm
            if (uiState.newPreset !== null) {
                this.showPresetForm(uiState.newPreset, true, activePresetSetting, uiState);
            } else {
                // Handle the case where newPreset is null, e.g., show an error message
                console.error("Error: newPreset is null.");
            }
        });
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

                // Check for duplicate names, excluding the preset being edited.
                const isDuplicate = getPresets(this.plugin.settings, activePresetSetting).some(
                    presetItem => presetItem.name === preset.name && presetItem !== uiState.editingPreset
                );
                if (isDuplicate) {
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
                } else if (uiState.editingPreset) {
                    const oldName = uiState.editingPreset.name;
                    Object.assign(uiState.editingPreset, preset);
                    renamePresetReferences(this.plugin.settings, activePresetSetting, oldName, preset.name);
                }

                await this.plugin.saveSettings();

                this.closeForm();
                this.display();
            });
    }

    private addCancelButton(buttonContainer: HTMLElement): void {
        new ButtonComponent(buttonContainer)
            .setButtonText("Cancel")
            .onClick(() => {
                this.closeForm();
                this.display();
            });
    }
}
