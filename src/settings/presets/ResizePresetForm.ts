import { Notice, Setting, TextComponent } from "obsidian";
import { NonDestructiveResizePreset, ResizeDimension, ResizeScaleMode, ResizeUnits } from "../NonDestructiveResizeSettings";
import { DEFAULT_LINK_SIZE, LINK_SIZE_OPTIONS, LinkSize } from "../../utils/linkSize";

/** Form fields of a non-destructive resize preset. */
export class ResizePresetForm {
    renderResizePresetFormFields(formContainer: HTMLElement, preset: NonDestructiveResizePreset): void {
        // Resize Dimension (Dropdown)
        new Setting(formContainer)
            .setName("Resize dimension")
            .setDesc("Choose how to resize the image")
            .addDropdown((dropdown) => {
                dropdown
                    .addOptions({
                        "none": "None",
                        "width": "Width",
                        "height": "Height",
                        "both": "WidthxHeight (Custom)",
                        ["longest-edge"]: "Longest edge",
                        ["shortest-edge"]: "Shortest edge",
                        ["original-width"]: "Apply original image width",
                        ["original-height"]: "Apply original image height",
                        ["editor-max-width"]: "Fit editor max-width"
                    })
                    .setValue(preset.resizeDimension)
                    .onChange((value: ResizeDimension) => {
                        preset.resizeDimension = value;
                        this.updateResizePresetFormFields(formContainer, preset);
                    });
            });

        this.updateResizePresetFormFields(formContainer, preset);
    }

