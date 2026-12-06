import { App, Modal, Notice, Setting } from "obsidian";
import ImageConverterPlugin from "../../main";
import { LinkFormatPreset } from "../LinkFormatSettings";
import { NonDestructiveResizePreset } from "../NonDestructiveResizeSettings";
import { FolderPreset, FilenamePreset, ConversionPreset } from "../types";
import { t } from "../../i18n";

export class SaveGlobalPresetModal extends Modal {
    plugin: ImageConverterPlugin;
    callback: (presetName: string) => void;
    presetName = "";

    constructor(app: App, plugin: ImageConverterPlugin, callback: (presetName: string) => void) {
        super(app);
        this.plugin = plugin;
        this.callback = callback;
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.createEl("h2", { text: t("saveGlobalPreset.title") });

        // Preset Name Input
        new Setting(contentEl)
            .setName(t("saveGlobalPreset.presetName"))
            .addText((text) => {
                text.setPlaceholder(t("saveGlobalPreset.presetNamePlaceholder"))
                    .setValue(this.presetName)
                    .onChange((value) => {
                        this.presetName = value;
                    });
            });

        // Preset Summary
        const summaryEl = contentEl.createDiv({ cls: "image-converter-preset-summary" });
        this.updateSummary(summaryEl);

        // --- Buttons ---
        new Setting(contentEl)
            .addButton((btn) =>
                btn
                    .setButtonText(t("saveGlobalPreset.save"))
                    .setCta()
                    .onClick(() => {
                        if (this.presetName) {
                            this.callback(this.presetName);
                            this.close();
                        } else {
                            new Notice(t("saveGlobalPreset.enterPresetName"));
                        }
                    })
            )
            .addButton((btn) =>
                btn
                    .setButtonText(t("saveGlobalPreset.cancel"))
                    .onClick(() => {
                        this.close();
                    })
            );

    }

