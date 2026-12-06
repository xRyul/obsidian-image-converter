// ProcessSingleImageModal.ts
import { App, Modal, Notice, TFile, Setting, MarkdownView } from "obsidian";
import ImageConverterPlugin from "./main";
import { OutputFormat, ResizeMode, EnlargeReduce } from "./settings/types";
import { ENCODER_CONFIGS, ImageProcessor } from "./ImageProcessor";
import { findFfmpegExecutablePath, normalizeExecutablePath } from "./utils/ffmpegPath";
import { addInfoIcon } from "./utils/settingInfo";
import { getRevertPolicy, reasonToKeepOriginal } from "./utils/keepOriginal";
import { renderRevertToOriginalSettings } from "./utils/revertToOriginalSettings";
import { refreshImageInView } from "./utils/refreshImageInView";
import { processedImageName } from "./utils/imageExtension";
import { t } from "./i18n";

/**
 * What the "Process image" window remembers between images. It is the window's own: no preset
 * reads or changes it. Only the pngquant and FFmpeg paths and the detected encoder, which describe
 * this computer and not the image, are shared with the plugin settings.
 */
export interface SingleImageModalSettings {
    outputFormat: OutputFormat;
    quality: number;
    colorDepth: number;
    resizeMode: ResizeMode;
    desiredWidth: number;
    desiredHeight: number;
    desiredLongestEdge: number;
    enlargeOrReduce: EnlargeReduce;
    allowLargerFiles: boolean;
    pngquantExecutablePath: string;
    pngquantQuality: string;
    ffmpegExecutablePath: string;
    ffmpegCrf: number;
    ffmpegPreset: string;
    detectedEncoder?: string;
    revertToOriginalIfLarger: boolean;
    minimumCompressionSavingsInKB: number;
}

export class ProcessSingleImageModal extends Modal {
    private imageFile: TFile;
    private modalSettings: SingleImageModalSettings;
    private previewImageUrl: string | null = null;
    private previewContainer!: HTMLDivElement;

    // --- Dedicated containers for each section ---
    private conversionSettingsContainer!: HTMLDivElement;
    private resizeSettingsContainer!: HTMLDivElement;
    private revertSettingsContainer!: HTMLDivElement;
    private buttonContainer!: HTMLDivElement;

    constructor(app: App, private plugin: ImageConverterPlugin, file: TFile) {
        super(app);
        this.imageFile = file;
        this.modalSettings = this.loadModalSettings();
        this.titleEl.setText(t('processSingleModal.title', { name: file.name }));
    }

    private loadModalSettings(): SingleImageModalSettings {
        const { settings } = this.plugin;
        const startingValues: SingleImageModalSettings = {
            outputFormat: settings.outputFormat,
            quality: settings.quality,
            colorDepth: settings.colorDepth,
            resizeMode: settings.resizeMode,
            desiredWidth: settings.desiredWidth,
            desiredHeight: settings.desiredHeight,
            desiredLongestEdge: settings.desiredLongestEdge,
            enlargeOrReduce: settings.enlargeOrReduce,
            allowLargerFiles: settings.allowLargerFiles,
            pngquantExecutablePath: settings.pngquantExecutablePath || "",
            pngquantQuality: settings.pngquantQuality || "",
            ffmpegExecutablePath: settings.ffmpegExecutablePath || "",
            ffmpegCrf: settings.ffmpegCrf ?? 23,
            ffmpegPreset: settings.ffmpegPreset || "medium",
            detectedEncoder: settings.detectedEncoder,
            revertToOriginalIfLarger: settings.revertToOriginalIfLarger,
            minimumCompressionSavingsInKB: settings.minimumCompressionSavingsInKB,
        };

        // A value the window has not saved yet keeps its starting value
        const loaded: SingleImageModalSettings & { conversionPresetName?: string } = {
            ...startingValues,
            ...settings.singleImageModalSettings,
        };
        // Older versions named a conversion preset here, and changed it from the window
        delete loaded.conversionPresetName;
        return loaded;
    }

    private saveModalSettings() {
        this.plugin.settings.singleImageModalSettings = { ...this.modalSettings };
        this.plugin.saveSettings().catch((error: unknown) => {
            console.error("Failed to save single image modal settings:", error);
        });
    }

    private getErrorMessage(error: unknown): string {
        return error instanceof Error ? error.message : String(error);
    }

