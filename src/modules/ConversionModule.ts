import { Setting } from "obsidian";
import { ConversionOptions, EnlargeReduce, OutputFormat, ResizeMode } from "../settings/types";
import { RevertToOriginalValues } from "../utils/keepOriginal";
import { addInfoIcon } from "../utils/settingInfo";
import {
    ConversionRow,
    FORMAT_NAMES,
    RESIZE_NAMES,
    RESIZE_SIZES,
    SizeKey,
    getChangedRows,
    getConversionRows,
    getEncoder,
    useSupportedSpeed,
} from "./conversionOptions";
import { ResettableRows } from "./ResettableRows";

const SCALES: Record<EnlargeReduce, string> = {
    Auto: "Reduce and enlarge",
    Reduce: "Only reduce",
    Enlarge: "Only enlarge",
};

const DEFAULT_SPEEDS = ["ultrafast", "superfast", "veryfast", "faster", "fast", "medium", "slow", "slower", "veryslow", "placebo"];

const FORMAT_INFO = [
    "Same as original: keeps each image's format, but still compresses and resizes it.",
    "No conversion: keeps the format and does not compress. Resizing still applies.",
].join("\n");

const QUALITY_INFO = "Lower quality makes smaller files. 75 is a good balance. Below 50, the loss is often easy to see.";

const PNGQUANT_QUALITY_INFO = "pngquant uses as few colors as it can to reach the highest quality. 0 is the worst and 100 is the best.";

const RESIZE_INFO = [
    "Resizes the image file itself - results are permanent.",
    "Longest or shortest edge: sets that side.",
    "Width or height: sets that side.",
    "Fit: as large as fits inside the width and height.",
    "Fill: exactly the width and height, cropping what does not fit.",
    "All except Fill keep the image's proportions.",
].join("\n");

const SCALE_INFO = [
    "Reduce and enlarge: every image gets resized.",
    "Only reduce: smaller images keep their size.",
    "Only enlarge: larger images keep their size.",
].join("\n");

const REVERT_INFO = "Converting can make a file larger, for example when the image is already well compressed.";

const SAVINGS_INFO = "Converting can visibly lower an image's quality with minimal savings. The original can be kept when the savings are not worth the degradation. The default is 30 KB.";

function parseInteger(value: string, minimum: number): number | undefined {
    if (value.trim() === "") return undefined;
    const parsed = Number(value);
    return Number.isInteger(parsed) && parsed >= minimum ? parsed : undefined;
}

export interface ConversionModuleConfig {
    /** Fallback values for options not present in the supplied options. */
    revertDefaults: RevertToOriginalValues;
    /** Renders the tool path controls needed by the format. */
    renderTools?: (containerEl: HTMLElement) => void;
    /** Baseline for change highlighting and per-row resets. */
    baseline?: ConversionOptions;
    onChange?: () => void;
}

/** Renders conversion controls and updates the supplied options without saving them. */
export class ConversionModule {
    private rootEl!: HTMLElement;
    private toolsEl!: HTMLElement;
    private formatOptionsEl!: HTMLElement;
    private resizeEl!: HTMLElement;
    private revertEl!: HTMLElement;
    private readonly rows: ResettableRows<ConversionRow> | null;

    constructor(
        private readonly options: ConversionOptions,
        private readonly config: ConversionModuleConfig
    ) {
        const { baseline } = config;
        this.rows = baseline
            ? new ResettableRows(() => getChangedRows(options, baseline), (row) => this.reset(row, baseline))
            : null;
    }

    render(containerEl: HTMLElement): void {
        this.rootEl = containerEl.createDiv("image-converter-row-group");
        this.draw();
    }

    private draw(): void {
        const { rootEl, options } = this;
        rootEl.empty();
        this.rows?.clear();

        this.addRow(rootEl, "format", "Output format", FORMAT_INFO)
            .addDropdown((dropdown) => dropdown
                .addOptions(FORMAT_NAMES)
                .setValue(options.outputFormat)
                .onChange((value) => {
                    options.outputFormat = value as OutputFormat;
                    this.refreshTools();
                    this.refreshFormatOptions();
                    this.changed();
                }));

        this.toolsEl = rootEl.createDiv("image-converter-row-group");
        this.formatOptionsEl = rootEl.createDiv("image-converter-row-group");
        this.resizeEl = rootEl.createDiv("image-converter-row-group");
        this.revertEl = rootEl.createDiv("image-converter-row-group");
        this.refreshTools();
        this.refreshFormatOptions();
        this.refreshResize();
        this.refreshRevert();
        this.rows?.update();
    }

    private addRow(containerEl: HTMLElement, row: ConversionRow, name: string, info?: string): Setting {
        const setting = this.rows?.add(containerEl, row, name) ?? new Setting(containerEl).setName(name);
        if (info) addInfoIcon(setting, info);
        return setting;
    }

    private reset(row: ConversionRow, baseline: ConversionOptions): void {
        const keys = getConversionRows(this.options)[row] ?? [];
        // Include fields hidden by the current or baseline options, such as resize sizes.
        const baselineKeys = getConversionRows(baseline)[row] ?? [];
        for (const key of new Set([...keys, ...baselineKeys])) {
            Object.assign(this.options, { [key]: baseline[key] });
        }
        this.draw();
        this.config.onChange?.();
    }

    private changed(): void {
        this.rows?.update();
        this.config.onChange?.();
    }

