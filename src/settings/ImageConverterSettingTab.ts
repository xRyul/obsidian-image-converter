import { App, PluginSettingTab, SettingDefinitionItem } from "obsidian";
import ImageConverterPlugin from "../main";
import { SettingsPreviewContext } from "./SettingsPreviewContext";
import { AvailableVariablesModal } from "./modals/AvailableVariablesModal";
import { PresetUIState } from "./presetUIState";
import { ConversionPresetForm } from "./presets/ConversionPresetForm";
import { FilenamePresetForm } from "./presets/FilenamePresetForm";
import { FolderPresetForm } from "./presets/FolderPresetForm";
import { LinkFormatPresetForm } from "./presets/LinkFormatPresetForm";
import { PresetSummaries } from "./presets/PresetSummaries";
import { ResizePresetForm } from "./presets/ResizePresetForm";
import { ContextMenuSection } from "./sections/ContextMenuSection";
import { DropPasteSection } from "./sections/DropPasteSection";
import { GeneralSettingsSection } from "./sections/GeneralSettingsSection";
import { ImageAlignmentSection } from "./sections/ImageAlignmentSection";
import { ImageCaptionSection } from "./sections/ImageCaptionSection";
import { ImageDragResizeSection } from "./sections/ImageDragResizeSection";
import { SettingKey, SettingsSection } from "./settingsSection";
import { refreshImageWindows } from "../window/ImageWindow";

type ChangeHandler = (value: unknown) => void | Promise<void>;

/**
 * The plugin's settings tab, built from Obsidian's declarative setting definitions so its settings
 * show up in Obsidian's settings search. The preset cards and forms sit under a segmented control
 * in the Drop/paste group.
 */
export class ImageConverterSettingTab extends PluginSettingTab {
    readonly presetUIState: PresetUIState = {
        folder: { editingPreset: null, newPreset: null },
        filename: { editingPreset: null, newPreset: null },
        conversion: { editingPreset: null, newPreset: null },
        linkformat: { editingPreset: null, newPreset: null },
        resize: { editingPreset: null, newPreset: null },
    };

    private readonly sections: readonly SettingsSection[];
    /** Each section's change handlers, by setting key. */
    private readonly changeHandlers: ReadonlyMap<string, ChangeHandler>;

    constructor(app: App, private plugin: ImageConverterPlugin) {
        super(app, plugin);
        const previewContext = new SettingsPreviewContext(app);
        this.sections = [
            new GeneralSettingsSection(),
            new DropPasteSection(app, plugin, {
                presetUIState: this.presetUIState,
                presetSummaries: new PresetSummaries(plugin, previewContext),
                folderPresetForm: new FolderPresetForm(plugin, this.presetUIState, previewContext),
                filenamePresetForm: new FilenamePresetForm(plugin, previewContext),
                conversionPresetForm: new ConversionPresetForm(app, plugin),
                linkFormatPresetForm: new LinkFormatPresetForm(),
                resizePresetForm: new ResizePresetForm(),
                showAvailableVariables: () => this.showAvailableVariables(),
            }, this),
            new ContextMenuSection(),
            new ImageAlignmentSection(plugin),
            new ImageDragResizeSection(plugin),
            new ImageCaptionSection(plugin),
        ];
        this.changeHandlers = new Map(this.sections.flatMap(
            (section) => Object.entries(section.onChange ?? {}) as [string, ChangeHandler][]
        ));
    }

    /** Obsidian calls this when the settings close or another tab opens. */
    hide(): void {
        super.hide();
        refreshImageWindows();
    }

    getSettingDefinitions(): SettingDefinitionItem<SettingKey>[] {
        return this.sections.map((section) => section.getDefinition());
    }

    getControlValue(key: string): unknown {
        return this.plugin.settings[key as SettingKey];
    }

    /** Stores the value, does what else the setting needs, then saves through the plugin. */
    async setControlValue(key: string, value: unknown): Promise<void> {
        const settingKey = key as SettingKey;
        (this.plugin.settings as unknown as Record<SettingKey, unknown>)[settingKey] = value;
        await this.changeHandlers.get(key)?.(value);
        await this.plugin.saveSettings();
    }

    showAvailableVariables() {
        new AvailableVariablesModal(this.app, this.plugin.variableProcessor).open();
    }
}
