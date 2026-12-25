import { ToolPreset } from "../ImageAnnotation";
import { LinkFormatSettings } from "./LinkFormatSettings";
import { NonDestructiveResizeSettings } from "./NonDestructiveResizeSettings";
import { DEFAULT_LINK_SIZE } from "../utils/linkSize";
import { ImageConverterSettings } from "./types";

export const DEFAULT_SETTINGS: ImageConverterSettings = {
    folderPresets: [
        { type: "DEFAULT", name: "Default (Obsidian setting)" },
        { type: "ROOT", name: "Root folder" },
        { type: "CURRENT", name: "Same folder as current note" },
        // { type: "SUBFOLDER", name: "In subfolder under current note" }, // Example for adding SUBFOLDER later
    ],
    selectedFolderPreset: "Default (Obsidian setting)",
    filenamePresets: [
        // { name: "Default (No Change)", customTemplate: "{imagename}", skipRenamePatterns: "", conflictResolution: "increment" }, // This must be disabled!!!
        { name: "Keep original name", customTemplate: "{imagename}", skipRenamePatterns: "", conflictResolution: "increment" },
        { name: "NoteName-Timestamp", customTemplate: "{notename}-{timestamp}", skipRenamePatterns: "", conflictResolution: "increment" },
    ],
    selectedFilenamePreset: "Keep original name",
    outputFormat: "NONE",
    quality: 100,
    colorDepth: 1,

    pngquantQuality: "65-80",
    pngquantExecutablePath: "",

    ffmpegExecutablePath: "",  // Default for AVIF
    ffmpegCrf: 23,             // Default for AVIF
    ffmpegPreset: "medium",    // Default for AVIF
    detectedEncoder: undefined, // No cached encoder by default

    resizeMode: "None",
    desiredWidth: 800,
    desiredHeight: 600,
    desiredLongestEdge: 1000,
    enlargeOrReduce: "Auto",
    allowLargerFiles: false,
    showPresetModal: {
        folder: false,
        filename: false,
    },
    subfolderTemplate: "",
    conversionPresets: [
        {
            name: "None",
            outputFormat: "NONE",
            quality: 100,
            colorDepth: 1,
            resizeMode: "None",
            desiredWidth: 800,
            desiredHeight: 600,
            desiredLongestEdge: 1000,
            enlargeOrReduce: "Auto",
            allowLargerFiles: false,
            revertToOriginalIfLarger: false,
            minimumCompressionSavingsInKB: 30,
            skipConversionPatterns: "",
            pngquantExecutablePath: "",
            pngquantQuality: "65-80",
            ffmpegExecutablePath: "",
            ffmpegCrf: 23,
            ffmpegPreset: "medium",
        },
        {
            name: "WEBP (75, no resizing)",
            outputFormat: "WEBP",
            quality: 75,
            colorDepth: 1,
            resizeMode: "None",
            desiredWidth: 800,
            desiredHeight: 600,
            desiredLongestEdge: 1000,
            enlargeOrReduce: "Auto",
            allowLargerFiles: false,
            revertToOriginalIfLarger: false,
            minimumCompressionSavingsInKB: 30,
            skipConversionPatterns: "",
            pngquantExecutablePath: "",
            pngquantQuality: "65-80",
            ffmpegExecutablePath: "",
            ffmpegCrf: 23,
            ffmpegPreset: "medium",
        },
        {
            name: "PNGQUANT (65-80, no resizing)",
            outputFormat: "PNGQUANT",
            quality: 75, //Not really used, but can be used for unified settings,
            colorDepth: 1,
            resizeMode: "None",
            desiredWidth: 800,
            desiredHeight: 600,
            desiredLongestEdge: 1000,
            enlargeOrReduce: "Auto",
            allowLargerFiles: false,
            revertToOriginalIfLarger: false,
            minimumCompressionSavingsInKB: 30,
            skipConversionPatterns: "",
            pngquantExecutablePath: "",
            pngquantQuality: "65-80",
            ffmpegExecutablePath: "",
            ffmpegCrf: 23,
            ffmpegPreset: "medium",
        },
    ],
    selectedConversionPreset: "None",
    globalPresets: [
        {
            name: "WebP 75",
            folderPreset: "Default (Obsidian setting)",
            filenamePreset: "NoteName-Timestamp",
            conversionPreset: "WEBP (75, no resizing)",
            linkFormatPreset: "Default (Wikilink, Shortest)",
            resizePreset: "Default (No Resize)"
        }
    ],
    selectedGlobalPreset: "", // Base default remains none; fresh installs opt into "WebP 75" in loadSettings()
    linkFormatSettings: new LinkFormatSettings(),
    nonDestructiveResizeSettings: new NonDestructiveResizeSettings(),
    resizeCursorLocation: "none",
    dropPasteCursorLocation: "back",
    enableDropPaste: true,
    enableDropPasteConversion: true,
    neverProcessFilenames: "",
    modalBehavior: "never",

    singleImageModalSettings: undefined,

    ProcessCurrentNoteconvertTo: 'webp',
    ProcessCurrentNotequality: 0.75,
    ProcessCurrentNoteResizeModalresizeMode: 'None',
    ProcessCurrentNoteresizeModaldesiredWidth: 600,
    ProcessCurrentNoteresizeModaldesiredHeight: 800,
    ProcessCurrentNoteresizeModaldesiredLength: 800,
    ProcessCurrentNoteskipImagesInTargetFormat: false,
    ProcessCurrentNoteEnlargeOrReduce: 'Always',
    ProcessCurrentNoteSkipFormats: 'tif,tiff,heic',
    ProcessCurrentNoteIgnoreFolders: '',
    ProcessCurrentNoteRevertToOriginalIfLarger: false,
    ProcessCurrentNoteMinimumCompressionSavingsInKB: 30,

    ProcessAllVaultconvertTo: "disabled",
    ProcessAllVaultquality: 0.75,
    ProcessAllVaultResizeModalresizeMode: "None",
    ProcessAllVaultResizeModaldesiredWidth: 500,
    ProcessAllVaultResizeModaldesiredHeight: 500,
    ProcessAllVaultResizeModaldesiredLength: 500,
    ProcessAllVaultEnlargeOrReduce: "Always",
    ProcessAllVaultSkipFormats: "",
    ProcessAllVaultskipImagesInTargetFormat: false,
    ProcessAllVaultRevertToOriginalIfLarger: false,
    ProcessAllVaultMinimumCompressionSavingsInKB: 30,

    annotationPresets: {
        drawing: [
            { color: '#000000', opacity: 1, blendMode: 'source-over', size: 2 },
            { color: '#000000', opacity: 1, blendMode: 'source-over', size: 2 },
            { color: '#000000', opacity: 1, blendMode: 'source-over', size: 2 }
        ] as ToolPreset[],
        arrow: [
            { color: '#000000', opacity: 1, blendMode: 'source-over', size: 8 },
            { color: '#000000', opacity: 1, blendMode: 'source-over', size: 8 },
            { color: '#000000', opacity: 1, blendMode: 'source-over', size: 8 }
        ] as ToolPreset[],
        text: [
            { color: '#000000', opacity: 1, blendMode: 'source-over', size: 24, backgroundColor: 'transparent', backgroundOpacity: 0.7 },
            { color: '#000000', opacity: 1, blendMode: 'source-over', size: 24, backgroundColor: 'transparent', backgroundOpacity: 0.7 },
            { color: '#000000', opacity: 1, blendMode: 'source-over', size: 24, backgroundColor: 'transparent', backgroundOpacity: 0.7 }
        ] as ToolPreset[]
    },

    isImageAlignmentEnabled: true,
    imageAlignmentDefaultAlignment: 'none',
    imageAlignmentDefaultWrap: false,
    imageAlignmentCacheCleanupInterval: 3600000,
    imageAlignmentCacheLocation: "config",

    isDragResizeEnabled: true,
    isScrollResizeEnabled: true,
    isDragAspectRatioLocked: true,
    resizeLinkSize: DEFAULT_LINK_SIZE,
    isResizeInReadingModeEnabled: false,
    disableObsidianImageSelectionOnClick: false,

    resizeSensitivity: 0.1,
    scrollwheelModifier: "Shift",
    isImageResizeEnbaled: true,
    resizeState: { isResizing: false },

    enableContextMenu: true,

    showSpaceSavedNotification: true,
    metadataMode: "keep-all",
    revertToOriginalIfLarger: false,
    minimumCompressionSavingsInKB: 30,

    enableImageCaptions: false,
    skipCaptionExtensions: "icns",
    captionFontSize: "var(--font-smaller)",
    captionColor: "var(--text-gray)",
    captionFontStyle: "italic",
    captionBackgroundColor: 'transparent',
    captionPadding: '2px 4px',
    captionBorderRadius: '0',
    captionOpacity: '1',
    captionFontWeight: 'normal',
    captionTextTransform: 'none',
    captionLetterSpacing: 'normal',
    captionBorder: 'none',
    captionMarginTop: '4px',
    captionAlignment: 'center'
};
