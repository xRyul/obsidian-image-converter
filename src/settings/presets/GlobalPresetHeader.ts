import { App, ButtonComponent, Menu, setIcon, setTooltip } from "obsidian";
import ImageConverterPlugin from "../../main";
import { ConfirmDialog } from "../modals/ConfirmDialog";
import { SaveGlobalPresetModal } from "../modals/SaveGlobalPresetModal";
import { SettingsTabActions } from "../settingsSection";
import { GlobalPreset } from "../types";
import {
    getChangedCategories,
    getSelectedGlobalPreset,
    listCategories,
    saveSelectionInGlobalPreset,
} from "./globalPresets";
import { PresetCategory } from "./presetCategories";
import { t } from "../../i18n";

/** The settings a preset sets, named so the panel says it leaves the rest of the tab alone. */
export const PRESET_SCOPE = "folder, filename, conversion, link format and resize";

/**
 * Puts a button's text in a span that can end in an ellipsis, so a long preset name shortens the
 * button instead of pushing the header's buttons onto a line of their own.
 */
function setShrinkingText(button: ButtonComponent, text: string): void {
    button.buttonEl.empty();
    button.buttonEl.addClass("image-converter-global-preset-shrink");
    button.buttonEl.createSpan({ cls: "image-converter-global-preset-button-text", text });
}

/**
 * The top of the Drop/paste preset panel: the global preset picker, whose tooltip says what it does.
 * Picking a card never changes the global preset. While the selection differs from what the preset
 * saved, the header offers Revert, Update and Save as new, and the tooltip says what differs.
 * With no preset selected it offers Save as new alone, so the picker's menu only lists presets.
 */
export class GlobalPresetHeader {
    private containerEl?: HTMLElement;
    /** The global preset menu while it is open. */
    private menu?: Menu;

    constructor(
        private readonly app: App,
        private readonly plugin: ImageConverterPlugin,
        private readonly tab: SettingsTabActions
    ) {}

    render(containerEl: HTMLElement): void {
        this.containerEl = containerEl;
        this.refresh();
    }

    /** Draws the header again from the settings, as picking a card needs. */
    refresh(): void {
        const { containerEl } = this;
        if (!containerEl) return;
        containerEl.empty();

        const selected = getSelectedGlobalPreset(this.plugin.settings);
        const changed = selected ? getChangedCategories(this.plugin.settings, selected) : [];

        const bar = containerEl.createDiv("image-converter-global-preset-bar");
        const picker = bar.createDiv("image-converter-global-preset-picker");
        setIcon(picker.createSpan({ cls: "image-converter-global-preset-icon" }), "layers");
        picker.createSpan({ cls: "image-converter-global-preset-label", text: t("globalPresetHeader.preset") });
        const menuButton = this.addMenuButton(picker, selected, changed);

        // What the preset does, or what differs from it, is the picker's tooltip and the button's
        // description rather than a line between the header and the categories. The tabs' change
        // dots and the Revert and Update buttons already show that something differs.
        const description = this.describe(selected, changed);
        setTooltip(picker, description);
        menuButton.setAttr("aria-description", description);

        const modified = selected !== undefined && changed.length > 0;
        // A selected preset that matches the selection has nothing to save
        if (!selected || modified) {
            const actions = bar.createDiv("image-converter-global-preset-actions");
            if (modified) {
                new ButtonComponent(actions)
                    .setButtonText(t("globalPresetHeader.revert"))
                    .setTooltip(t("globalPresetHeader.revertTooltip", { name: selected.name }))
                    .onClick(() => void this.tab.setControlValue("selectedGlobalPreset", selected.name));
                const update = new ButtonComponent(actions)
                    .setCta()
                    .setTooltip(t("globalPresetHeader.updateTooltip", { name: selected.name }))
                    .onClick(() => void this.updatePreset(selected));
                setShrinkingText(update, t("globalPresetHeader.updateNamed", { name: selected.name }));
            }
            new ButtonComponent(actions)
                .setButtonText(t("globalPresetHeader.saveAsNew"))
                .onClick(() => this.saveAsNewPreset());
        }
    }

    private describe(selected: GlobalPreset | undefined, changed: PresetCategory[]): string {
        if (selected && changed.length > 0) {
            const list = listCategories(changed);
            const capitalizedList = `${list.charAt(0).toUpperCase()}${list.slice(1)}`;
            return t(
                changed.length === 1 ? "globalPresetHeader.differsOne" : "globalPresetHeader.differsMany",
                { list: capitalizedList, name: selected.name }
            );
        }
        if (selected) {
            return t("globalPresetHeader.setsScope", { name: selected.name });
        }
        if (this.plugin.settings.globalPresets.length > 0) {
            return t("globalPresetHeader.pickPreset");
        }
        return t("globalPresetHeader.noPresets");
    }

