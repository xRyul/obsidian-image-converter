import { SettingDefinitionGroup } from "obsidian";
import { t } from "../../i18n";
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
        enableImageCaptions: (enabled) => showReloadNotice(t("settingsSection.caption.reloadFeatureName"), enabled),
        // Hides or shows the captions on screen as the list changes, both ways
        skipCaptionExtensions: () => this.plugin.captionManager?.refresh(),
        ...Object.fromEntries(CAPTION_STYLE_KEYS.map((key) => [key, () => this.plugin.captionManager?.applyCaptionStyles()])),
    };

    constructor(private readonly plugin: ImageConverterPlugin) {}

    getDefinition(): SettingDefinitionGroup<SettingKey> {
        const visible = () => this.plugin.settings.enableImageCaptions;
        return {
            type: "group",
            heading: t("settingsSection.caption.heading"),
            items: [
                {
                    name: t("settingsSection.caption.enableName"),
                    control: { type: "toggle", key: "enableImageCaptions" },
                },
                {
                    name: t("settingsSection.caption.alignmentName"),
                    visible,
                    control: {
                        type: "dropdown",
                        key: "captionAlignment",
                        options: {
                            left: t("settingsSection.caption.alignLeft"),
                            center: t("settingsSection.caption.alignCenter"),
                            right: t("settingsSection.caption.alignRight"),
                        },
                    },
                },
                {
                    name: t("settingsSection.caption.textTransformName"),
                    desc: t("settingsSection.caption.textTransformDesc"),
                    visible,
                    control: {
                        type: "dropdown",
                        key: "captionTextTransform",
                        options: {
                            none: t("settingsSection.caption.transformNone"),
                            uppercase: t("settingsSection.caption.transformUppercase"),
                            lowercase: t("settingsSection.caption.transformLowercase"),
                            capitalize: t("settingsSection.caption.transformCapitalize"),
                        },
                    },
                },
                {
                    name: t("settingsSection.caption.fontSizeName"),
                    desc: t("settingsSection.caption.fontSizeDesc"),
                    visible,
                    control: { type: "text", key: "captionFontSize" },
                },
                {
                    name: t("settingsSection.caption.weightName"),
                    desc: t("settingsSection.caption.weightDesc"),
                    visible,
                    control: {
                        type: "dropdown",
                        key: "captionFontWeight",
                        options: {
                            normal: t("settingsSection.caption.weightNormal"),
                            bold: t("settingsSection.caption.weightBold"),
                            300: t("settingsSection.caption.weightLight"),
                            400: t("settingsSection.caption.weightRegular"),
                            500: t("settingsSection.caption.weightMedium"),
                            600: t("settingsSection.caption.weightSemiBold"),
                            700: t("settingsSection.caption.weightBold700"),
                        },
                    },
                },
                {
                    name: t("settingsSection.caption.colorName"),
                    desc: t("settingsSection.caption.colorDesc"),
                    visible,
                    control: { type: "text", key: "captionColor" },
                },
                {
                    name: t("settingsSection.caption.fontStyleName"),
                    desc: t("settingsSection.caption.fontStyleDesc"),
                    visible,
                    control: {
                        type: "dropdown",
                        key: "captionFontStyle",
                        options: {
                            italic: t("settingsSection.caption.fontStyleItalic"),
                            normal: t("settingsSection.caption.fontStyleNormal"),
                        },
                    },
                },
                {
                    name: t("settingsSection.caption.backgroundColorName"),
                    desc: t("settingsSection.caption.backgroundColorDesc"),
                    visible,
                    control: { type: "text", key: "captionBackgroundColor" },
                },
                {
                    name: t("settingsSection.caption.borderName"),
                    desc: t("settingsSection.caption.borderDesc"),
                    visible,
                    control: { type: "text", key: "captionBorder" },
                },
                {
                    name: t("settingsSection.caption.borderRadiusName"),
                    desc: t("settingsSection.caption.borderRadiusDesc"),
                    visible,
                    control: { type: "text", key: "captionBorderRadius" },
                },
                {
                    name: t("settingsSection.caption.marginTopName"),
                    desc: t("settingsSection.caption.marginTopDesc"),
                    visible,
                    control: { type: "text", key: "captionMarginTop" },
                },
                {
                    name: t("settingsSection.caption.paddingName"),
                    desc: t("settingsSection.caption.paddingDesc"),
                    visible,
                    control: { type: "text", key: "captionPadding" },
                },
                {
                    name: t("settingsSection.caption.skipExtensionsName"),
                    desc: t("settingsSection.caption.skipExtensionsDesc"),
                    visible,
                    control: { type: "text", key: "skipCaptionExtensions" },
                },
            ],
        };
    }
}
