import type { ImageProcessor } from "../ImageProcessor";
import { ConversionOptions, ImageConverterSettings } from "../settings/types";

/** Adds the plugin's tool paths and AVIF encoder when the options omit them. */
function withToolPaths(options: ConversionOptions, settings: ImageConverterSettings): ConversionOptions {
    return {
        ...options,
        pngquantExecutablePath: options.pngquantExecutablePath || settings.pngquantExecutablePath,
        ...(options.ffmpegExecutablePath ? {} : {
            ffmpegExecutablePath: settings.ffmpegExecutablePath,
            detectedEncoder: settings.detectedEncoder,
        }),
    };
}

/** The tool the output format needs when no path to it is set. */
export function getMissingTool(options: ConversionOptions, settings: ImageConverterSettings): "pngquant" | "FFmpeg" | null {
    const { pngquantExecutablePath, ffmpegExecutablePath } = withToolPaths(options, settings);
    if (options.outputFormat === "PNGQUANT" && !pngquantExecutablePath) return "pngquant";
    if (options.outputFormat === "AVIF" && !ffmpegExecutablePath) return "FFmpeg";
    return null;
}

/** Passes an image to the processor with the window's conversion options. */
export function convertImage(
    imageProcessor: Pick<ImageProcessor, "processImage">,
    image: Blob,
    options: ConversionOptions,
    settings: ImageConverterSettings
): Promise<ArrayBuffer> {
    return imageProcessor.processImage(
        image,
        options.outputFormat,
        // NONE can resize without compression.
        options.outputFormat === "NONE" ? 1 : options.quality / 100,
        options.colorDepth,
        options.resizeMode,
        options.desiredWidth,
        options.desiredHeight,
        options.desiredLongestEdge,
        options.enlargeOrReduce,
        options.allowLargerFiles,
        withToolPaths(options, settings),
        settings
    );
}
