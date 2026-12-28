import { ToolPreset } from "../ImageAnnotation";
import { SingleImageModalSettings } from "../ProcessSingleImageModal";
import { MetadataMode } from "../metadata/types";
import { LinkSize } from "../utils/linkSize";
import { LinkFormatSettings } from "./LinkFormatSettings";
import { NonDestructiveResizeSettings } from "./NonDestructiveResizeSettings";

export type ModalBehavior = "always" | "never" | "ask";

export type FolderPresetType =
    | "DEFAULT"
    | "ROOT"
    | "CURRENT"
    | "SUBFOLDER"
    | "CUSTOM";
export type FilenamePresetType =
    | "DEFAULT"
    | "ORIGINAL"
    | "NOTENAME_TIMESTAMP"
    | "CUSTOM";
export type OutputFormat = "WEBP" | "JPEG" | "PNG" | "ORIGINAL" | "NONE" | "PNGQUANT" | "AVIF";
export type ResizeMode =
    | "None"
    | "Fit"
    | "Fill"
    | "LongestEdge"
    | "ShortestEdge"
    | "Width"
    | "Height";
export type EnlargeReduce = "Auto" | "Reduce" | "Enlarge";

export type ActivePresetSetting =
    | "selectedFolderPreset"
    | "selectedFilenamePreset"
    | "selectedConversionPreset"
    | "selectedLinkFormatPreset"
    | "selectedResizePreset";

// Using interfaces is generally preferred for object shapes
export interface FolderPreset {
    type: FolderPresetType;
    customTemplate?: string; // Only used for CUSTOM type
    name: string;
}

export interface FilenamePreset {
    // type: FilenamePresetType;
    customTemplate?: string; // Only used for CUSTOM type
    name: string;
    skipRenamePatterns: string;
    conflictResolution: "reuse" | "increment";
}

/** Conversion settings that can be shared by presets and other windows. */
export interface ConversionOptions {
    outputFormat: OutputFormat;
    quality: number;
    colorDepth: number;
    resizeMode: ResizeMode;
    desiredWidth: number;
    desiredHeight: number;
    desiredLongestEdge: number;
    enlargeOrReduce: EnlargeReduce;
    allowLargerFiles: boolean;
    revertToOriginalIfLarger?: boolean;
    minimumCompressionSavingsInKB?: number;
    pngquantExecutablePath?: string;
    pngquantQuality?: string;
    ffmpegExecutablePath?: string;
    ffmpegCrf?: number;
    ffmpegPreset?: string;
    detectedEncoder?: string;  // Cached detected encoder for AVIF
}

/** A named conversion preset. */
export interface ConversionPreset extends ConversionOptions {
    name: string;
    skipConversionPatterns: string;
}

export interface GlobalPreset {
    name: string;
    folderPreset: string; // Name of the selected FolderPreset
    filenamePreset: string; // Name of the selected FilenamePreset
    conversionPreset: string; // Name of the selected ConversionPreset
    linkFormatPreset: string; // Name of the selected LinkFormatPreset
    resizePreset: string;
}

// Interface for settings
export interface ImageConverterSettings {
    folderPresets: FolderPreset[];
    selectedFolderPreset: string;
    filenamePresets: FilenamePreset[];
    selectedFilenamePreset: string;
    conversionPresets: ConversionPreset[];
    selectedConversionPreset: string;
    globalPresets: GlobalPreset[];
    selectedGlobalPreset: string; // Currently selected global preset (if any)
    modalSessionState?: {
        customFolderOverride?: string;
        customFilenameOverride?: string;
        lastUsedFolderPreset?: string;
        lastUsedFilenamePreset?: string;
    };
    outputFormat: OutputFormat;
    quality: number;
    colorDepth: number;

    pngquantQuality: string;
    /** Where pngquant is on this computer. The pngquant presets and the "Process image" window keep it in step. */
    pngquantExecutablePath: string;

    ffmpegExecutablePath: string;  // For AVIF
    ffmpegCrf: number;             // For AVIF
    ffmpegPreset: string;          // For AVIF
    detectedEncoder?: string;      // Cached detected encoder for AVIF

    resizeMode: ResizeMode;
    desiredWidth: number;
    desiredHeight: number;
    desiredLongestEdge: number;
    enlargeOrReduce: EnlargeReduce;
    allowLargerFiles: boolean;
    showPresetModal: {
        folder: boolean;
        filename: boolean;
    };
    subfolderTemplate: string;
    linkFormatSettings: LinkFormatSettings;
    nonDestructiveResizeSettings: NonDestructiveResizeSettings;

