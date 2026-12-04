import { Notice, Setting } from "obsidian";
import ImageConverterPlugin from "../../main";
import { MetadataMode } from "../../metadata/types";
import { addInfoIcon } from "../../utils/settingInfo";
import { ModalBehavior } from "../types";

/** The settings below the sections: context menu, cursor, skipped files, notifications, metadata and the processing window. */
export class GeneralSettingsSection {
    constructor(private readonly plugin: ImageConverterPlugin) {}

    renderGeneralSettings(containerEl: HTMLElement): void {
        new Setting(containerEl)
            .setName("Right-click menu")
            .then((setting) => addInfoIcon(setting, "Enable to show a right-click context menu."))
            .addToggle((toggle) =>
                toggle
                    .setValue(this.plugin.settings.enableContextMenu)
                    .onChange(async (value) => {
                        this.plugin.settings.enableContextMenu = value;
                        await this.plugin.saveSettings();
                        if (!value) {
                            new Notice("Context menu disabled. Reload Obsidian to see changes.", 5000);
                        } else {
                            new Notice("Context menu enabled. Reload Obsidian to see changes.", 5000);
                        }
                    })
            );

        new Setting(containerEl)
            .setName("Cursor position after drop/paste")
            .then((setting) => addInfoIcon(setting, "Where to place the cursor after dropping or pasting the image"))
            .addDropdown((dropdown) => {
                dropdown
                    .addOption("front", "At the front of the link")
                    .addOption("back", "At the back of the link")
                    .setValue(this.plugin.settings.dropPasteCursorLocation)
                    .onChange(async (value: "front" | "back") => {
                        this.plugin.settings.dropPasteCursorLocation = value;
                        await this.plugin.saveSettings();
                    });
            });


        new Setting(containerEl)
            .setName("Never process these filenames")
            .then((setting) => addInfoIcon(setting, "A comma-separated list of file names or patterns that the plugin should never process. Supports glob (*) and regex (enclosed in `/` or `r/` or `regex:`). E.g., `old.png, /^_/, r/temp-.*\\.jpg$/` . Or simply skip all cat images e.g.: /cat/ or all gif images *.gif"))
            .addTextArea((text) => {
                text.setValue(this.plugin.settings.neverProcessFilenames)
                    .onChange(async (value) => {
                        this.plugin.settings.neverProcessFilenames = value;
                        await this.plugin.saveSettings();
                    });
                text.inputEl.setAttr('spellcheck', 'false');
            });

        new Setting(containerEl)
            .setName('Show notification for image size changes')
            .then((setting) => addInfoIcon(setting, 'Display a notification showing how much space was saved after processing an image.'))
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.showSpaceSavedNotification)
                .onChange(async (value) => {
                    this.plugin.settings.showSpaceSavedNotification = value;
                    await this.plugin.saveSettings();
                })
            );

        new Setting(containerEl)
            .setName("Image metadata")
            .then((setting) => addInfoIcon(setting, "EXIF metadata such as camera, capture date and GPS location. It applies to every image the plugin converts, compresses or resizes, and to a pasted or dropped image that it saves as the original because conversion saved too little. Files that the plugin leaves unchanged keep their metadata: images in the vault that 'Revert to original if larger' keeps, and images that a skip pattern or 'Never process these filenames' excludes."))
            .addDropdown((dropdown) => {
                dropdown
                    .addOption("keep-all", "Keep all")
                    .addOption("strip-location", "Keep all except location")
                    .addOption("strip-all", "Remove all")
                    .setValue(this.plugin.settings.metadataMode)
                    .onChange(async (value: MetadataMode) => {
                        this.plugin.settings.metadataMode = value;
                        await this.plugin.saveSettings();
                    });
            });


        new Setting(containerEl)
            .setName("Show window")
            .setDesc("Choose whether to show processing options on each image drop/paste")
            .addDropdown((dropdown) => {
                dropdown
                    .addOption("always", "Always show")
                    .addOption("never", "Never show")
                    .addOption("ask", "Ask each time")
                    .setValue(this.plugin.settings.modalBehavior)
                    .onChange(async (value: ModalBehavior) => {
                        this.plugin.settings.modalBehavior = value;
                        await this.plugin.saveSettings();
                    });
            });
    }
}
