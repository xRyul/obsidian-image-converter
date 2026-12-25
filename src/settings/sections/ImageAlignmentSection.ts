import { Notice, SettingDefinitionGroup } from "obsidian";
import ImageConverterPlugin from "../../main";
import { SettingChangeHandlers, SettingKey, SettingsSection, showReloadNotice } from "../settingsSection";

const MINUTE_MS = 60 * 1000;

/** The "Image alignment" settings. */
export class ImageAlignmentSection implements SettingsSection {
    readonly onChange: SettingChangeHandlers = {
        isImageAlignmentEnabled: (enabled) => showReloadNotice("Image alignment", enabled),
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
            heading: "Image alignment",
            items: [
                {
                    name: "Enable image alignment",
                    control: { type: "toggle", key: "isImageAlignmentEnabled" },
                },
                {
                    name: "Default alignment for new images",
                    desc: "Automatically apply this alignment when inserting new images. Set to 'none' to disable.",
                    visible: isEnabled,
                    control: {
                        type: "dropdown",
                        key: "imageAlignmentDefaultAlignment",
                        options: {
                            none: "None",
                            left: "Left",
                            center: "Center",
                            right: "Right",
                        },
                    },
                },
                {
                    name: "Wrap text around new images",
                    desc: "Automatically wrap text around new images when default alignment is applied. Use the \"Wrap/Unwrap all images in the note\" command to toggle wrap on existing images.",
                    visible: isEnabled,
                    control: { type: "toggle", key: "imageAlignmentDefaultWrap" },
                },
                {
                    name: "Apply wrap setting to existing images",
                    desc: "Set text wrapping on all already-aligned images in your vault to match the toggle above. Individual images can still be toggled afterwards.",
                    visible: isEnabled,
                    render: (setting) => {
                        setting.addButton((button) => button
                            .setButtonText("Apply to all existing images")
                            .onClick(async () => {
                                const manager = this.plugin.ImageAlignmentManager;
                                if (!manager) {
                                    new Notice("Image alignment is not ready");
                                    return;
                                }
                                const wrap = this.plugin.settings.imageAlignmentDefaultWrap;
                                const { noteCount, imageCount } = await manager.applyWrapToAllImages(wrap);
                                if (imageCount === 0) {
                                    new Notice(`All aligned images already have wrap ${wrap ? "enabled" : "disabled"}`);
                                } else {
                                    new Notice(`${wrap ? "Wrapped" : "Unwrapped"} ${imageCount} image${imageCount === 1 ? "" : "s"} across ${noteCount} note${noteCount === 1 ? "" : "s"}`);
                                }
                            }));
                    },
                },
                {
                    name: "Image alignment cache location",
                    desc: "Choose where to store the cache file for image alignments. Note: App reload required. If you use Obsidian Sync, it is strongly recommended to use the SAME location on all your devices to ensure consistent behavior. Default: Obsidian's config folder (syncable).",
                    visible: isEnabled,
                    control: {
                        type: "dropdown",
                        key: "imageAlignmentCacheLocation",
                        options: {
                            config: "Within config folder (syncable)",
                            plugin: "Within plugin folder (not syncable)",
                        },
                    },
                },
                {
                    name: "Image alignment cache cleanup interval",
                    desc: "Interval (in minutes) to clean up redundant entries from image alignment cache. Default: 1 hour (0 to disable)",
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
