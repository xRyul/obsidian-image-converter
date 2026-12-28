import { LinkFormatPreset } from "./LinkFormatSettings";
import { NonDestructiveResizePreset } from "./NonDestructiveResizeSettings";
import { FolderPreset, FilenamePreset, ConversionPreset } from "./types";

/** The preset each category's form is adding or editing, if any. */
export interface PresetUIState {
    folder: PresetCategoryUIState<FolderPreset>;
    filename: PresetCategoryUIState<FilenamePreset>;
    conversion: PresetCategoryUIState<ConversionPreset>;
    linkformat: PresetCategoryUIState<LinkFormatPreset>;
    resize: PresetCategoryUIState<NonDestructiveResizePreset>;
}

export interface PresetCategoryUIState<T> {
    /** The stored preset being edited. Save copies the draft into this object. */
    editingPreset: T | null;
    /** The editable copy of editingPreset, retained across redraws. */
    draft?: T | null;
    newPreset: T | null;
}
