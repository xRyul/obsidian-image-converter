// Brings settings saved by an older version up to date when the plugin loads them. Each step runs
// once: it looks for a value that older versions did not save.

import type { ConversionOptions, ImageConverterSettings } from "./types";
import {
    RevertToOriginalValues,
    getRevertPolicy,
    getSelectedConversionPreset,
} from "../utils/keepOriginal";
import { rememberLastUsed } from "../window/presetChoices";
import { readLegacyBatchSettings, setLegacyRevertValues } from "./legacyBatchSettings";

/**
 * The batch windows and the "Process image" window used "Revert to original if larger" of the
 * selected conversion preset before they had their own. Gives each of them that value.
 * Returns whether it changed the settings.
 */
export function migrateRevertToOriginal(
    loaded: Partial<ImageConverterSettings>,
    settings: ImageConverterSettings
): boolean {
    if (loaded.ProcessCurrentNoteRevertToOriginalIfLarger !== undefined || loaded.batchSkipOptions !== undefined) return false;

    const { revertIfLarger, minSavingsKB } = getRevertPolicy(settings, getSelectedConversionPreset(settings));
    const values: RevertToOriginalValues = { revertToOriginalIfLarger: revertIfLarger, minimumCompressionSavingsInKB: minSavingsKB };
    setLegacyRevertValues(settings, "noteOrFolder", values);
    setLegacyRevertValues(settings, "vault", values);
    settings.singleImageModalSettings = { ...values, ...settings.singleImageModalSettings };
    return true;
}

/**
 * Until it read them from the plugin settings, the "Process image" window took the pngquant and
 * FFmpeg paths from the first preset of that format. Fills the plugin's empty ones from those
 * presets, with the encoder detected for that FFmpeg. Returns whether it changed the settings.
 */
export function migrateExecutablePaths(
    loaded: Partial<ImageConverterSettings>,
    settings: ImageConverterSettings
): boolean {
    // Older versions had no plugin-wide pngquant path
    if (loaded.pngquantExecutablePath !== undefined) return false;

    const pngquantPreset = settings.conversionPresets.find((preset) => preset.outputFormat === "PNGQUANT" && preset.pngquantExecutablePath);
    settings.pngquantExecutablePath = pngquantPreset?.pngquantExecutablePath
        || settings.singleImageModalSettings?.pngquantExecutablePath
        || "";

    if (!settings.ffmpegExecutablePath) {
        const avifPreset = settings.conversionPresets.find((preset) => preset.outputFormat === "AVIF" && preset.ffmpegExecutablePath);
        if (avifPreset?.ffmpegExecutablePath) {
            settings.ffmpegExecutablePath = avifPreset.ffmpegExecutablePath;
            settings.detectedEncoder = avifPreset.detectedEncoder;
        }
    }
    return true;
}

/** Moves each old window's values to "Last used", leaving the legacy settings in place. */
export function migrateConversionWindows(
    loaded: Partial<ImageConverterSettings>,
    settings: ImageConverterSettings
): boolean {
    if (loaded.batchSkipOptions !== undefined) return false;

    const noteOrFolder = readLegacyBatchSettings(settings, "noteOrFolder");
    const vault = readLegacyBatchSettings(settings, "vault");
    settings.batchSkipOptions = { noteOrFolder: noteOrFolder.skip, vault: vault.skip };
    settings.lastUsedConversions = {
        noteOrFolder: { edited: true, options: noteOrFolder.options, patterns: "" },
        vault: { edited: true, options: vault.options, patterns: "" },
    };

    const image = settings.singleImageModalSettings;
    if (image?.outputFormat) {
        const { outputFormat, quality, colorDepth, resizeMode, desiredWidth, desiredHeight, desiredLongestEdge, enlargeOrReduce } = settings;
        const saved = { ...image };
        delete saved.conversionPresetName;
        const options: ConversionOptions = {
            outputFormat, quality, colorDepth, resizeMode, desiredWidth, desiredHeight, desiredLongestEdge, enlargeOrReduce, allowLargerFiles: settings.allowLargerFiles, ...saved,
        };
        rememberLastUsed(settings, "image", "last", { options, patterns: "" }, true);
    }
    return true;
}
