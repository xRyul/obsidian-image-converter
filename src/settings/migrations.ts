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
 * Copies the selected preset's revert settings to windows that did not have their own.
 * Returns whether the settings changed.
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
 * Fills the plugin's empty pngquant path from a matching preset or the old image window,
 * and its FFmpeg path from a matching preset. Also copies the detected FFmpeg encoder.
 * Returns whether the settings changed.
 */
export function migrateExecutablePaths(
    loaded: Partial<ImageConverterSettings>,
    settings: ImageConverterSettings
): boolean {
    // This migration only runs when the plugin had no pngquant path.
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

/** Moves old window values to "Last used" and tool paths to the plugin, retaining the legacy settings. */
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
    settings.pngquantExecutablePath ||= image?.pngquantExecutablePath ?? "";
    if (!settings.ffmpegExecutablePath && image?.ffmpegExecutablePath) {
        settings.ffmpegExecutablePath = image.ffmpegExecutablePath;
        settings.detectedEncoder = image.detectedEncoder;
    }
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
