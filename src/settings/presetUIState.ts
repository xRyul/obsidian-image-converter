import { LinkFormatPreset } from "./LinkFormatSettings";
import { NonDestructiveResizePreset } from "./NonDestructiveResizeSettings";
import { FolderPreset, FilenamePreset, ConversionPreset } from "./types";

// Interface for UI state management (more structured)
export interface PresetUIState {
    folder: PresetCategoryUIState<FolderPreset>;
    filename: PresetCategoryUIState<FilenamePreset>;
    conversion: PresetCategoryUIState<ConversionPreset>;
    linkformat: PresetCategoryUIState<LinkFormatPreset>
    globalPresetVisible: boolean; // Track visibility of preset categories
    resize: PresetCategoryUIState<NonDestructiveResizePreset>;
    imageAlignmentSectionCollapsed: boolean;
    imageDragResizeSectionCollapsed: boolean;
    imageCaptionSectionCollapsed: boolean; // ADDED: Track caption section collapse state
}

export interface PresetCategoryUIState<T> {
    editingPreset: T | null;
    newPreset: T | null;
}
