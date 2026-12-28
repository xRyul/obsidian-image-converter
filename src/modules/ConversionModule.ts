import { Setting } from "obsidian";
import { ENCODER_CONFIGS, AvifEncoder } from "../ImageProcessor";
import { ConversionOptions, EnlargeReduce, OutputFormat, ResizeMode } from "../settings/types";
import { RevertToOriginalValues } from "../utils/keepOriginal";
import { renderRevertToOriginalSettings } from "../utils/revertToOriginalSettings";

const FORMATS: Record<OutputFormat, string> = {
    WEBP: "WebP",
    JPEG: "JPEG",
    PNG: "PNG",
    AVIF: "AVIF (FFmpeg)",
    PNGQUANT: "PNG (pngquant)",
    ORIGINAL: "Same as original",
    NONE: "No conversion",
};

const RESIZE_MODES: Record<ResizeMode, string> = {
    None: "None",
    LongestEdge: "Longest edge",
    ShortestEdge: "Shortest edge",
    Width: "Width",
    Height: "Height",
    Fit: "Fit",
    Fill: "Fill",
};

const SCALES: Record<EnlargeReduce, string> = {
    Auto: "Reduce and enlarge",
    Reduce: "Only reduce",
    Enlarge: "Only enlarge",
};

const DEFAULT_SPEEDS = ["ultrafast", "superfast", "veryfast", "faster", "fast", "medium", "slow", "slower", "veryslow", "placebo"];

type SizeKey = "desiredWidth" | "desiredHeight" | "desiredLongestEdge";

function parseInteger(value: string, minimum: number): number | undefined {
    if (value.trim() === "") return undefined;
    const parsed = Number(value);
    return Number.isInteger(parsed) && parsed >= minimum ? parsed : undefined;
}

// Shortest-edge resizing shares the longest-edge size field.
const SIZES: Record<ResizeMode, { key: SizeKey; label: string }[]> = {
    None: [],
    LongestEdge: [{ key: "desiredLongestEdge", label: "Longest edge in pixels" }],
    ShortestEdge: [{ key: "desiredLongestEdge", label: "Shortest edge in pixels" }],
    Width: [{ key: "desiredWidth", label: "Width in pixels" }],
    Height: [{ key: "desiredHeight", label: "Height in pixels" }],
    Fit: [{ key: "desiredWidth", label: "Width in pixels" }, { key: "desiredHeight", label: "Height in pixels" }],
    Fill: [{ key: "desiredWidth", label: "Width in pixels" }, { key: "desiredHeight", label: "Height in pixels" }],
};

/** Renders conversion controls and updates the supplied options without saving them. */
export class ConversionModule {
    private toolsEl!: HTMLElement;
    private formatOptionsEl!: HTMLElement;
    private resizeEl!: HTMLElement;

    constructor(
        private readonly options: ConversionOptions,
        private readonly revertDefaults: RevertToOriginalValues,
        private readonly renderTools?: (containerEl: HTMLElement) => void
    ) {}

    render(containerEl: HTMLElement): void {
        new Setting(containerEl)
            .setName("Output format")
            .addDropdown((dropdown) => dropdown
                .addOptions(FORMATS)
                .setValue(this.options.outputFormat)
                .onChange((value) => {
                    this.options.outputFormat = value as OutputFormat;
                    this.refreshTools();
                    this.refreshFormatOptions();
                }));

        this.toolsEl = containerEl.createDiv("image-converter-row-group");
        this.formatOptionsEl = containerEl.createDiv("image-converter-row-group");
        this.resizeEl = containerEl.createDiv("image-converter-row-group");
        this.refreshTools();
        this.refreshFormatOptions();
        this.refreshResize();
        this.renderRevert(containerEl.createDiv("image-converter-row-group"));
    }

