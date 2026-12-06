import { SettingDefinitionGroup } from "obsidian";
import { t } from "../../i18n";
import { SettingKey, SettingsSection } from "../settingsSection";

/** The settings for every image the plugin processes, however it got there: its metadata. */
export class GeneralSettingsSection implements SettingsSection {
    getDefinition(): SettingDefinitionGroup<SettingKey> {
        return {
            type: "group",
            items: [
                {
                    name: t("settingsSection.general.imageMetadataName"),
                    desc: t("settingsSection.general.imageMetadataDesc"),
                    control: {
                        type: "dropdown",
                        key: "metadataMode",
                        options: {
                            "keep-all": t("settingsSection.general.metadataKeepAll"),
                            "strip-location": t("settingsSection.general.metadataKeepAllExceptLocation"),
                            "strip-all": t("settingsSection.general.metadataRemoveAll"),
                        },
                    },
                },
            ],
        };
    }
}
