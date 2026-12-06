import { SettingDefinitionGroup } from "obsidian";
import { t } from "../../i18n";
import ImageConverterPlugin from "../../main";
import { SettingChangeHandlers, SettingKey, SettingsSection, showReloadNotice } from "../settingsSection";

const MINUTE_MS = 60 * 1000;

/** The "Image alignment" settings. */
export class ImageAlignmentSection implements SettingsSection {
    readonly onChange: SettingChangeHandlers = {
        isImageAlignmentEnabled: (enabled) => showReloadNotice(t("settingsSection.alignment.reloadFeatureName"), enabled),
        imageAlignmentCacheLocation: () => {
            this.plugin.ImageAlignmentManager?.updateCacheFilePath();
            void this.plugin.ImageAlignmentManager?.loadCache();
        },
    };

    constructor(private readonly plugin: ImageConverterPlugin) {}

    getDefinition(): SettingDefinitionGroup<SettingKey> {
        const isEnabled = () => this.plugin.settings.isImageAlignmentEnabled;
        return {
            type: "group",
            heading: t("settingsSection.alignment.heading"),
            items: [
                {
                    name: t("settingsSection.alignment.enableName"),
                    control: { type: "toggle", key: "isImageAlignmentEnabled" },
                },
                {
                    name: t("settingsSection.alignment.defaultName"),
                    desc: t("settingsSection.alignment.defaultDesc"),
                    visible: isEnabled,
                    control: {
                        type: "dropdown",
                        key: "imageAlignmentDefaultAlignment",
                        options: {
                            none: t("settingsSection.alignment.defaultNone"),
                            left: t("settingsSection.alignment.defaultLeft"),
                            center: t("settingsSection.alignment.defaultCenter"),
                            right: t("settingsSection.alignment.defaultRight"),
                        },
                    },
                },
                {
                    name: t("settingsSection.alignment.cacheLocationName"),
                    desc: t("settingsSection.alignment.cacheLocationDesc"),
                    visible: isEnabled,
                    control: {
                        type: "dropdown",
                        key: "imageAlignmentCacheLocation",
                        options: {
                            config: t("settingsSection.alignment.cacheLocationConfig"),
                            plugin: t("settingsSection.alignment.cacheLocationPlugin"),
                        },
                    },
                },
                {
                    name: t("settingsSection.alignment.cleanupName"),
                    desc: t("settingsSection.alignment.cleanupDesc"),
                    visible: isEnabled,
                    // Stored in milliseconds but chosen in minutes, so not a plain slider control
                    render: (setting) => {
                        setting.addSlider((slider) => slider
                            .setLimits(0, 120, 5)
                            .setValue(this.plugin.settings.imageAlignmentCacheCleanupInterval / MINUTE_MS)
                            .onChange(async (minutes) => {
                                this.plugin.settings.imageAlignmentCacheCleanupInterval = minutes * MINUTE_MS;
                                await this.plugin.saveSettings();
                                this.plugin.ImageAlignmentManager?.scheduleCacheCleanup();
                            }));
                    },
                },
            ],
        };
    }
}
