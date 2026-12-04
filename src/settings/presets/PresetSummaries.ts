import ImageConverterPlugin from "../../main";
import { LinkFormatPreset } from "../LinkFormatSettings";
import { NonDestructiveResizePreset } from "../NonDestructiveResizeSettings";
import { SettingsPreviewContext } from "../SettingsPreviewContext";
import { FolderPreset, FilenamePreset, ConversionPreset } from "../types";

/** The summaries shown on preset cards. */
export class PresetSummaries {
    constructor(
        private readonly plugin: ImageConverterPlugin,
        private readonly previewContext: SettingsPreviewContext
    ) {}

    async generateFolderPresetSummary(containerEl: HTMLElement, preset: FolderPreset): Promise<void> {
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

        switch (preset.type) {
            case "DEFAULT":
                addLine("Default (Using Obsidian's configured setting for attachments)");
                void addExample("Assets/{notename}/{imagename}");
                break;
            case "ROOT":
                addLine("Root folder of the vault (Top-level folder).");
                void addExample("{imagename}");
                break;
            case "CURRENT":
                addLine("Same folder as the note you're currently editing.");
                void addExample("{notepath}/{imagename}");
                break;
            case "SUBFOLDER":
                addLine(`In subfolder: ${this.plugin.settings.subfolderTemplate}`);
                void addExample(this.plugin.settings.subfolderTemplate);
                break;
            case "CUSTOM":
                addLine(`Custom location: ${preset.customTemplate}`);
                void addExample(preset.customTemplate || "");
                break;
            default:
                addLine("Unknown location");
                break;
        }

        containerEl.appendChild(fragment);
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
