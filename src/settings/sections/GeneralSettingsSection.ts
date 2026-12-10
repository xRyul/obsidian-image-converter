import { SettingDefinitionGroup } from "obsidian";
import { SettingKey, SettingsSection } from "../settingsSection";

/** The settings for every image the plugin processes, however it got there: its metadata. */
export class GeneralSettingsSection implements SettingsSection {
    getDefinition(): SettingDefinitionGroup<SettingKey> {
        return {
            type: "group",
            items: [
                {
                    name: "Image metadata",
                    desc: "EXIF metadata such as camera, capture date and GPS location. It applies to every image the plugin converts, compresses or resizes, and to a pasted or dropped image that it saves as the original because conversion saved too little. Files that the plugin leaves unchanged keep their metadata: images in the vault that 'Revert to original if larger' keeps, and images that a skip pattern or 'Never process these filenames' excludes.",
                    control: {
                        type: "dropdown",
                        key: "metadataMode",
                        options: {
                            "keep-all": "Keep all",
                            "strip-location": "Keep all except location",
                            "strip-all": "Remove all",
                        },
                    },
                },
            ],
        };
    }
}