    /** Rebuilds the format-specific controls after a format or encoder change. */
    refreshFormatOptions(): void {
        const { options, formatOptionsEl } = this;
        formatOptionsEl.empty();

        switch (options.outputFormat) {
            case "WEBP":
            case "JPEG":
            case "ORIGINAL":
                this.addRow(formatOptionsEl, "quality", "Quality", QUALITY_INFO)
                    .addSlider((slider) => slider
                        .setLimits(0, 100, 1)
                        .setValue(options.quality)
                        .onChange((value) => {
                            options.quality = value;
                            this.changed();
                        }));
                break;
            case "PNG":
                this.addRow(formatOptionsEl, "colorDepth", "Color depth")
                    .addSlider((slider) => slider
                        .setLimits(0, 1, 0.1)
                        .setValue(options.colorDepth)
                        .onChange((value) => {
                            options.colorDepth = value;
                            this.changed();
                        }));
                break;
            case "PNGQUANT":
                this.addRow(formatOptionsEl, "pngquantQuality", "Quality range", PNGQUANT_QUALITY_INFO)
                    .setDesc("Lowest and highest quality, 0 to 100, such as 65-80")
                    .addText((text) => {
                        text.setValue(options.pngquantQuality ?? "")
                            .onChange((value) => {
                                options.pngquantQuality = value;
                                this.changed();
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
        this.rows?.update();
    }

    private renderAvifOptions(): void {
        const { options, formatOptionsEl } = this;
        const encoder = getEncoder(options);

        const crfSetting = this.addRow(formatOptionsEl, "crf", "Quality (CRF)")
            .setDesc(encoder
                ? `${encoder.crfMin} to ${encoder.crfMax} for ${options.detectedEncoder}. Lower is better quality.`
                : "0 to 63 for most encoders. Lower is better quality.")
            .setClass("image-converter-ffmpeg-crf")
            .addText((text) => {
                text.setValue(options.ffmpegCrf?.toString() ?? "")
                    .onChange((value) => {
                        const crf = parseInteger(value, 0);
                        if (crf === undefined) return;
                        options.ffmpegCrf = crf;
                        this.changed();
                    });
                text.inputEl.setAttr("spellcheck", "false");
            });
        if (encoder) crfSetting.settingEl.addClass("image-converter-encoder-detected");

        if (encoder && !encoder.supportsPreset) return;

        useSupportedSpeed(options);
        const speeds = encoder?.presetNames ?? DEFAULT_SPEEDS;
        this.addRow(formatOptionsEl, "speed", "Encoding speed")
            .setDesc("Slower makes smaller files")
            .addDropdown((dropdown) => dropdown
                .addOptions(Object.fromEntries(speeds.map((speed) => [speed, speed])))
                .setValue(options.ffmpegPreset ?? "medium")
                .onChange((value) => {
                    options.ffmpegPreset = value;
                    this.changed();
                }));
    }

    private refreshTools(): void {
        this.toolsEl.empty();
        this.config.renderTools?.(this.toolsEl);
    }

    private refreshResize(): void {
        const { options, resizeEl } = this;
        resizeEl.empty();

        const resizeSetting = this.addRow(resizeEl, "resize", "Resize", RESIZE_INFO)
            .addDropdown((dropdown) => dropdown
                .addOptions(RESIZE_NAMES)
                .setValue(options.resizeMode)
                .onChange((value) => {
                    options.resizeMode = value as ResizeMode;
                    this.refreshResize();
                    this.changed();
                }));
        for (const key of RESIZE_SIZES[options.resizeMode]) {
            resizeSetting.addText((text) => {
                text.setValue(String(options[key]))
                    .onChange((value) => {
                        const size = parseInteger(value, 1);
                        if (size === undefined) return;
                        options[key] = size;
                        this.changed();
                    });
                text.inputEl.setAttr("aria-label", this.getSizeLabel(key));
                text.inputEl.setAttr("spellcheck", "false");
                text.inputEl.addClass("image-converter-size-input");
            });
        }

        if (options.resizeMode === "None") return;
        this.addRow(resizeEl, "scale", "Scale", SCALE_INFO)
            .addDropdown((dropdown) => dropdown
                .addOptions(SCALES)
                .setValue(options.enlargeOrReduce)
                .onChange((value) => {
                    options.enlargeOrReduce = value as EnlargeReduce;
                    this.changed();
                }));
    }

    private getSizeLabel(key: SizeKey): string {
        if (key === "desiredWidth") return "Width in pixels";
        if (key === "desiredHeight") return "Height in pixels";
        return `${RESIZE_NAMES[this.options.resizeMode]} in pixels`;
    }

    private refreshRevert(): void {
        const { options, revertEl, config: { revertDefaults } } = this;
        revertEl.empty();
        const isOn = options.revertToOriginalIfLarger ?? revertDefaults.revertToOriginalIfLarger;

        this.addRow(revertEl, "revert", "Revert to original if larger", REVERT_INFO)
            .setDesc("Leave an image as it is when the result is larger, or smaller by less than the minimum savings.")
            .addToggle((toggle) => toggle
                .setValue(isOn)
                .onChange((value) => {
                    options.revertToOriginalIfLarger = value;
                    this.refreshRevert();
                    this.changed();
                }));
        if (!isOn) return;

        new Setting(revertEl)
            .setName("Minimum compression savings (KB)")
            .then((setting) => addInfoIcon(setting, SAVINGS_INFO))
            .setDesc("Set to 0 to keep any result that is smaller.")
            .addText((text) => {
                text.setPlaceholder("30")
                    .setValue(String(options.minimumCompressionSavingsInKB ?? revertDefaults.minimumCompressionSavingsInKB))
                    .onChange((value) => {
                        const savingsKB = Number(value);
                        if (value.trim() === "" || !Number.isFinite(savingsKB) || savingsKB < 0) return;
                        options.minimumCompressionSavingsInKB = savingsKB;
                        this.changed();
                    });
                text.inputEl.setAttr("spellcheck", "false");
            });
    }
}
