import { setIcon, setTooltip } from "obsidian";
import type { FilenamePresetPreview, FolderPresetPreview, PreviewPart } from "../../FolderAndFilenameManagement";
import ImageConverterPlugin from "../../main";
import { LinkFormatPreset } from "../LinkFormatSettings";
import { NonDestructiveResizePreset } from "../NonDestructiveResizeSettings";
import { SettingsPreviewContext } from "../SettingsPreviewContext";
import { FolderPreset, FilenamePreset, ConversionPreset, FolderPresetType } from "../types";
import { t, type TranslationKey } from "../../i18n";

/** What a folder preset without a template does, in a few words; its card shows the folder too. */
const FOLDER_HINTS: Record<FolderPresetType, TranslationKey> = {
    DEFAULT: "presetSummaries.folderHintDefault",
    ROOT: "presetSummaries.folderHintRoot",
    CURRENT: "presetSummaries.folderHintCurrent",
    SUBFOLDER: "presetSummaries.folderHintSubfolder",
    CUSTOM: "presetSummaries.folderHintCustom",
};

/** What a filename preset does when the folder already has a file with the name. */
const CONFLICT_HINTS: Record<FilenamePreset["conflictResolution"], TranslationKey> = {
    increment: "presetSummaries.conflictIncrement",
    reuse: "presetSummaries.conflictReuse",
};

/** A line on a folder or filename card, cut short with an ellipsis; the tooltip has it whole. */
function addHint(containerEl: HTMLElement, text: string, isTemplate = false): void {
    const hintEl = containerEl.createEl("p", {
        text,
        cls: isTemplate ? "image-converter-card-hint image-converter-card-template" : "image-converter-card-hint",
    });
    setTooltip(hintEl, text);
}

/** The box along the bottom of a folder or filename card that shows what the preset makes. */
function addResultBox(containerEl: HTMLElement, icon: string): { resultEl: HTMLElement; textEl: HTMLElement } {
    const resultEl = containerEl.createDiv("image-converter-card-result");
    setIcon(resultEl.createSpan("image-converter-card-result-icon"), icon);
    const textEl = resultEl.createSpan({ cls: "image-converter-card-result-text", text: "…" });
    return { resultEl, textEl };
}

/** Shows in a result box why the preset has no result. */
function showResultError(resultEl: HTMLElement, textEl: HTMLElement, error: string): void {
    resultEl.addClass("is-error");
    textEl.setText(error);
    setTooltip(resultEl, error);
}

function addSeparator(parentEl: HTMLElement): void {
    parentEl.createSpan({ text: "/", cls: "image-converter-card-result-sep" });
}

/**
 * Draws pieces into a result box, with a slash between them when they are folders. Each slash is a
 * quiet separator, and each piece that came from a variable or the note is marked, its tooltip
 * naming where it came from.
 */
function renderParts(textEl: HTMLElement, parts: PreviewPart[], areFolders: boolean): void {
    parts.forEach((part, index) => {
        if (areFolders && index > 0) addSeparator(textEl);
        const partEl = part.source
            ? textEl.createSpan({ cls: "image-converter-card-result-var" })
            : textEl;
        part.text.split("/").forEach((name, nameIndex) => {
            if (nameIndex > 0) addSeparator(partEl);
            partEl.append(name);
        });
        if (part.source) setTooltip(partEl, t("presetSummaries.fromSource", { source: part.source }));
    });
}

/**
 * Draws a folder card's folder: its pieces and a trailing slash, or "/ Vault root". The tooltip
 * has the folder whole and the note it is worked out for.
 */
function renderFolderResult(resultEl: HTMLElement, textEl: HTMLElement, preview: FolderPresetPreview, notePath: string): void {
    textEl.empty();
    if ("error" in preview) {
        showResultError(resultEl, textEl, preview.error);
        return;
    }
    if (preview.parts.length === 0) {
        addSeparator(textEl);
        textEl.createSpan({ text: t("presetSummaries.vaultRoot"), cls: "image-converter-card-result-root" });
        setTooltip(resultEl, t("presetSummaries.vaultRootTooltip", { path: notePath }));
        return;
    }
    renderParts(textEl, preview.parts, true);
    addSeparator(textEl);
    setTooltip(resultEl, t("presetSummaries.folderTooltip", {
        path: preview.parts.map(part => part.text).join("/"),
        notePath,
    }));
}

/**
 * Draws a filename card's name: its pieces, then the extension in a quieter colour. The tooltip has
 * the name whole and the image and note it is worked out for.
 */
function renderFilenameResult(
    resultEl: HTMLElement,
    textEl: HTMLElement,
    preview: FilenamePresetPreview,
    imageName: string,
    notePath: string
): void {
    textEl.empty();
    if ("error" in preview) {
        showResultError(resultEl, textEl, preview.error);
        return;
    }
    renderParts(textEl, preview.parts, false);
    textEl.createSpan({ text: preview.extension, cls: "image-converter-card-result-ext" });
    const filename = `${preview.parts.map(part => part.text).join("")}${preview.extension}`;
    setTooltip(resultEl, preview.keptOriginal
        ? t("presetSummaries.filenameTooltipSkipped", { filename, image: imageName, note: notePath })
        : t("presetSummaries.filenameTooltip", { filename, image: imageName, note: notePath }));
}

