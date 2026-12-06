import { Setting, ButtonComponent, TextComponent, debounce } from "obsidian";
import ImageConverterPlugin from "../../main";
import { SettingsPreviewContext } from "../SettingsPreviewContext";
import { FilenamePreset } from "../types";
import { hasCounter } from "../../FolderAndFilenameManagement";

/** Form fields of a filename preset. */
export class FilenamePresetForm {
    constructor(
        private readonly plugin: ImageConverterPlugin,
        private readonly previewContext: SettingsPreviewContext
    ) {}

    addCustomTemplateSetting(
        containerEl: HTMLElement,
        preset: FilenamePreset,
        showVariablesCallback: () => void
    ): void {
        const formButtons = containerEl.querySelector(
            ".image-converter-form-buttons"
        );

        const settingWrapper = containerEl.createDiv("image-converter-custom-template-setting-wrapper");

        const customTemplateSetting = new Setting(settingWrapper)
            .setName("Custom imagename")
            .setClass("image-converter-custom-template-setting");

        const inputContainer = customTemplateSetting.controlEl.createDiv("image-converter-input-button-container");

        // Add text input
        let customTemplateText: TextComponent | undefined;
        customTemplateSetting.addText((text) => {
            customTemplateText = text;
            text.setPlaceholder("e.g., {notename}-{timestamp}")
                .setValue(preset.customTemplate || "")
                .onChange((value) => {
            preset.customTemplate = value;
                    schedulePreviewUpdate();
                });
            text.inputEl.setAttr('spellcheck', 'false');
            return text;
        });

        new ButtonComponent(inputContainer)
            .setIcon("help-circle")
            .setTooltip("Show available variables")
            .onClick(showVariablesCallback);

        // Add preview area
        const previewContainer = settingWrapper.createDiv("image-converter-preview-container");
        previewContainer.createDiv({ text: 'Preview:', cls: 'image-converter-preview-label' }); // Use previewLabel here
        const previewEl = previewContainer.createDiv('image-converter-preview-path');

        const updatePreview = async () => {
            if (!customTemplateText) return;

            const templateValue = customTemplateText.getValue();
            if (!templateValue) {
                previewEl.removeClass("is-error");
                previewEl.empty();
                return;
            }

            try {
                const ctx = this.previewContext.getPreviewContext();
                // What saving would refuse, such as a misspelt variable
                const validation = this.plugin.variableProcessor.validateTemplate(templateValue, ctx);
                if (!validation.valid) {
                    previewEl.addClass("is-error");
                    previewEl.setText(validation.errors.join(" "));
                    return;
                }
                // An error shown for the template before would stay on screen while this one loads
                if (previewEl.hasClass("is-error")) {
                    previewEl.removeClass("is-error");
                    previewEl.setText("…");
                }
                // {counter:N} shows the number the next image gets; showing it takes none
                const counter = hasCounter(templateValue)
                    ? await this.plugin.folderAndFilenameManagement.previewCounter(templateValue, ctx)
                    : undefined;
                const processedPath = await this.plugin.variableProcessor.processTemplate(templateValue, { ...ctx, counter });
                // A later update may have run while this one waited: it shows the template as it is now
                if (customTemplateText.getValue() !== templateValue) return;
                previewEl.removeClass("is-error");
                previewEl.setText(processedPath);
            } catch (error) {
                console.error('Preview generation error:', error);
                // Logged even when a later update has replaced this one, which then shows nothing of it
                if (customTemplateText.getValue() !== templateValue) return;
                previewEl.removeClass("is-error");
                previewEl.setText('Error generating preview');
            }
        };
        // Templates such as {MD5:image} read the whole preview image, so wait until typing pauses.
        const schedulePreviewUpdate = debounce(() => void updatePreview(), 300, true);

        // Initial preview update
        void updatePreview();

        new Setting(settingWrapper)
            .setName("If an output file already exists")
            .setDesc("Choose how to handle filename conflicts")
            .addDropdown((dropdown) => {
                dropdown
                    .addOptions({
                        reuse: "Reuse existing file in vault (if any)",
                        increment: "Add number suffix (-1, -2, etc.)",
                    })
                    .setValue(preset.conflictResolution || "reuse")
                    .onChange((value: "reuse" | "increment") => {
                        preset.conflictResolution = value;
                    });
            });

        if (formButtons) {
            containerEl.insertBefore(settingWrapper, formButtons);
        } else {
            containerEl.appendChild(settingWrapper);
        }
    }
}
