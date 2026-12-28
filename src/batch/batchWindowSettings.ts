import { ConversionOptions, EnlargeReduce, ImageConverterSettings, OutputFormat, ResizeMode } from "../settings/types";
import { BatchWindow, getBatchWindowRevertValues } from "../utils/keepOriginal";
import { BatchSkipOptions } from "./batchImages";

/** Reads the conversion and skip settings saved by a batch window. */
export function getBatchWindowSettings(
    settings: ImageConverterSettings,
    window: BatchWindow
): { options: ConversionOptions; skip: BatchSkipOptions } {
    const shared = {
        colorDepth: 1,
        allowLargerFiles: settings.allowLargerFiles,
        ...getBatchWindowRevertValues(settings, window),
    };

    if (window === "vault") {
        return {
            options: {
                ...shared,
                outputFormat: toOutputFormat(settings.ProcessAllVaultconvertTo),
                quality: toPercent(settings.ProcessAllVaultquality),
                resizeMode: settings.ProcessAllVaultResizeModalresizeMode as ResizeMode,
                desiredWidth: settings.ProcessAllVaultResizeModaldesiredWidth,
                desiredHeight: settings.ProcessAllVaultResizeModaldesiredHeight,
                desiredLongestEdge: settings.ProcessAllVaultResizeModaldesiredLength,
                enlargeOrReduce: toScale(settings.ProcessAllVaultEnlargeOrReduce),
            },
            skip: {
                formats: settings.ProcessAllVaultSkipFormats,
                folders: "",
                targetFormat: settings.ProcessAllVaultskipImagesInTargetFormat,
            },
        };
    }

    return {
        options: {
            ...shared,
            outputFormat: toOutputFormat(settings.ProcessCurrentNoteconvertTo),
            quality: toPercent(settings.ProcessCurrentNotequality),
            resizeMode: settings.ProcessCurrentNoteResizeModalresizeMode as ResizeMode,
            desiredWidth: settings.ProcessCurrentNoteresizeModaldesiredWidth,
            desiredHeight: settings.ProcessCurrentNoteresizeModaldesiredHeight,
            desiredLongestEdge: settings.ProcessCurrentNoteresizeModaldesiredLength,
            enlargeOrReduce: toScale(settings.ProcessCurrentNoteEnlargeOrReduce),
        },
        skip: {
            formats: settings.ProcessCurrentNoteSkipFormats,
            folders: settings.ProcessCurrentNoteIgnoreFolders ?? "",
            targetFormat: settings.ProcessCurrentNoteskipImagesInTargetFormat,
        },
    };
}

/** The windows store "Same as original" as "disabled", and JPEG as "jpg". */
function toOutputFormat(convertTo: string): OutputFormat {
    if (convertTo === "disabled") return "ORIGINAL";
    return convertTo.toLowerCase() === "jpg" ? "JPEG" : convertTo.toUpperCase() as OutputFormat;
}

function toPercent(quality: number): number {
    return Math.round(quality * 100);
}

/** The windows call "reduce and enlarge" Always; the processor calls it Auto. */
function toScale(enlargeOrReduce: string): EnlargeReduce {
    return enlargeOrReduce === "Always" ? "Auto" : enlargeOrReduce as EnlargeReduce;
}