/** The summaries shown on preset cards. */
export class PresetSummaries {
    constructor(
        private readonly plugin: ImageConverterPlugin,
        private readonly previewContext: SettingsPreviewContext
    ) {}

    /**
     * A folder card's body: a short line on what the preset does, or its template, then the folder
     * it saves to for the preview note, which the folder's tooltip names.
     */
    async generateFolderPresetSummary(containerEl: HTMLElement, preset: FolderPreset): Promise<void> {
        containerEl.empty();
        this.previewContext.resetCachedMarkdownFile();

        const template = preset.type === "CUSTOM"
            ? preset.customTemplate
            : preset.type === "SUBFOLDER" ? this.plugin.settings.subfolderTemplate : undefined;
        if (template) addHint(containerEl, template, true);
        else addHint(containerEl, t(FOLDER_HINTS[preset.type]));

        const { resultEl, textEl } = addResultBox(containerEl, "folder");
        let preview: FolderPresetPreview;
        let notePath = "";
        try {
            const { file, activeFile } = this.previewContext.getPreviewContext();
            notePath = activeFile.path;
            preview = await this.plugin.folderAndFilenameManagement.previewDestinationDirectory(preset, file, activeFile);
        } catch (error) {
            console.error("Folder preview error:", error);
            preview = { error: t("presetSummaries.folderPreviewError") };
        }
        renderFolderResult(resultEl, textEl, preview, notePath);
    }

    /**
     * A filename card's body: the template, what happens when the name is taken, the images that
     * keep their own name if any, then the name the preview image gets, with the extension the
     * selected conversion preset gives it.
     */
    async generateFilenamePresetSummary(containerEl: HTMLElement, preset: FilenamePreset): Promise<void> {
        containerEl.empty();
        this.previewContext.resetCachedMarkdownFile();

        addHint(containerEl, preset.customTemplate || "{imagename}", true);
        addHint(containerEl, t(CONFLICT_HINTS[preset.conflictResolution] ?? CONFLICT_HINTS.reuse));
        if (preset.skipRenamePatterns) addHint(containerEl, t("presetSummaries.notRenamed", { patterns: preset.skipRenamePatterns }));

        const { resultEl, textEl } = addResultBox(containerEl, "file-image");
        let preview: FilenamePresetPreview;
        let imageName = "";
        let notePath = "";
        try {
            const { settings } = this.plugin;
            const conversionPreset = settings.conversionPresets.find(
                conversion => conversion.name === settings.selectedConversionPreset
            );
            const { file, activeFile } = this.previewContext.getPreviewContext();
            imageName = file.name;
            notePath = activeFile.path;
            preview = await this.plugin.folderAndFilenameManagement.previewFilename(preset, file, activeFile, conversionPreset);
        } catch (error) {
            console.error("Filename preview error:", error);
            preview = { error: t("presetSummaries.filenamePreviewError") };
        }
        renderFilenameResult(resultEl, textEl, preview, imageName, notePath);
    }


    getLinkFormatPresetSummary(preset: LinkFormatPreset): string {
        return t("presetSummaries.linkFormatSummary", { linkFormat: preset.linkFormat, pathFormat: preset.pathFormat });
    }

    getConversionPresetSummary(preset: ConversionPreset): DocumentFragment {
        const fragment = createFragment();

        const addLine = (text: string) => {
            fragment.createEl("p", { text });
        };

        addLine(t("presetSummaries.format", { format: preset.outputFormat }));

        if (preset.outputFormat !== "NONE") {
            // Only show quality for formats that use it (not AVIF - it uses CRF instead)
            if (preset.outputFormat !== "AVIF") {
                addLine(t("presetSummaries.quality", { quality: preset.quality }));
            }
            if (preset.outputFormat === "PNG") {
                addLine(t("presetSummaries.colorDepth", { colorDepth: preset.colorDepth }));
            }
            if (preset.outputFormat === "AVIF") {
                addLine(t("presetSummaries.ffmpegCrf", { crf: String(preset.ffmpegCrf) }));
                addLine(t("presetSummaries.ffmpegPreset", { preset: String(preset.ffmpegPreset) }));
            }

            addLine(t("presetSummaries.resize", { resize: preset.resizeMode }));

            switch (preset.resizeMode) {
                case "Fit":
                case "Fill":
                    addLine(t("presetSummaries.dimensions", { width: preset.desiredWidth, height: preset.desiredHeight }));
                    break;
                case "Width":
                    addLine(t("presetSummaries.widthValue", { width: preset.desiredWidth }));
                    break;
                case "Height":
                    addLine(t("presetSummaries.heightValue", { height: preset.desiredHeight }));
                    break;
                case "LongestEdge":
                    addLine(t("presetSummaries.longestEdgeValue", { value: preset.desiredLongestEdge }));
                    break;
                case "ShortestEdge":
                    addLine(t("presetSummaries.shortestEdgeValue", { value: preset.desiredLongestEdge }));
                    break;
                default: // "None"
                    break;
            }

            if (preset.resizeMode !== "None") {
                addLine(t("presetSummaries.enlargeReduce", { value: preset.enlargeOrReduce }));
            }

            addLine(t("presetSummaries.allowLargerFiles", {
                value: t(preset.allowLargerFiles ? "presetSummaries.yes" : "presetSummaries.no"),
            }));
        }

        if (preset.skipConversionPatterns) {
            addLine(t("presetSummaries.skipPatterns", { patterns: preset.skipConversionPatterns }));
        }
        if (preset.revertToOriginalIfLarger) {
            addLine(t("presetSummaries.revertToOriginal"));
            if (preset.minimumCompressionSavingsInKB !== undefined) {
                addLine(t("presetSummaries.minimumCompressionSavings", { value: preset.minimumCompressionSavingsInKB }));
            }
        }

        return fragment;
    }

