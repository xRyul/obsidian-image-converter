import { SettingDefinitionGroup } from "obsidian";
import { SettingChangeHandlers, SettingKey, SettingsSection, showReloadNotice } from "../settingsSection";

/** The "Right-click menu" settings. */
export class ContextMenuSection implements SettingsSection {
    readonly onChange: SettingChangeHandlers = {
        enableContextMenu: (enabled) => showReloadNotice("Context menu", enabled),
    };

    getDefinition(): SettingDefinitionGroup<SettingKey> {
        return {
            type: "group",
            heading: "Right-click menu",
            items: [
                {
                    name: "Enable right-click menu",
                    desc: "Right-click an image to convert, crop, annotate, copy or delete it, or open it elsewhere.",
                    aliases: ["context menu"],
                    control: { type: "toggle", key: "enableContextMenu" },
                },
            ],
        };
    }
}
