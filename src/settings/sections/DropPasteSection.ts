import { App, ExtraButtonComponent, SettingDefinitionGroup } from "obsidian";
import ImageConverterPlugin from "../../main";
import { DEFAULT_SETTINGS } from "../defaults";
import { ConfirmDialog } from "../modals/ConfirmDialog";
import { SaveGlobalPresetModal } from "../modals/SaveGlobalPresetModal";
import { PresetCategoryPage, PresetPageContext } from "../presets/PresetCategoryPage";
import { PRESET_CATEGORIES, getSelectedPresetName } from "../presets/presetCategories";
import { SettingChangeHandlers, SettingKey, SettingsSection } from "../settingsSection";
import { GlobalPreset } from "../types";

/** The "Drop/paste" settings: the presets a dropped or pasted image gets, and how a drop or paste behaves. */
export class DropPasteSection implements SettingsSection {
    readonly onChange: SettingChangeHandlers = {
        selectedGlobalPreset: (name) => this.applyGlobalPreset(name),
    };

    /** The header's delete button. The tab keeps header buttons across updates, so its state is set here. */
    private deleteButton?: ExtraButtonComponent;

    constructor(
        private readonly app: App,
        private readonly plugin: ImageConverterPlugin,
        private readonly pageContext: PresetPageContext,
        private readonly refresh: () => void
    ) {}

    getDefinition(): SettingDefinitionGroup<SettingKey> {
        const { settings } = this.plugin;
        const globalPresetOptions: Record<string, string> = { "": "None" };
        for (const preset of settings.globalPresets) {
            globalPresetOptions[preset.name] = preset.name;
        }

        return {
            type: "group",
            heading: "Drop/paste",
            extraButtons: [
                (button) => button
                    .setIcon("plus")
                    .setTooltip("Save current selection as a new global preset")
                    .onClick(() => this.saveGlobalPreset()),
                (button) => {
                    this.deleteButton = button
                        .setIcon("trash")
                        .setTooltip("Delete selected global preset")
                        .onClick(() => this.deleteGlobalPreset());
                    this.updateDeleteButton();
                },
            ],
            items: [
                {
                    name: "Global preset",
                    desc: "Quickly apply a combination of presets",
                    control: { type: "dropdown", key: "selectedGlobalPreset", options: globalPresetOptions },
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
        this.updateDeleteButton();
        // The pages show what each category now has selected
        this.refresh();
    }

    private updateDeleteButton(): void {
        this.deleteButton?.setDisabled(!this.plugin.settings.selectedGlobalPreset);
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
            this.plugin.settings.selectedGlobalPreset = presetName;
            this.updateDeleteButton();
            void this.plugin.saveSettings().then(() => this.refresh());
        }).open();
    }

    private deleteGlobalPreset(): void {
        const { settings } = this.plugin;
        if (!settings.selectedGlobalPreset) return;
        new ConfirmDialog(
            this.app,
            "Confirm Delete",
            `Are you sure you want to delete the global preset "${settings.selectedGlobalPreset}"?`,
            "Delete",
            () => {
                settings.globalPresets = settings.globalPresets.filter(
                    (presetItem) => presetItem.name !== settings.selectedGlobalPreset
                );
                settings.selectedGlobalPreset = ""; // Reset selection
                this.updateDeleteButton();
                void this.plugin.saveSettings().then(() => this.refresh());
            }
        ).open();
    }
}