    updateResizePresetFormFields(
        formContainer: HTMLElement,
        preset: NonDestructiveResizePreset
    ): void {
        // Remove existing settings (except Resize Dimension)
        formContainer
            .querySelectorAll(
                ".image-converter-resize-width-setting, .image-converter-resize-height-setting, .image-converter-resize-custom-setting, .image-converter-resize-scale-mode-setting, .image-converter-resize-respect-width-setting, .image-converter-resize-units-setting, .image-converter-maintain-aspect-ratio-setting, .image-converter-resize-longest-edge-setting, .image-converter-resize-shortest-edge-setting, .image-converter-resize-editor-max-width-value-setting, .image-converter-resize-link-size-setting"
            )
            .forEach((el) => el.remove());

        // Find the Save/Cancel buttons
        const buttonContainer = formContainer.querySelector(
            ".image-converter-form-buttons"
        );

        // Helper function to add input settings
        const addInputSetting = (
            name: string,
            classname: string,
            value: number | undefined,
            onChange: (value: string) => void,
            addUnits = false
        ) => {
            const newSetting = new Setting(formContainer)
                .setName(name)
                .setClass(classname)
                .addText((text) => {
                    text.setValue(value?.toString() || "")
                        .onChange(onChange);

                    // Set placeholder using text component
                    text.setPlaceholder(
                        preset.resizeUnits === "percentage"
                            ? `${name} (%)`
                            : `${name} (px)`
                    );
                });

            // Add units dropdown next to input field if required
            if (addUnits) {
                newSetting.addDropdown((dropdown) => {
                    dropdown
                        .addOptions({
                            pixels: "px",
                            percentage: "%",
                        })
                        .setValue(preset.resizeUnits)
                        .onChange((value: ResizeUnits) => {
                            preset.resizeUnits = value;
                            // Update placeholder
                            const textComponent = newSetting.components[0] as TextComponent;
                            textComponent.setPlaceholder(
                                value === "percentage" ? `${name} (%)` : `${name} (px)`
                            );
                        });
                    dropdown.selectEl.addClass("image-converter-resize-units-dropdown");
                });
            }

            if (buttonContainer) {
                formContainer.insertBefore(
                    newSetting.settingEl,
                    buttonContainer
                );
            }
            return newSetting;
        };

        // Add settings based on selection
        let customValueSetting: Setting | undefined;
        let editorMaxWidthValueSetting: Setting | undefined;

        switch (preset.resizeDimension) {
            case "width":
                addInputSetting(
                    "Width",
                    "image-converter-resize-width-setting",
                    preset.width,
                    (value) => {
                        const parsedValue = parseFloat(value);
                        preset.width = isNaN(parsedValue)
                            ? undefined
                            : parsedValue;
                    },
                    true // Add units dropdown
                )
                    .setDesc("Set new custom width"); // Add description here
                break;
            case "height":
                addInputSetting(
                    "Height",
                    "image-converter-resize-height-setting",
                    preset.height,
                    (value) => {
                        const parsedValue = parseFloat(value);
                        preset.height = isNaN(parsedValue)
                            ? undefined
                            : parsedValue;
                    },
                    true // Add units dropdown
                )
                    .setDesc("Set new custom height"); // Add description here
                break;
            case "longest-edge":
                addInputSetting(
                    "Longest edge",
                    "image-converter-resize-longest-edge-setting",
                    preset.longestEdge,
                    (value) => {
                        const parsedValue = parseFloat(value);
                        preset.longestEdge = isNaN(parsedValue)
                            ? undefined
                            : parsedValue;
                    },
                    true // Add units dropdown
                )
                    .setDesc("Plugin automatically reads the original image dimensions and applies the provided value to the longer of the width or height. The other dimension is then calculated automatically if 'maintain aspect ratio' is enabled."); // Add description here
                break;
            case "shortest-edge":
                addInputSetting(
                    "Shortest edge",
                    "image-converter-resize-shortest-edge-setting",
                    preset.shortestEdge,
                    (value) => {
                        const parsedValue = parseFloat(value);
                        preset.shortestEdge = isNaN(parsedValue)
                            ? undefined
                            : parsedValue;
                    },
                    true // Add units dropdown
                )
                    .setDesc("Plugin automatically reads the original image dimensions and applies the provided value to the shorter of the width or height. The other dimension is then calculated automatically if 'maintain aspect ratio' is enabled."); // Add description here
                break;
            case "both":
                customValueSetting = new Setting(formContainer)
                    .setName("Custom value")
                    .setClass("image-converter-resize-custom-setting")
                    .addText((text) => {
                        text.setValue(preset.customValue || "")
                            .onChange((value) => {
                                // Basic validation for custom value format
                                if (
                                    /^\|?\d*(?:\.\d+)?(?:x\d*(?:\.\d+)?)?%?$/.test(
                                        value
                                    ) ||
                                    (preset.resizeUnits === "percentage" &&
                                        /^\d*(?:\.\d+)?x\d*(?:\.\d+)?%$/.test(
                                            value
                                        ))
                                ) {
                                    preset.customValue = value;
                                } else {
                                    new Notice(
                                        "Invalid custom value format. Use |widthxheight or percentage format (e.g., 50x75%)."
                                    );
                                }
                            });
                        // Set placeholder for customValueSetting correctly
                        text.setPlaceholder(
                            preset.resizeUnits === "percentage"
                                ? "e.g. 50x75"
                                : "widthxheight"
                        );
                    })
                    .setDesc("Set both width and height using the format |widthxheight (e.g., 300x200) or percentage format (e.g., 50x75). This does not preserve aspect ratio.");
                if (buttonContainer) {
                    formContainer.insertBefore(
                        customValueSetting.settingEl,
                        buttonContainer
                    );
                }
                break;
            case "editor-max-width":
                editorMaxWidthValueSetting = new Setting(formContainer)
                    .setName("Max width value")
                    .setClass(
                        "image-converter-resize-editor-max-width-value-setting"
                    )
                    .addText((text) => {
                        text.setValue(
                            preset.editorMaxWidthValue?.toString() || ""
                        )
                            .onChange((value) => {
                                const parsedValue = parseFloat(value);
                                preset.editorMaxWidthValue = isNaN(parsedValue)
                                    ? undefined
                                    : parsedValue;
                            });
                        // Set placeholder based on selected units
                        text.setPlaceholder(
                            preset.resizeUnits === "percentage"
                                ? "e.g. 50%"
                                : "e.g. 200px"
                        );
                    })
                    .addDropdown((dropdown) => {
                        dropdown
                            .addOptions({
                                pixels: "px",
                                percentage: "%",
                            })
                            .setValue(preset.resizeUnits)
                            .onChange((value: ResizeUnits) => {
                                preset.resizeUnits = value;
                                // Update placeholder (using optional chaining)
                                (editorMaxWidthValueSetting?.components[0] as TextComponent)?.setPlaceholder(
                                    value === "percentage"
                                        ? "e.g. 50%"
                                        : "e.g. 200px"
                                );
                            });
                        dropdown.selectEl.addClass(
                            "image-converter-resize-units-dropdown"
                        );
                    })
                    .setDesc("Set the maximum width of the image to fit within the editor's width. You can specify a percentage or a fixed pixel value.");
                if (buttonContainer) {
                    formContainer.insertBefore(
                        editorMaxWidthValueSetting.settingEl,
                        buttonContainer
                    );
                }
                break;
        }

        // Add Maintain Aspect Ratio toggle (only when resizeDimension is not "none" or "both")
        let aspectToggle: Setting | undefined = undefined;
        if (
            preset.resizeDimension !== "none" &&
            preset.resizeDimension !== "both"
        ) {
            aspectToggle = new Setting(formContainer)
                .setName("Maintain aspect ratio")
                .setClass("image-converter-maintain-aspect-ratio-setting")
                .setDesc(
                    "Preserve the image's original proportions when resizing."
                )
                .addToggle((toggle) => {
                    toggle
                        .setValue(preset.maintainAspectRatio)
                        .onChange((value) => {
                            preset.maintainAspectRatio = value;
                        });
                });

            if (buttonContainer) {
                formContainer.insertBefore(
                    aspectToggle.settingEl,
                    buttonContainer
                );
            }
        }

        // Hide aspect ratio toggle for specific resize dimensions
        if (
            preset.resizeDimension === "original-width" ||
            preset.resizeDimension === "original-height" ||
            preset.resizeDimension === "editor-max-width"
        ) {
            aspectToggle?.settingEl.hide();
        } else {
            aspectToggle?.settingEl.show(); // Make sure to show it otherwise
        }

        // Hide settings if not selected
        if (preset.resizeDimension !== "editor-max-width") {
            editorMaxWidthValueSetting?.settingEl.hide();
        }

        // Scale Mode Setting (only when resizeDimension is not "none", "original-width", "original-height", or "editor-max-width")
        if (
            preset.resizeDimension !== "none" &&
            preset.resizeDimension !== "original-width" &&
            preset.resizeDimension !== "original-height" &&
            preset.resizeDimension !== "editor-max-width"
        ) {
            const scaleModeSetting = new Setting(formContainer)
                .setName("Scale mode")
                .setClass("image-converter-resize-scale-mode-setting")
                .setDesc(
                    "Controls how images are adjusted relative to target size:\n- Auto: adjusts image to fit specified dimensions\n- Reduce only: only shrinks images larger than target\n- Enlarge only: only enlarges images smaller than target"
                )
                .addDropdown((dropdown) => {
                    dropdown
                        .addOptions({
                            auto: "Auto",
                            reduce: "Reduce Only",
                            enlarge: "Enlarge Only",
                        })
                        .setValue(preset.resizeScaleMode)
                        .onChange((value: ResizeScaleMode) => {
                            preset.resizeScaleMode = value;
                        });
                });

            if (buttonContainer) {
                formContainer.insertBefore(
                    scaleModeSetting.settingEl,
                    buttonContainer
                );
            }
        }

        // Respect Editor Max Width Toggle (not applicable for "editor-max-width")
        if (preset.resizeDimension !== "editor-max-width" && preset.resizeDimension !== "none") {
            const respectWidthToggle = new Setting(formContainer)
                .setName("Respect editor max width")
                .setClass("image-converter-resize-respect-width-setting")
                .setDesc(
                    "When calculating dimensions, prevent the image from exceeding the editor's width."
                )
                .addToggle((toggle) => {
                    toggle
                        .setValue(preset.respectEditorMaxWidth)
                        .onChange((value) => {
                            preset.respectEditorMaxWidth = value;
                        });
                });

            if (buttonContainer) {
                formContainer.insertBefore(
                    respectWidthToggle.settingEl,
                    buttonContainer
                );
            }
        }

        // What the link gets. A custom width and height are both written, so there is no choice
        if (preset.resizeDimension !== "none" && preset.resizeDimension !== "both") {
            const linkSizeSetting = new Setting(formContainer)
                .setName("Size saved in the link")
                .setClass("image-converter-resize-link-size-setting")
                .setDesc(
                    "Width only keeps the image in proportion, as Obsidian's own resize does. An image the preset stretches gets its height too."
                )
                .addDropdown((dropdown) => {
                    dropdown
                        .addOptions(LINK_SIZE_OPTIONS)
                        .setValue(preset.linkSize ?? DEFAULT_LINK_SIZE)
                        .onChange((value: LinkSize) => {
                            preset.linkSize = value;
                        });
                });

            if (buttonContainer) {
                formContainer.insertBefore(
                    linkSizeSetting.settingEl,
                    buttonContainer
                );
            }
        }
    }
}
