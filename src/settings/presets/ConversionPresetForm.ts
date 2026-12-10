import { App, Notice, Setting, ButtonComponent, TextComponent } from "obsidian";
import ImageConverterPlugin from "../../main";
import { findFfmpegExecutablePath, normalizeExecutablePath } from "../../utils/ffmpegPath";
import { addInfoIcon } from "../../utils/settingInfo";
import { OutputFormat, ResizeMode, EnlargeReduce, ConversionPreset } from "../types";

/** Form fields of a conversion preset. */
export class ConversionPresetForm {
    constructor(
        private readonly app: App,
        private readonly plugin: ImageConverterPlugin
    ) {}

    renderConversionPresetFormFields(
        formContainer: HTMLElement,
        preset: ConversionPreset
    ): void {
        const outputFormatSetting = new Setting(formContainer)
            .setName("Output format")
            .addDropdown((dropdown) => {
                dropdown
                    .addOptions({
                        WEBP: "WEBP",
                        JPEG: "JPEG",
                        PNG: "PNG",
                        ORIGINAL: "Original (Compress)",
                        NONE: "None (No Conversion/Compression)",
                        PNGQUANT: "pngquant (Compression for PNG only))",
                        AVIF: "AVIF (via ffmpeg)",
                    })
                    .setValue(preset.outputFormat)
                    .onChange((value: OutputFormat) => {
                        preset.outputFormat = value;
                        this.updateConversionPresetFormFields(
                            formContainer,
                            preset,
                            outputFormatSetting
                        );
                    });
            });

        this.updateConversionPresetFormFields(
            formContainer,
            preset,
            outputFormatSetting
        );
    }

