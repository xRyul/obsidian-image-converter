import { setIcon, setTooltip } from "obsidian";
import type { FolderPresetPreview } from "../../FolderAndFilenameManagement";
import ImageConverterPlugin from "../../main";
import { LinkFormatPreset } from "../LinkFormatSettings";
import { NonDestructiveResizePreset } from "../NonDestructiveResizeSettings";
import { SettingsPreviewContext } from "../SettingsPreviewContext";
import { FolderPreset, FilenamePreset, ConversionPreset, FolderPresetType } from "../types";

/** What a folder preset without a template does, in a few words; its card shows the folder too. */
const FOLDER_HINTS: Record<FolderPresetType, string> = {
    DEFAULT: "Set in Files and links",
    ROOT: "Top level of the vault",
    CURRENT: "Next to the note",
    SUBFOLDER: "A subfolder named after the note",
    CUSTOM: "Custom path",
};

/** Draws a folder preview into a folder card's path box: pieces split at their slashes, then a trailing slash. */
function renderFolderPath(pathEl: HTMLElement, textEl: HTMLElement, preview: FolderPresetPreview): void {
    textEl.empty();
    if ("error" in preview) {
        pathEl.addClass("is-error");
        textEl.setText(preview.error);
        setTooltip(pathEl, preview.error);
        return;
    }

    const addSeparator = (parentEl: HTMLElement) => parentEl.createSpan({ text: "/", cls: "image-converter-folder-card-path-sep" });

    if (preview.parts.length === 0) {
        addSeparator(textEl);
        textEl.createSpan({ text: "Vault root", cls: "image-converter-folder-card-path-root" });
        setTooltip(pathEl, "The top level of the vault");
        return;
    }

    preview.parts.forEach((part, index) => {
        if (index > 0) addSeparator(textEl);
        const partEl = part.source
            ? textEl.createSpan({ cls: "image-converter-folder-card-path-var" })
            : textEl;
        part.text.split("/").forEach((name, nameIndex) => {
            if (nameIndex > 0) addSeparator(partEl);
            partEl.append(name);
        });
        if (part.source) setTooltip(partEl, `From ${part.source}`);
    });
    addSeparator(textEl);
    setTooltip(pathEl, `${preview.parts.map(part => part.text).join("/")}/`);
}

/** The summaries shown on preset cards. */
export class PresetSummaries {
    constructor(
        private readonly plugin: ImageConverterPlugin,
        private readonly previewContext: SettingsPreviewContext
    ) {}

    /**
     * A folder card's body: a short line on what the preset does, or its template, then the folder
     * it saves to for the preview note. Pieces that change from note to note are marked, and their
     * tooltip says what they came from.
     */
    async generateFolderPresetSummary(containerEl: HTMLElement, preset: FolderPreset): Promise<void> {
        containerEl.empty();
        this.previewContext.resetCachedMarkdownFile();

        const template = preset.type === "CUSTOM"
            ? preset.customTemplate
            : preset.type === "SUBFOLDER" ? this.plugin.settings.subfolderTemplate : undefined;
        if (template) {
            containerEl.createEl("p", {
                text: template,
                cls: "image-converter-folder-card-hint image-converter-folder-card-template",
            });
        } else {
            containerEl.createEl("p", { text: FOLDER_HINTS[preset.type], cls: "image-converter-folder-card-hint" });
        }

        const pathEl = containerEl.createDiv("image-converter-folder-card-path");
        setIcon(pathEl.createSpan("image-converter-folder-card-path-icon"), "folder");
        const textEl = pathEl.createSpan({ cls: "image-converter-folder-card-path-text", text: "…" });

        let preview: FolderPresetPreview;
        try {
            const { file, activeFile } = this.previewContext.getPreviewContext();
            preview = await this.plugin.folderAndFilenameManagement.previewDestinationDirectory(preset, file, activeFile);
        } catch (error) {
            console.error("Folder preview error:", error);
            preview = { error: "Couldn't work out the folder" };
        }
        renderFolderPath(pathEl, textEl, preview);
    }

    /** The line above the folder cards naming the note their folders are worked out for. */
    renderPreviewNote(containerEl: HTMLElement): void {
        let notePath: string;
        try {
            notePath = this.previewContext.getPreviewContext().activeFile.path;
        } catch {
            return;
        }
        const line = containerEl.createDiv("image-converter-preview-note");
        setIcon(line.createSpan("image-converter-preview-note-icon"), "file-text");
        line.createSpan({ text: "Paths shown for" });
        line.createEl("code", { text: notePath });
    }

    async generateFilenamePresetSummary(containerEl: HTMLElement, preset: FilenamePreset): Promise<void> {
        containerEl.empty(); // Clear existing content
        this.previewContext.resetCachedMarkdownFile();

        const fragment = createFragment();

        const addLine = (text: string) => {
            fragment.createEl("p", { text });
        };

        const addExample = async (template: string) => {
            const exampleEl = fragment.createEl("p", { cls: "image-converter-summary-example" });
            exampleEl.textContent = "Example: loading..."; // Placeholder

            try {
                const ctx = this.previewContext.getPreviewContext();
                const processedPath = await this.plugin.variableProcessor.processTemplate(template, ctx);
                exampleEl.textContent = `Example: ${processedPath}`;
            } catch (error) {
                console.error('Preview generation error:', error);
                exampleEl.textContent = 'Example: error generating preview';
            }
        };

        addLine(`Template: ${preset.customTemplate || "{imagename}"}`);
        void addExample(preset.customTemplate || "{imagename}");

        if (preset.skipRenamePatterns) {
            addLine(`Skip rename patterns: ${preset.skipRenamePatterns}`);
        }
        if (preset.conflictResolution) {
            addLine(`If an output file already exists: ${preset.conflictResolution}`);
        }

        containerEl.appendChild(fragment);
    }