    // Obsidian calls Modal.onOpen as a lifecycle hook and intentionally ignores the returned Promise.
    // We keep this method async to allow await inside.
    async onOpen(): Promise<void> {
        this.contentEl.empty();
        this.contentEl.addClass("process-single-image-modal");

        // Styled in styles.css (.process-single-image-modal > .preview-image-container)
        this.previewContainer = this.contentEl.createDiv("preview-image-container");
        this.conversionSettingsContainer = this.contentEl.createDiv("conversion-settings-container");
        this.resizeSettingsContainer = this.contentEl.createDiv("resize-settings-container");
        this.revertSettingsContainer = this.contentEl.createDiv("revert-settings-container");
        this.buttonContainer = this.contentEl.createDiv("process-single-image-modal-buttons");

        const windowWidth = window.innerWidth;
        const maxWidth = 800;
        const modalWidth = Math.min(windowWidth * 0.9, maxWidth);
        this.modalEl.setCssStyles({ width: `${modalWidth}px` });

        this.renderSettings();
        await this.generatePreview();  // Initial preview, may be skipped.
        this.renderActionButtons();
    }

    private renderSettings() {
        this.renderConversionSettings();
        this.renderResizeSettings();
        this.renderRevertSettings();
    }

    private renderConversionSettings() {
        this.conversionSettingsContainer.empty();

        new Setting(this.conversionSettingsContainer)
            .setName(t('processSingleModal.outputFormat'))
            .addDropdown(dropdown => {
                const options: Record<OutputFormat, string> = {
                    "WEBP": "WEBP",
                    "JPEG": "JPEG",
                    "PNG": "PNG",
                    "ORIGINAL": t('processSingleModal.formatOriginal'),
                    "NONE": t('processSingleModal.formatNone'),
                    "PNGQUANT": t('processSingleModal.formatPngquant'),
                    "AVIF": t('processSingleModal.formatAvif')
                };
                Object.entries(options).forEach(([key, value]) => {
                    dropdown.addOption(key, value);
                });
                dropdown.setValue(this.modalSettings.outputFormat);
                dropdown.onChange(async (value: OutputFormat) => {
                    const currentPngquantPath = this.modalSettings.pngquantExecutablePath;
                    const currentFFmpegPath = this.modalSettings.ffmpegExecutablePath;

                    this.modalSettings.outputFormat = value;
                    this.modalSettings.pngquantExecutablePath = currentPngquantPath;
                    this.modalSettings.ffmpegExecutablePath = currentFFmpegPath;

                    this.renderConversionSettings();
                    await this.generatePreview(); // Regenerate preview (conditional)
                });
            });

        if (["WEBP", "JPEG", "ORIGINAL"].includes(this.modalSettings.outputFormat)) {
            new Setting(this.conversionSettingsContainer)
                .setName(t('processSingleModal.quality'))
                .addSlider(slider => {
                    slider.setLimits(1, 100, 1)
                        .setValue(this.modalSettings.quality)
                        .onChange(async (value) => {
                            this.modalSettings.quality = value;
                            await this.generatePreview(); // Regenerate preview (conditional)
                        });
                });
        }

        if (this.modalSettings.outputFormat === "PNG") {
            new Setting(this.conversionSettingsContainer)
                .setName(t('processSingleModal.colorDepth'))
                .addSlider(slider => {
                    slider.setLimits(0, 1, 0.1)
                        .setValue(this.modalSettings.colorDepth)
                        .onChange(async (value) => {
                            this.modalSettings.colorDepth = value;
                            await this.generatePreview(); // Regenerate preview (conditional)
                        });
                });
        }

        if (this.modalSettings.outputFormat === "PNGQUANT") {
            new Setting(this.conversionSettingsContainer)
                .setName(t('processSingleModal.pngquantExecutablePath'))
                .then((setting) => addInfoIcon(setting, t('processSingleModal.binaryPathInfo')))
                .addText(text => {
                    text.setValue(this.modalSettings.pngquantExecutablePath)
                        .onChange(async value => {
                            this.modalSettings.pngquantExecutablePath = value;
                            this.plugin.settings.pngquantExecutablePath = value;
                            // NO PREVIEW for pngquant
                        });
                    text.inputEl.setAttr('spellcheck', 'false');
                });

            new Setting(this.conversionSettingsContainer)
                .setName(t('processSingleModal.pngquantQualityRange'))
                .then((setting) => addInfoIcon(setting, t('processSingleModal.pngquantQualityInfo')))
                .addText(text => {
                    text.setValue(this.modalSettings.pngquantQuality)
                        .onChange(async value => {
                            this.modalSettings.pngquantQuality = value;
                            // NO PREVIEW for pngquant
                        });
                    text.inputEl.setAttr('spellcheck', 'false');
                });
        }

        if (this.modalSettings.outputFormat === "AVIF") {
            let ffmpegPathInput: HTMLInputElement | undefined;
            let encoderDetectionButtonEl: HTMLButtonElement | undefined;
            let crfTextInput: HTMLInputElement | undefined;
            let presetSelectEl: HTMLSelectElement | undefined;

            type AvifEncoder = keyof typeof ENCODER_CONFIGS;

            const defaultPresetNames = [
                "ultrafast",
                "superfast",
                "veryfast",
                "faster",
                "fast",
                "medium",
                "slow",
                "slower",
                "veryslow",
                "placebo"
            ];

            const buildEncoderDesc = (prefix: string, encoderLabel: string, suffix: string): DocumentFragment => {
                const fragment = createFragment();
                const prefixSpan = createSpan();
                prefixSpan.textContent = prefix;
                const encoderSpan = createSpan();
                encoderSpan.textContent = encoderLabel;
                encoderSpan.className = "image-converter-encoder-highlight";
                const suffixSpan = createSpan();
                suffixSpan.textContent = suffix;
                fragment.append(prefixSpan, encoderSpan, suffixSpan);
                return fragment;
            };

            const updateEncoderConfig = (encoder: AvifEncoder | undefined) => {
                if (!encoder) {
                    return;
                }

                const encoderInfo = ENCODER_CONFIGS[encoder];
                if (!encoderInfo) {
                    return;
                }

                const platformHint = encoderInfo ? ` (${encoderInfo.platformHint})` : "";
                encoderDetectionSetting.setDesc(
                    buildEncoderDesc(
                        t('processSingleModal.workingEncoderPrefix'),
                        `${encoder}${platformHint}`,
                        t('processSingleModal.crfRangeSuffix', { min: encoderInfo.crfMin, max: encoderInfo.crfMax })
                    )
                );
                encoderDetectionSetting.settingEl.addClass("image-converter-encoder-detected");
                encoderDetectionButtonEl?.classList.add("image-converter-encoder-detected");

                crfSetting.setDesc(
                    buildEncoderDesc(
                        t('processSingleModal.crfForPrefix'),
                        `${encoder}${platformHint}`,
                        t('processSingleModal.crfRangeDetail', { min: encoderInfo.crfMin, max: encoderInfo.crfMax })
                    )
                );
                crfSetting.settingEl.addClass("image-converter-encoder-detected");

                if (encoderInfo.supportsPreset && encoderInfo.presetNames && presetSelectEl) {
                    presetSetting.settingEl.show();
                    presetSetting.setDesc(t('processSingleModal.encodingPresetFor', { encoder }));
                    presetSelectEl.innerHTML = "";
                    encoderInfo.presetNames.forEach(presetName => {
                        const option = createEl("option");
                        option.value = presetName;
                        option.text = presetName;
                        presetSelectEl?.appendChild(option);
                    });
                    const currentPreset = this.modalSettings.ffmpegPreset || encoderInfo.presetNames[Math.floor(encoderInfo.presetNames.length / 2)];
                    presetSelectEl.value = encoderInfo.presetNames.includes(currentPreset) ? currentPreset : encoderInfo.presetNames[Math.floor(encoderInfo.presetNames.length / 2)];
                    this.modalSettings.ffmpegPreset = presetSelectEl.value;
                } else if (presetSelectEl) {
                    presetSetting.settingEl.hide();
                }

                if (crfTextInput) {
                    const currentCrf = this.modalSettings.ffmpegCrf;
                    const clampedCrf = Math.max(encoderInfo.crfMin, Math.min(encoderInfo.crfMax, currentCrf));
                    if (clampedCrf !== currentCrf) {
                        this.modalSettings.ffmpegCrf = clampedCrf;
                        crfTextInput.value = clampedCrf.toString();
                    }
                }
            };

            const resetEncoderUi = () => {
                encoderDetectionSetting.setDesc(t('processSingleModal.encoderDetectionInfo'));
                encoderDetectionSetting.settingEl.removeClass("image-converter-encoder-detected");
                encoderDetectionButtonEl?.classList.remove("image-converter-encoder-detected");
                crfSetting.settingEl.removeClass("image-converter-encoder-detected");
                crfSetting.setDesc(t('processSingleModal.crfInfo'));
                if (presetSelectEl) {
                    presetSetting.settingEl.show();
                    presetSetting.setDesc(t('processSingleModal.encodingPresetInfo'));
                    presetSelectEl.innerHTML = "";
                    defaultPresetNames.forEach(presetName => {
                        const option = createEl("option");
                        option.value = presetName;
                        option.text = presetName;
                        presetSelectEl?.appendChild(option);
                    });
                    presetSelectEl.value = this.modalSettings.ffmpegPreset || "medium";
                }
            };

            const updateFfmpegPath = (value: string) => {
                const normalizedPath = normalizeExecutablePath(value);
                this.modalSettings.ffmpegExecutablePath = normalizedPath;
                this.plugin.settings.ffmpegExecutablePath = normalizedPath;
                if (ffmpegPathInput && ffmpegPathInput.value !== normalizedPath) {
                    ffmpegPathInput.value = normalizedPath;
                }
            };

            new Setting(this.conversionSettingsContainer)
                .setName(t('processSingleModal.ffmpegExecutablePath'))
                .then((setting) => addInfoIcon(setting, t('processSingleModal.binaryPathInfo')))
                .addButton(button => {
                    button
                        .setIcon("search")
                        .setTooltip(t('processSingleModal.autoDetectFfmpeg'))
                        .onClick(async () => {
                            button.setDisabled(true);
                            try {
                                const detectedPath = await findFfmpegExecutablePath(this.app);
                                if (!detectedPath) {
                                    new Notice(t('processSingleModal.ffmpegNotFound'), 8000);
                                    return;
                                }
                                updateFfmpegPath(detectedPath);
                                void this.plugin.saveSettings();
                                new Notice(t('processSingleModal.ffmpegPathDetected'), 4000);
                            } catch (error) {
                                const message = this.getErrorMessage(error);
                                console.error("FFmpeg auto-detection failed:", message);
                                new Notice(t('processSingleModal.ffmpegAutoDetectFailed', { message }));
                            } finally {
                                button.setDisabled(false);
                            }
                        });
                })
                .addText(text => {
                    ffmpegPathInput = text.inputEl;
                    text.setValue(this.modalSettings.ffmpegExecutablePath)
                        .onChange(async value => {
                            updateFfmpegPath(value);
                            void this.plugin.saveSettings();
                            // NO PREVIEW for AVIF
                        });
                    text.inputEl.setAttr('spellcheck', 'false');
                });

            const encoderDetectionSetting = new Setting(this.conversionSettingsContainer)
                .setName(t('processSingleModal.encoderDetection'))
                .setDesc(t('processSingleModal.encoderDetectionInfo'))
                .addButton(button => {
                    encoderDetectionButtonEl = button.buttonEl;
                    button
                        .setButtonText(t('processSingleModal.detectEncoder'))
                        .setCta()
                        .onClick(async () => {
                            if (!this.modalSettings.ffmpegExecutablePath) {
                                new Notice(t('processSingleModal.specifyFfmpegPath'));
                                return;
                            }

                            button.setButtonText(t('processSingleModal.validating'));
                            button.setDisabled(true);

                            try {
                                const processor = new ImageProcessor(this.plugin.supportedImageFormats);
                                const encoder = await processor.detectAvifEncoder(this.modalSettings.ffmpegExecutablePath, this.modalSettings.detectedEncoder);

                                if (encoder) {
                                    const encoderInfo = ENCODER_CONFIGS[encoder];
                                    const platformHint = encoderInfo ? ` (${encoderInfo.platformHint})` : "";
                                    new Notice(t('processSingleModal.workingEncoderFound', { encoder: `${encoder}${platformHint}` }), 5000);

                                    this.modalSettings.detectedEncoder = encoder;
                                    this.plugin.settings.detectedEncoder = encoder;
                                    void this.plugin.saveSettings();

                                    updateEncoderConfig(encoder);
                                } else {
                                    const cachedEncoder = this.modalSettings.detectedEncoder as AvifEncoder | undefined;
                                    const cachedInfo = cachedEncoder ? ENCODER_CONFIGS[cachedEncoder] : undefined;
                                    if (cachedEncoder && cachedInfo) {
                                        const platformHint = cachedInfo ? ` (${cachedInfo.platformHint})` : "";
                                        new Notice(t('processSingleModal.encoderDetectionFailedUsingCached', { encoder: `${cachedEncoder}${platformHint}` }), 5000);
                                        updateEncoderConfig(cachedEncoder);
                                        return;
                                    }

                                    new Notice(t('processSingleModal.noWorkingEncoder'), 5000);
                                    resetEncoderUi();
                                }
                            } catch (error) {
                                console.error("Encoder detection error:", error);
                                new Notice(t('processSingleModal.errorDetectingEncoder', { message: error instanceof Error ? error.message : String(error) }));
                            } finally {
                                button.setButtonText(t('processSingleModal.detectEncoder'));
                                button.setDisabled(false);
                            }
                        });
                });

            const crfSetting = new Setting(this.conversionSettingsContainer)
                .setName(t('processSingleModal.ffmpegCrf'))
                .setDesc(t('processSingleModal.crfInfo'))
                .addText((text) => {
                    text.setValue(this.modalSettings.ffmpegCrf?.toString() || "")
                        .onChange(value => {
                            const parsedValue = parseInt(value, 10);
                            if (Number.isNaN(parsedValue)) {
                                return;
                            }
                            const encoder = this.modalSettings.detectedEncoder as AvifEncoder | undefined;
                            const encoderInfo = encoder ? ENCODER_CONFIGS[encoder] : undefined;
                            const clampedCrf = encoderInfo ? Math.max(encoderInfo.crfMin, Math.min(encoderInfo.crfMax, parsedValue)) : parsedValue;
                            this.modalSettings.ffmpegCrf = clampedCrf;
                            if (clampedCrf !== parsedValue) {
                                text.setValue(clampedCrf.toString());
                            }
                        });
                    text.inputEl.setAttr('spellcheck', 'false');
                    crfTextInput = text.inputEl;
                });

            const presetSetting = new Setting(this.conversionSettingsContainer)
                .setName(t('processSingleModal.ffmpegPreset'))
                .setDesc(t('processSingleModal.encodingPresetInfo'))
                .addDropdown(dropdown => {
                    dropdown.addOptions(
                        defaultPresetNames.reduce((options, presetName) => ({
                            ...options,
                            [presetName]: presetName
                        }), {} as Record<string, string>)
                    );
                    dropdown.setValue(this.modalSettings.ffmpegPreset || "medium");
                    dropdown.onChange(value => {
                        this.modalSettings.ffmpegPreset = value;
                    });
                    presetSelectEl = dropdown.selectEl;
                });

            const cachedEncoder = this.modalSettings.detectedEncoder as AvifEncoder | undefined;
            if (cachedEncoder) {
                updateEncoderConfig(cachedEncoder);
            } else {
                resetEncoderUi();
            }
        }
    }

