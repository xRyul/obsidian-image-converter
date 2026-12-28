import { Setting } from "obsidian";
import { ConversionOptions, EnlargeReduce, OutputFormat, ResizeMode } from "../settings/types";
import { RevertToOriginalValues } from "../utils/keepOriginal";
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

const SCALES: Record<EnlargeReduce, string> = {
    Auto: "Reduce and enlarge",
    Reduce: "Only reduce",
    Enlarge: "Only enlarge",
};

const DEFAULT_SPEEDS = ["ultrafast", "superfast", "veryfast", "faster", "fast", "medium", "slow", "slower", "veryslow", "placebo"];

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
    private readonly rows = new Map<ConversionRow, { setting: Setting; resetEl: HTMLElement }>();

    constructor(
        private readonly options: ConversionOptions,
        private readonly config: ConversionModuleConfig
    ) {}

    render(containerEl: HTMLElement): void {
        this.rootEl = containerEl.createDiv("image-converter-row-group");
        this.draw();
    }

    private draw(): void {
        const { rootEl, options } = this;
        rootEl.empty();
        this.rows.clear();

        this.addRow(rootEl, "format", "Output format")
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
        this.markChanges();
    }

    private addRow(containerEl: HTMLElement, row: ConversionRow, name: string): Setting {
        const setting = new Setting(containerEl).setName(name);
        if (this.config.baseline) {
            setting.addButton((button) => {
                button.setButtonText("Reset")
                    .setClass("image-converter-reset")
                    .onClick(() => this.reset(row));
                button.buttonEl.setAttr("aria-label", `Reset ${name.toLowerCase()}`);
                this.rows.set(row, { setting, resetEl: button.buttonEl });
            });
        }
        return setting;
    }

    private reset(row: ConversionRow): void {
        const { baseline } = this.config;
        if (!baseline) return;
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
        this.markChanges();
        this.config.onChange?.();
    }

    private markChanges(): void {
        const { baseline } = this.config;
        if (!baseline) return;
        const changedRows = getChangedRows(this.options, baseline);
        for (const [row, { setting, resetEl }] of this.rows) {
            const isChanged = changedRows.includes(row);
            setting.settingEl.classList.toggle("image-converter-changed", isChanged);
            resetEl.classList.toggle("image-converter-hidden", !isChanged);
        }
    }

    /** Rebuilds the format-specific controls after a format or encoder change. */
    refreshFormatOptions(): void {
        const { options, formatOptionsEl } = this;
        formatOptionsEl.empty();

        switch (options.outputFormat) {
            case "WEBP":
            case "JPEG":
            case "ORIGINAL":
                this.addRow(formatOptionsEl, "quality", "Quality")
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
                this.addRow(formatOptionsEl, "pngquantQuality", "Quality range")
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
        this.markChanges();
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

        const resizeSetting = this.addRow(resizeEl, "resize", "Resize")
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
        this.addRow(resizeEl, "scale", "Scale")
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

        this.addRow(revertEl, "revert", "Revert to original if larger")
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
