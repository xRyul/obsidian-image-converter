import { App, Menu, Setting, SettingDefinitionGroup } from "obsidian";
import ImageConverterPlugin from "../../main";
import { DEFAULT_SETTINGS } from "../defaults";
import { ConfirmDialog } from "../modals/ConfirmDialog";
import { SaveGlobalPresetModal } from "../modals/SaveGlobalPresetModal";
import { PresetCategoryPage, PresetPageContext } from "../presets/PresetCategoryPage";
import { PRESET_CATEGORIES, getSelectedPresetName } from "../presets/presetCategories";
import { SettingChangeHandlers, SettingKey, SettingsSection, SettingsTabActions } from "../settingsSection";
import { GlobalPreset } from "../types";

/** The "Drop/paste" settings: the presets a dropped or pasted image gets, and how a drop or paste behaves. */
export class DropPasteSection implements SettingsSection {
    readonly onChange: SettingChangeHandlers = {
        selectedGlobalPreset: (name) => this.applyGlobalPreset(name),
    };

    constructor(
        private readonly app: App,
        private readonly plugin: ImageConverterPlugin,
        private readonly pageContext: PresetPageContext,
        private readonly tab: SettingsTabActions
    ) {}

    getDefinition(): SettingDefinitionGroup<SettingKey> {
        return {
            type: "group",
            heading: "Drop/paste",
            items: [
                {
                    name: "Global preset",
                    // Settings search indexes this; the row itself says what the selection does
                    desc: "Apply a saved combination of the presets below.",
                    render: (setting) => this.renderGlobalPresetRow(setting),
                },
                ...PRESET_CATEGORIES.map((category) => ({
                    type: "page" as const,
                    name: category.name,
                    desc: category.summary,
                    displayValue: () => getSelectedPresetName(this.plugin.settings, category.setting) ?? "",
                    page: () => new PresetCategoryPage(this.app, this.plugin, category, this.pageContext),
                })),
                {
                    name: "Show window",
                    desc: "Choose whether to show processing options on each image drop/paste",
                    control: {
                        type: "dropdown",
                        key: "modalBehavior",
                        options: {
                            always: "Always show",
                            never: "Never show",
                            ask: "Ask each time",
                        },
                    },
                },
                {
                    name: "Cursor position",
                    desc: "Where to place the cursor after dropping or pasting the image",
                    aliases: ["Cursor position after drop/paste"],
                    control: {
                        type: "dropdown",
                        key: "dropPasteCursorLocation",
                        options: {
                            front: "At the front of the link",
                            back: "At the back of the link",
                        },
                    },
                },
                {
                    name: "Never process these filenames",
                    desc: "A comma-separated list of file names or patterns that the plugin should never process. Supports glob (*) and regex (enclosed in `/` or `r/` or `regex:`). E.g., `old.png, /^_/, r/temp-.*\\.jpg$/` . Or simply skip all cat images e.g.: /cat/ or all gif images *.gif",
                    control: { type: "textarea", key: "neverProcessFilenames" },
                },
            ],
        };
    }

    /**
     * The global preset dropdown and its menu, and what selecting a preset does.
     * The tab draws the row again on every update, so it always shows the saved presets.
     */
    private renderGlobalPresetRow(setting: Setting): void {
        const { globalPresets } = this.plugin.settings;
        const selected = this.getSelectedGlobalPreset();

        if (selected) {
            setting.setDesc(`Picking a preset below also saves it to "${selected.name}".`);
        } else if (globalPresets.length > 0) {
            setting.setDesc("Apply a saved combination of the presets below.");
        } else {
            setting.setDesc("No global presets yet. Save the presets below as one from the menu on the right.");
        }

        setting
            .addDropdown((dropdown) => {
                dropdown.addOption("", "None");
                for (const preset of globalPresets) {
                    dropdown.addOption(preset.name, preset.name);
                }
                dropdown
                    .setValue(selected?.name ?? "")
                    .onChange((name) => {
                        void this.tab.setControlValue("selectedGlobalPreset", name);
                    });
            })
            .addExtraButton((button) => button
                .setIcon("more-horizontal")
                .setTooltip("More options")
                .onClick(() => this.openGlobalPresetMenu(button.extraSettingsEl)));
    }

