import { Setting } from "obsidian";
import { FilenamePreset, ConversionPreset } from "../types";

export function addSkipPatternsSetting(
    containerEl: HTMLElement,
    preset: ConversionPreset | FilenamePreset,
    property: 'skipConversionPatterns' | 'skipRenamePatterns',
    title: string
): void {
    new Setting(containerEl)
        .setName(title)
        .setDesc(
            "Comma-separated list of patterns to skip (glob or regex). Regex patterns must be enclosed in `/` or `r/` or `regex:` E.g. do not process images which include word CAT in them /CAT/"
        )
        .setTooltip(
            "Supports multiple pattern types:\n\n" +
            "1. Glob patterns:\n" +
            "   *.png, draft-*, test-?.jpg\n" +
            "   * = any characters\n" +
            "   ? = single character\n\n" +
            "2. Regular expressions:\n" +
            "   /pattern/ or r/pattern/ or regex:pattern\n\n" +
            "Examples:\n" +
            " *.png (all PNG files)\n" +
            " draft-* (files starting with draft-)\n" +
            " /^IMG_\\d{4}\\./ (IMG_ followed by 4 digits)\n" +
            " r/\\.(jpe?g|png)$/ (files ending in .jpg/.jpeg/.png)\n" +
            " regex:^(draft|temp)- (files starting with draft- or temp-)"
        )
        .addTextArea((text) => {
            const value = property === 'skipConversionPatterns'
                ? (preset as ConversionPreset).skipConversionPatterns
                : (preset as FilenamePreset).skipRenamePatterns;
            text
                .setPlaceholder("e.g., *.png, draft-*, /^IMG_\\d{4}\\./)")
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