    private renderResizeSettings() {
        this.resizeSettingsContainer.empty();

        new Setting(this.resizeSettingsContainer)
            .setName(t('processSingleModal.resizeMode'))
            .addDropdown(dropdown => {
                const resizeOptions: Record<ResizeMode, string> = {
                    "None": t('processSingleModal.resizeNone'),
                    "Fit": t('processSingleModal.resizeFit'),
                    "Fill": t('processSingleModal.resizeFill'),
                    "LongestEdge": t('processSingleModal.resizeLongestEdge'),
                    "ShortestEdge": t('processSingleModal.resizeShortestEdge'),
                    "Width": t('processSingleModal.resizeWidth'),
                    "Height": t('processSingleModal.resizeHeight'),
                };
                Object.entries(resizeOptions).forEach(([key, value]) => {
                    dropdown.addOption(key, value);
                });
                dropdown.setValue(this.modalSettings.resizeMode)
                    .onChange(async (value: ResizeMode) => {
                        this.modalSettings.resizeMode = value;
                        this.renderResizeSettings();
                        await this.generatePreview(); // Regenerate preview (conditional)
                    });
            });

        if (["Fit", "Fill", "Width", "Height", "LongestEdge", "ShortestEdge"].includes(this.modalSettings.resizeMode)) {
             //Consolidate all text inputs that effect the generate preview function
              if (["Fit", "Fill", "Width"].includes(this.modalSettings.resizeMode)){
                new Setting(this.resizeSettingsContainer)
                .setName(t('processSingleModal.desiredWidth'))
                .addText(text => {
                    text.setValue(this.modalSettings.desiredWidth.toString())
                        .onChange(async (value) => {
                            this.modalSettings.desiredWidth = parseInt(value, 10) || 0;
                            if(!(["PNGQUANT", "AVIF"].includes(this.modalSettings.outputFormat))){
                                await this.generatePreview();
                            }
                        });
                    text.inputEl.setAttr('spellcheck', 'false');
                });
              }
            if (["Fit", "Fill", "Height"].includes(this.modalSettings.resizeMode)) {
                new Setting(this.resizeSettingsContainer)
                    .setName(t('processSingleModal.desiredHeight'))
                    .addText(text => {
                        text.setValue(this.modalSettings.desiredHeight.toString())
                            .onChange(async (value) => {
                                this.modalSettings.desiredHeight = parseInt(value, 10) || 0;
                                if(!(["PNGQUANT", "AVIF"].includes(this.modalSettings.outputFormat))){
                                    await this.generatePreview();
                                }
                            });
                        text.inputEl.setAttr('spellcheck', 'false');
                    });
            }

            if (["LongestEdge", "ShortestEdge"].includes(this.modalSettings.resizeMode)) {
                new Setting(this.resizeSettingsContainer)
                    .setName(t(this.modalSettings.resizeMode === "LongestEdge" ? 'processSingleModal.desiredLongestEdge' : 'processSingleModal.desiredShortestEdge'))
                    .addText(text => {
                        text.setValue(this.modalSettings.desiredLongestEdge.toString())
                            .onChange(async (value) => {
                                this.modalSettings.desiredLongestEdge = parseInt(value, 10) || 0;
                                if(!(["PNGQUANT", "AVIF"].includes(this.modalSettings.outputFormat))){
                                    await this.generatePreview();
                                }
                            });
                        text.inputEl.setAttr('spellcheck', 'false');
                    });
            }

            new Setting(this.resizeSettingsContainer)
                .setName(t('processSingleModal.enlargeReduce'))
                .addDropdown(dropdown => {
                    const enlargeReduceOptions: Record<EnlargeReduce, string> = {
                        "Auto": t('processSingleModal.enlargeReduceAuto'),
                        "Reduce": t('processSingleModal.enlargeReduceOnlyReduce'),
                        "Enlarge": t('processSingleModal.enlargeReduceOnlyEnlarge'),
                    };
                    Object.entries(enlargeReduceOptions).forEach(([key, value]) => {
                        dropdown.addOption(key, value);
                    });
                    dropdown.setValue(this.modalSettings.enlargeOrReduce)
                        .onChange(async (value: EnlargeReduce) => {
                            this.modalSettings.enlargeOrReduce = value;
                            if(!(["PNGQUANT", "AVIF"].includes(this.modalSettings.outputFormat))){
                                await this.generatePreview();
                            }
                        });
                });
        }
    }

