import { LinkFormatPreset } from "../LinkFormatSettings";
import { NonDestructiveResizePreset } from "../NonDestructiveResizeSettings";
import { PresetUIState } from "../presetUIState";
import { ActivePresetSetting, ConversionPreset, FilenamePreset, FolderPreset, ImageConverterSettings } from "../types";
import { t } from "../../i18n";

export type AnyPreset = FolderPreset | FilenamePreset | ConversionPreset | LinkFormatPreset | NonDestructiveResizePreset;

/** One kind of preset, with its own segment in the Drop/paste group. */
export interface PresetCategory {
    setting: ActivePresetSetting;
    uiStateKey: keyof PresetUIState;
    /** The segment's label. */
    name: string;
    /** A short line, shown as the segment's tooltip. */
    summary: string;
    /** The explanation above the category's cards. */
    description: string;
}

export const PRESET_CATEGORIES: readonly PresetCategory[] = [
    {
        setting: "selectedFolderPreset",
        uiStateKey: "folder",
        name: t("presetCategories.folder.name"),
        summary: t("presetCategories.folder.summary"),
        description: t("presetCategories.folder.description"),
    },
    {
        setting: "selectedFilenamePreset",
        uiStateKey: "filename",
        name: t("presetCategories.filename.name"),
        summary: t("presetCategories.filename.summary"),
        description: t("presetCategories.filename.description"),
    },
    {
        setting: "selectedConversionPreset",
        uiStateKey: "conversion",
        name: t("presetCategories.conversion.name"),
        summary: t("presetCategories.conversion.summary"),
        description: t("presetCategories.conversion.description"),
    },
    {
        setting: "selectedLinkFormatPreset",
        uiStateKey: "linkformat",
        name: t("presetCategories.linkformat.name"),
        summary: t("presetCategories.linkformat.summary"),
        description: t("presetCategories.linkformat.description"),
    },
    {
        setting: "selectedResizePreset",
        uiStateKey: "resize",
        name: t("presetCategories.resize.name"),
        summary: t("presetCategories.resize.summary"),
        description: t("presetCategories.resize.description"),
    },
];

/** The stored presets of one category, as the live array (changes to it change the settings). */
export function getPresets(settings: ImageConverterSettings, activePresetSetting: ActivePresetSetting): AnyPreset[] {
    switch (activePresetSetting) {
        case "selectedFolderPreset":
            return settings.folderPresets;
        case "selectedFilenamePreset":
            return settings.filenamePresets;
        case "selectedConversionPreset":
            return settings.conversionPresets;
        case "selectedLinkFormatPreset":
            return settings.linkFormatSettings.linkFormatPresets;
        case "selectedResizePreset":
            return settings.nonDestructiveResizeSettings.resizePresets;
    }
}

export function getSelectedPresetName(settings: ImageConverterSettings, activePresetSetting: ActivePresetSetting): string | undefined {
    switch (activePresetSetting) {
        case "selectedFolderPreset":
            return settings.selectedFolderPreset;
        case "selectedFilenamePreset":
            return settings.selectedFilenamePreset;
        case "selectedConversionPreset":
            return settings.selectedConversionPreset;
        case "selectedLinkFormatPreset":
            return settings.linkFormatSettings.selectedLinkFormatPreset;
        case "selectedResizePreset":
            return settings.nonDestructiveResizeSettings.selectedResizePreset;
        default:
            return undefined;
    }
}

/** Selects the named preset of one category. */
export function setSelectedPresetName(settings: ImageConverterSettings, activePresetSetting: ActivePresetSetting, name: string): void {
    switch (activePresetSetting) {
        case "selectedFolderPreset":
            settings.selectedFolderPreset = name;
            break;
        case "selectedFilenamePreset":
            settings.selectedFilenamePreset = name;
            break;
        case "selectedConversionPreset":
            settings.selectedConversionPreset = name;
            break;
        case "selectedLinkFormatPreset":
            settings.linkFormatSettings.selectedLinkFormatPreset = name;
            break;
        case "selectedResizePreset":
            settings.nonDestructiveResizeSettings.selectedResizePreset = name;
            break;
    }
}
