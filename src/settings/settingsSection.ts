import { Notice, SettingDefinitionItem } from "obsidian";
import { ImageConverterSettings } from "./types";

/** A top-level settings key, as a declarative control's `key` names it. */
export type SettingKey = Extract<keyof ImageConverterSettings, string>;

/** Work to do once a control has stored a new value, before the settings are saved. */
export type SettingChangeHandlers = {
    [K in SettingKey]?: (value: ImageConverterSettings[K]) => void | Promise<void>;
};

/** One part of the settings tab: what it shows, and what its controls change besides their own value. */
export interface SettingsSection {
    getDefinition(): SettingDefinitionItem<SettingKey>;
    readonly onChange?: SettingChangeHandlers;
}

/** The notice for a feature that only turns on or off after Obsidian reloads. */
export function showReloadNotice(feature: string, enabled: boolean): void {
    new Notice(`${feature} ${enabled ? "enabled" : "disabled"}. Reload Obsidian to see changes.`, 5000);
}
