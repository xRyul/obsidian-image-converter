import { Notice, Setting, setIcon } from "obsidian";
import ImageConverterPlugin from "../../main";
import { addInfoIcon } from "../../utils/settingInfo";
import { PresetUIState } from "../presetUIState";

/** The collapsible "Image alignment" settings. */
export class ImageAlignmentSection {
    constructor(
        private readonly plugin: ImageConverterPlugin,
        private readonly presetUIState: PresetUIState,
        private readonly refresh: () => void
    ) {}

    renderImageAlignmentSettingsSection(containerEl: HTMLElement): void {
        // --- Image Alignment Settings Section ---
        const imageAlignmentSection = containerEl.createDiv("image-converter-settings-section");
        imageAlignmentSection.addClass("image-alignment-settings-section");

        // Conditionally add 'image-alignment-enabled' class
        if (this.plugin.settings.isImageAlignmentEnabled) {
            imageAlignmentSection.addClass("image-alignment-enabled");
        } else {
            imageAlignmentSection.removeClass("image-alignment-enabled");
        }

        // --- Clickable Header with Toggle ---
        const toggleAlignmentVisibilityEl = imageAlignmentSection.createDiv("settings-section-header");

        // Chevron Icon (for collapsing/expanding)
        const alignmentChevronIcon = toggleAlignmentVisibilityEl.createEl("i");
        setIcon(alignmentChevronIcon, "chevron-down");
        alignmentChevronIcon.addClass("settings-section-chevron-icon");

        // Section Title
        toggleAlignmentVisibilityEl.createSpan({ text: "Image alignment", cls: "settings-section-title" });
        // // Clarification Text
        // toggleAlignmentVisibilityEl.createEl("span", {
        //     text: "For changes to take effect, please reload the app",
        //     cls: "settings-section-clarification-text"
        // });

        // Toggle Switch (integrated into header)
        const alignmentToggle = new Setting(toggleAlignmentVisibilityEl)
            .addToggle((toggle) =>
                toggle
                    .setValue(this.plugin.settings.isImageAlignmentEnabled)
                    .onChange(async (value) => {
                        this.plugin.settings.isImageAlignmentEnabled = value;
                        await this.plugin.saveSettings();
                        if (!value) {
                            new Notice("Image alignment disabled. Reload Obsidian to see changes.", 5000);
                        } else {
                            new Notice("Image alignment enabled. Reload Obsidian to see changes.", 5000);
                        }
                        this.refresh(); // Refresh the settings UI
                    })
            );
        alignmentToggle.settingEl.addClass("settings-section-toggle-button");

        // --- APPLY COLLAPSED STATE FROM UI STATE ---
        if (this.presetUIState.imageAlignmentSectionCollapsed) { // CHECK UI STATE
            imageAlignmentSection.addClass("settings-section-collapsed");
            setIcon(alignmentChevronIcon, "chevron-right"); // Ensure chevron is correct on initial render
        }

        toggleAlignmentVisibilityEl.onClickEvent((event: MouseEvent) => {
            event.stopPropagation();
            // TOGGLE UI STATE AND CLASS INDEPENDENTLY
            this.presetUIState.imageAlignmentSectionCollapsed = !this.presetUIState.imageAlignmentSectionCollapsed; // UPDATE UI STATE
            imageAlignmentSection.toggleClass("settings-section-collapsed", this.presetUIState.imageAlignmentSectionCollapsed); // APPLY CLASS BASED ON UI STATE

            if (this.presetUIState.imageAlignmentSectionCollapsed) { // CHECK UI STATE
                setIcon(alignmentChevronIcon, "chevron-right");
            } else {
                setIcon(alignmentChevronIcon, "chevron-down");
            }
        });

        if (this.plugin.settings.isImageAlignmentEnabled) { // Conditionally render cleanup options
            new Setting(imageAlignmentSection)
                .setName("Default alignment for new images")
                .setDesc("Automatically apply this alignment when inserting new images. Set to 'none' to disable.")
                .addDropdown(dropdown => dropdown
                    .addOptions({
                        'none': 'None',
                        'left': 'Left',
                        'center': 'Center',
                        'right': 'Right'
                    })
                    .setValue(this.plugin.settings.imageAlignmentDefaultAlignment)
                    .onChange(async (value: 'none' | 'left' | 'center' | 'right') => {
                        this.plugin.settings.imageAlignmentDefaultAlignment = value;
                        await this.plugin.saveSettings();
                    })
                );

            // --- Cache Location Setting ---
            new Setting(imageAlignmentSection)
                .setName("Image alignment cache location")
                .setDesc(
                    "Choose where to store the cache file for image alignments. " +
                    "Note: App reload required."
                )
                .then((setting) => addInfoIcon(
                    setting,
                    "If you use Obsidian Sync, it is strongly recommended to use the SAME location on all your devices to ensure consistent behavior. Default: Obsidian's config folder (syncable)."
                ))
                .addDropdown(dropdown => dropdown
                    .addOptions({
                        config: "Within config folder (syncable)",
                        plugin: "Within plugin folder (not syncable)",
                    })
                    .setValue(this.plugin.settings.imageAlignmentCacheLocation)
                    .onChange(async (value: "config" | "plugin") => {
                        this.plugin.settings.imageAlignmentCacheLocation = value;
                        await this.plugin.saveSettings();
                        this.plugin.ImageAlignmentManager?.updateCacheFilePath();
                        void this.plugin.ImageAlignmentManager?.loadCache();
                    })
                );

            new Setting(imageAlignmentSection) // Interval setting is now inside the collapsible section
                .setName("Image alignment cache cleanup interval")
                .setDesc(
                    "Interval (in minutes) to clean up redundant entries from image alignment cache. Default: 1 hour (0 to disable)"
                )
                .addSlider(slider => slider
                    .setLimits(0, 120, 5) // Min: 0, Max: 120, Step: 5 (minutes)
                    .setValue(this.plugin.settings.imageAlignmentCacheCleanupInterval / (60 * 1000))
                    .onChange(async (value) => {
                        const minutes = value;
                        this.plugin.settings.imageAlignmentCacheCleanupInterval = minutes * 60 * 1000;
                        await this.plugin.saveSettings();
                        this.plugin.ImageAlignmentManager?.scheduleCacheCleanup();
                    })
                );
        }
    }
}