    updateSummary(summaryEl: HTMLElement) {
        summaryEl.empty();
        summaryEl.createEl("h4", { text: t("saveGlobalPreset.summary") });

        const folderPreset = this.plugin.settings.folderPresets.find(
            (presetItem) => presetItem.name === this.plugin.settings.selectedFolderPreset
        );
        const filenamePreset = this.plugin.settings.filenamePresets.find(
            (presetItem) => presetItem.name === this.plugin.settings.selectedFilenamePreset
        );
        const conversionPreset = this.plugin.settings.conversionPresets.find(
            (presetItem) => presetItem.name === this.plugin.settings.selectedConversionPreset
        );
        const linkFormatPreset = this.plugin.settings.linkFormatSettings.linkFormatPresets.find(
            (presetItem) => presetItem.name === this.plugin.settings.linkFormatSettings.selectedLinkFormatPreset
        );
        const resizePreset = this.plugin.settings.nonDestructiveResizeSettings.resizePresets.find(
            (presetItem) => presetItem.name === this.plugin.settings.nonDestructiveResizeSettings.selectedResizePreset
        );

        // Use DocumentFragment for efficient DOM updates
        const fragment = createFragment();

        // Helper function to create a section title
        const createSectionTitle = (title: string) => createDiv({ cls: "summary-section-title", text: title });

        // The title names the kind of preset and the preset itself
        const presetSectionTitle = (presetType: string, presetName: string): string => {
            switch (presetType) {
                case "Folder":
                    return t("saveGlobalPreset.folderPresetTitle", { name: presetName });
                case "Filename":
                    return t("saveGlobalPreset.filenamePresetTitle", { name: presetName });
                case "Conversion":
                    return t("saveGlobalPreset.conversionPresetTitle", { name: presetName });
                case "Link format":
                    return t("saveGlobalPreset.linkFormatPresetTitle", { name: presetName });
                default:
                    return t("saveGlobalPreset.resizePresetTitle", { name: presetName });
            }
        };

        // Helper function to create a summary item
        const createSummaryItem = (label: string, value: string | undefined | number | boolean, boldValue = false) => {
            const itemEl = createDiv({ cls: "summary-item" });
            itemEl.createSpan({ text: `${label}: `, cls: "summary-label" });
            itemEl.createSpan({
                text: value !== undefined && value !== null ? value.toString() : t("saveGlobalPreset.none"),
                cls: boldValue ? "summary-value-bold" : "summary-value",
            });
            return itemEl;
        };

        // Function to add a preset summary section
        const addPresetSummary = (presetType: string, preset: FolderPreset | FilenamePreset | ConversionPreset | LinkFormatPreset | NonDestructiveResizePreset | undefined) => {
            if (preset) {
                const sectionEl = createDiv({ cls: "summary-section" });
                sectionEl.appendChild(createSectionTitle(presetSectionTitle(presetType, preset.name)));

                switch (presetType) {
                    case "Folder": {
                        const folderP = preset as FolderPreset;
                        sectionEl.appendChild(createSummaryItem(t("saveGlobalPreset.type"), folderP.type));
                        if (folderP.type === "SUBFOLDER") {
                            sectionEl.appendChild(createSummaryItem(t("saveGlobalPreset.subfolderTemplate"), this.plugin.settings.subfolderTemplate));
                        } else if (folderP.type === "CUSTOM") {
                            sectionEl.appendChild(createSummaryItem(t("saveGlobalPreset.customTemplate"), folderP.customTemplate));
                        }
                        break;
                    }
                    case "Filename": {
                        const filenameP = preset as FilenamePreset;
                        sectionEl.appendChild(createSummaryItem(t("saveGlobalPreset.template"), filenameP.customTemplate));
                        break;
                    }
                    case "Conversion": {
                        const conversionP = preset as ConversionPreset;
                        sectionEl.appendChild(createSummaryItem(t("saveGlobalPreset.outputFormat"), conversionP.outputFormat));
                        if (conversionP.outputFormat !== "NONE") {
                            sectionEl.appendChild(createSummaryItem(t("saveGlobalPreset.quality"), conversionP.quality));
                            if (conversionP.outputFormat === "PNG") {
                                sectionEl.appendChild(createSummaryItem(t("saveGlobalPreset.colorDepth"), conversionP.colorDepth));
                            }
                            sectionEl.appendChild(createSummaryItem(t("saveGlobalPreset.resizeMode"), conversionP.resizeMode));
                            switch (conversionP.resizeMode) {
                                case "Fit":
                                case "Fill":
                                    sectionEl.appendChild(createSummaryItem(t("saveGlobalPreset.dimensions"), `${conversionP.desiredWidth}x${conversionP.desiredHeight}`));
                                    break;
                                case "Width":
                                    sectionEl.appendChild(createSummaryItem(t("saveGlobalPreset.width"), conversionP.desiredWidth));
                                    break;
                                case "Height":
                                    sectionEl.appendChild(createSummaryItem(t("saveGlobalPreset.height"), conversionP.desiredHeight));
                                    break;
                                case "LongestEdge":
                                case "ShortestEdge":
                                    sectionEl.appendChild(createSummaryItem(t("saveGlobalPreset.edge"), conversionP.desiredLongestEdge));
                                    break;
                            }
                            if (conversionP.resizeMode !== "None") {
                                sectionEl.appendChild(createSummaryItem(t("saveGlobalPreset.scale"), conversionP.enlargeOrReduce));
                            }
                            sectionEl.appendChild(createSummaryItem(t("saveGlobalPreset.allowLargerFiles"), conversionP.allowLargerFiles ? t("saveGlobalPreset.yes") : t("saveGlobalPreset.no")));
                            if (conversionP.revertToOriginalIfLarger) {
                                sectionEl.appendChild(createSummaryItem(t("saveGlobalPreset.revertToOriginalIfLarger"), t("saveGlobalPreset.yes")));
                                sectionEl.appendChild(createSummaryItem(t("saveGlobalPreset.minimumCompressionSavings"), conversionP.minimumCompressionSavingsInKB));
                            }
                            sectionEl.appendChild(createSummaryItem(t("saveGlobalPreset.skipPatterns"), conversionP.skipConversionPatterns));
                        }
                        break;
                    }
                    case "Link format": {
                        const linkP = preset as LinkFormatPreset;
                        sectionEl.appendChild(createSummaryItem(t("saveGlobalPreset.linkType"), linkP.linkFormat));
                        sectionEl.appendChild(createSummaryItem(t("saveGlobalPreset.pathFormat"), linkP.pathFormat));
                        break;
                    }
                    case "Resize":
                        if (resizePreset) { // Add this check here
                            let resizeDimensionSummary = "";
                            switch (resizePreset.resizeDimension) {
                                case "width":
                                    resizeDimensionSummary = t("saveGlobalPreset.widthValue", { value: `${resizePreset.width}${resizePreset.resizeUnits === "percentage" ? "%" : "px"}` });
                                    break;
                                case "height":
                                    resizeDimensionSummary = t("saveGlobalPreset.heightValue", { value: `${resizePreset.height}${resizePreset.resizeUnits === "percentage" ? "%" : "px"}` });
                                    break;
                                case "both":
                                    resizeDimensionSummary = t("saveGlobalPreset.customValue", { value: `${resizePreset.customValue}` });
                                    break;
                                case "longest-edge":
                                    resizeDimensionSummary = t("saveGlobalPreset.longestEdgeValue", { value: `${resizePreset.longestEdge}${resizePreset.resizeUnits === "percentage" ? "%" : "px"}` });
                                    break;
                                case "shortest-edge":
                                    resizeDimensionSummary = t("saveGlobalPreset.shortestEdgeValue", { value: `${resizePreset.shortestEdge}${resizePreset.resizeUnits === "percentage" ? "%" : "px"}` });
                                    break;
                                case "original-width":
                                    resizeDimensionSummary = t("saveGlobalPreset.originalWidth");
                                    break;
                                case "original-height":
                                    resizeDimensionSummary = t("saveGlobalPreset.originalHeight");
                                    break;
                                case "editor-max-width":
                                    resizeDimensionSummary = t("saveGlobalPreset.editorMaxWidthValue", { value: `${resizePreset.editorMaxWidthValue}${resizePreset.resizeUnits === "percentage" ? "%" : "px"}` });
                                    break;
                                case "none":
                                    resizeDimensionSummary = t("saveGlobalPreset.noResizing");
                                    break;
                            }
                            sectionEl.appendChild(createSummaryItem(t("saveGlobalPreset.dimension"), resizeDimensionSummary));

                            // Add scale mode, respect editor max width, and maintain aspect ratio
                            if (resizePreset.resizeDimension !== "none") {
                                sectionEl.appendChild(createSummaryItem(t("saveGlobalPreset.scaleMode"), resizePreset.resizeScaleMode));
                                sectionEl.appendChild(createSummaryItem(t("saveGlobalPreset.respectEditorMaxWidth"), resizePreset.respectEditorMaxWidth ? t("saveGlobalPreset.yes") : t("saveGlobalPreset.no")));
                                if (resizePreset.resizeDimension !== "original-width" && resizePreset.resizeDimension !== "original-height" && resizePreset.resizeDimension !== "editor-max-width") {
                                    sectionEl.appendChild(createSummaryItem(t("saveGlobalPreset.maintainAspectRatio"), resizePreset.maintainAspectRatio ? t("saveGlobalPreset.yes") : t("saveGlobalPreset.no")));
                                }
                            }
                        } // end of if (resizePreset) check
                        break;
                }

                fragment.appendChild(sectionEl);
            }
        };

        addPresetSummary("Folder", folderPreset);
        addPresetSummary("Filename", filenamePreset);
        addPresetSummary("Conversion", conversionPreset);
        addPresetSummary("Link format", linkFormatPreset);
        addPresetSummary("Resize", resizePreset);

        // Append the fragment to the summary container
        summaryEl.appendChild(fragment);
    }

    onClose() {
        const { contentEl } = this;
        contentEl.empty();
    }
}
