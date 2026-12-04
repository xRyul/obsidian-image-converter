import { LinkFormatPreset } from "../LinkFormatSettings";
import { NonDestructiveResizePreset } from "../NonDestructiveResizeSettings";
import { PresetUIState } from "../presetUIState";
import { ActivePresetSetting, ConversionPreset, FilenamePreset, FolderPreset, ImageConverterSettings } from "../types";

export type AnyPreset = FolderPreset | FilenamePreset | ConversionPreset | LinkFormatPreset | NonDestructiveResizePreset;

/** One kind of preset, with its own page in the settings. */
export interface PresetCategory {
    setting: ActivePresetSetting;
    uiStateKey: keyof PresetUIState;
    /** The entry's name in the settings tab, and its page's title. */
    name: string;
    /** A short line under the entry's name. */
    summary: string;
    /** The longer explanation at the top of the page. */
    description: string;
}

export const PRESET_CATEGORIES: readonly PresetCategory[] = [
    {
        setting: "selectedFolderPreset",
        uiStateKey: "folder",
        name: "Folder",
        summary: "Where images are saved.",
        description: "Define where converted images will be stored. Choose from predefined locations or create custom paths using variables.",
    },
    {
        setting: "selectedFilenamePreset",
        uiStateKey: "filename",
        name: "Filename",
        summary: "How images are named.",
        description: "Control how converted images are named. Use variables like {notename}, {timestamp}, {uuid}, or {MD5:filename} to create unique filenames.",
    },
    {
        setting: "selectedConversionPreset",
        uiStateKey: "conversion",
        name: "Conversion",
        summary: "Output format, quality and size.",
        description: "Control the output format, quality, and resizing options for converted images. This allows to significantly reduce file size and keep vault size small.",
    },
    {
        setting: "selectedLinkFormatPreset",
        uiStateKey: "linkformat",
        name: "Link format",
        summary: "How image links are written into notes.",
        description: "Determine how image links are inserted into notes. Choose between Wikilinks and Markdown links, and specify how the file path should be formatted. This allows to use a different link style for images than your vault's default, offering better cross-compatibility with other applications.",
    },
    {
        setting: "selectedResizePreset",
        uiStateKey: "resize",
        name: "Resize",
        summary: "Display size set in the link, without changing the file.",
        description: "Configure non-destructive resizing options for images directly within the editor. This allows to adjust the display size without altering the original file.",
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
