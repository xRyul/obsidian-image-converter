import type { LinkFormatPreset } from "../settings/LinkFormatSettings";
import type { NonDestructiveResizePreset } from "../settings/NonDestructiveResizeSettings";
import { getChangedCategories, getGlobalPresetChoice, getSelectedGlobalPreset } from "../settings/presets/globalPresets";
import { getSelectedPresetName } from "../settings/presets/presetCategories";
import type { ActivePresetSetting, ConversionPreset, FilenamePreset, FolderPreset, ImageConverterSettings, PresetReference } from "../settings/types";
import { getExistingPreset } from "./presetChoices";

/** The presets a dropped or pasted image is saved with, and its caption. */
export interface ChosenPresets {
    selectedConversionPreset: ConversionPreset;
    selectedFilenamePreset: FilenamePreset;
    selectedFolderPreset: FolderPreset;
    selectedLinkFormatPreset: LinkFormatPreset;
    selectedResizePreset: NonDestructiveResizePreset;
    /** The caption typed in the window, or "" for none. */
    caption: string;
}

/** Where a new image is saved and how it is linked: preset names and templates as typed. */
export interface NewImageOptions {
    filenamePreset: string;
    filename: string;
    folderPreset: string;
    folder: string;
    linkPreset: string;
    sizePreset: string;
}

export type NewImageRow = keyof NewImageOptions;

const byName = <T extends { name: string }>(presets: T[], name: string | undefined): T =>
    presets.find((preset) => preset.name === name) ?? presets[0];

/**
 * Use the selected global preset only while all five selections match it. Otherwise, use the
 * selected conversion preset and keep the other current selections, as a paste without the window does.
 */
export function getNewImagePreset(settings: ImageConverterSettings): PresetReference {
    const selected = getSelectedGlobalPreset(settings);
    return getExistingPreset(settings, selected && getChangedCategories(settings, selected).length === 0
        ? `preset:${selected.name}`
        : `conversion:${settings.selectedConversionPreset}`);
}

/** The options of a new image, compared with those of the picked preset. */
export class NewImageState {
    options!: NewImageOptions;
    private baseline!: NewImageOptions;

    constructor(private readonly settings: ImageConverterSettings, preset: PresetReference) {
        this.usePreset(preset);
    }

    /** A conversion preset leaves the folder, filename, link and size as selected in the settings. */
    usePreset(preset: PresetReference): void {
        const { settings } = this;
        const globalPreset = preset.startsWith("preset:")
            ? settings.globalPresets.find(({ name }) => `preset:${name}` === preset)
            : undefined;
        const pick = (category: ActivePresetSetting) =>
            globalPreset ? getGlobalPresetChoice(globalPreset, category) : getSelectedPresetName(settings, category);

        const filename = byName(settings.filenamePresets, pick("selectedFilenamePreset"));
        const folder = byName(settings.folderPresets, pick("selectedFolderPreset"));
        this.baseline = {
            filenamePreset: filename.name,
            filename: filename.customTemplate ?? "",
            folderPreset: folder.name,
            folder: folder.customTemplate ?? "",
            linkPreset: byName(settings.linkFormatSettings.linkFormatPresets, pick("selectedLinkFormatPreset")).name,
            sizePreset: byName(settings.nonDestructiveResizeSettings.resizePresets, pick("selectedResizePreset")).name,
        };
        this.resetAll();
    }

    resetAll(): void {
        this.options = { ...this.baseline };
    }

    private getFilenameTemplate(): string {
        return byName(this.settings.filenamePresets, this.options.filenamePreset).customTemplate ?? "";
    }

    private getFolderTemplate(): string {
        return byName(this.settings.folderPresets, this.options.folderPreset).customTemplate ?? "";
    }

    /** Sets a row. Picking a filename or folder preset brings its template. */
    set(row: NewImageRow, value: string): void {
        this.options[row] = value;
        if (row === "filenamePreset") this.options.filename = this.getFilenameTemplate();
        else if (row === "folderPreset") this.options.folder = this.getFolderTemplate();
    }

    reset(row: NewImageRow): void {
        if (row === "filename") this.options.filename = this.getFilenameTemplate();
        else if (row === "folder") this.options.folder = this.getFolderTemplate();
        else this.set(row, this.baseline[row]);
    }

    /**
     * The rows that differ from the preset. Typed text is compared with the template of its own preset.
     */
    readonly getChanged = (): NewImageRow[] => {
        const { options, baseline } = this;
        return (Object.keys(options) as NewImageRow[]).filter((row) => {
            if (row === "filename") return options.filename !== this.getFilenameTemplate();
            if (row === "folder") return options.folder !== this.getFolderTemplate();
            return options[row] !== baseline[row];
        });
    };

    /** Restores the filename and folder typed for the previous image. */
    useKeptText(): void {
        const { customFilenameOverride, customFolderOverride } = this.settings.modalSessionState ?? {};
        if (customFilenameOverride !== undefined) this.options.filename = customFilenameOverride;
        // Ignore empty folder overrides saved by older versions.
        if (customFolderOverride) this.options.folder = customFolderOverride;
    }

    /** Keeps changed filename and folder text for the next image. */
    keepText(): void {
        const changed = this.getChanged();
        const kept: NonNullable<ImageConverterSettings["modalSessionState"]> = {};
        if (changed.includes("filename")) kept.customFilenameOverride = this.options.filename;
        if (changed.includes("folder")) kept.customFolderOverride = this.options.folder;
        this.settings.modalSessionState = kept;
    }

    /** The picked presets, with the typed filename and folder overrides. */
    getPresets(): Omit<ChosenPresets, "selectedConversionPreset" | "caption"> {
        const { settings, options } = this;
        const folderPreset = byName(settings.folderPresets, options.folderPreset);
        return {
            selectedFilenamePreset: { ...byName(settings.filenamePresets, options.filenamePreset), customTemplate: options.filename },
            selectedFolderPreset: {
                ...folderPreset,
                customTemplate: options.folder,
                type: options.folder.trim() ? "CUSTOM" : folderPreset.type,
            },
            selectedLinkFormatPreset: byName(settings.linkFormatSettings.linkFormatPresets, options.linkPreset),
            selectedResizePreset: byName(settings.nonDestructiveResizeSettings.resizePresets, options.sizePreset),
        };
    }
}
