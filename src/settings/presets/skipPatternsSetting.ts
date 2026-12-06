import { Setting } from "obsidian";
import { FilenamePreset, ConversionPreset } from "../types";
import { t } from "../../i18n";

export function addSkipPatternsSetting(
    containerEl: HTMLElement,
    preset: ConversionPreset | FilenamePreset,
    property: 'skipConversionPatterns' | 'skipRenamePatterns',
    title: string
): void {
    new Setting(containerEl)
        .setName(title)
        .setDesc(t("skipPatterns.description"))
        .setTooltip(t("skipPatterns.tooltip"))
        .addTextArea((text) => {
            const value = property === 'skipConversionPatterns'
                ? (preset as ConversionPreset).skipConversionPatterns
                : (preset as FilenamePreset).skipRenamePatterns;
            text
                .setPlaceholder(t("skipPatterns.placeholder"))
                .setValue(value)
                .onChange(async (newValue) => {
                    const trimmedValue = newValue.trim() ? newValue : "";
                    if (property === 'skipConversionPatterns') {
                        (preset as ConversionPreset).skipConversionPatterns = trimmedValue;
                    } else {
                        (preset as FilenamePreset).skipRenamePatterns = trimmedValue;
                    }
                });
            text.inputEl.setAttr('spellcheck', 'false');
        });
}
