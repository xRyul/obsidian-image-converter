import { Notice, Setting, setIcon } from "obsidian";
import ImageConverterPlugin from "../../main";
import { addInfoIcon } from "../../utils/settingInfo";
import { PresetUIState } from "../presetUIState";

/** The collapsible "Image drag & resize" settings. */
export class ImageDragResizeSection {
    constructor(
        private readonly plugin: ImageConverterPlugin,
        private readonly presetUIState: PresetUIState,
        private readonly refresh: () => void
    ) {}

    renderImageDragResizeSettingsSection(containerEl: HTMLElement): void {
        // --- Image Drag & Resize Settings Section ---
        const imageDragResizeSection = containerEl.createDiv("image-converter-settings-section");
        imageDragResizeSection.addClass("image-drag-resize-settings-section");

        // Conditionally add 'image-drag-resize-enabled' class
        if (this.plugin.settings.isImageResizeEnbaled) {
            imageDragResizeSection.addClass("image-drag-resize-enabled");
        } else {
            imageDragResizeSection.removeClass("image-drag-resize-enabled");
        }

        // --- Clickable Header with Toggle ---
        const toggleDragResizeVisibilityEl = imageDragResizeSection.createDiv("settings-section-header");

        // Chevron Icon (for collapsing/expanding)
        const dragResizeChevronIcon = toggleDragResizeVisibilityEl.createEl("i");
        setIcon(dragResizeChevronIcon, "chevron-down");
        dragResizeChevronIcon.addClass("settings-section-chevron-icon");

        // Section Title
        toggleDragResizeVisibilityEl.createSpan({ text: "Drag & scroll resize", cls: "settings-section-title" });
        // // Clarification Text
        // toggleDragResizeVisibilityEl.createEl("span", {
        //     text: "For changes to take effect, please reload the app",
        //     cls: "settings-section-clarification-text"
        // });

        // Toggle Switch (integrated into header)
        const dragResizeToggle = new Setting(toggleDragResizeVisibilityEl)
            .addToggle((toggle) =>
                toggle
                    .setValue(this.plugin.settings.isImageResizeEnbaled)
                    .onChange(async (value) => {
                        this.plugin.settings.isImageResizeEnbaled = value;
                        await this.plugin.saveSettings();
                        if (!value) {
                            new Notice("Image resizing disabled. Reload Obsidian to see changes.", 5000);
                        } else {
                            new Notice("Image resizing enabled. Reload Obsidian to see changes.", 5000);
                        }
                        this.refresh(); // Refresh the settings UI
                    })
            );
        dragResizeToggle.settingEl.addClass("settings-section-toggle-button");

        // --- APPLY COLLAPSED STATE FROM UI STATE ---
        if (this.presetUIState.imageDragResizeSectionCollapsed) { // CHECK UI STATE
            imageDragResizeSection.addClass("settings-section-collapsed");
            setIcon(dragResizeChevronIcon, "chevron-right"); // Ensure chevron is correct on initial render
        }

        toggleDragResizeVisibilityEl.onClickEvent((event: MouseEvent) => {
            event.stopPropagation();
            // TOGGLE UI STATE AND CLASS INDEPENDENTLY
            this.presetUIState.imageDragResizeSectionCollapsed = !this.presetUIState.imageDragResizeSectionCollapsed; // UPDATE UI STATE
            imageDragResizeSection.toggleClass("settings-section-collapsed", this.presetUIState.imageDragResizeSectionCollapsed); // APPLY CLASS BASED ON UI STATE

            if (this.presetUIState.imageDragResizeSectionCollapsed) { // CHECK UI STATE
                setIcon(dragResizeChevronIcon, "chevron-right");
            } else {
                setIcon(dragResizeChevronIcon, "chevron-down");
            }
        });

        if (this.plugin.settings.isImageResizeEnbaled) { // Conditionally render cleanup options
            // --- Checkboxes for Drag and Scroll Resize ---
            new Setting(imageDragResizeSection)
                .setName("Enable drag resize")
                .setDesc("Allow resizing images by dragging edges of the image.")
                .then((setting) => addInfoIcon(setting, "This creates a new <DIV> under the image to show resizing HANDLES. But this might cause some incompatibility with certain themes and cause images to jump around."))
                .addToggle((toggle) =>
                    toggle
                        .setValue(this.plugin.settings.isDragResizeEnabled)
                        .onChange(async (value) => {
                            this.plugin.settings.isDragResizeEnabled = value;
                            await this.plugin.saveSettings();
                            // Force refresh to update visible options
                            this.refresh();                            
                        })
                );

            // Drag-resize specific settings - only show when drag resize is enabled
            if (this.plugin.settings.isDragResizeEnabled) {
                const apectRatioSettingsContainer = imageDragResizeSection.createDiv('fix-aspect-ratio-settings');

                new Setting(apectRatioSettingsContainer)
                    .setName('Lock the aspect ratio when dragging')
                    .setDesc('Prevent accidental distortions of image aspect ratio when dragging to resize')
                    .addToggle(toggle => toggle
                        .setValue(this.plugin.settings.isDragAspectRatioLocked)
                        .onChange(async (value) => {
                            this.plugin.settings.isDragAspectRatioLocked = value;
                            await this.plugin.saveSettings();

                        }));
            }


            new Setting(imageDragResizeSection)
                .setName('Enable scroll-wheel resize')
                .setDesc('Allow resizing images using the scroll wheel')
                .addToggle(toggle => toggle
                    .setValue(this.plugin.settings.isScrollResizeEnabled)
                    .onChange(async (value) => {
                        this.plugin.settings.isScrollResizeEnabled = value;
                        await this.plugin.saveSettings();
                        // Force refresh to update visible options
                        this.refresh();
                    }));


            // Scroll-wheel specific settings - only show when scroll-wheel resize is enabled
            if (this.plugin.settings.isScrollResizeEnabled) {
                const scrollSettingsContainer = imageDragResizeSection.createDiv('scroll-resize-settings');

                new Setting(scrollSettingsContainer)
                    .setName('Scroll-wheel modifier key')
                    .setDesc('Key that must be held while using scroll-wheel to resize')
                    .addDropdown(dropdown => dropdown
                        .addOptions({
                            'None': 'None',
                            'Shift': 'Shift',
                            'Control': 'Control',
                            'Alt': 'Alt',
                            'Meta': 'Meta'
                        })
                        .setValue(this.plugin.settings.scrollwheelModifier)
                        .onChange(async (value: "None" | "Shift" | "Control" | "Alt" | "Meta") => {
                            this.plugin.settings.scrollwheelModifier = value;
                            await this.plugin.saveSettings();
                        }));

                new Setting(scrollSettingsContainer)
                    .setName('Scroll-wheel resize sensitivity')
                    .setDesc('Adjust how sensitive the scroll-wheel resize is (0.01-1.0)')
                    .addSlider(slider => slider
                        .setLimits(0.01, 1, 0.01)
                        .setValue(this.plugin.settings.resizeSensitivity)
                        .onChange(async (value) => {
                            this.plugin.settings.resizeSensitivity = value;
                            await this.plugin.saveSettings();
                        }));
            }

            new Setting(imageDragResizeSection)
                .setName("Disable Obsidian image selection on click")
                .then((setting) => addInfoIcon(setting, "Reveal the Markdown link and keep focus in the editor when clicking an internal image in live preview, while hiding Obsidian's native outline, resize corner, and image action buttons. Cursor placement follows the drop/paste cursor position setting."))
                .setDesc("Reveal the Markdown link and keep focus in the editor when clicking an internal image in live preview, while hiding Obsidian's native outline, resize corner, and image action buttons. Cursor placement follows the drop/paste cursor position setting.")
                .addToggle((toggle) =>
                    toggle
                        .setValue(this.plugin.settings.disableObsidianImageSelectionOnClick)
                        .onChange(async (value) => {
                            this.plugin.settings.disableObsidianImageSelectionOnClick = value;
                            await this.plugin.saveSettings();
                            new Notice(
                                value
                                    ? "Obsidian image selection disabled. Reload Obsidian to see changes."
                                    : "Obsidian image selection enabled. Reload Obsidian to see changes.",
                                5000
                            );
                        })
                );

            // New Setting: Resize Cursor Location
            new Setting(imageDragResizeSection)
                .setName("Cursor position during resize")
                .then((setting) => addInfoIcon(setting, "Where to place the cursor when resizing an image. Note: 'don't move cursor' - will try to keep your exisiting cursor in place but if you DRAG-RESIZE and cursor is still over the image when you finish resizing, it will get the text selected."))
                .addDropdown((dropdown) => {
                    dropdown
                        .addOption("front", "At the front of the link")
                        .addOption("back", "At the back of the link")
                        .addOption("below", "1 Line below the image")
                        .addOption("none", "Don't move Cursor")
                        .setValue(this.plugin.settings.resizeCursorLocation)
                        .onChange(async (value: "front" | "back" | "below" | "none") => {
                            this.plugin.settings.resizeCursorLocation = value;
                            await this.plugin.saveSettings();
                        });
                });

            new Setting(imageDragResizeSection)
                .setName("Allow resizing in reading mode")
                .setDesc("Non-destructive resizing in reading mode is only visual, thus if it is too distractive you can disable it.")
                .addToggle((toggle) =>
                    toggle
                        .setValue(this.plugin.settings.isResizeInReadingModeEnabled)
                        .onChange(async (value) => {
                            this.plugin.settings.isResizeInReadingModeEnabled = value;
                            await this.plugin.saveSettings();
                        })
                );

        }
    }
}
