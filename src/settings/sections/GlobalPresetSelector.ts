import { App, Setting, ButtonComponent, setIcon } from "obsidian";
import ImageConverterPlugin from "../../main";
import { DEFAULT_SETTINGS } from "../defaults";
import { ConfirmDialog } from "../modals/ConfirmDialog";
import { SaveGlobalPresetModal } from "../modals/SaveGlobalPresetModal";
import { PresetUIState } from "../presetUIState";
import { GlobalPreset } from "../types";

/** The "Drop/paste presets" header: pick, save and delete global presets. */
export class GlobalPresetSelector {
    constructor(
        private readonly app: App,
        private readonly plugin: ImageConverterPlugin,
        private readonly presetUIState: PresetUIState,
        private readonly refresh: () => void
    ) {}

    renderGlobalPresetSelector(containerEl: HTMLElement): void {

        const globalPresetContainer = containerEl.createDiv("image-converter-global-preset-container");

        // --- Click to Toggle Visibility ---
        // Create a clickable element for toggling visibility
        const toggleVisibilityEl = globalPresetContainer.createDiv("image-converter-global-preset-toggle");

        // Add a chevron icon
        const chevronIcon = toggleVisibilityEl.createEl("i");
        setIcon(chevronIcon, "chevron-down"); // Initial state (expanded)
        chevronIcon.addClass("image-converter-chevron-icon");

        // Add a label that changes based on visibility
        const toggleLabel = toggleVisibilityEl.createSpan({ text: "Drop/paste presets", cls: "settings-section-title" });

        // Add click handler to toggle visibility specifically to the toggle element
        toggleVisibilityEl.onClickEvent((event: MouseEvent) => {
            // Prevent event propagation to avoid conflicts with other interactive elements
            event.stopPropagation();

            // Toggle the visibility state!
            this.presetUIState.globalPresetVisible = !this.presetUIState.globalPresetVisible;

            // Update icon and label based on new visibility state
            if (this.presetUIState.globalPresetVisible) {
                setIcon(chevronIcon, "chevron-down"); // Point down when expanded
                toggleLabel.textContent = "Drop/paste presets";
            } else {
                setIcon(chevronIcon, "chevron-right"); // Point right when collapsed
                toggleLabel.textContent = "Drop/paste presets";
            }

            this.refresh(); // Re-render the settings tab
        });

        // --- Dropdown ---
        new Setting(globalPresetContainer)
            // .setName("Drop/paste presets")
            .setDesc("Quickly apply a combination of presets")
            .addDropdown((dropdown) => {
                dropdown.addOption("", "None");
                this.plugin.settings.globalPresets.forEach((preset) => {
                    dropdown.addOption(preset.name, preset.name);
                });
                dropdown.setValue(this.plugin.settings.selectedGlobalPreset);
                dropdown.onChange(async (value) => {
                    this.plugin.settings.selectedGlobalPreset = value;
                    if (value) {
                        const selectedPreset = this.plugin.settings.globalPresets.find((presetItem) => presetItem.name === value);
                        if (selectedPreset) {
                            this.plugin.settings.selectedFolderPreset = selectedPreset.folderPreset;
                            this.plugin.settings.selectedFilenamePreset = selectedPreset.filenamePreset;
                            this.plugin.settings.selectedConversionPreset = selectedPreset.conversionPreset;
                            this.plugin.settings.linkFormatSettings.selectedLinkFormatPreset = selectedPreset.linkFormatPreset;
                            this.plugin.settings.nonDestructiveResizeSettings.selectedResizePreset = selectedPreset.resizePreset;
                        }
                    } else {
                        this.plugin.settings.selectedFolderPreset = DEFAULT_SETTINGS.selectedFolderPreset;
                        this.plugin.settings.selectedFilenamePreset = DEFAULT_SETTINGS.selectedFilenamePreset;
                        this.plugin.settings.selectedConversionPreset = DEFAULT_SETTINGS.selectedConversionPreset;
                        this.plugin.settings.linkFormatSettings.selectedLinkFormatPreset = DEFAULT_SETTINGS.linkFormatSettings.selectedLinkFormatPreset;
                        this.plugin.settings.nonDestructiveResizeSettings.selectedResizePreset = DEFAULT_SETTINGS.nonDestructiveResizeSettings.selectedResizePreset;
                    }
                    await this.plugin.saveSettings();
                    this.refresh();
                });
            });

        // "Save as New Preset" button
        new ButtonComponent(globalPresetContainer)
            .setIcon("plus")
    .setTooltip("Save current selection as a new global preset")
            .onClick((event: MouseEvent) => {
                // Prevent the click from affecting the global visibility toggle
                event.stopPropagation();
                // Open a modal to prompt for the preset name
                new SaveGlobalPresetModal(this.app, this.plugin, (presetName) => {
                    const newPreset: GlobalPreset = {
                        name: presetName,
                        folderPreset: this.plugin.settings.selectedFolderPreset,
                        filenamePreset: this.plugin.settings.selectedFilenamePreset,
                        conversionPreset: this.plugin.settings.selectedConversionPreset,
                        linkFormatPreset: this.plugin.settings.linkFormatSettings.selectedLinkFormatPreset,
                        resizePreset: this.plugin.settings.nonDestructiveResizeSettings.selectedResizePreset, // Add this line
                    };
                    this.plugin.settings.globalPresets.push(newPreset);
                    this.plugin.settings.selectedGlobalPreset = presetName;
                    void this.plugin.saveSettings().then(() => this.refresh());
                }).open();
            });

        // "Delete" button (only visible when a global preset is selected)
        if (this.plugin.settings.selectedGlobalPreset) {
            new ButtonComponent(globalPresetContainer)
                .setIcon("trash")
                .setClass("danger")
    .setTooltip("Delete selected global preset")
            .onClick((event: MouseEvent) => {
                    // Prevent the click from affecting the global visibility toggle
                    event.stopPropagation();
                    new ConfirmDialog(
                        this.app,
                        "Confirm Delete",
                        `Are you sure you want to delete the global preset "${this.plugin.settings.selectedGlobalPreset}"?`,
                        "Delete",
                                  () => {
                            this.plugin.settings.globalPresets = this.plugin.settings.globalPresets.filter(
                                (presetItem) => presetItem.name !== this.plugin.settings.selectedGlobalPreset
                            );
                            this.plugin.settings.selectedGlobalPreset = ""; // Reset selection
                            void this.plugin.saveSettings().then(() => this.refresh());
                        }
                    ).open();
                });
        }
    }
}
