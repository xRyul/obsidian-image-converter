import { App, SettingDefinitionGroup } from "obsidian";
import ImageConverterPlugin from "../../main";
import { DEFAULT_SETTINGS } from "../defaults";
import { PRESET_SCOPE } from "../presets/GlobalPresetHeader";
import { PresetViewContext } from "../presets/PresetCategoryView";
import { PresetTabs } from "../presets/PresetTabs";
import { applyGlobalPreset } from "../presets/globalPresets";
import { PRESET_CATEGORIES } from "../presets/presetCategories";
import { SettingChangeHandlers, SettingKey, SettingsSection, SettingsTabActions } from "../settingsSection";

/** The "Drop/paste" settings: the presets a dropped or pasted image gets, and how a drop or paste behaves. */
export class DropPasteSection implements SettingsSection {
    readonly onChange: SettingChangeHandlers = {
        selectedGlobalPreset: (name) => this.applyGlobalPreset(name),
    };

    /** The panel with the global preset and the segmented control over the five categories' cards. */
    private readonly presetTabs: PresetTabs;

    constructor(
        app: App,
        private readonly plugin: ImageConverterPlugin,
        presetViewContext: PresetViewContext,
        private readonly tab: SettingsTabActions
    ) {
        this.presetTabs = new PresetTabs(app, plugin, presetViewContext, tab);
    }

    getDefinition(): SettingDefinitionGroup<SettingKey> {
        const isEnabled = () => this.plugin.settings.enableDropPaste;
        return {
            type: "group",
            heading: "Drop/paste",
            items: [
                {
                    // The handlers read it on each drop or paste, so it needs no reload
                    name: "Enable drop/paste",
                    desc: "Convert, compress, rename and save images you drop or paste into a note.",
                    aliases: ["drag and drop", "paste images"],
                    control: { type: "toggle", key: "enableDropPaste" },
                },
                {
                    // The handlers read it on each drop or paste, as the "Toggle conversion on drop/paste" command changes it
                    name: "Convert images",
                    desc: "Convert, compress and resize images you drop or paste.",
                    visible: isEnabled,
                    control: { type: "toggle", key: "enableDropPasteConversion" },
                },
                {
                    // The row draws the global preset, the segmented control and the cards; settings search reads these
                    name: "Preset",
                    visible: isEnabled,
                    desc: `Sets ${PRESET_SCOPE} in one go. Picking another card changes what new images get; the preset changes only when you update it.`,
                    aliases: [
                        "Global preset",
                        "Folder, filename, conversion, link format and resize",
                        ...PRESET_CATEGORIES.map((category) => `${category.name} presets`),
                    ],
                    render: (setting) => this.presetTabs.render(setting),
                },
                {
                    name: "Show window",
                    desc: "Choose whether to show processing options on each image drop/paste",
                    visible: isEnabled,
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
                    visible: isEnabled,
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
                    // Only drop and paste read it: the Convert/compress and Process image windows always show the size
                    name: "Show size change",
                    desc: "After converting a dropped or pasted image, show its size before and after.",
                    aliases: ["Show notification for image size changes", "Space saved notification"],
                    visible: isEnabled,
                    control: { type: "toggle", key: "showSpaceSavedNotification" },
                },
                {
                    name: "Never process these filenames",
                    visible: isEnabled,
                    desc: "A comma-separated list of file names or patterns that the plugin should never process. Supports glob (*) and regex (enclosed in `/` or `r/` or `regex:`). E.g., `old.png, /^_/, r/temp-.*\\.jpg$/` . Or simply skip all cat images e.g.: /cat/ or all gif images *.gif",
                    control: { type: "textarea", key: "neverProcessFilenames" },
                },
            ],
        };
    }

    /** Selects the five presets the global preset saved, or the defaults for "None". */
    private applyGlobalPreset(name: string): void {
        const { settings } = this.plugin;
        if (name) {
            const selectedPreset = settings.globalPresets.find((presetItem) => presetItem.name === name);
            if (selectedPreset) applyGlobalPreset(settings, selectedPreset);
        } else {
            settings.selectedFolderPreset = DEFAULT_SETTINGS.selectedFolderPreset;
            settings.selectedFilenamePreset = DEFAULT_SETTINGS.selectedFilenamePreset;
            settings.selectedConversionPreset = DEFAULT_SETTINGS.selectedConversionPreset;
            settings.linkFormatSettings.selectedLinkFormatPreset = DEFAULT_SETTINGS.linkFormatSettings.selectedLinkFormatPreset;
            settings.nonDestructiveResizeSettings.selectedResizePreset = DEFAULT_SETTINGS.nonDestructiveResizeSettings.selectedResizePreset;
        }
        // The panel shows the new selections
        this.tab.update();
    }
}
