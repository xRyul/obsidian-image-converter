import { ActivePresetSetting, GlobalPreset, ImageConverterSettings } from "../types";
import { PRESET_CATEGORIES, PresetCategory, getSelectedPresetName, setSelectedPresetName } from "./presetCategories";
import { t } from "../../i18n";

/**
 * A global preset ("Preset" in the settings) saves one preset of each category, like a Lightroom
 * preset saves its sliders. Selecting it selects those five. Picking another card afterwards
 * changes only the selection, so the two can differ until the user updates the preset.
 */

/** The field of a global preset that names each category's preset. */
const GLOBAL_PRESET_FIELDS: Record<ActivePresetSetting, keyof Omit<GlobalPreset, "name">> = {
    selectedFolderPreset: "folderPreset",
    selectedFilenamePreset: "filenamePreset",
    selectedConversionPreset: "conversionPreset",
    selectedLinkFormatPreset: "linkFormatPreset",
    selectedResizePreset: "resizePreset",
};

/** The saved global preset the selection names, if there is one. */
export function getSelectedGlobalPreset(settings: ImageConverterSettings): GlobalPreset | undefined {
    const { globalPresets, selectedGlobalPreset } = settings;
    if (!selectedGlobalPreset) return undefined;
    return globalPresets.find((preset) => preset.name === selectedGlobalPreset);
}

/** The name of the preset the global preset saved for one category. */
export function getGlobalPresetChoice(preset: GlobalPreset, activePresetSetting: ActivePresetSetting): string {
    return preset[GLOBAL_PRESET_FIELDS[activePresetSetting]];
}

/** The categories whose selected preset is not the one the global preset saved. */
export function getChangedCategories(settings: ImageConverterSettings, preset: GlobalPreset): PresetCategory[] {
    return PRESET_CATEGORIES.filter((category) =>
        getSelectedPresetName(settings, category.setting) !== getGlobalPresetChoice(preset, category.setting)
    );
}

/** Selects the five presets the global preset saved. */
export function applyGlobalPreset(settings: ImageConverterSettings, preset: GlobalPreset): void {
    for (const category of PRESET_CATEGORIES) {
        setSelectedPresetName(settings, category.setting, getGlobalPresetChoice(preset, category.setting));
    }
}

/** Saves the five selected presets in the global preset. */
export function saveSelectionInGlobalPreset(settings: ImageConverterSettings, preset: GlobalPreset): void {
    for (const category of PRESET_CATEGORIES) {
        preset[GLOBAL_PRESET_FIELDS[category.setting]] = getSelectedPresetName(settings, category.setting) ?? "";
    }
}

/** Category names as a sentence: "folder", "folder and resize", "folder, filename and resize". */
export function listCategories(categories: readonly PresetCategory[]): string {
    const names = categories.map((category) => category.name.toLowerCase());
    if (names.length <= 1) return names.join("");
    return t("globalPresets.listAnd", {
        leading: names.slice(0, -1).join(t("globalPresets.listSeparator")),
        last: names[names.length - 1],
    });
}