    updateConversionPresetFormFields(
        containerEl: HTMLElement,
        preset: ConversionPreset,
        outputFormatSetting: Setting
    ): void {
        const qualitySetting = containerEl.querySelector(
            ".image-converter-quality-setting"
        );
        const colorDepthSetting = containerEl.querySelector(
            ".image-converter-color-depth-setting"
        );
        const resizeModeSetting = containerEl.querySelector(
            ".image-converter-resize-mode-setting"
        );
        const desiredWidthSetting = containerEl.querySelector(
            ".image-converter-desired-width-setting"
        );
        const desiredHeightSetting = containerEl.querySelector(
            ".image-converter-desired-height-setting"
        );
        const desiredLongestEdgeSetting = containerEl.querySelector(
            ".image-converter-desired-longest-edge-setting"
        );
        const enlargeOrReduceSetting = containerEl.querySelector(
            ".image-converter-enlarge-or-reduce-setting"
        );
        const revertToOriginalSetting = containerEl.querySelector(
            ".image-converter-revert-to-original"
        );
        const minSavingsSettingEl = containerEl.querySelector(
            ".image-converter-min-savings-setting"
        );
        const pngquantExecutablePathSetting = containerEl.querySelector(".image-converter-pngquant-executable-path");
        const pngquantQualitySetting = containerEl.querySelector(".image-converter-pngquant-quality");

        // AVIF settings
        const ffmpegExecutablePathSetting = containerEl.querySelector(".image-converter-ffmpeg-executable-path");
        const ffmpegCrfSetting = containerEl.querySelector(".image-converter-ffmpeg-crf");
        const ffmpegPresetSetting = containerEl.querySelector(".image-converter-ffmpeg-preset");
        const encoderDetectionSetting = containerEl.querySelector(".image-converter-encoder-detection");


        qualitySetting?.remove();
        colorDepthSetting?.remove();
        resizeModeSetting?.remove();
        desiredWidthSetting?.remove();
        desiredHeightSetting?.remove();
        desiredLongestEdgeSetting?.remove();
        enlargeOrReduceSetting?.remove();
        revertToOriginalSetting?.remove();
        minSavingsSettingEl?.remove();
        pngquantExecutablePathSetting?.remove();
        pngquantQualitySetting?.remove();

        //Remove AVIF settings
        ffmpegExecutablePathSetting?.remove();
        ffmpegCrfSetting?.remove();
        ffmpegPresetSetting?.remove();
        encoderDetectionSetting?.remove();

        // Insert Quality setting after Output Format
        if (["WEBP", "JPEG", "ORIGINAL"].includes(preset.outputFormat)) {
            const newSetting = new Setting(containerEl)
                .setName("Quality")
                .setClass("image-converter-quality-setting")
                .addSlider((slider) => {
                    slider
                        .setLimits(0, 100, 1)
                        .setValue(preset.quality)
                        .onChange(async (value) => {
                            preset.quality = value;
                        });
                });
            outputFormatSetting.settingEl.insertAdjacentElement(
                "afterend",
                newSetting.settingEl
            );
        }

        // Insert Color Depth setting after Quality (if applicable) or Output Format
        if (preset.outputFormat === "PNG") {
            const newSetting = new Setting(containerEl)
                .setName("Color depth")
                .setClass("image-converter-color-depth-setting")
                .addSlider((slider) => {
                    slider
                        .setLimits(0, 1, 0.1)
                        .setValue(preset.colorDepth)
                        .onChange(async (value) => {
                            preset.colorDepth = value;
                        });
                });

            const qualitySettingEl = containerEl.querySelector(
                ".image-converter-quality-setting"
            );
            if (qualitySettingEl) {
                qualitySettingEl.insertAdjacentElement(
                    "afterend",
                    newSetting.settingEl
                );
            } else {
                outputFormatSetting.settingEl.insertAdjacentElement(
                    "afterend",
                    newSetting.settingEl
                );
            }
        }

        // Insert PNGQUANT settings after Output Format
        if (preset.outputFormat === "PNGQUANT") {
            const executablePathSetting = new Setting(containerEl)
                .setName("Executable path for pngquant")
                .then((setting) => addInfoIcon(setting, "Provide full-path to the binary file. It can be inside vault or anywhere in your file system."))
                .setClass("image-converter-pngquant-executable-path") // Add class for easy selection
                .addText((text) => {
                    text.setValue(preset.pngquantExecutablePath || "")
                        .onChange((value) => {
                            preset.pngquantExecutablePath = value;
                            // Where pngquant is describes this computer, so the "Process image" window gets it too
                            this.plugin.settings.pngquantExecutablePath = value;
                            if (this.plugin.settings.singleImageModalSettings) {
                                this.plugin.settings.singleImageModalSettings.pngquantExecutablePath = value;
                            }
                            void this.plugin.saveSettings();
                        });
                    text.inputEl.setAttr('spellcheck', 'false'); // Disable spellcheck
                });
            outputFormatSetting.settingEl.insertAdjacentElement(
                "afterend",
                executablePathSetting.settingEl
            );

            const qualitySetting = new Setting(containerEl)
                .setName("Quality range for pngquant")
                .setDesc("Quality setting for pngquant (e.g., 65-80). Both min-max values must be provided.")
                .setClass("image-converter-pngquant-quality") // Add class for easy selection
                .addText((text) => {
                    text.setValue(preset.pngquantQuality || "")
                        .onChange((value) => {
                            preset.pngquantQuality = value;
                            void this.plugin.saveSettings();
                        });
                    text.inputEl.setAttr('spellcheck', 'false'); // Disable spellcheck
                });
            executablePathSetting.settingEl.insertAdjacentElement( // Insert after executable path
                "afterend",
                qualitySetting.settingEl
            );
        }

        // Insert AVIF settings after Output Format
        if (preset.outputFormat === "AVIF") {
            let textComponent: TextComponent | undefined;

            const buildEncoderDesc = (prefix: string, encoderLabel: string, suffix: string): DocumentFragment =>
                createFragment((fragment) => {
                    fragment.createSpan({ text: prefix });
                    fragment.createSpan({ text: encoderLabel, cls: "image-converter-encoder-highlight" });
                    fragment.createSpan({ text: suffix });
                });

            let encoderDetectionButton: ButtonComponent | undefined;

            const defaultEncoderDesc = "Detect and validate working AV1 encoder by running a test encode. This ensures hardware encoders are actually available on your system.";
            const defaultCrfDesc = "Constant rate factor for AVIF (0-63, lower is better quality). Range varies by encoder - click 'Detect encoder' to see the specific range.";

            const resetEncoderUi = (encoderDetectionSetting: Setting, crfSetting: Setting, presetSetting: Setting) => {
                encoderDetectionSetting.setDesc(defaultEncoderDesc);
                encoderDetectionSetting.settingEl.removeClass("image-converter-encoder-detected");
                encoderDetectionButton?.buttonEl?.removeClass("image-converter-encoder-detected");

                crfSetting.setDesc(defaultCrfDesc);
                crfSetting.settingEl.removeClass("image-converter-encoder-detected");

                presetSetting.settingEl.show();
                presetSetting.setDesc("Encoding preset (speed vs. compression).");

                const dropdown = presetSetting.controlEl.querySelector('select');
                if (dropdown) {
                    dropdown.innerHTML = '';
                    const defaultPresets = ['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium', 'slow', 'slower', 'veryslow', 'placebo'];
                    defaultPresets.forEach(presetName => {
                        dropdown.createEl('option', { value: presetName, text: presetName });
                    });
                    dropdown.value = preset.ffmpegPreset || 'medium';
                }
            };

            const executablePathSetting = new Setting(containerEl)
                .setName("FFmpeg executable path")
                .then((setting) => addInfoIcon(setting, "Provide full-path to the binary file. It can be inside vault or anywhere in your file system."))
                .setClass("image-converter-ffmpeg-executable-path")
                .addButton(button => {
                    button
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

                                const normalizedPath = normalizeExecutablePath(detectedPath);
                                const previousPath = preset.ffmpegExecutablePath || "";
                                preset.ffmpegExecutablePath = normalizedPath;
                                this.plugin.settings.ffmpegExecutablePath = normalizedPath;
                                if (this.plugin.settings.singleImageModalSettings) {
                                    this.plugin.settings.singleImageModalSettings.ffmpegExecutablePath = normalizedPath;
                                }
                                if (normalizedPath !== previousPath) {
                                    preset.detectedEncoder = undefined;
                                    this.plugin.settings.detectedEncoder = undefined;
                                    if (this.plugin.settings.singleImageModalSettings) {
                                        this.plugin.settings.singleImageModalSettings.detectedEncoder = undefined;
                                    }
                                    resetEncoderUi(encoderDetectionSetting, crfSetting, presetSetting);
                                }
                                void this.plugin.saveSettings();

                                textComponent?.setValue(normalizedPath);
                                new Notice("FFmpeg path detected and saved.", 4000);
                            } catch (error) {
                                const message = error instanceof Error ? error.message : String(error);
                                console.error("FFmpeg auto-detection failed:", message);
                                new Notice(`FFmpeg auto-detection failed: ${message}`);
                            } finally {
                                button.setDisabled(false);
                            }
                        });
                })
                .addText(text => {
                    textComponent = text;
                    text.setValue(preset.ffmpegExecutablePath || "")
                        .onChange(value => {
                            const normalizedPath = normalizeExecutablePath(value);
                            const previousPath = preset.ffmpegExecutablePath || "";
                            preset.ffmpegExecutablePath = normalizedPath;
                            this.plugin.settings.ffmpegExecutablePath = normalizedPath;
                            if (this.plugin.settings.singleImageModalSettings) {
                                this.plugin.settings.singleImageModalSettings.ffmpegExecutablePath = normalizedPath;
                            }
                            if (normalizedPath !== previousPath) {
                                preset.detectedEncoder = undefined;
                                this.plugin.settings.detectedEncoder = undefined;
                                if (this.plugin.settings.singleImageModalSettings) {
                                    this.plugin.settings.singleImageModalSettings.detectedEncoder = undefined;
                                }
                                resetEncoderUi(encoderDetectionSetting, crfSetting, presetSetting);
                            }
                            if (normalizedPath !== value) {
                                text.setValue(normalizedPath);
                            }
                            void this.plugin.saveSettings();
                        });
                    text.inputEl.setAttr('spellcheck', 'false');
                });
            outputFormatSetting.settingEl.insertAdjacentElement("afterend", executablePathSetting.settingEl);

            // Add encoder detection button
            const encoderDetectionSetting = new Setting(containerEl)
                .setName("Encoder detection")
                .setDesc(defaultEncoderDesc)
                .setClass("image-converter-encoder-detection")
                .addButton(button => {
                    encoderDetectionButton = button;
                    button
                        .setButtonText("Detect encoder")
                        .setCta()
                        .onClick(async () => {
                            if (!preset.ffmpegExecutablePath) {
                                new Notice("Please specify FFmpeg executable path first");
                                return;
                            }
                            
                            button.setButtonText("Validating...");
                            button.setDisabled(true);
                            
                            try {
                                // Import ImageProcessor to use detection method
                                // eslint-disable-next-line @typescript-eslint/naming-convention -- Import matches class name
                                const { ImageProcessor, ENCODER_CONFIGS } = await import('../../ImageProcessor');
                                type AvifEncoder = keyof typeof ENCODER_CONFIGS;
                                const processor = new ImageProcessor(this.plugin.supportedImageFormats);
                                
                                const encoder = await processor.detectAvifEncoder(preset.ffmpegExecutablePath, preset.detectedEncoder);
                                
                                if (encoder) {
                                    const encoderInfo = ENCODER_CONFIGS[encoder];
                                    const platformHint = encoderInfo ? ` (${encoderInfo.platformHint})` : '';
                                    new Notice(`✓ Working encoder: ${encoder}${platformHint}`, 5000);
                                    
                                    // Save detected encoder to preset (persists in data.json)
                                    preset.detectedEncoder = encoder;
                                    // The encoder goes with its FFmpeg: the plugin and the "Process image" window get it when they use the same one
                                    const { settings } = this.plugin;
                                    if (settings.ffmpegExecutablePath === preset.ffmpegExecutablePath) {
                                        settings.detectedEncoder = encoder;
                                    }
                                    if (settings.singleImageModalSettings?.ffmpegExecutablePath === preset.ffmpegExecutablePath) {
                                        settings.singleImageModalSettings.detectedEncoder = encoder;
                                    }
                                    void this.plugin.saveSettings();
                                    
                                    encoderDetectionDesc(`${encoder}${platformHint}`, encoderInfo?.crfMin, encoderInfo?.crfMax);
                                    encoderDetectionSetting.settingEl.addClass("image-converter-encoder-detected");
                                    encoderDetectionButton?.buttonEl?.addClass("image-converter-encoder-detected");
                                    
                                    // Update CRF description with the detected encoder's range
                                    crfDesc(encoder, encoderInfo?.crfMin, encoderInfo?.crfMax);
                                    crfSetting.settingEl.addClass("image-converter-encoder-detected");
                                    
                                    // Show/hide preset setting based on encoder support
                                    if (encoderInfo?.supportsPreset && encoderInfo.presetNames) {
                                        presetSetting.settingEl.show();
                                        presetSetting.setDesc(`Encoding preset for ${encoder} (speed vs. compression).`);
                                        
                                        // Update dropdown options with encoder-specific presets
                                        const dropdown = presetSetting.controlEl.querySelector('select');
                                        if (dropdown) {
                                            // Clear existing options
                                            dropdown.innerHTML = '';
                                            
                                            // Add encoder-specific presets
                                            encoderInfo.presetNames.forEach(presetName => {
                                                dropdown.createEl('option', { value: presetName, text: presetName });
                                            });
                                            
                                            // Set current value or default to middle option
                                            const currentPreset = preset.ffmpegPreset || encoderInfo.presetNames[Math.floor(encoderInfo.presetNames.length / 2)];
                                            dropdown.value = encoderInfo.presetNames.includes(currentPreset) ? currentPreset : encoderInfo.presetNames[Math.floor(encoderInfo.presetNames.length / 2)];
                                            preset.ffmpegPreset = dropdown.value;
                                            void this.plugin.saveSettings();
                                        }
                                    } else {
                                        presetSetting.settingEl.hide();
                                    }
                                } else {
                                    const cachedEncoder = preset.detectedEncoder as AvifEncoder | undefined;
                                    const cachedInfo = cachedEncoder ? ENCODER_CONFIGS[cachedEncoder] : undefined;
                                    if (cachedInfo) {
                                        if (!cachedEncoder) {
                                            return;
                                        }
                                        const platformHint = cachedInfo ? ` (${cachedInfo.platformHint})` : '';
                                        new Notice(`Encoder detection failed. Using cached encoder: ${cachedEncoder}${platformHint}`, 5000);
                                        encoderDetectionDesc(`${cachedEncoder}${platformHint}`, cachedInfo.crfMin, cachedInfo.crfMax);
                                        encoderDetectionSetting.settingEl.addClass("image-converter-encoder-detected");
                                        encoderDetectionButton?.buttonEl?.addClass("image-converter-encoder-detected");
                                        crfDesc(cachedEncoder, cachedInfo.crfMin, cachedInfo.crfMax);
                                        crfSetting.settingEl.addClass("image-converter-encoder-detected");

                                        if (cachedInfo.supportsPreset && cachedInfo.presetNames) {
                                            presetSetting.settingEl.show();
                                            presetSetting.setDesc(`Encoding preset for ${cachedEncoder} (speed vs. compression).`);

                                            const dropdown = presetSetting.controlEl.querySelector('select');
                                            if (dropdown) {
                                                dropdown.innerHTML = '';
                                                cachedInfo.presetNames.forEach(presetName => {
                                                    dropdown.createEl('option', { value: presetName, text: presetName });
                                                });

                                                const currentPreset = preset.ffmpegPreset || cachedInfo.presetNames[Math.floor(cachedInfo.presetNames.length / 2)];
                                                dropdown.value = cachedInfo.presetNames.includes(currentPreset) ? currentPreset : cachedInfo.presetNames[Math.floor(cachedInfo.presetNames.length / 2)];
                                                preset.ffmpegPreset = dropdown.value;
                                                void this.plugin.saveSettings();
                                            }
                                        } else {
                                            presetSetting.settingEl.hide();
                                        }
                                        return;
                                    }

                                    new Notice("No working AV1 encoder found. Install FFmpeg with AV1 support.", 5000);
                                    encoderDetectionSetting.setDesc("No working encoder found. Install FFmpeg with libaom-av1, libsvtav1, or ensure hardware drivers are installed.");
                                    resetEncoderUi(encoderDetectionSetting, crfSetting, presetSetting);
                                }
                            } catch (error) {
                                console.error("Encoder detection error:", error);
                                new Notice(`Error detecting encoder: ${error instanceof Error ? error.message : String(error)}`);
                            } finally {
                                button.setButtonText("Detect encoder");
                                button.setDisabled(false);
                            }
                        });
                });
            executablePathSetting.settingEl.insertAdjacentElement("afterend", encoderDetectionSetting.settingEl);

            const crfSetting = new Setting(containerEl)
                .setName("FFmpeg CRF")
                .setDesc(defaultCrfDesc)
                .setClass("image-converter-ffmpeg-crf")
                .addText((text) => { // Keep as TextComponent for numeric input
                    text.setValue(preset.ffmpegCrf?.toString() || "")
                        .onChange(value => {
                            const parsedValue = parseInt(value, 10);
                            preset.ffmpegCrf = isNaN(parsedValue) ? undefined : parsedValue;
                            void this.plugin.saveSettings();
                        });
                    text.inputEl.setAttr('spellcheck', 'false');
                });
            const encoderDetectionDesc = (encoderLabel: string, crfMin?: number, crfMax?: number) => {
                encoderDetectionSetting.setDesc(
                    buildEncoderDesc(
                        "Working encoder: ",
                        encoderLabel,
                        `. CRF range: ${crfMin ?? "?"}-${crfMax ?? "?"}`
                    )
                );
            };

            const crfDesc = (encoderLabel: string, crfMin?: number, crfMax?: number) => {
                crfSetting.setDesc(
                    buildEncoderDesc(
                        "Constant rate factor for ",
                        encoderLabel,
                        ` (${crfMin ?? "?"}-${crfMax ?? "?"}, lower is better quality).`
                    )
                );
            };
            encoderDetectionSetting.settingEl.insertAdjacentElement("afterend", crfSetting.settingEl);


            const presetSetting = new Setting(containerEl)
                .setName("FFmpeg preset")
                .setDesc("Encoding preset (speed vs. compression).")
                .setClass("image-converter-ffmpeg-preset")
                // Change this to a dropdown:
                .addDropdown(dropdown => {
                    dropdown
                        .addOptions({
                            ultrafast: "ultrafast",
                            superfast: "superfast",
                            veryfast: "veryfast",
                            faster: "faster",
                            fast: "fast",
                            medium: "medium",
                            slow: "slow",
                            slower: "slower",
                            veryslow: "veryslow",
                            placebo: "placebo",
                        })
                        .setValue(preset.ffmpegPreset || "medium") // default
                        .onChange(value => {
                            preset.ffmpegPreset = value;
                            void this.plugin.saveSettings();
                        });
                });
            crfSetting.settingEl.insertAdjacentElement("afterend", presetSetting.settingEl);

            // Rehydrate encoder UI from cached preset value (if present)
            void (async () => {
                if (!preset.detectedEncoder) {
                    return;
                }

                try {
                    const { ENCODER_CONFIGS } = await import('../../ImageProcessor');
                    type AvifEncoder = keyof typeof ENCODER_CONFIGS;
                    const encoder = preset.detectedEncoder as AvifEncoder;
                    const encoderInfo = ENCODER_CONFIGS[encoder];
                    if (!encoderInfo) {
                        return;
                    }

                    const platformHint = encoderInfo ? ` (${encoderInfo.platformHint})` : '';
                    encoderDetectionDesc(`${encoder}${platformHint}`, encoderInfo.crfMin, encoderInfo.crfMax);
                    encoderDetectionSetting.settingEl.addClass("image-converter-encoder-detected");
                    encoderDetectionButton?.buttonEl?.addClass("image-converter-encoder-detected");
                    crfDesc(encoder, encoderInfo.crfMin, encoderInfo.crfMax);
                    crfSetting.settingEl.addClass("image-converter-encoder-detected");

                    if (encoderInfo.supportsPreset && encoderInfo.presetNames) {
                        presetSetting.settingEl.show();
                        presetSetting.setDesc(`Encoding preset for ${encoder} (speed vs. compression).`);

                        const dropdown = presetSetting.controlEl.querySelector('select');
                        if (dropdown) {
                            dropdown.innerHTML = '';
                            encoderInfo.presetNames.forEach(presetName => {
                                dropdown.createEl('option', { value: presetName, text: presetName });
                            });

                            const currentPreset = preset.ffmpegPreset || encoderInfo.presetNames[Math.floor(encoderInfo.presetNames.length / 2)];
                            dropdown.value = encoderInfo.presetNames.includes(currentPreset) ? currentPreset : encoderInfo.presetNames[Math.floor(encoderInfo.presetNames.length / 2)];
                            preset.ffmpegPreset = dropdown.value;
                            void this.plugin.saveSettings();
                        }
                    } else {
                        presetSetting.settingEl.hide();
                    }
                } catch (error) {
                    console.error("Encoder rehydration error:", error);
                }
            })();
        }

        // Find the last setting added so far
        let lastAddedSetting: HTMLElement | null =
            containerEl.querySelector(
                ".image-converter-color-depth-setting"
            ) || containerEl.querySelector(".image-converter-quality-setting");
        if (!lastAddedSetting) {
            lastAddedSetting = outputFormatSetting.settingEl;
        }

        // Insert Resize Mode setting after the last added setting
        const resizeSetting = new Setting(containerEl)
            .setName("Resize mode")
            .setClass("image-converter-resize-mode-setting")
            .addDropdown((dropdown) => {
                dropdown
                    .addOptions({
                        None: "None",
                        Fit: "Fit",
                        Fill: "Fill",
                        LongestEdge: "Longest Edge",
                        ShortestEdge: "Shortest Edge",
                        Width: "Width",
                        Height: "Height",
                    })
                    .setValue(preset.resizeMode)
                    .onChange((value: ResizeMode) => {
                        preset.resizeMode = value;
                        this.updateConversionPresetFormFields(
                            containerEl,
                            preset,
                            outputFormatSetting
                        );
                    });
            });
        if (lastAddedSetting) {
            lastAddedSetting.insertAdjacentElement(
                "afterend",
                resizeSetting.settingEl
            );
        }

        // Update lastAddedSetting to be the Resize Mode setting
        lastAddedSetting = resizeSetting.settingEl;

        if (["Fit", "Fill", "Width"].includes(preset.resizeMode)) {
            const newSetting = new Setting(containerEl)
                .setName("Desired width")
                .setClass("image-converter-desired-width-setting")
                .addText((text) => {
                    text.setValue(preset.desiredWidth.toString()).onChange(
                        (value) => {
                            preset.desiredWidth = parseInt(value, 10);
                        }
                    );
                    text.inputEl.setAttr('spellcheck', 'false'); // Disable spellcheck
                });
            lastAddedSetting.insertAdjacentElement(
                "afterend",
                newSetting.settingEl
            );
            lastAddedSetting = newSetting.settingEl;
        }

        if (["Fit", "Fill", "Height"].includes(preset.resizeMode)) {
            const newSetting = new Setting(containerEl)
                .setName("Desired height")
                .setClass("image-converter-desired-height-setting")
                .addText((text) => {
                    text.setValue(preset.desiredHeight.toString()).onChange(
                        (value) => {
                            preset.desiredHeight = parseInt(value, 10);
                        }
                    );
                    text.inputEl.setAttr('spellcheck', 'false'); // Disable spellcheck
                });
            lastAddedSetting.insertAdjacentElement(
                "afterend",
                newSetting.settingEl
            );
            lastAddedSetting = newSetting.settingEl;
        }

        if (["LongestEdge", "ShortestEdge"].includes(preset.resizeMode)) {
            // Remove existing longest/shortest edge setting
            const existingEdgeSetting = containerEl.querySelector(
                ".image-converter-desired-longest-edge-setting, .image-converter-desired-shortest-edge-setting"
            );
            existingEdgeSetting?.remove();

            const newSetting = new Setting(containerEl)
                .setName(preset.resizeMode === "LongestEdge" ? "Desired longest edge" : "Desired shortest edge") // Dynamically set the name
                .setClass(preset.resizeMode === "LongestEdge" ? "image-converter-desired-longest-edge-setting" : "image-converter-desired-shortest-edge-setting") // Dynamically set the class
                .addText((text) => {
                    text.setValue(
                        preset.desiredLongestEdge.toString() // Still use desiredLongestEdge to store the value for both cases
                    ).onChange((value) => {
                        preset.desiredLongestEdge = parseInt(value, 10); // Still use desiredLongestEdge to store the value for both cases
                    });
                    text.inputEl.setAttr('spellcheck', 'false');
                });
            lastAddedSetting.insertAdjacentElement(
                "afterend",
                newSetting.settingEl
            );
            lastAddedSetting = newSetting.settingEl;
        }

        if (preset.resizeMode !== "None") {
            const newSetting = new Setting(containerEl)
                .setName("Scale mode")
                .setClass("image-converter-enlarge-or-reduce-setting")
                .addDropdown((dropdown) => {
                    dropdown
                        .addOptions({
                            Auto: "Auto",
                            Reduce: "Only Reduce",
                            Enlarge: "Only Enlarge",
                        })
                        .setValue(preset.enlargeOrReduce)
                        .onChange((value: EnlargeReduce) => {
                            preset.enlargeOrReduce = value;
                        });
                });
            lastAddedSetting.insertAdjacentElement(
                "afterend",
                newSetting.settingEl
            );
            lastAddedSetting = newSetting.settingEl;
        }

        const newSetting = new Setting(containerEl)
            .setName("Revert to original if larger")
            .setClass("image-converter-revert-to-original")
            .setDesc("If the processed image filesize is larger than the original, use the original image instead. Sometimes compression can increase file size, especially with certain formats or settings, but if you would prefer to always get smaller file sizes, enable this option. It applies to dropped and pasted images.")
            .addToggle((toggle) =>
                toggle
                    .setValue(preset.revertToOriginalIfLarger ?? this.plugin.settings.revertToOriginalIfLarger)
                    .onChange(async (value) => {
                        preset.revertToOriginalIfLarger = value;
                        await this.plugin.saveSettings();
                        updateMinSavingsVisibility();
                    })
            );
        lastAddedSetting.insertAdjacentElement(
            "afterend",
            newSetting.settingEl
        );
        lastAddedSetting = newSetting.settingEl;

        const minSavingsSetting = new Setting(containerEl)
            .setName("Minimum compression savings (KB)")
            .setClass("image-converter-min-savings-setting")
            .setDesc("This option allows you to further specify, how much the file size must be reduced before compressing the image. Sometimes an image's size might shrink by only 3 KB, but the visible degradation in quality is significant. This option helps catch those cases and avoids compressing such images. Default is 30kb, which means if after compressing the image file size would reduce only by 30kb or less, then the original image bytes will be used instead. Set to 0 to always allow compression when the output is smaller.")
            .addText((text) =>
                text
                    .setPlaceholder("30")
                    .setValue(String(preset.minimumCompressionSavingsInKB ?? this.plugin.settings.minimumCompressionSavingsInKB))
                    .onChange(async (value) => {
                        const numValue = Number(value);
                        if (!isNaN(numValue) && numValue >= 0) {
                            preset.minimumCompressionSavingsInKB = numValue;
                            await this.plugin.saveSettings();
                        }
                    })
            );
        lastAddedSetting.insertAdjacentElement(
            "afterend",
            minSavingsSetting.settingEl
        );
        lastAddedSetting = minSavingsSetting.settingEl;

        const updateMinSavingsVisibility = () => {
            if (preset.revertToOriginalIfLarger ?? this.plugin.settings.revertToOriginalIfLarger) {
                minSavingsSetting.settingEl.show();
            } else {
                minSavingsSetting.settingEl.hide();
            }
        };

        updateMinSavingsVisibility();
    }
}
