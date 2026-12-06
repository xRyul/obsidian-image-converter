import { Notice, SettingDefinitionGroup } from "obsidian";
import { t } from "../../i18n";
import ImageConverterPlugin from "../../main";
import { SettingChangeHandlers, SettingKey, SettingsSection, showReloadNotice } from "../settingsSection";

/** The "Drag & scroll resize" settings. */
export class ImageDragResizeSection implements SettingsSection {
    readonly onChange: SettingChangeHandlers = {
        isImageResizeEnbaled: (enabled) => showReloadNotice(t("settingsSection.dragResize.reloadFeatureName"), enabled),
        disableObsidianImageSelectionOnClick: (disabled) => {
            new Notice(
                t(
                    disabled
                        ? "settingsSection.dragResize.imageSelectionDisabled"
                        : "settingsSection.dragResize.imageSelectionEnabled"
                ),
                5000
            );
        },
    };

    constructor(private readonly plugin: ImageConverterPlugin) {}

    getDefinition(): SettingDefinitionGroup<SettingKey> {
        const isEnabled = () => this.plugin.settings.isImageResizeEnbaled;
        return {
            type: "group",
            heading: t("settingsSection.dragResize.heading"),
            items: [
                {
                    name: t("settingsSection.dragResize.enableAllName"),
                    control: { type: "toggle", key: "isImageResizeEnbaled" },
                },
                {
                    name: t("settingsSection.dragResize.dragResizeName"),
                    desc: t("settingsSection.dragResize.dragResizeDesc"),
                    visible: isEnabled,
                    control: { type: "toggle", key: "isDragResizeEnabled" },
                },
                {
                    name: t("settingsSection.dragResize.lockAspectRatioName"),
                    desc: t("settingsSection.dragResize.lockAspectRatioDesc"),
                    visible: () => isEnabled() && this.plugin.settings.isDragResizeEnabled,
                    control: { type: "toggle", key: "isDragAspectRatioLocked" },
                },
                {
                    name: t("settingsSection.dragResize.scrollResizeName"),
                    desc: t("settingsSection.dragResize.scrollResizeDesc"),
                    visible: isEnabled,
                    control: { type: "toggle", key: "isScrollResizeEnabled" },
                },
                {
                    name: t("settingsSection.dragResize.modifierName"),
                    desc: t("settingsSection.dragResize.modifierDesc"),
                    visible: () => isEnabled() && this.plugin.settings.isScrollResizeEnabled,
                    control: {
                        type: "dropdown",
                        key: "scrollwheelModifier",
                        options: {
                            None: t("settingsSection.dragResize.modifierNone"),
                            Shift: t("settingsSection.dragResize.modifierShift"),
                            Control: t("settingsSection.dragResize.modifierControl"),
                            Alt: t("settingsSection.dragResize.modifierAlt"),
                            Meta: t("settingsSection.dragResize.modifierMeta"),
                        },
                    },
                },
                {
                    name: t("settingsSection.dragResize.sensitivityName"),
                    desc: t("settingsSection.dragResize.sensitivityDesc"),
                    visible: () => isEnabled() && this.plugin.settings.isScrollResizeEnabled,
                    control: { type: "slider", key: "resizeSensitivity", min: 0.01, max: 1, step: 0.01 },
                },
                {
                    name: t("settingsSection.dragResize.disableSelectionName"),
                    desc: t("settingsSection.dragResize.disableSelectionDesc"),
                    visible: isEnabled,
                    control: { type: "toggle", key: "disableObsidianImageSelectionOnClick" },
                },
                {
                    name: t("settingsSection.dragResize.cursorName"),
                    desc: t("settingsSection.dragResize.cursorDesc"),
                    visible: isEnabled,
                    control: {
                        type: "dropdown",
                        key: "resizeCursorLocation",
                        options: {
                            front: t("settingsSection.dragResize.cursorFront"),
                            back: t("settingsSection.dragResize.cursorBack"),
                            below: t("settingsSection.dragResize.cursorBelow"),
                            none: t("settingsSection.dragResize.cursorNone"),
                        },
                    },
                },
                {
                    name: t("settingsSection.dragResize.readingModeName"),
                    desc: t("settingsSection.dragResize.readingModeDesc"),
                    visible: isEnabled,
                    control: { type: "toggle", key: "isResizeInReadingModeEnabled" },
                },
            ],
        };
    }
}