    /** "Revert to original if larger" for this window, apart from the one of the drop/paste presets. */
    private renderRevertSettings() {
        renderRevertToOriginalSettings(this.revertSettingsContainer, this.modalSettings, (values) => {
            Object.assign(this.modalSettings, values);
        });
    }

    private renderActionButtons() {
        this.buttonContainer.empty();
        new Setting(this.buttonContainer)
            .addButton(button => {
                button.setButtonText(t('processSingleModal.process'))
                    .setCta()
                    .onClick(() => this.processImage());
            })
            .addButton(button => {
                button.setButtonText(t('processSingleModal.cancel'))
                    .onClick(() => this.close());
            });
    }



    private async generatePreview() {
        //  Skip preview for PNGQUANT and AVIF
        if (this.modalSettings.outputFormat === "PNGQUANT" || this.modalSettings.outputFormat === "AVIF") {
            this.previewContainer.empty();
            this.previewContainer.createEl("p", { text: t('processSingleModal.previewNotAvailable') });
            return;
        }

        this.previewContainer.empty();
        const loadingEl = this.previewContainer.createEl("p", { text: t('processSingleModal.generatingPreview') });

        try {
            const fileBuffer = await this.app.vault.readBinary(this.imageFile);
            const imageBlob = new Blob([fileBuffer], { type: this.imageFile.extension ? `image/${this.imageFile.extension}` : 'application/octet-stream' });

            // No need to get conversionPreset here; preview uses modalSettings

            const processedImageBuffer = await this.plugin.imageProcessor.processImage(
                imageBlob,
                this.modalSettings.outputFormat,
                this.modalSettings.quality / 100,
                this.modalSettings.colorDepth,
                this.modalSettings.resizeMode,
                this.modalSettings.desiredWidth,
                this.modalSettings.desiredHeight,
                this.modalSettings.desiredLongestEdge,
                this.modalSettings.enlargeOrReduce,
                this.modalSettings.allowLargerFiles,
                undefined, // No special preset for preview
                this.plugin.settings
            );

            const blob = new Blob([processedImageBuffer], { type: `image/${this.modalSettings.outputFormat.toLowerCase()}` });
            this.previewImageUrl = URL.createObjectURL(blob);

            this.previewContainer.createEl("img", {
                attr: {
                    src: this.previewImageUrl,
                },
                cls: "preview-image",
            });

            loadingEl.remove();

        } catch (error) {
            loadingEl.setText(t('processSingleModal.previewFailed', { message: this.getErrorMessage(error) }));
            console.error("Preview generation failed:", error);
        }
    }
    private async processImage() {
        //No Changes needed
        try {
            const fileBuffer = await this.app.vault.readBinary(this.imageFile);
            const imageFile = new File([fileBuffer], this.imageFile.name, { type: this.imageFile.extension ? `image/${this.imageFile.extension}` : 'application/octet-stream' });

            const destinationPath: string = this.imageFile.parent?.path || "";
            // The name changes only with the format: a .jpeg image saved as JPEG keeps its name.
            // pngquant writes PNG, so it gives .png.
            const newFilename = processedImageName(this.imageFile.name, this.imageFile.extension, this.modalSettings.outputFormat);

            const fullPath: string = this.plugin.folderAndFilenameManagement.combinePath(destinationPath, newFilename);

            // Skip if the conversion is not needed
            if (this.modalSettings.outputFormat === "NONE" && this.modalSettings.resizeMode === "None") {
                new Notice(t('processSingleModal.noProcessingNeeded', { name: this.imageFile.name }), 1000);
                this.close();
                return;
            }

            const originalSize = this.imageFile.stat.size;

            // AVIF ignores quality. "None" resizes without compressing.
            let quality = this.modalSettings.quality / 100;
            if (this.modalSettings.outputFormat === "AVIF") {
                quality = 100;
            } else if (this.modalSettings.outputFormat === "NONE") {
                quality = 1;
            }

            // Every format, NONE and ORIGINAL included, goes through processImage so
            // that the EXIF metadata of the source is kept.
            // Pass pngquant settings if applicable
            const processedImageBuffer = await this.plugin.imageProcessor.processImage(
                imageFile,
                this.modalSettings.outputFormat,
                quality,
                this.modalSettings.colorDepth,
                this.modalSettings.resizeMode,
                this.modalSettings.desiredWidth,
                this.modalSettings.desiredHeight,
                this.modalSettings.desiredLongestEdge,
                this.modalSettings.enlargeOrReduce,
                this.modalSettings.allowLargerFiles,
                this.modalSettings.outputFormat === "PNGQUANT" ? { // Pass a dummy preset with pngquant settings
                    name: "temp",
                    outputFormat: "PNGQUANT",
                    quality: 100,
                    colorDepth: 1,
                    resizeMode: "None",
                    desiredWidth: 0,
                    desiredHeight: 0,
                    desiredLongestEdge: 0,
                    enlargeOrReduce: "Auto",
                    allowLargerFiles: false,
                    skipConversionPatterns: "",
                    pngquantExecutablePath: this.modalSettings.pngquantExecutablePath,
                    pngquantQuality: this.modalSettings.pngquantQuality,
                } : this.modalSettings.outputFormat === "AVIF" ? {
                    name: "temp", // Dummy name
                    outputFormat: "AVIF",
                    quality: 100,
                    colorDepth: 1,
                    resizeMode: "None",
                    desiredWidth: 0,
                    desiredHeight: 0,
                    desiredLongestEdge: 0,
                    enlargeOrReduce: "Auto",
                    allowLargerFiles: false,
                    skipConversionPatterns: "",
                    ffmpegExecutablePath: this.modalSettings.ffmpegExecutablePath,
                    ffmpegCrf: this.modalSettings.ffmpegCrf,
                    ffmpegPreset: this.modalSettings.ffmpegPreset,
                    detectedEncoder: this.modalSettings.detectedEncoder,
                } : undefined,
                this.plugin.settings
            );


            // --- File Creation/Replacement ---
            // The file stays as it is when the image was not converted, or when the
            // conversion saves less than the minimum savings this window asks for.
            const revertPolicy = getRevertPolicy(this.modalSettings);
            const keepReason = reasonToKeepOriginal(originalSize, processedImageBuffer, this.modalSettings.outputFormat, revertPolicy);

            if (keepReason === "notConverted") {
                // As for an error: the dialog stays open, so another format can be tried.
                new Notice(t('processSingleModal.couldNotConvert', { name: this.imageFile.name, format: this.modalSettings.outputFormat }));
                return;
            }

            let keptOriginal = false;
            if (keepReason === "smallSaving") {
                this.plugin.showSizeComparisonNotification(originalSize, processedImageBuffer.byteLength);
                new Notice(t('processSingleModal.usingOriginalSmallSaving', { name: this.imageFile.name, size: revertPolicy.minSavingsKB }), 1000);
                // The file keeps its name and its content, so the link in the note stays as it is.
                keptOriginal = true;
            } else if (processedImageBuffer) {
                this.plugin.showSizeComparisonNotification(originalSize, processedImageBuffer.byteLength);

                // Check if the file needs renaming *before* modifying it
                if (this.imageFile.path !== fullPath) {
                    // File needs to be renamed. Use renameFile for atomic operation.
                    await this.app.fileManager.renameFile(this.imageFile, fullPath);
                    // Get a reference to the *renamed* file.
                    const renamedFile = this.app.vault.getAbstractFileByPath(fullPath);
                    if (renamedFile instanceof TFile) {
                        // Now modify the *renamed* file.
                        await this.app.vault.modifyBinary(renamedFile, processedImageBuffer);
                    } else {
                        new Notice(t('processSingleModal.renamedFileNotFound', { path: fullPath }));
                        return; // Exit if rename failed
                    }
                } else {
                    // No rename needed, just modify the existing file in place.
                    await this.app.vault.modifyBinary(this.imageFile, processedImageBuffer); // Modify in place
                }

            } // If there is no `processedImageBuffer` then only rename happened, so do nothing.


            // --- Update Link in Active Note ---
            const activeView = this.app.workspace.getActiveViewOfType(MarkdownView);
            if (activeView && !keptOriginal) {
                const { editor } = activeView;
                const fileContent = editor.getValue();

                const escapedOriginalName = this.imageFile.name.replace(/[[\]]/g, '\\$&');
                const linkRegex = new RegExp(`!\\[\\[${escapedOriginalName}(?:\\|[^\\]]+)?\\]\\[\\]|!\\[.*?\\]\\((${escapedOriginalName})(?:\\?[^)]*)?\\)`, 'g');

                // Use the new filename for the link
                const newLinkText = `![[${newFilename}]]`;

                const newContent = fileContent.replace(linkRegex, newLinkText);
                if (newContent !== fileContent) {
                    editor.setValue(newContent);
                    new Notice(t('processSingleModal.linkUpdated', { name: String(activeView.file?.name) }), 1000);
                }
            }

            try {
                this.refreshActiveNote();
            } catch (error) {
                // Non-critical: image was processed successfully, but view refresh failed
                console.error("Error refreshing active note after image processing:", error);
                new Notice(t('processSingleModal.refreshFailed'));
            }
            new Notice(t('processSingleModal.imageProcessed', { name: this.imageFile.name }), 1000);
            this.close();

        } catch (error) {
            console.error("Error processing image:", error);
            new Notice(
                t('processSingleModal.failedToProcess', { name: this.imageFile.name, format: this.modalSettings.outputFormat, message: this.getErrorMessage(error) }),
                2000
            );
        }
    }

    refreshActiveNote(): void {
        refreshImageInView(this.app, this.imageFile);
    }
    onClose() {
		// No Changes
        this.saveModalSettings();
        if (this.previewImageUrl) {
            URL.revokeObjectURL(this.previewImageUrl);
            this.previewImageUrl = null;
        }
        this.contentEl.empty();
    }
}