    private openGlobalPresetMenu(buttonEl: HTMLElement): void {
        const selected = this.getSelectedGlobalPreset();
        const menu = new Menu();
        menu.addItem((item) => item
            .setTitle("Save current choices as new preset…")
            .setIcon("plus")
            .onClick(() => this.saveGlobalPreset()));
        if (selected) {
            menu.addSeparator();
            menu.addItem((item) => item
                .setTitle(`Delete "${selected.name}"`)
                .setIcon("trash")
                .setWarning(true)
                .onClick(() => this.deleteGlobalPreset(selected)));
        }
        const rect = buttonEl.getBoundingClientRect();
        menu.showAtPosition({ x: rect.right, y: rect.bottom, left: true }, buttonEl.doc);
    }

    /** The saved global preset the selection names, if there is one. */
    private getSelectedGlobalPreset(): GlobalPreset | undefined {
        const { globalPresets, selectedGlobalPreset } = this.plugin.settings;
        if (!selectedGlobalPreset) return undefined;
        return globalPresets.find((preset) => preset.name === selectedGlobalPreset);
    }

    /** Selects the five presets the global preset names, or the defaults for "None". */
    private applyGlobalPreset(name: string): void {
        const { settings } = this.plugin;
        if (name) {
            const selectedPreset = settings.globalPresets.find((presetItem) => presetItem.name === name);
            if (selectedPreset) {
                settings.selectedFolderPreset = selectedPreset.folderPreset;
                settings.selectedFilenamePreset = selectedPreset.filenamePreset;
                settings.selectedConversionPreset = selectedPreset.conversionPreset;
                settings.linkFormatSettings.selectedLinkFormatPreset = selectedPreset.linkFormatPreset;
                settings.nonDestructiveResizeSettings.selectedResizePreset = selectedPreset.resizePreset;
            }
        } else {
            settings.selectedFolderPreset = DEFAULT_SETTINGS.selectedFolderPreset;
            settings.selectedFilenamePreset = DEFAULT_SETTINGS.selectedFilenamePreset;
            settings.selectedConversionPreset = DEFAULT_SETTINGS.selectedConversionPreset;
            settings.linkFormatSettings.selectedLinkFormatPreset = DEFAULT_SETTINGS.linkFormatSettings.selectedLinkFormatPreset;
            settings.nonDestructiveResizeSettings.selectedResizePreset = DEFAULT_SETTINGS.nonDestructiveResizeSettings.selectedResizePreset;
        }
        // The row and the pages show the new selections
        this.tab.update();
    }

    private saveGlobalPreset(): void {
        new SaveGlobalPresetModal(this.app, this.plugin, (presetName) => {
            const newPreset: GlobalPreset = {
                name: presetName,
                folderPreset: this.plugin.settings.selectedFolderPreset,
                filenamePreset: this.plugin.settings.selectedFilenamePreset,
                conversionPreset: this.plugin.settings.selectedConversionPreset,
                linkFormatPreset: this.plugin.settings.linkFormatSettings.selectedLinkFormatPreset,
                resizePreset: this.plugin.settings.nonDestructiveResizeSettings.selectedResizePreset,
            };
            this.plugin.settings.globalPresets.push(newPreset);
            // Selecting it changes none of the five presets: it holds the ones already selected
            void this.tab.setControlValue("selectedGlobalPreset", presetName);
        }).open();
    }

    /** Deletes the global preset and selects "None", keeping the five presets as they are. */
    private deleteGlobalPreset(preset: GlobalPreset): void {
        const { settings } = this.plugin;
        new ConfirmDialog(
            this.app,
            "Confirm Delete",
            `Are you sure you want to delete the global preset "${preset.name}"?`,
            "Delete",
            () => {
                settings.globalPresets = settings.globalPresets.filter((presetItem) => presetItem.name !== preset.name);
                settings.selectedGlobalPreset = "";
                void this.plugin.saveSettings().then(() => this.tab.update());
            }
        ).open();
    }
}
