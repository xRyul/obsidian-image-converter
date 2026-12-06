import { Setting, ButtonComponent, TextComponent, debounce } from "obsidian";
import ImageConverterPlugin from "../../main";
import { SettingsPreviewContext } from "../SettingsPreviewContext";
import { PresetUIState } from "../presetUIState";
import { FolderPresetType, FolderPreset } from "../types";
import { t } from "../../i18n";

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
            SUBFOLDER: t("folderPresetForm.locationSubfolder"),
            CUSTOM: t("folderPresetForm.locationCustom"),
        };

        // Options for the dropdown when editing an existing preset (includes all options)
        const existingPresetOptions = {
            DEFAULT: t("folderPresetForm.locationDefault"),
            ROOT: t("folderPresetForm.locationRoot"),
            CURRENT: t("folderPresetForm.locationCurrent"),
            ...newPresetOptions, // Include the options for new presets
        };

        new Setting(formContainer)
            .setName(t("folderPresetForm.location"))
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
                .setName(t("folderPresetForm.subfolderName"))
                .setDesc(t("folderPresetForm.subfolderNameDesc"))
                .setClass("image-converter-subfolder-name-setting");

            const inputContainer = subfolderNameSetting.controlEl.createDiv("image-converter-input-button-container");

            let subfolderTemplateText: TextComponent | undefined;
            subfolderNameSetting.addText((text) => {
                subfolderTemplateText = text;
                text.setPlaceholder(t("folderPresetForm.templatePlaceholder"))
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
                .setTooltip(t("folderPresetForm.showAvailableVariables"))
                .onClick(showVariablesCallback);

            const previewContainer = wrapper.createDiv("image-converter-preview-container");
            previewContainer.createDiv({ text: t("folderPresetForm.previewLabel"), cls: 'image-converter-preview-label' });
            const previewEl = previewContainer.createDiv('image-converter-preview-path');

            const updatePreview = async () => {
                if (!subfolderTemplateText) return;

                const templateValue = subfolderTemplateText.getValue();
                if (!templateValue) {
                    previewEl.removeClass("is-error");
                    previewEl.empty();
                    return;
                }

                try {
                    const ctx = this.previewContext.getPreviewContext();
                    // What saving would refuse, such as "..", or a misspelt variable
                    const validation = this.plugin.folderAndFilenameManagement.validateFolderTemplate(templateValue, ctx, "note");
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
                    const processedPath = await this.plugin.variableProcessor.processTemplate(templateValue, ctx);
                    // A later update may have run while this one waited: it shows the template as it is now
                    if (subfolderTemplateText?.getValue() !== templateValue) return;
                    previewEl.removeClass("is-error");
                    previewEl.setText(processedPath);
                } catch (error) {
                    console.error('Preview generation error:', error);
                    // Logged even when a later update has replaced this one, which then shows nothing of it
                    if (subfolderTemplateText?.getValue() !== templateValue) return;
                    previewEl.removeClass("is-error");
                    previewEl.setText(t("folderPresetForm.errorGeneratingPreview"));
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
                .setName(t("folderPresetForm.customPath"))
                .setDesc(t("folderPresetForm.customPathDesc"))
                .setClass("image-converter-custom-template-setting");

            const inputContainer = customPathSetting.controlEl.createDiv("image-converter-input-button-container");

            let customTemplateText: TextComponent | undefined;
            customPathSetting.addText((text) => {
                customTemplateText = text;
                text.setPlaceholder(t("folderPresetForm.templatePlaceholder"))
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
                .setTooltip(t("folderPresetForm.showAvailableVariables"))
                .onClick(showVariablesCallback);

            const previewContainer = wrapper.createDiv("image-converter-preview-container");
            previewContainer.createDiv({ text: t("folderPresetForm.previewLabel"), cls: 'image-converter-preview-label' });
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
                    // What saving would refuse, such as "..", or a misspelt variable
                    const validation = this.plugin.folderAndFilenameManagement.validateFolderTemplate(templateValue, ctx, "vault");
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
                    const processedPath = await this.plugin.variableProcessor.processTemplate(templateValue, ctx);
                    // A later update may have run while this one waited: it shows the template as it is now
                    if (customTemplateText?.getValue() !== templateValue) return;
                    previewEl.removeClass("is-error");
                    previewEl.setText(processedPath);
                } catch (error) {
                    console.error('Preview generation error:', error);
                    // Logged even when a later update has replaced this one, which then shows nothing of it
                    if (customTemplateText?.getValue() !== templateValue) return;
                    previewEl.removeClass("is-error");
                    previewEl.setText(t("folderPresetForm.errorGeneratingPreview"));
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
