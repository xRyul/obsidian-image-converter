import { SettingDefinitionGroup } from "obsidian";
import ImageConverterPlugin from "../../main";
import { SettingChangeHandlers, SettingKey, SettingsSection, showReloadNotice } from "../settingsSection";

/** The settings that style captions, so a change to any of them restyles the captions on screen. */
const CAPTION_STYLE_KEYS = [
    "captionAlignment",
    "captionTextTransform",
    "captionFontSize",
    "captionFontWeight",
    "captionColor",
    "captionFontStyle",
    "captionBackgroundColor",
    "captionBorder",
    "captionBorderRadius",
    "captionMarginTop",
    "captionPadding",
] as const satisfies readonly SettingKey[];

/** The "Captions" settings. */
export class ImageCaptionSection implements SettingsSection {
    readonly onChange: SettingChangeHandlers = {
        enableImageCaptions: (enabled) => showReloadNotice("Image captions", enabled),
        // Hides or shows the captions on screen as the list changes, both ways
        skipCaptionExtensions: () => this.plugin.captionManager?.refresh(),
        ...Object.fromEntries(CAPTION_STYLE_KEYS.map((key) => [key, () => this.plugin.captionManager?.applyCaptionStyles()])),
    };

    constructor(private readonly plugin: ImageConverterPlugin) {}

    getDefinition(): SettingDefinitionGroup<SettingKey> {
        const visible = () => this.plugin.settings.enableImageCaptions;
        return {
            type: "group",
            heading: "Captions",
            items: [
                {
                    name: "Enable captions",
                    control: { type: "toggle", key: "enableImageCaptions" },
                },
                {
                    name: "Text alignment within caption",
                    visible,
                    control: {
                        type: "dropdown",
                        key: "captionAlignment",
                        options: { left: "Left", center: "Center", right: "Right" },
                    },
                },
                {
                    name: "Text transform",
                    desc: "Set text transformation",
                    visible,
                    control: {
                        type: "dropdown",
                        key: "captionTextTransform",
                        options: {
                            none: "None",
                            uppercase: "UPPERCASE",
                            lowercase: "lowercase",
                            capitalize: "Capitalize",
                        },
                    },
                },
                {
                    name: "Font size",
                    desc: "Set the font size for image captions (e.g., 12px, 1.2em).",
                    visible,
                    control: { type: "text", key: "captionFontSize" },
                },
                {
                    name: "Weight",
                    desc: "Set font weight (e.g., normal, bold, 600)",
                    visible,
                    control: {
                        type: "dropdown",
                        key: "captionFontWeight",
                        options: {
                            normal: "Normal",
                            bold: "Bold",
                            300: "Light",
                            400: "Regular",
                            500: "Medium",
                            600: "Semi-bold",
                            700: "Bold",
                        },
                    },
                },
                {
                    name: "Color",
                    desc: "Choose a color for image captions e.g.: Red, grey, white, black, hsl(50, 50%, 50%), rgb(50%, 75%, 100%) ",
                    visible,
                    control: { type: "text", key: "captionColor" },
                },
                {
                    name: "Font style",
                    desc: "Set the font style (e.g., italic, normal).",
                    visible,
                    control: {
                        type: "dropdown",
                        key: "captionFontStyle",
                        options: { italic: "Italic", normal: "Normal" },
                    },
                },
                {
                    name: "Background color",
                    desc: "Choose a background color for image captions (e.g.: Transparent, #f5f5f5, rgba(255,255,255,0.8))",
                    visible,
                    control: { type: "text", key: "captionBackgroundColor" },
                },
                {
                    name: "Border",
                    desc: "Set border style (e.g., 1px solid gray)",
                    visible,
                    control: { type: "text", key: "captionBorder" },
                },
                {
                    name: "Border corner radius",
                    desc: "Set border radius for caption (e.g., make it slightly rounded: 4px)",
                    visible,
                    control: { type: "text", key: "captionBorderRadius" },
                },
                {
                    name: "Space at the top",
                    desc: "Set space between image and caption (e.g., 4px, 8px)",
                    visible,
                    control: { type: "text", key: "captionMarginTop" },
                },
                {
                    name: "Padding",
                    desc: "Set padding around caption (e.g., 4px 8px)",
                    visible,
                    control: { type: "text", key: "captionPadding" },
                },
                {
                    name: "Skip caption extensions",
                    desc: "Comma-separated list of image extensions to exclude from captions (e.g., PNG, JPG).",
                    visible,
                    control: { type: "text", key: "skipCaptionExtensions" },
                },
            ],
        };
    }
}
