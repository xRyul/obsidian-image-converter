import { Notice, Setting, setIcon } from "obsidian";
import ImageConverterPlugin from "../../main";
import { PresetUIState } from "../presetUIState";

/** The collapsible "Image captions" settings. */
export class ImageCaptionSection {
    constructor(
        private readonly plugin: ImageConverterPlugin,
        private readonly presetUIState: PresetUIState,
        private readonly refresh: () => void
    ) {}

    renderImageCaptionSettingsSection(containerEl: HTMLElement): void {
        // --- Image Caption Settings Section ---
        const imageCaptionSection = containerEl.createDiv("image-converter-settings-section");
        imageCaptionSection.addClass("image-caption-settings-section");

        // Conditionally add 'image-caption-enabled' class
        if (this.plugin.settings.enableImageCaptions) {
            imageCaptionSection.addClass("image-caption-enabled");
        } else {
            imageCaptionSection.removeClass("image-caption-enabled");
        }

        // --- Clickable Header with Toggle ---
        const toggleCaptionVisibilityEl = imageCaptionSection.createDiv("settings-section-header");

        // Chevron Icon (for collapsing/expanding)
        const captionChevronIcon = toggleCaptionVisibilityEl.createEl("i");
        setIcon(captionChevronIcon, "chevron-down");
        captionChevronIcon.addClass("settings-section-chevron-icon");

        // Section Title
        toggleCaptionVisibilityEl.createSpan({ text: "Captions", cls: "settings-section-title" });
        // // Clarification Text
        // toggleCaptionVisibilityEl.createEl("span", {
        //     text: "For changes to take effect, please reload the app",
        //     cls: "settings-section-clarification-text"
        // });

        // Toggle Switch (integrated into header)
        const imageCaptionToggle = new Setting(toggleCaptionVisibilityEl)
            .addToggle((toggle) =>
                toggle
                    .setValue(this.plugin.settings.enableImageCaptions)
                    .onChange(async (value) => {
                        this.plugin.settings.enableImageCaptions = value;
                        await this.plugin.saveSettings();
                        if (!value) {
                            new Notice("Image captions disabled. Reload Obsidian to see changes.", 5000);
                        } else {
                            new Notice("Image captions enabled. Reload Obsidian to see changes.", 5000);
                        }
                        this.refresh();
                    })
            );
        imageCaptionToggle.settingEl.addClass("settings-section-toggle-button");

        // --- APPLY COLLAPSED STATE FROM UI STATE ---
        if (this.presetUIState.imageCaptionSectionCollapsed) {
            imageCaptionSection.addClass("settings-section-collapsed");
            setIcon(captionChevronIcon, "chevron-right");
        }

        toggleCaptionVisibilityEl.onClickEvent((event: MouseEvent) => {
            event.stopPropagation();
            // TOGGLE UI STATE AND CLASS INDEPENDENTLY
            this.presetUIState.imageCaptionSectionCollapsed = !this.presetUIState.imageCaptionSectionCollapsed;
            imageCaptionSection.toggleClass("settings-section-collapsed", this.presetUIState.imageCaptionSectionCollapsed);

            if (this.presetUIState.imageCaptionSectionCollapsed) {
                setIcon(captionChevronIcon, "chevron-right");
            } else {
                setIcon(captionChevronIcon, "chevron-down");
            }
        });

        // --- Image Captions Settings (Moved from display() function) ---
        if (this.plugin.settings.enableImageCaptions) {
            new Setting(imageCaptionSection)
                .setName("Text alignment within caption")
                .addDropdown(dropdown =>
                    dropdown.addOptions({
                        "left": "Left",
                        "center": "Center",
                        "right": "Right"
                    })
                        .setValue(this.plugin.settings.captionAlignment)
                        .onChange(async (value) => {
                            this.plugin.settings.captionAlignment = value;
                            await this.plugin.saveSettings();
                            this.plugin.captionManager?.applyCaptionStyles();
                        })
                );

            new Setting(imageCaptionSection)
                .setName("Text transform")
                .setDesc("Set text transformation")
                .addDropdown(dropdown =>
                    dropdown.addOptions({
                        "none": "None",
                        "uppercase": "UPPERCASE",
                        "lowercase": "lowercase",
                        "capitalize": "Capitalize"
                    })
                        .setValue(this.plugin.settings.captionTextTransform)
                        .onChange(async (value) => {
                            this.plugin.settings.captionTextTransform = value;
                            await this.plugin.saveSettings();
                            this.plugin.captionManager?.applyCaptionStyles();
                        })
                );

            new Setting(imageCaptionSection) // Font Size Setting is now FIRST setting in the section
                .setName("Font size")
                .setDesc("Set the font size for image captions (e.g., 12px, 1.2em).")
                .addText(text =>
                    text.setValue(this.plugin.settings.captionFontSize)
                        .onChange(async (value) => {
                            this.plugin.settings.captionFontSize = value;
                            await this.plugin.saveSettings();
                            this.plugin.captionManager?.applyCaptionStyles();
                        })
                );

            new Setting(imageCaptionSection)
                .setName("Weight")
                .setDesc("Set font weight (e.g., normal, bold, 600)")
                .addDropdown(dropdown =>
                    dropdown.addOptions({
                        "normal": "Normal",
                        "bold": "Bold",
                        ["300"]: "Light",
                        ["400"]: "Regular",
                        ["500"]: "Medium",
                        ["600"]: "Semi-bold",
                        ["700"]: "Bold"
                    })
                        .setValue(this.plugin.settings.captionFontWeight)
                        .onChange(async (value) => {
                            this.plugin.settings.captionFontWeight = value;
                            await this.plugin.saveSettings();
                            this.plugin.captionManager?.applyCaptionStyles();
                        })
                );

            new Setting(imageCaptionSection)
                .setName("Color")
                .setDesc("Choose a color for image captions e.g.: Red, grey, white, black, hsl(50, 50%, 50%), rgb(50%, 75%, 100%) ")
                .addText(text =>
                    text.setValue(this.plugin.settings.captionColor)
                        .onChange(async (value) => {
                            this.plugin.settings.captionColor = value;
                            await this.plugin.saveSettings();
                            this.plugin.captionManager?.applyCaptionStyles();
                        })
                );

            new Setting(imageCaptionSection)
                .setName("Font style")
                .setDesc("Set the font style (e.g., italic, normal).")
                .addDropdown(dropdown =>
                    dropdown.addOptions({
                        "italic": "Italic", "normal": "Normal"
                    })
                        .setValue(this.plugin.settings.captionFontStyle)
                        .onChange(async (value) => {
                            this.plugin.settings.captionFontStyle = value;
                            await this.plugin.saveSettings();
                            this.plugin.captionManager?.applyCaptionStyles();
                        })
                );

            new Setting(imageCaptionSection)
                .setName("Background color")
                .setDesc("Choose a background color for image captions (e.g.: Transparent, #f5f5f5, rgba(255,255,255,0.8))")
                .addText(text =>
                    text.setValue(this.plugin.settings.captionBackgroundColor)
                        .onChange(async (value) => {
                            this.plugin.settings.captionBackgroundColor = value;
                            await this.plugin.saveSettings();
                            this.plugin.captionManager?.applyCaptionStyles();
                        })
                );

            // In renderImageCaptionSettingsSection
            new Setting(imageCaptionSection)
                .setName("Border")
                .setDesc("Set border style (e.g., 1px solid gray)")
                .addText(text =>
                    text.setValue(this.plugin.settings.captionBorder)
                        .onChange(async (value) => {
                            this.plugin.settings.captionBorder = value;
                            await this.plugin.saveSettings();
                            this.plugin.captionManager?.applyCaptionStyles();
                        })
                );
            new Setting(imageCaptionSection)
                .setName("Border corner radius")
                .setDesc("Set border radius for caption (e.g., make it slightly rounded: 4px)")
                .addText(text =>
                    text.setValue(this.plugin.settings.captionBorderRadius)
                        .onChange(async (value) => {
                            this.plugin.settings.captionBorderRadius = value;
                            await this.plugin.saveSettings();
                            this.plugin.captionManager?.applyCaptionStyles();
                        })
                );

            new Setting(imageCaptionSection)
                .setName("Space at the top")
                .setDesc("Set space between image and caption (e.g., 4px, 8px)")
                .addText(text =>
                    text.setValue(this.plugin.settings.captionMarginTop)
                        .onChange(async (value) => {
                            this.plugin.settings.captionMarginTop = value;
                            await this.plugin.saveSettings();
                            this.plugin.captionManager?.applyCaptionStyles();
                        })
                );

            new Setting(imageCaptionSection)
                .setName("Padding")
                .setDesc("Set padding around caption (e.g., 4px 8px)")
                .addText(text =>
                    text.setValue(this.plugin.settings.captionPadding)
                        .onChange(async (value) => {
                            this.plugin.settings.captionPadding = value;
                            await this.plugin.saveSettings();
                            this.plugin.captionManager?.applyCaptionStyles();
                        })
                );

            // Skip Caption Extensions
            new Setting(imageCaptionSection)
                .setName("Skip caption extensions")
                .setDesc("Comma-separated list of image extensions to exclude from captions (e.g., PNG, JPG).")
                .addText((text) => {
                    text.setValue(this.plugin.settings.skipCaptionExtensions)
                        .onChange(async (value) => {
                            this.plugin.settings.skipCaptionExtensions = value;
                            await this.plugin.saveSettings();
                        });
                    text.inputEl.setAttr('spellcheck', 'false');
                });
        }
    }
}
