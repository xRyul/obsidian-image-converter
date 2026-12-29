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
    /** The templates the picked filename and folder presets had when they were picked. */
    private templates!: Pick<NewImageOptions, "filename" | "folder">;

    constructor(private readonly settings: ImageConverterSettings, private preset: PresetReference) {
        this.usePreset(preset);
    }

    /** A conversion preset leaves the folder, filename, link and size as selected in the settings. */
    usePreset(preset: PresetReference): void {
        const { settings } = this;
        this.preset = preset;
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
        const { filename, folder } = this.baseline;
        this.options = { ...this.baseline };
        this.templates = { filename, folder };
    }

    /** Uses the presets as they are now, keeping the rows changed for this image. A deleted preset is no longer kept. */
    updatePreset(preset = this.preset): void {
        const { options } = this;
        const changed = this.getChanged();
        this.usePreset(preset);
        // Picking a preset brings its template, so the typed text goes last.
        for (const row of changed) {
            if (this.getRowPresets(row)?.some(({ name }) => name === options[row])) this.set(row, options[row]);
        }
        for (const row of ["filename", "folder"] as const) {
            if (changed.includes(row)) this.set(row, options[row]);
        }
    }

    /** The presets a row picks from, or undefined for a row of text. */
    getRowPresets(row: NewImageRow): { name: string }[] | undefined {
        const { settings } = this;
        switch (row) {
            case "filenamePreset": return settings.filenamePresets;
            case "folderPreset": return settings.folderPresets;
            case "linkPreset": return settings.linkFormatSettings.linkFormatPresets;
            case "sizePreset": return settings.nonDestructiveResizeSettings.resizePresets;
            default: return undefined;
        }
    }

    /** Sets a row. Picking a filename or folder preset brings its template. */
    set(row: NewImageRow, value: string): void {
        this.options[row] = value;
        const { settings, options, templates } = this;
        if (row === "filenamePreset") options.filename = templates.filename = byName(settings.filenamePresets, value).customTemplate ?? "";
        else if (row === "folderPreset") options.folder = templates.folder = byName(settings.folderPresets, value).customTemplate ?? "";
    }

    reset(row: NewImageRow): void {
        if (row === "filename" || row === "folder") this.options[row] = this.templates[row];
        else this.set(row, this.baseline[row]);
    }

    /**
     * The rows that differ from the preset. Typed text is compared with the template of its own preset.
     */
    readonly getChanged = (): NewImageRow[] => {
        const { options, baseline, templates } = this;
        return (Object.keys(options) as NewImageRow[]).filter((row) => {
            if (row === "filename" || row === "folder") return options[row] !== templates[row];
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
