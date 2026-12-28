import { ENCODER_CONFIGS, AvifEncoder } from "../ImageProcessor";
import { ConversionOptions, OutputFormat, ResizeMode } from "../settings/types";

export const FORMAT_NAMES: Record<OutputFormat, string> = {
    WEBP: "WebP",
    JPEG: "JPEG",
    PNG: "PNG",
    AVIF: "AVIF (FFmpeg)",
    PNGQUANT: "PNG (pngquant)",
    ORIGINAL: "Same as original",
    NONE: "No conversion",
};

export const RESIZE_NAMES: Record<ResizeMode, string> = {
    None: "None",
    LongestEdge: "Longest edge",
    ShortestEdge: "Shortest edge",
    Width: "Width",
    Height: "Height",
    Fit: "Fit",
    Fill: "Fill",
};

export type SizeKey = "desiredWidth" | "desiredHeight" | "desiredLongestEdge";

// Shortest-edge resizing shares the longest-edge size field.
export const RESIZE_SIZES: Record<ResizeMode, SizeKey[]> = {
    None: [],
    LongestEdge: ["desiredLongestEdge"],
    ShortestEdge: ["desiredLongestEdge"],
    Width: ["desiredWidth"],
    Height: ["desiredHeight"],
    Fit: ["desiredWidth", "desiredHeight"],
    Fill: ["desiredWidth", "desiredHeight"],
};

/** A row of the conversion form, and the options it shows. */
export type ConversionRow = "format" | "quality" | "colorDepth" | "pngquantQuality" | "crf" | "speed" | "resize" | "scale" | "revert";

export function getEncoder(options: ConversionOptions) {
    return options.detectedEncoder ? ENCODER_CONFIGS[options.detectedEncoder as AvifEncoder] : undefined;
}

/** The rows the form shows for these options, with the options in each. */
export function getConversionRows(options: ConversionOptions): Partial<Record<ConversionRow, (keyof ConversionOptions)[]>> {
    const { outputFormat, resizeMode } = options;
    return {
        format: ["outputFormat"],
        ...(["WEBP", "JPEG", "ORIGINAL"].includes(outputFormat) ? { quality: ["quality"] } : {}),
        ...(outputFormat === "PNG" ? { colorDepth: ["colorDepth"] } : {}),
        ...(outputFormat === "PNGQUANT" ? { pngquantQuality: ["pngquantQuality"] } : {}),
        ...(outputFormat === "AVIF" ? { crf: ["ffmpegCrf"] } : {}),
        ...(outputFormat === "AVIF" && getEncoder(options)?.supportsPreset !== false ? { speed: ["ffmpegPreset"] } : {}),
        resize: ["resizeMode", ...RESIZE_SIZES[resizeMode]],
        ...(resizeMode === "None" ? {} : { scale: ["enlargeOrReduce"] }),
        revert: options.revertToOriginalIfLarger
            ? ["revertToOriginalIfLarger", "minimumCompressionSavingsInKB"]
            : ["revertToOriginalIfLarger"],
    };
}

/** The rows whose options differ from the baseline. Options the form does not show are left out. */
export function getChangedRows(options: ConversionOptions, baseline: ConversionOptions): ConversionRow[] {
    return Object.entries(getConversionRows(options))
        .filter(([, keys]) => keys.some((key) => options[key] !== baseline[key]))
        .map(([row]) => row as ConversionRow);
}

/** Uses the encoder's middle speed when the saved one is not one of its own. */
export function useSupportedSpeed(options: ConversionOptions): void {
    const speeds = getEncoder(options)?.presetNames;
    if (speeds && !speeds.includes(options.ffmpegPreset ?? "")) {
        options.ffmpegPreset = speeds[Math.floor(speeds.length / 2)];
    }
}

/** For example "WebP · quality 75 · longest edge 1600 px". */
export function summarizeConversion(options: ConversionOptions): string {
    const rows = getConversionRows(options);
    const parts = [FORMAT_NAMES[options.outputFormat]];
    if (rows.quality) parts.push(`quality ${options.quality}`);
    if (rows.colorDepth && options.colorDepth < 1) parts.push(`color depth ${options.colorDepth}`);
    if (rows.pngquantQuality && options.pngquantQuality) parts.push(`quality ${options.pngquantQuality}`);
    if (rows.crf) parts.push(`CRF ${options.ffmpegCrf}`);
    if (options.resizeMode === "None") {
        parts.push("original size");
    } else {
        const sizes = RESIZE_SIZES[options.resizeMode].map((key) => options[key]);
        parts.push(`${RESIZE_NAMES[options.resizeMode].toLowerCase()} ${sizes.join(" × ")} px`);
    }
    return parts.join(" · ");
}