    resizeCursorLocation: "front" | "back" | "below" |"none";
    dropPasteCursorLocation: "front" | "back";

    /** Whether the plugin processes images dropped or pasted into a note. Off, Obsidian adds them itself. */
    enableDropPaste: boolean;
    /**
     * Whether a dropped or pasted image is converted, compressed and resized with its conversion
     * preset. Off, it is saved as it is, and its folder, filename and link presets still apply. Only
     * the "Toggle conversion on drop/paste" command changes it: the settings tab has no row for it.
     */
    enableDropPasteConversion: boolean;
    neverProcessFilenames: string;
    modalBehavior: ModalBehavior;

    /** What the "Process image" window keeps. Settings saved before it had a value fill in what it has no value for. */
    singleImageModalSettings?: Partial<SingleImageModalSettings>;

    ProcessCurrentNoteconvertTo: string;
    ProcessCurrentNotequality: number;
    ProcessCurrentNoteResizeModalresizeMode: string;
    ProcessCurrentNoteresizeModaldesiredWidth: number;
    ProcessCurrentNoteresizeModaldesiredHeight: number;
    ProcessCurrentNoteresizeModaldesiredLength: number;
    ProcessCurrentNoteskipImagesInTargetFormat: boolean;
    ProcessCurrentNoteEnlargeOrReduce: 'Always' | 'Reduce' | 'Enlarge';
    ProcessCurrentNoteSkipFormats: string;
    ProcessCurrentNoteIgnoreFolders: string;
    // The note, canvas and folder windows share these, as they share the values above
    ProcessCurrentNoteRevertToOriginalIfLarger: boolean;
    ProcessCurrentNoteMinimumCompressionSavingsInKB: number;

    ProcessAllVaultconvertTo: string;
    ProcessAllVaultquality: number;
    ProcessAllVaultResizeModalresizeMode: string;
    ProcessAllVaultResizeModaldesiredWidth: number;
    ProcessAllVaultResizeModaldesiredHeight: number;
    ProcessAllVaultResizeModaldesiredLength: number;
    ProcessAllVaultEnlargeOrReduce: string;
    ProcessAllVaultSkipFormats: string;
    ProcessAllVaultskipImagesInTargetFormat: boolean;
    ProcessAllVaultRevertToOriginalIfLarger: boolean;
    ProcessAllVaultMinimumCompressionSavingsInKB: number;

    annotationPresets: {
        drawing: ToolPreset[];
        arrow: ToolPreset[];
        text: ToolPreset[];
    };

    isImageAlignmentEnabled: boolean;
    imageAlignmentDefaultAlignment: 'none' | 'left' | 'center' | 'right';
    imageAlignmentDefaultWrap: boolean;
    imageAlignmentCacheCleanupInterval: number;
    imageAlignmentCacheLocation: "config" | "plugin";

    isDragResizeEnabled: boolean;
    isDragAspectRatioLocked: boolean;
    isScrollResizeEnabled: boolean;
    /** What a drag or scroll resize writes in the link: the width alone, or the width and height */
    resizeLinkSize: LinkSize;
    isResizeInReadingModeEnabled: boolean;
    disableObsidianImageSelectionOnClick: boolean;

    resizeSensitivity: number;
    scrollwheelModifier: "None" | "Shift" | "Control" | "Alt" | "Meta";
    isImageResizeEnbaled: boolean;
    resizeState: { isResizing: boolean; };

    enableContextMenu: boolean;

    /** "Show size change": drop and paste show the size notice. The Convert/compress and Process image windows always do. */
    showSpaceSavedNotification: boolean;
    metadataMode: MetadataMode;
    /**
     * Not shown anywhere. Conversion presets saved before they had these values use them,
     * and the "Process image" window starts from them on a fresh install.
     */
    revertToOriginalIfLarger: boolean;
    minimumCompressionSavingsInKB: number;

    enableImageCaptions: boolean;
    skipCaptionExtensions: string;
    captionFontSize: string;
    captionColor: string;
    captionFontStyle: string;
    captionBackgroundColor: string;
    captionPadding: string;
    captionBorderRadius: string;
    captionOpacity: string;
    captionFontWeight: string;
    captionTextTransform: string;
    captionLetterSpacing: string;
    captionBorder: string;
    captionMarginTop: string;
    captionAlignment: string;
}
