import { Notice, SettingDefinitionGroup } from "obsidian";
import ImageConverterPlugin from "../../main";
import { LINK_SIZE_OPTIONS } from "../../utils/linkSize";
import { SettingChangeHandlers, SettingKey, SettingsSection, showReloadNotice } from "../settingsSection";

/** The "Drag & scroll resize" settings. */
export class ImageDragResizeSection implements SettingsSection {
    readonly onChange: SettingChangeHandlers = {
        isImageResizeEnbaled: (enabled) => showReloadNotice("Image resizing", enabled),
        disableObsidianImageSelectionOnClick: (disabled) => {
            new Notice(
                disabled
                    ? "Obsidian image selection disabled. Reload Obsidian to see changes."
                    : "Obsidian image selection enabled. Reload Obsidian to see changes.",
                5000
            );
        },
    };

    constructor(private readonly plugin: ImageConverterPlugin) {}

    getDefinition(): SettingDefinitionGroup<SettingKey> {
        const isEnabled = () => this.plugin.settings.isImageResizeEnbaled;
        return {
            type: "group",
            heading: "Drag & scroll resize",
            items: [
                {
                    name: "Enable drag & scroll resize",
                    control: { type: "toggle", key: "isImageResizeEnbaled" },
                },
                {
                    name: "Enable drag resize",
                    desc: "Allow resizing images by dragging edges of the image. This creates a new <DIV> under the image to show resizing HANDLES. But this might cause some incompatibility with certain themes and cause images to jump around.",
                    visible: isEnabled,
                    control: { type: "toggle", key: "isDragResizeEnabled" },
                },
                {
                    name: "Lock the aspect ratio when dragging",
                    desc: "Prevent accidental distortions of image aspect ratio when dragging to resize",
                    visible: () => isEnabled() && this.plugin.settings.isDragResizeEnabled,
                    control: { type: "toggle", key: "isDragAspectRatioLocked" },
                },
                {
                    name: "Enable scroll-wheel resize",
                    desc: "Allow resizing images using the scroll wheel",
                    visible: isEnabled,
                    control: { type: "toggle", key: "isScrollResizeEnabled" },
                },
                {
                    name: "Scroll-wheel modifier key",
                    desc: "Key that must be held while using scroll-wheel to resize",
                    visible: () => isEnabled() && this.plugin.settings.isScrollResizeEnabled,
                    control: {
                        type: "dropdown",
                        key: "scrollwheelModifier",
                        options: {
                            None: "None",
                            Shift: "Shift",
                            Control: "Control",
                            Alt: "Alt",
                            Meta: "Meta",
                        },
                    },
                },
                {
                    name: "Scroll-wheel resize sensitivity",
                    desc: "Adjust how sensitive the scroll-wheel resize is (0.01-1.0)",
                    visible: () => isEnabled() && this.plugin.settings.isScrollResizeEnabled,
                    control: { type: "slider", key: "resizeSensitivity", min: 0.01, max: 1, step: 0.01 },
                },
                {
                    name: "Size saved in the link",
                    desc: "What a drag or scroll resize writes in the image's link. Width only is what Obsidian's own resize saves, and keeps the image in proportion. An image you stretch gets its height too, so it stays stretched.",
                    visible: isEnabled,
                    control: { type: "dropdown", key: "resizeLinkSize", options: LINK_SIZE_OPTIONS },
                },
                {
                    name: "Disable Obsidian image selection on click",
                    desc: "Reveal the Markdown link and keep focus in the editor when clicking an internal image in live preview, while hiding Obsidian's native outline, resize corner, and image action buttons. Cursor placement follows the drop/paste cursor position setting.",
                    visible: isEnabled,
                    control: { type: "toggle", key: "disableObsidianImageSelectionOnClick" },
                },
                {
                    name: "Cursor position during resize",
                    desc: "Where to place the cursor when resizing an image. Note: 'don't move cursor' - will try to keep your exisiting cursor in place but if you DRAG-RESIZE and cursor is still over the image when you finish resizing, it will get the text selected.",
                    visible: isEnabled,
                    control: {
                        type: "dropdown",
                        key: "resizeCursorLocation",
                        options: {
                            front: "At the front of the link",
                            back: "At the back of the link",
                            below: "1 Line below the image",
                            none: "Don't move Cursor",
                        },
                    },
                },
                {
                    name: "Allow resizing in reading mode",
                    desc: "Non-destructive resizing in reading mode is only visual, thus if it is too distractive you can disable it.",
                    visible: isEnabled,
                    control: { type: "toggle", key: "isResizeInReadingModeEnabled" },
                },
            ],
        };
    }
}