    /** Rebuilds the format-specific controls after a format or encoder change. */
    refreshFormatOptions(): void {
        const { options, formatOptionsEl } = this;
        formatOptionsEl.empty();

        switch (options.outputFormat) {
            case "WEBP":
            case "JPEG":
            case "ORIGINAL":
                new Setting(formatOptionsEl)
                    .setName("Quality")
                    .addSlider((slider) => slider
                        .setLimits(0, 100, 1)
                        .setValue(options.quality)
                        .onChange((value) => { options.quality = value; }));
                break;
            case "PNG":
                new Setting(formatOptionsEl)
                    .setName("Color depth")
                    .addSlider((slider) => slider
                        .setLimits(0, 1, 0.1)
                        .setValue(options.colorDepth)
                        .onChange((value) => { options.colorDepth = value; }));
                break;
            case "PNGQUANT":
                new Setting(formatOptionsEl)
                    .setName("Quality range")
                    .setDesc("Lowest and highest quality, 0 to 100, such as 65-80")
                    .addText((text) => {
                        text.setValue(options.pngquantQuality ?? "")
                            .onChange((value) => {
                                options.pngquantQuality = value;
                            });
                        text.inputEl.setAttr("spellcheck", "false");
                    });
                break;
            case "AVIF":
                this.renderAvifOptions();
                break;
            case "NONE":
                break;
        }
    }

    private renderAvifOptions(): void {
        const { options, formatOptionsEl } = this;
        const encoder = options.detectedEncoder ? ENCODER_CONFIGS[options.detectedEncoder as AvifEncoder] : undefined;

        const crfSetting = new Setting(formatOptionsEl)
            .setName("Quality (CRF)")
            .setDesc(encoder
                ? `${encoder.crfMin} to ${encoder.crfMax} for ${options.detectedEncoder}. Lower is better quality.`
                : "0 to 63 for most encoders. Lower is better quality.")
            .setClass("image-converter-ffmpeg-crf")
            .addText((text) => {
                text.setValue(options.ffmpegCrf?.toString() ?? "")
                    .onChange((value) => {
                        const crf = parseInteger(value, 0);
                        if (crf !== undefined) options.ffmpegCrf = crf;
                    });
                text.inputEl.setAttr("spellcheck", "false");
            });
        if (encoder) crfSetting.settingEl.addClass("image-converter-encoder-detected");

        if (encoder && !encoder.supportsPreset) return;

        const speeds = encoder?.presetNames ?? DEFAULT_SPEEDS;
        // Use the middle speed when the saved one is not supported.
        if (encoder && !speeds.includes(options.ffmpegPreset ?? "")) {
            options.ffmpegPreset = speeds[Math.floor(speeds.length / 2)];
        }
        new Setting(formatOptionsEl)
            .setName("Encoding speed")
            .setDesc("Slower makes smaller files")
            .addDropdown((dropdown) => dropdown
                .addOptions(Object.fromEntries(speeds.map((speed) => [speed, speed])))
                .setValue(options.ffmpegPreset ?? "medium")
                .onChange((value) => {
                    options.ffmpegPreset = value;
                }));
    }

    private refreshTools(): void {
        this.toolsEl.empty();
        this.renderTools?.(this.toolsEl);
    }

    private refreshResize(): void {
        const { options, resizeEl } = this;
        resizeEl.empty();

        const resizeSetting = new Setting(resizeEl)
            .setName("Resize")
            .addDropdown((dropdown) => dropdown
                .addOptions(RESIZE_MODES)
                .setValue(options.resizeMode)
                .onChange((value) => {
                    options.resizeMode = value as ResizeMode;
                    this.refreshResize();
                }));
        for (const { key, label } of SIZES[options.resizeMode]) {
            resizeSetting.addText((text) => {
                text.setValue(String(options[key]))
                    .onChange((value) => {
                        const size = parseInteger(value, 1);
                        if (size !== undefined) options[key] = size;
                    });
                text.inputEl.setAttr("aria-label", label);
                text.inputEl.setAttr("spellcheck", "false");
                text.inputEl.addClass("image-converter-size-input");
            });
        }

        if (options.resizeMode === "None") return;
        new Setting(resizeEl)
            .setName("Scale")
            .addDropdown((dropdown) => dropdown
                .addOptions(SCALES)
                .setValue(options.enlargeOrReduce)
                .onChange((value) => {
                    options.enlargeOrReduce = value as EnlargeReduce;
                }));
    }

    private renderRevert(containerEl: HTMLElement): void {
        const { options, revertDefaults } = this;
        renderRevertToOriginalSettings(containerEl, {
            revertToOriginalIfLarger: options.revertToOriginalIfLarger ?? revertDefaults.revertToOriginalIfLarger,
            minimumCompressionSavingsInKB: options.minimumCompressionSavingsInKB ?? revertDefaults.minimumCompressionSavingsInKB,
        }, (values) => {
            Object.assign(options, values);
        });
    }
}
