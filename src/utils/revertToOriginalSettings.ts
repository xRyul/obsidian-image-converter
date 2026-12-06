import { Setting } from "obsidian";
import type ImageConverterPlugin from "../main";
import { BatchWindow, RevertToOriginalValues, getBatchWindowRevertValues, setBatchWindowRevertValues } from "./keepOriginal";
import { t } from "../i18n";

/**
 * Draws "Revert to original if larger" into containerEl, and "Minimum compression savings (KB)"
 * while it is on. Empties containerEl first. Calls onChange with the values after each change it
 * accepts: a minimum that is not a number of 0 or more is left out.
 */
export function renderRevertToOriginalSettings(
    containerEl: HTMLElement,
    values: RevertToOriginalValues,
    onChange: (values: RevertToOriginalValues) => void | Promise<void>
): void {
    containerEl.empty();
    // Only these two: values can be a window's whole settings, and onChange must not hand back the rest as it was here
    let current: RevertToOriginalValues = {
        revertToOriginalIfLarger: values.revertToOriginalIfLarger,
        minimumCompressionSavingsInKB: values.minimumCompressionSavingsInKB,
    };

    new Setting(containerEl)
        .setName(t("utils.revert.revertToOriginalIfLarger"))
        .setDesc(t("utils.revert.revertToOriginalIfLargerDesc"))
        .addToggle((toggle) => toggle
            .setValue(current.revertToOriginalIfLarger)
            .onChange(async (revertToOriginalIfLarger) => {
                current = { ...current, revertToOriginalIfLarger };
                await onChange(current);
                renderRevertToOriginalSettings(containerEl, current, onChange);
            }));

    if (!current.revertToOriginalIfLarger) return;

    new Setting(containerEl)
        .setName(t("utils.revert.minimumCompressionSavings"))
        .setDesc(t("utils.revert.minimumCompressionSavingsDesc"))
        .addText((text) => {
            text.setPlaceholder("30")
                .setValue(String(current.minimumCompressionSavingsInKB))
                .onChange(async (value) => {
                    const savingsKB = Number(value);
                    if (value.trim() === "" || !Number.isFinite(savingsKB) || savingsKB < 0) return;
                    current = { ...current, minimumCompressionSavingsInKB: savingsKB };
                    await onChange(current);
                });
            text.inputEl.setAttr("spellcheck", "false");
        });
}

/** Draws a batch window's "Revert to original if larger", and saves a change as the window's other options do. */
export function renderBatchRevertToOriginalSettings(containerEl: HTMLElement, plugin: ImageConverterPlugin, window: BatchWindow): void {
    renderRevertToOriginalSettings(containerEl, getBatchWindowRevertValues(plugin.settings, window), async (values) => {
        setBatchWindowRevertValues(plugin.settings, window, values);
        await plugin.saveSettings();
    });
}