    getLinkFormatPresetSummary(preset: LinkFormatPreset): string {
        return `Link Type: ${preset.linkFormat}, Path Type: ${preset.pathFormat}`;
    }

    getConversionPresetSummary(preset: ConversionPreset): DocumentFragment {
        const fragment = createFragment();

        const addLine = (text: string) => {
            fragment.createEl("p", { text });
        };

        addLine(`Format: ${preset.outputFormat}`);

        if (preset.outputFormat !== "NONE") {
            // Only show quality for formats that use it (not AVIF - it uses CRF instead)
            if (preset.outputFormat !== "AVIF") {
                addLine(`Quality: ${preset.quality}`);
            }
            if (preset.outputFormat === "PNG") {
                addLine(`Color Depth: ${preset.colorDepth}`);
            }
            if (preset.outputFormat === "AVIF") {
                addLine(`FFmpeg CRF: ${preset.ffmpegCrf}`);
                addLine(`FFmpeg Preset: ${preset.ffmpegPreset}`);
            }

            addLine(`Resize: ${preset.resizeMode}`);

            switch (preset.resizeMode) {
                case "Fit":
                case "Fill":
                    addLine(`(${preset.desiredWidth}x${preset.desiredHeight})`);
                    break;
                case "Width":
                    addLine(`(Width: ${preset.desiredWidth})`);
                    break;
                case "Height":
                    addLine(`(Height: ${preset.desiredHeight})`);
                    break;
                case "LongestEdge":
                    addLine(`(Longest Edge: ${preset.desiredLongestEdge})`);
                    break;
                case "ShortestEdge":
                    addLine(`(Shortest Edge: ${preset.desiredLongestEdge})`);
                    break;
                default: // "None"
                    break;
            }

            if (preset.resizeMode !== "None") {
                addLine(`Enlarge/Reduce: ${preset.enlargeOrReduce}`);
            }

            addLine(`Allow Larger Files: ${preset.allowLargerFiles ? "Yes" : "No"}`);
        }

        if (preset.skipConversionPatterns) {
            addLine(`Skip Patterns: ${preset.skipConversionPatterns}`);
        }
        if (preset.revertToOriginalIfLarger) {
            addLine("Revert to original if larger: Yes");
            if (preset.minimumCompressionSavingsInKB !== undefined) {
                addLine(`Minimum compression savings (KB): ${preset.minimumCompressionSavingsInKB}`);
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
        const respectEditorMaxWidthValue = preset.respectEditorMaxWidth ? "Yes" : "No";
        const maintainAspectRatioValue = preset.maintainAspectRatio ? "Yes" : "No";

        switch (preset.resizeDimension) {
            case "none":
                addLine("No resizing");
                break;
            case "width":
                addLine(`Width: ${widthValue}`);
                addLine(`Scale Mode: ${scaleModeValue}`);
                addLine(`Respect Editor Max Width: ${respectEditorMaxWidthValue}`);
                addLine(`Maintain Aspect Ratio: ${maintainAspectRatioValue}`);
                break;
            case "height":
                addLine(`Height: ${heightValue}`);
                addLine(`Scale Mode: ${scaleModeValue}`);
                addLine(`Respect Editor Max Width: ${respectEditorMaxWidthValue}`);
                addLine(`Maintain Aspect Ratio: ${maintainAspectRatioValue}`);
                break;
            case "both":
                addLine(`Custom: ${customValue}`);
                addLine(`Scale Mode: ${scaleModeValue}`);
                addLine(`Respect Editor Max Width: ${respectEditorMaxWidthValue}`);
                addLine(`Maintain Aspect Ratio: ${maintainAspectRatioValue}`);
                break;
            case "longest-edge":
                addLine(`Longest Edge: ${longestEdgeValue}`);
                addLine(`Scale Mode: ${scaleModeValue}`);
                addLine(`Respect Editor Max Width: ${respectEditorMaxWidthValue}`);
                addLine(`Maintain Aspect Ratio: ${maintainAspectRatioValue}`);
                break;
            case "shortest-edge":
                addLine(`Shortest Edge: ${shortestEdgeValue}`);
                addLine(`Scale Mode: ${scaleModeValue}`);
                addLine(`Respect Editor Max Width: ${respectEditorMaxWidthValue}`);
                addLine(`Maintain Aspect Ratio: ${maintainAspectRatioValue}`);
                break;
            case "original-width":
                addLine("Original Width");
                addLine(`Scale Mode: ${scaleModeValue}`);
                addLine(`Respect Editor Max Width: ${respectEditorMaxWidthValue}`);
                break;
            case "original-height":
                addLine("Original Height");
                addLine(`Scale Mode: ${scaleModeValue}`);
                addLine(`Respect Editor Max Width: ${respectEditorMaxWidthValue}`);
                break;
            case "editor-max-width":
                addLine(`Editor Max Width: ${editorMaxWidthValue}`);
                addLine(`Scale Mode: ${scaleModeValue}`);
                addLine(`Respect Editor Max Width: ${respectEditorMaxWidthValue}`);
                break;
        }

        return fragment;
    }
}
