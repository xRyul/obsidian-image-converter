import type { BatchSkipOptions } from "../batch/batchImages";
import type { BatchWindow, RevertToOriginalValues } from "../utils/keepOriginal";
import type { ConversionOptions, EnlargeReduce, OutputFormat, ResizeMode } from "./types";

/** What the batch windows stored before they shared one window. Kept in data.json, and only read by the migration. */
export interface LegacyBatchSettings {
    ProcessCurrentNoteconvertTo: string;
    ProcessCurrentNotequality: number;
    ProcessCurrentNoteResizeModalresizeMode: string;
    ProcessCurrentNoteresizeModaldesiredWidth: number;
    ProcessCurrentNoteresizeModaldesiredHeight: number;
    ProcessCurrentNoteresizeModaldesiredLength: number;
    ProcessCurrentNoteskipImagesInTargetFormat: boolean;
    ProcessCurrentNoteEnlargeOrReduce: string;
    ProcessCurrentNoteSkipFormats: string;
    ProcessCurrentNoteIgnoreFolders: string;
    ProcessCurrentNoteRevertToOriginalIfLarger: boolean;
    ProcessCurrentNoteMinimumCompressionSavingsInKB: number;

    ProcessAllVaultconvertTo: string;
    ProcessAllVaultquality: number;
    ProcessAllVaultResizeModalresizeMode: string;
    ProcessAllVaultResizeModaldesiredWidth: number;
    ProcessAllVaultResizeModaldesiredHeight: number;
    ProcessAllVaultResizeModaldesiredLength: number;
    ProcessAllVaultEnlargeOrReduce: string;
    ProcessAllVaultSkipFormats: string;
    ProcessAllVaultskipImagesInTargetFormat: boolean;
    ProcessAllVaultRevertToOriginalIfLarger: boolean;
    ProcessAllVaultMinimumCompressionSavingsInKB: number;
}

const LEGACY_DEFAULTS: LegacyBatchSettings = {
    ProcessCurrentNoteconvertTo: "webp",
    ProcessCurrentNotequality: 0.75,
    ProcessCurrentNoteResizeModalresizeMode: "None",
    ProcessCurrentNoteresizeModaldesiredWidth: 600,
    ProcessCurrentNoteresizeModaldesiredHeight: 800,
    ProcessCurrentNoteresizeModaldesiredLength: 800,
    ProcessCurrentNoteskipImagesInTargetFormat: false,
    ProcessCurrentNoteEnlargeOrReduce: "Always",
    ProcessCurrentNoteSkipFormats: "tif,tiff,heic",
    ProcessCurrentNoteIgnoreFolders: "",
    ProcessCurrentNoteRevertToOriginalIfLarger: false,
    ProcessCurrentNoteMinimumCompressionSavingsInKB: 30,

    ProcessAllVaultconvertTo: "disabled",
    ProcessAllVaultquality: 0.75,
    ProcessAllVaultResizeModalresizeMode: "None",
    ProcessAllVaultResizeModaldesiredWidth: 500,
    ProcessAllVaultResizeModaldesiredHeight: 500,
    ProcessAllVaultResizeModaldesiredLength: 500,
    ProcessAllVaultEnlargeOrReduce: "Always",
    ProcessAllVaultSkipFormats: "",
    ProcessAllVaultskipImagesInTargetFormat: false,
    ProcessAllVaultRevertToOriginalIfLarger: false,
    ProcessAllVaultMinimumCompressionSavingsInKB: 30,
};

export function setLegacyRevertValues(settings: Partial<LegacyBatchSettings>, window: BatchWindow, values: RevertToOriginalValues): void {
    if (window === "vault") {
        settings.ProcessAllVaultRevertToOriginalIfLarger = values.revertToOriginalIfLarger;
        settings.ProcessAllVaultMinimumCompressionSavingsInKB = values.minimumCompressionSavingsInKB;
    } else {
        settings.ProcessCurrentNoteRevertToOriginalIfLarger = values.revertToOriginalIfLarger;
        settings.ProcessCurrentNoteMinimumCompressionSavingsInKB = values.minimumCompressionSavingsInKB;
    }
}

/** Reads the conversion and skip settings an older version saved for a batch window. */
export function readLegacyBatchSettings(
    saved: Partial<LegacyBatchSettings> & { allowLargerFiles?: boolean },
    window: BatchWindow
): { options: ConversionOptions; skip: BatchSkipOptions } {
    const settings = { ...LEGACY_DEFAULTS, ...saved };
    const shared = { colorDepth: 1, allowLargerFiles: saved.allowLargerFiles ?? false };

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
                revertToOriginalIfLarger: settings.ProcessAllVaultRevertToOriginalIfLarger,
                minimumCompressionSavingsInKB: settings.ProcessAllVaultMinimumCompressionSavingsInKB,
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
            revertToOriginalIfLarger: settings.ProcessCurrentNoteRevertToOriginalIfLarger,
            minimumCompressionSavingsInKB: settings.ProcessCurrentNoteMinimumCompressionSavingsInKB,
        },
        skip: {
            formats: settings.ProcessCurrentNoteSkipFormats,
            folders: settings.ProcessCurrentNoteIgnoreFolders,
            targetFormat: settings.ProcessCurrentNoteskipImagesInTargetFormat,
        },
    };
}

/** The windows stored "Same as original" as "disabled", and JPEG as "jpg". */
function toOutputFormat(convertTo: string): OutputFormat {
    if (convertTo === "disabled") return "ORIGINAL";
    return convertTo.toLowerCase() === "jpg" ? "JPEG" : convertTo.toUpperCase() as OutputFormat;
}

function toPercent(quality: number): number {
    return Math.round(quality * 100);
}

/** The windows called "reduce and enlarge" Always; the processor calls it Auto. */
function toScale(enlargeOrReduce: string): EnlargeReduce {
    return enlargeOrReduce === "Always" ? "Auto" : enlargeOrReduce as EnlargeReduce;
}
