import { Setting, ButtonComponent, TextComponent, debounce } from "obsidian";
import ImageConverterPlugin from "../../main";
import { SettingsPreviewContext } from "../SettingsPreviewContext";
import { PresetUIState } from "../presetUIState";
import { FolderPresetType, FolderPreset } from "../types";

/** Form fields of a folder preset. */
export class FolderPresetForm {
    constructor(
        private readonly plugin: ImageConverterPlugin,
        private readonly presetUIState: PresetUIState,
        private readonly previewContext: SettingsPreviewContext
    ) {}

    renderFolderPresetFormFields(
        formContainer: HTMLElement,
        preset: FolderPreset,
        isDefault: boolean,
        showVariablesCallback: () => void
    ): void {
        // Options for the dropdown when creating a new preset
        const newPresetOptions = {
            SUBFOLDER: "In subfolder under current note",
            CUSTOM: "Custom",
        };

        // Options for the dropdown when editing an existing preset (includes all options)
        const existingPresetOptions = {
            DEFAULT: "Default (Obsidian setting)",
            ROOT: "Root folder",
            CURRENT: "Same folder as current note",
            ...newPresetOptions, // Include the options for new presets
        };

        new Setting(formContainer)
            .setName("Location")
            .addDropdown((dropdown) => {
                dropdown
                    .addOptions(
                        isDefault || !this.presetUIState.folder.newPreset
                            ? existingPresetOptions
                            : newPresetOptions
                    )
                    .setValue(preset.type || "DEFAULT") // Default to "DEFAULT" for existing, "SUBFOLDER" for new
                    .onChange((value: FolderPresetType) => {
                        preset.type = value;
                        this.updateFolderPresetFormFields(
                            formContainer,
                            preset,
                            isDefault,
                            showVariablesCallback
                        );
                    });
                if (isDefault) dropdown.setDisabled(true);
            });

        this.updateFolderPresetFormFields(formContainer, preset, isDefault, showVariablesCallback);
    }

    updateFolderPresetFormFields(
        containerEl: HTMLElement,
        preset: FolderPreset,
        isDefault: boolean,
        showVariablesCallback: () => void
    ): void {
        const subfolderSetting = containerEl.querySelector(
            ".image-converter-subfolder-name-setting-wrapper" // Changed selector to target the wrapper
        );
        const customTemplateSetting = containerEl.querySelector(
            ".image-converter-custom-path-setting-wrapper" // Changed selector to target the wrapper
        );
        const formButtons = containerEl.querySelector(
            ".image-converter-form-buttons"
        );

        // Remove both subfolder and custom path settings (including previews)
        subfolderSetting?.remove();
        customTemplateSetting?.remove();

        if (preset.type === "SUBFOLDER") {
            const wrapper = containerEl.createDiv("image-converter-subfolder-name-setting-wrapper");

            const subfolderNameSetting = new Setting(wrapper)
                .setName("Subfolder name")
                .setDesc("Enter a custom subfolder name or path.")
                .setClass("image-converter-subfolder-name-setting");

            const inputContainer = subfolderNameSetting.controlEl.createDiv("image-converter-input-button-container");

            let subfolderTemplateText: TextComponent | undefined;
            subfolderNameSetting.addText((text) => {
                subfolderTemplateText = text;
                text.setPlaceholder("e.g., {YYYY}/{MM}/{imagename}")
                    .setValue(this.plugin.settings.subfolderTemplate)
                    .onChange(async (value) => {
                        this.plugin.settings.subfolderTemplate = value;
                        schedulePreviewUpdate();
                    });
                text.inputEl.setAttr('spellcheck', 'false');
                if (isDefault) text.setDisabled(true);
            });

            new ButtonComponent(inputContainer)
                .setIcon("help-circle")
                .setTooltip("Show available variables")
                .onClick(showVariablesCallback);

            const previewContainer = wrapper.createDiv("image-converter-preview-container");
            previewContainer.createDiv({ text: 'Preview:', cls: 'image-converter-preview-label' });
            const previewEl = previewContainer.createDiv('image-converter-preview-path');

            const updatePreview = async () => {
                if (!subfolderTemplateText) return;

                const templateValue = subfolderTemplateText.getValue();
                if (!templateValue) {
                    previewEl.empty();
                    return;
                }

                try {
                    const ctx = this.previewContext.getPreviewContext();
                    const processedPath = await this.plugin.variableProcessor.processTemplate(templateValue, ctx);
                    previewEl.setText(processedPath);
                } catch (error) {
                    console.error('Preview generation error:', error);
                    previewEl.setText('Error generating preview');
                }
            };
            const schedulePreviewUpdate = debounce(() => void updatePreview(), 300, true);

            void updatePreview();

            if (formButtons) {
                containerEl.insertBefore(wrapper, formButtons);
            } else {
                containerEl.appendChild(wrapper);
            }
        } else if (preset.type === "CUSTOM") {
            const wrapper = containerEl.createDiv("image-converter-custom-path-setting-wrapper");

            const customPathSetting = new Setting(wrapper)
                .setName("Custom path")
                .setDesc("Enter a custom path.")
                .setClass("image-converter-custom-template-setting");

            const inputContainer = customPathSetting.controlEl.createDiv("image-converter-input-button-container");

            let customTemplateText: TextComponent | undefined;
            customPathSetting.addText((text) => {
                customTemplateText = text;
                text.setPlaceholder("e.g., {YYYY}/{MM}/{imagename}")
                    .setValue(preset.customTemplate || "")
                    .onChange((value) => {
                            preset.customTemplate = value;
                        schedulePreviewUpdate();
                    });
                text.inputEl.setAttr('spellcheck', 'false');
                if (isDefault) text.setDisabled(true);
            });

            new ButtonComponent(inputContainer)
                .setIcon("help-circle")
                .setTooltip("Show available variables")
                .onClick(showVariablesCallback);

            const previewContainer = wrapper.createDiv("image-converter-preview-container");
            previewContainer.createDiv({ text: 'Preview:', cls: 'image-converter-preview-label' });
            const previewEl = previewContainer.createDiv('image-converter-preview-path');

            const updatePreview = async () => {
                if (!customTemplateText) return;

                const templateValue = customTemplateText.getValue();
                if (!templateValue) {
                    previewEl.empty();
                    return;
                }

                try {
                    const ctx = this.previewContext.getPreviewContext();
                    const processedPath = await this.plugin.variableProcessor.processTemplate(templateValue, ctx);
                    previewEl.setText(processedPath);
                } catch (error) {
                    console.error('Preview generation error:', error);
                    previewEl.setText('Error generating preview');
                }
            };
            const schedulePreviewUpdate = debounce(() => void updatePreview(), 300, true);

            void updatePreview();

            if (formButtons) {
                containerEl.insertBefore(wrapper, formButtons);
            } else {
                containerEl.appendChild(wrapper);
            }
        }
    }
}
