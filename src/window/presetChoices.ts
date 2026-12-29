import { useSupportedSpeed } from "../modules/conversionOptions";
import { ConversionOptions, ConversionPreset, ConversionWindowKey, ImageConverterSettings, PresetReference } from "../settings/types";
import { withToolPaths } from "../utils/convertImage";

/** The choices in a window's preset list. */
export type PresetChoice = "last" | PresetReference;

export interface PresetChoices {
    /** Available when the window last ran with options that no preset has. */
    last?: string;
    presets: { value: PresetReference; name: string }[];
    conversions: { value: PresetReference; name: string }[];
}

export interface ResolvedPreset {
    options: ConversionOptions;
    /** The conversion preset's skip patterns */
    patterns: string;
}

const nameOf = (reference: PresetReference) => reference.slice(reference.indexOf(":") + 1);

function findConversion(settings: ImageConverterSettings, reference: PresetReference): ConversionPreset | undefined {
    const name = nameOf(reference);
    const conversionName = reference.startsWith("preset:")
        ? settings.globalPresets.find((preset) => preset.name === name)?.conversionPreset
        : name;
    return settings.conversionPresets.find((preset) => preset.name === conversionName);
}

export function getPresetChoices(settings: ImageConverterSettings, window: ConversionWindowKey): PresetChoices {
    return {
        last: getLastUsedName(settings, window),
        presets: settings.globalPresets
            .map(({ name }) => ({ value: `preset:${name}` as const, name }))
            .filter(({ value }) => findConversion(settings, value)),
        conversions: settings.conversionPresets.map(({ name }) => ({ value: `conversion:${name}` as const, name })),
    };
}

function getLastUsedName(settings: ImageConverterSettings, window: ConversionWindowKey): string | undefined {
    const last = settings.lastUsedConversions[window];
    if (!last) return undefined;
    if (!last.preset || !findConversion(settings, last.preset)) return "Last used";
    return last.edited ? `Last used (${nameOf(last.preset)}, edited)` : undefined;
}

/** The preset for new images: the selected global preset, or its conversion preset if the selections differ. */
export function getDefaultPreset(settings: ImageConverterSettings): PresetReference {
    const selected = settings.globalPresets.find((preset) => preset.name === settings.selectedGlobalPreset);
    return getExistingPreset(settings, selected && selected.conversionPreset === settings.selectedConversionPreset
        ? `preset:${selected.name}`
        : `conversion:${settings.selectedConversionPreset}`);
}

/** The preset, or the conversion preset used in its place when its conversion preset is gone. */
export function getExistingPreset(settings: ImageConverterSettings, reference: PresetReference): PresetReference {
    return findConversion(settings, reference) ? reference : `conversion:${settings.conversionPresets[0].name}`;
}

/** The preset the window ran with last, or "last" when no preset has those options. The default preset before its first run. */
export function getStartingChoice(settings: ImageConverterSettings, window: ConversionWindowKey): PresetChoice {
    if (getLastUsedName(settings, window)) return "last";
    return settings.lastUsedConversions[window]?.preset ?? getDefaultPreset(settings);
}

/** Gives a copy of the options a choice stands for. */
export function resolvePreset(settings: ImageConverterSettings, window: ConversionWindowKey, choice: PresetChoice): ResolvedPreset {
    const last = choice === "last" ? settings.lastUsedConversions[window] : undefined;
    const reference = choice === "last" ? last?.preset : choice;
    const preset = reference && findConversion(settings, reference);

    if (last && (last.edited || !preset)) {
        return { options: prepare(last.options, settings), patterns: preset ? preset.skipConversionPatterns : last.patterns };
    }
    const { skipConversionPatterns: patterns, ...options } = preset ?? settings.conversionPresets[0];
    return { options: prepare(options, settings), patterns };
}

function prepare(options: ConversionOptions, settings: ImageConverterSettings): ConversionOptions {
    const prepared: ConversionOptions & { name?: string } = {
        ...withToolPaths(options, settings),
        revertToOriginalIfLarger: options.revertToOriginalIfLarger ?? settings.revertToOriginalIfLarger,
        minimumCompressionSavingsInKB: options.minimumCompressionSavingsInKB ?? settings.minimumCompressionSavingsInKB,
        pngquantQuality: options.pngquantQuality ?? settings.pngquantQuality,
        ffmpegCrf: options.ffmpegCrf ?? settings.ffmpegCrf,
        ffmpegPreset: options.ffmpegPreset ?? settings.ffmpegPreset,
    };
    delete prepared.name;
    useSupportedSpeed(prepared);
    return prepared;
}

/** Remembers a run's options as the window's "Last used". The caller saves the settings. */
export function rememberLastUsed(
    settings: ImageConverterSettings,
    window: ConversionWindowKey,
    choice: PresetChoice,
    { options, patterns }: ResolvedPreset,
    edited: boolean
): void {
    const last = settings.lastUsedConversions[window];
    // The tool paths are the plugin's, so a later change to them applies here too.
    const stored = { ...options };
    delete stored.pngquantExecutablePath;
    delete stored.ffmpegExecutablePath;
    delete stored.detectedEncoder;
    settings.lastUsedConversions = {
        ...settings.lastUsedConversions,
        [window]: {
            preset: choice === "last" ? last?.preset : choice,
            edited: edited || (choice === "last" && (last?.edited ?? false)),
            options: stored,
            patterns,
        },
    };
}
