import { App, SettingDefinitionGroup } from "obsidian";
import { t } from "../../i18n";
import ImageConverterPlugin from "../../main";
import { DEFAULT_SETTINGS } from "../defaults";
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
            heading: t("settingsSection.dropPaste.heading"),
            items: [
                {
                    // The handlers read it on each drop or paste, so it needs no reload
                    name: t("settingsSection.dropPaste.enableName"),
                    desc: t("settingsSection.dropPaste.enableDesc"),
                    aliases: ["drag and drop", "paste images"],
                    control: { type: "toggle", key: "enableDropPaste" },
                },
                {
                    // The row draws the global preset, the segmented control and the cards; settings search reads these
                    name: t("settingsSection.dropPaste.presetName"),
                    visible: isEnabled,
                    desc: t("settingsSection.dropPaste.presetDesc", { scope: t("settingsSection.dropPaste.presetScope") }),
                    aliases: [
                        "Global preset",
                        "Folder, filename, conversion, link format and resize",
                        ...PRESET_CATEGORIES.map((category) => `${category.name} presets`),
                    ],
                    render: (setting) => this.presetTabs.render(setting),
                },
                {
                    name: t("settingsSection.dropPaste.showWindowName"),
                    desc: t("settingsSection.dropPaste.showWindowDesc"),
                    visible: isEnabled,
                    control: {
                        type: "dropdown",
                        key: "modalBehavior",
                        options: {
                            always: t("settingsSection.dropPaste.showWindowAlways"),
                            never: t("settingsSection.dropPaste.showWindowNever"),
                            ask: t("settingsSection.dropPaste.showWindowAsk"),
                        },
                    },
                },
                {
                    name: t("settingsSection.dropPaste.cursorName"),
                    desc: t("settingsSection.dropPaste.cursorDesc"),
                    aliases: ["Cursor position after drop/paste"],
                    visible: isEnabled,
                    control: {
                        type: "dropdown",
                        key: "dropPasteCursorLocation",
                        options: {
                            front: t("settingsSection.dropPaste.cursorFront"),
                            back: t("settingsSection.dropPaste.cursorBack"),
                        },
                    },
                },
                {
                    // Only drop and paste read it: the Convert/compress and Process image windows always show the size
                    name: t("settingsSection.dropPaste.showSizeChangeName"),
                    desc: t("settingsSection.dropPaste.showSizeChangeDesc"),
                    aliases: ["Show notification for image size changes", "Space saved notification"],
                    visible: isEnabled,
                    control: { type: "toggle", key: "showSpaceSavedNotification" },
                },
                {
                    name: t("settingsSection.dropPaste.neverProcessName"),
                    visible: isEnabled,
                    desc: t("settingsSection.dropPaste.neverProcessDesc"),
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