    /**
     * The picker: a button that looks like a dropdown and opens Obsidian's menu, so the saved
     * presets and what to do with them share one themed list.
     */
    private addMenuButton(containerEl: HTMLElement, selected: GlobalPreset | undefined, changed: PresetCategory[]): HTMLButtonElement {
        const button = new ButtonComponent(containerEl);
        // Obsidian closes an open menu on mousedown, before the click, so a click on the button
        // would open it again. Note on pointerdown, which comes first, whether it was open.
        let menuWasOpen = false;
        button.buttonEl.addEventListener("pointerdown", () => {
            menuWasOpen = this.menu !== undefined;
        });
        setShrinkingText(button, selected?.name ?? t("globalPresetHeader.none"));
        button
            .setClass("dropdown")
            .onClick(() => {
                if (menuWasOpen) {
                    menuWasOpen = false;
                    return;
                }
                this.openMenu(button.buttonEl, selected, changed);
            });
        button.buttonEl.setAttr("aria-haspopup", "menu");
        return button.buttonEl;
    }

    /** Lists the saved global presets, with a check on the selected one, then Delete for that one. */
    private openMenu(buttonEl: HTMLElement, selected: GlobalPreset | undefined, changed: PresetCategory[]): void {
        const selectedValue = selected?.name ?? "";
        const menu = new Menu();
        const choices = [{ value: "", label: t("globalPresetHeader.none") }, ...this.plugin.settings.globalPresets.map(
            (preset) => ({ value: preset.name, label: preset.name })
        )];
        for (const { value, label } of choices) {
            menu.addItem((item) => item
                .setTitle(label)
                .setChecked(value === selectedValue)
                .onClick(() => {
                    if (value === selectedValue) return;
                    const select = () => void this.tab.setControlValue("selectedGlobalPreset", value);
                    if (selected && changed.length > 0) {
                        this.confirmSwitch(selected, changed, value ? `"${label}"` : t("globalPresetHeader.none"), select);
                    } else {
                        select();
                    }
                }));
        }
        if (selected) {
            menu.addSeparator();
            menu.addItem((item) => item
                .setTitle(t("globalPresetHeader.deleteNamed", { name: selected.name }))
                .setIcon("trash")
                .setWarning(true)
                .onClick(() => this.deletePreset(selected)));
        }
        menu.onHide(() => {
            if (this.menu === menu) this.menu = undefined;
        });
        this.menu = menu;
        // Under the button, lined up with its left edge
        const rect = buttonEl.getBoundingClientRect();
        menu.showAtPosition({ x: rect.left, y: rect.bottom }, buttonEl.doc);
    }

    /** Selecting another preset replaces picks the selected one never saved, so ask first. */
    private confirmSwitch(selected: GlobalPreset, changed: PresetCategory[], target: string, select: () => void): void {
        new ConfirmDialog(
            this.app,
            t("globalPresetHeader.switchTitle"),
            t(
                changed.length === 1 ? "globalPresetHeader.switchMessageOne" : "globalPresetHeader.switchMessageMany",
                { list: listCategories(changed), name: selected.name, target }
            ),
            t("globalPresetHeader.switch"),
            select
        ).open();
    }

    /** Saves the five selected presets in the selected global preset. */
    private async updatePreset(preset: GlobalPreset): Promise<void> {
        saveSelectionInGlobalPreset(this.plugin.settings, preset);
        await this.plugin.saveSettings();
        this.tab.update();
    }

    private saveAsNewPreset(): void {
        new SaveGlobalPresetModal(this.app, this.plugin, (presetName) => {
            const newPreset: GlobalPreset = {
                name: presetName,
                folderPreset: "",
                filenamePreset: "",
                conversionPreset: "",
                linkFormatPreset: "",
                resizePreset: "",
            };
            saveSelectionInGlobalPreset(this.plugin.settings, newPreset);
            this.plugin.settings.globalPresets.push(newPreset);
            // Selecting it changes none of the five presets: it holds the ones already selected
            void this.tab.setControlValue("selectedGlobalPreset", presetName);
        }).open();
    }

    /** Deletes the global preset and selects "None", keeping the five presets as they are. */
    private deletePreset(preset: GlobalPreset): void {
        const { settings } = this.plugin;
        new ConfirmDialog(
            this.app,
            t("globalPresetHeader.confirmDeleteTitle"),
            t("globalPresetHeader.confirmDeleteMessage", { name: preset.name }),
            t("globalPresetHeader.delete"),
            () => {
                settings.globalPresets = settings.globalPresets.filter((presetItem) => presetItem.name !== preset.name);
                settings.selectedGlobalPreset = "";
                void this.plugin.saveSettings().then(() => this.tab.update());
            }
        ).open();
    }
}
