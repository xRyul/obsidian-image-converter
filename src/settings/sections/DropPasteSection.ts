import { App, Menu, Setting, SettingDefinitionGroup } from "obsidian";
import ImageConverterPlugin from "../../main";
import { DEFAULT_SETTINGS } from "../defaults";
import { ConfirmDialog } from "../modals/ConfirmDialog";
import { SaveGlobalPresetModal } from "../modals/SaveGlobalPresetModal";
import { PresetViewContext } from "../presets/PresetCategoryView";
import { PresetTabs } from "../presets/PresetTabs";
import { PRESET_CATEGORIES } from "../presets/presetCategories";
import { SettingChangeHandlers, SettingKey, SettingsSection, SettingsTabActions } from "../settingsSection";
import { GlobalPreset } from "../types";

/** The settings a preset sets, named so the row says it leaves the rest of the tab alone. */
const PRESET_SCOPE = "folder, filename, conversion, link format and resize";
const SETS_BELOW = `Sets ${PRESET_SCOPE} below in one go.`;

/** The "Drop/paste" settings: the presets a dropped or pasted image gets, and how a drop or paste behaves. */
export class DropPasteSection implements SettingsSection {
    readonly onChange: SettingChangeHandlers = {
        selectedGlobalPreset: (name) => this.applyGlobalPreset(name),
    };

    /** The global preset menu while it is open. */
    private globalPresetMenu?: Menu;
    /** The segmented control over the five categories' cards. */
    private readonly presetTabs: PresetTabs;

    constructor(
        private readonly app: App,
        private readonly plugin: ImageConverterPlugin,
        presetViewContext: PresetViewContext,
        private readonly tab: SettingsTabActions
    ) {
        this.presetTabs = new PresetTabs(app, plugin, presetViewContext);
    }

    getDefinition(): SettingDefinitionGroup<SettingKey> {
        return {
            type: "group",
            heading: "Drop/paste",
            items: [
                {
                    name: "Preset",
                    // Settings search indexes this; the row itself says what the selection does
                    desc: SETS_BELOW,
                    aliases: ["Global preset"],
                    render: (setting) => this.renderGlobalPresetRow(setting),
                },
                {
                    // The row draws its own segmented control and cards; settings search reads these
                    name: "Folder, filename, conversion, link format and resize",
                    desc: "Pick the preset for each, or add and edit presets.",
                    aliases: PRESET_CATEGORIES.map((category) => `${category.name} presets`),
                    render: (setting) => this.presetTabs.render(setting),
                },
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
     * The global preset picker: a button that looks like a dropdown and opens Obsidian's menu, so the
     * saved presets and what to do with them share one themed list. The tab draws the row again on
     * every update, so it always shows the saved presets.
     */
    private renderGlobalPresetRow(setting: Setting): void {
        const { globalPresets } = this.plugin.settings;
        const selected = this.getSelectedGlobalPreset();

        if (selected) {
            setting.setDesc(`Sets ${PRESET_SCOPE} below. Changing one also updates "${selected.name}".`);
        } else if (globalPresets.length > 0) {
            setting.setDesc(SETS_BELOW);
        } else {
            setting.setDesc(`No presets yet. Open the list on the right to save ${PRESET_SCOPE} as one.`);
        }

        setting.addButton((button) => {
            // Obsidian closes an open menu on mousedown, before the click, so a click on the button
            // would open it again. Note on pointerdown, which comes first, whether it was open.
            let menuWasOpen = false;
            button.buttonEl.addEventListener("pointerdown", () => {
                menuWasOpen = this.globalPresetMenu !== undefined;
            });
            button
                .setButtonText(selected?.name ?? "None")
                .setClass("dropdown")
                .onClick(() => {
                    if (menuWasOpen) {
                        menuWasOpen = false;
                        return;
                    }
                    this.openGlobalPresetMenu(button.buttonEl);
                });
            button.buttonEl.setAttr("aria-haspopup", "menu");
        });
    }

    /** Lists the saved global presets, with a check on the selected one, then what can be done with them. */
    private openGlobalPresetMenu(buttonEl: HTMLElement): void {
        const selected = this.getSelectedGlobalPreset();
        const selectedValue = selected?.name ?? "";
        const menu = new Menu();
        const choices = [{ value: "", label: "None" }, ...this.plugin.settings.globalPresets.map(
            (preset) => ({ value: preset.name, label: preset.name })
        )];
        for (const { value, label } of choices) {
            menu.addItem((item) => item
                .setTitle(label)
                .setChecked(value === selectedValue)
                .onClick(() => {
                    if (value !== selectedValue) void this.tab.setControlValue("selectedGlobalPreset", value);
                }));
        }
        menu.addSeparator();
        menu.addItem((item) => item
            .setTitle("Save current choices as new preset…")
            .setIcon("plus")
            .onClick(() => this.saveGlobalPreset()));
        if (selected) {
            menu.addItem((item) => item
                .setTitle(`Delete "${selected.name}"`)
                .setIcon("trash")
                .setWarning(true)
                .onClick(() => this.deleteGlobalPreset(selected)));
        }
        menu.onHide(() => {
            if (this.globalPresetMenu === menu) this.globalPresetMenu = undefined;
        });
        this.globalPresetMenu = menu;
        // Under the button, lined up with its right edge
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
            `Are you sure you want to delete the preset "${preset.name}"?`,
            "Delete",
            () => {
                settings.globalPresets = settings.globalPresets.filter((presetItem) => presetItem.name !== preset.name);
                settings.selectedGlobalPreset = "";
                void this.plugin.saveSettings().then(() => this.tab.update());
            }
        ).open();
    }
}
