import { App, Notice, Setting } from "obsidian";
import { AvifEncoder, ENCODER_CONFIGS, ImageProcessor } from "../../ImageProcessor";
import ImageConverterPlugin from "../../main";
import { findFfmpegExecutablePath, normalizeExecutablePath } from "../../utils/ffmpegPath";
import { addInfoIcon } from "../../utils/settingInfo";
import { ConversionOptions } from "../types";

const PATH_INFO = "Provide full-path to the binary file. It can be inside vault or anywhere in your file system.";

type SharedToolSettings = Partial<Pick<
    ConversionOptions,
    "pngquantExecutablePath" | "ffmpegExecutablePath" | "detectedEncoder"
>>;

/**
 * Renders the tool settings for the preset editor. Tool paths and the detected encoder are shared
 * with the other windows and the saved preset. These changes are saved immediately.
 */
export class ConversionToolSettings {
    constructor(
        private readonly app: App,
        private readonly plugin: ImageConverterPlugin,
        private readonly options: ConversionOptions,
        /** The stored preset when editing, or null for a new preset. */
        private readonly savedPreset: ConversionOptions | null,
        private readonly onEncoderChange: () => void
    ) {}

    /** Renders the tool settings needed by the selected output format. */
    render(containerEl: HTMLElement): void {
        if (this.options.outputFormat === "PNGQUANT") this.renderPngquantPath(containerEl);
        if (this.options.outputFormat === "AVIF") this.renderFfmpeg(containerEl);
    }

    private renderPngquantPath(containerEl: HTMLElement): void {
        new Setting(containerEl)
            .setName("Executable path for pngquant")
            .then((setting) => addInfoIcon(setting, PATH_INFO))
            .setClass("image-converter-pngquant-executable-path")
            .addText((text) => {
                text.setValue(this.options.pngquantExecutablePath ?? "")
                    .onChange((value) => {
                        this.options.pngquantExecutablePath = value;
                        this.share({ pngquantExecutablePath: value });
                    });
                text.inputEl.setAttr("spellcheck", "false");
            });
    }

    private renderFfmpeg(containerEl: HTMLElement): void {
        let pathInput: HTMLInputElement | undefined;
        const pathSetting = new Setting(containerEl)
            .setName("FFmpeg executable path")
            .then((setting) => addInfoIcon(setting, PATH_INFO))
            .setClass("image-converter-ffmpeg-executable-path");
        const encoderEl = containerEl.createDiv("image-converter-row-group");

        const setPath = (value: string) => {
            const path = normalizeExecutablePath(value);
            const isNewPath = path !== (this.options.ffmpegExecutablePath ?? "");
            this.options.ffmpegExecutablePath = path;
            if (pathInput && pathInput.value !== path) pathInput.value = path;
            if (isNewPath) {
                // A new path invalidates the encoder detected for the old path.
                this.options.detectedEncoder = undefined;
                this.share({ ffmpegExecutablePath: path, detectedEncoder: undefined });
                this.refreshEncoder(encoderEl);
            } else {
                this.share({ ffmpegExecutablePath: path });
            }
        };

        pathSetting
            .addButton((button) => button
                .setIcon("search")
                .setTooltip("Auto-detect FFmpeg")
                .setClass("image-converter-icon-button")
                .onClick(async () => {
                    button.setDisabled(true);
                    try {
                        const detectedPath = await findFfmpegExecutablePath(this.app);
                        if (!detectedPath) {
                            new Notice("FFmpeg not found. Try installing via: Homebrew (macOS), Chocolatey (Windows), or apt/snap (Linux). Then set the path manually.", 8000);
                            return;
                        }
                        setPath(detectedPath);
                        new Notice("FFmpeg path detected and saved.", 4000);
                    } catch (error) {
                        const message = error instanceof Error ? error.message : String(error);
                        console.error("FFmpeg auto-detection failed:", message);
                        new Notice(`FFmpeg auto-detection failed: ${message}`);
                    } finally {
                        button.setDisabled(false);
                    }
                }))
            .addText((text) => {
                pathInput = text.inputEl;
                text.setValue(this.options.ffmpegExecutablePath ?? "").onChange(setPath);
                text.inputEl.setAttr("spellcheck", "false");
            });

        this.renderEncoder(encoderEl);
    }

