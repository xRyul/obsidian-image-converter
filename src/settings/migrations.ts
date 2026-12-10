// Brings settings saved by an older version up to date when the plugin loads them. Each step runs
// once: it looks for a value that older versions did not save.

import type { ImageConverterSettings } from "./types";
import {
    RevertToOriginalValues,
    getRevertPolicy,
    getSelectedConversionPreset,
    setBatchWindowRevertValues,
} from "../utils/keepOriginal";

/**
 * The batch windows and the "Process image" window used "Revert to original if larger" of the
 * selected conversion preset before they had their own. Gives each of them that value.
 * Returns whether it changed the settings.
 */
export function migrateRevertToOriginal(
    loaded: Partial<ImageConverterSettings>,
    settings: ImageConverterSettings
): boolean {
    if (loaded.ProcessCurrentNoteRevertToOriginalIfLarger !== undefined) return false;

    const { revertIfLarger, minSavingsKB } = getRevertPolicy(settings, getSelectedConversionPreset(settings));
    const values: RevertToOriginalValues = { revertToOriginalIfLarger: revertIfLarger, minimumCompressionSavingsInKB: minSavingsKB };
    setBatchWindowRevertValues(settings, "noteOrFolder", values);
    setBatchWindowRevertValues(settings, "vault", values);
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