    getResizePresetSummary(preset: NonDestructiveResizePreset): DocumentFragment {
        const fragment = createFragment();

        const addLine = (text: string) => {
            fragment.createEl("p", { text });
        };

        // Store values in variables before the switch statement
        const widthValue = `${preset.width}${preset.resizeUnits === "percentage" ? "%" : "px"}`;
        const heightValue = `${preset.height}${preset.resizeUnits === "percentage" ? "%" : "px"}`;
        const { customValue } = preset;
        const longestEdgeValue = `${preset.longestEdge}${preset.resizeUnits === "percentage" ? "%" : "px"}`;
        const shortestEdgeValue = `${preset.shortestEdge}${preset.resizeUnits === "percentage" ? "%" : "px"}`;
        const editorMaxWidthValue = `${preset.editorMaxWidthValue}${preset.resizeUnits === "percentage" ? "%" : "px"}`;
        const scaleModeValue = preset.resizeScaleMode;
        const respectEditorMaxWidthValue = t(preset.respectEditorMaxWidth ? "presetSummaries.yes" : "presetSummaries.no");
        const maintainAspectRatioValue = t(preset.maintainAspectRatio ? "presetSummaries.yes" : "presetSummaries.no");

        switch (preset.resizeDimension) {
            case "none":
                addLine(t("presetSummaries.noResizing"));
                break;
            case "width":
                addLine(t("presetSummaries.width", { value: widthValue }));
                addLine(t("presetSummaries.scaleMode", { value: scaleModeValue }));
                addLine(t("presetSummaries.respectEditorMaxWidth", { value: respectEditorMaxWidthValue }));
                addLine(t("presetSummaries.maintainAspectRatio", { value: maintainAspectRatioValue }));
                break;
            case "height":
                addLine(t("presetSummaries.height", { value: heightValue }));
                addLine(t("presetSummaries.scaleMode", { value: scaleModeValue }));
                addLine(t("presetSummaries.respectEditorMaxWidth", { value: respectEditorMaxWidthValue }));
                addLine(t("presetSummaries.maintainAspectRatio", { value: maintainAspectRatioValue }));
                break;
            case "both":
                addLine(t("presetSummaries.custom", { value: String(customValue) }));
                addLine(t("presetSummaries.scaleMode", { value: scaleModeValue }));
                addLine(t("presetSummaries.respectEditorMaxWidth", { value: respectEditorMaxWidthValue }));
                addLine(t("presetSummaries.maintainAspectRatio", { value: maintainAspectRatioValue }));
                break;
            case "longest-edge":
                addLine(t("presetSummaries.longestEdge", { value: longestEdgeValue }));
                addLine(t("presetSummaries.scaleMode", { value: scaleModeValue }));
                addLine(t("presetSummaries.respectEditorMaxWidth", { value: respectEditorMaxWidthValue }));
                addLine(t("presetSummaries.maintainAspectRatio", { value: maintainAspectRatioValue }));
                break;
            case "shortest-edge":
                addLine(t("presetSummaries.shortestEdge", { value: shortestEdgeValue }));
                addLine(t("presetSummaries.scaleMode", { value: scaleModeValue }));
                addLine(t("presetSummaries.respectEditorMaxWidth", { value: respectEditorMaxWidthValue }));
                addLine(t("presetSummaries.maintainAspectRatio", { value: maintainAspectRatioValue }));
                break;
            case "original-width":
                addLine(t("presetSummaries.originalWidth"));
                addLine(t("presetSummaries.scaleMode", { value: scaleModeValue }));
                addLine(t("presetSummaries.respectEditorMaxWidth", { value: respectEditorMaxWidthValue }));
                break;
            case "original-height":
                addLine(t("presetSummaries.originalHeight"));
                addLine(t("presetSummaries.scaleMode", { value: scaleModeValue }));
                addLine(t("presetSummaries.respectEditorMaxWidth", { value: respectEditorMaxWidthValue }));
                break;
            case "editor-max-width":
                addLine(t("presetSummaries.editorMaxWidth", { value: editorMaxWidthValue }));
                addLine(t("presetSummaries.scaleMode", { value: scaleModeValue }));
                addLine(t("presetSummaries.respectEditorMaxWidth", { value: respectEditorMaxWidthValue }));
                break;
        }

        return fragment;
    }
}