    private refreshEncoder(containerEl: HTMLElement): void {
        this.renderEncoder(containerEl);
        this.onEncoderChange();
    }

    private renderEncoder(containerEl: HTMLElement): void {
        containerEl.empty();
        const { detectedEncoder } = this.options;
        const encoder = detectedEncoder ? ENCODER_CONFIGS[detectedEncoder as AvifEncoder] : undefined;

        const setting = new Setting(containerEl)
            .setName("Encoder detection")
            .setClass("image-converter-encoder-detection")
            .addButton((button) => {
                button
                    .setButtonText("Detect encoder")
                    .setCta()
                    .onClick(async () => {
                        button.setButtonText("Validating...").setDisabled(true);
                        try {
                            await this.detectEncoder(containerEl);
                        } finally {
                            button.setButtonText("Detect encoder").setDisabled(false);
                        }
                    });
                if (encoder) button.buttonEl.addClass("image-converter-encoder-detected");
            });

        if (!detectedEncoder || !encoder) {
            setting.setDesc("Detect and validate working AV1 encoder by running a test encode. This ensures hardware encoders are actually available on your system.");
            return;
        }
        setting.settingEl.addClass("image-converter-encoder-detected");
        setting.setDesc(createFragment((fragment) => {
            fragment.createSpan({ text: "Working encoder: " });
            fragment.createSpan({ text: this.encoderLabel(detectedEncoder), cls: "image-converter-encoder-highlight" });
        }));
    }

    private async detectEncoder(containerEl: HTMLElement): Promise<void> {
        const { options } = this;
        const { ffmpegExecutablePath } = options;
        if (!ffmpegExecutablePath) {
            new Notice("Please specify FFmpeg executable path first");
            return;
        }

        try {
            const encoder = await new ImageProcessor(this.plugin.supportedImageFormats)
                .detectAvifEncoder(ffmpegExecutablePath, options.detectedEncoder);
            if (options.ffmpegExecutablePath !== ffmpegExecutablePath) return;
            if (encoder) {
                new Notice(`✓ Working encoder: ${this.encoderLabel(encoder)}`, 5000);
                options.detectedEncoder = encoder;
                this.refreshEncoder(containerEl);
                this.shareEncoder(encoder, ffmpegExecutablePath);
            } else if (options.detectedEncoder) {
                new Notice(`Encoder detection failed. Using cached encoder: ${this.encoderLabel(options.detectedEncoder)}`, 5000);
            } else {
                new Notice("No working AV1 encoder found. Install FFmpeg with AV1 support.", 5000);
            }
        } catch (error) {
            console.error("Encoder detection error:", error);
            new Notice(`Error detecting encoder: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    private encoderLabel(encoder: string): string {
        const config = ENCODER_CONFIGS[encoder as AvifEncoder];
        return config ? `${encoder} (${config.platformHint})` : encoder;
    }

    private share(values: SharedToolSettings): void {
        const { settings } = this.plugin;
        Object.assign(settings, values);
        if (this.savedPreset) Object.assign(this.savedPreset, values);
        if (settings.singleImageModalSettings) {
            Object.assign(settings.singleImageModalSettings, values);
        }
        void this.plugin.saveSettings();
    }

    /** Updates the encoder in settings objects that use this FFmpeg path. */
    private shareEncoder(encoder: string, path: string): void {
        const { settings } = this.plugin;
        const { singleImageModalSettings } = settings;
        if (settings.ffmpegExecutablePath === path) settings.detectedEncoder = encoder;
        if (this.savedPreset?.ffmpegExecutablePath === path) this.savedPreset.detectedEncoder = encoder;
        if (singleImageModalSettings?.ffmpegExecutablePath === path) singleImageModalSettings.detectedEncoder = encoder;
        void this.plugin.saveSettings();
    }
}
