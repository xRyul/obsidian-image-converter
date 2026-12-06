import { SettingDefinitionGroup } from "obsidian";
import { t } from "../../i18n";
import { SettingChangeHandlers, SettingKey, SettingsSection, showReloadNotice } from "../settingsSection";

/** The "Right-click menu" settings. */
export class ContextMenuSection implements SettingsSection {
    readonly onChange: SettingChangeHandlers = {
        enableContextMenu: (enabled) => showReloadNotice(t("settingsSection.contextMenu.reloadFeatureName"), enabled),
    };

    getDefinition(): SettingDefinitionGroup<SettingKey> {
        return {
            type: "group",
            heading: t("settingsSection.contextMenu.heading"),
            items: [
                {
                    name: t("settingsSection.contextMenu.enableName"),
                    desc: t("settingsSection.contextMenu.enableDesc"),
                    aliases: ["context menu"],
                    control: { type: "toggle", key: "enableContextMenu" },
                },
            ],
        };
    }
}
