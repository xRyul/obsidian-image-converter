import { App } from "obsidian";
import ImageConverterPlugin from "../../main";
import { ConversionModule } from "../../modules/ConversionModule";
import { ConversionPreset } from "../types";
import { ConversionToolSettings } from "./ConversionToolSettings";

/** Connects the shared conversion form to the settings tab's tool controls. */
export class ConversionPresetForm {
    constructor(
        private readonly app: App,
        private readonly plugin: ImageConverterPlugin
    ) {}

    renderConversionPresetFormFields(formContainer: HTMLElement, preset: ConversionPreset, savedPreset: ConversionPreset | null): void {
        const tools = new ConversionToolSettings(this.app, this.plugin, preset, savedPreset, () => conversion.refreshFormatOptions());
        const conversion = new ConversionModule(preset, {
            revertDefaults: this.plugin.settings,
            renderTools: (containerEl) => tools.render(containerEl),
        });
        conversion.render(formContainer);
    }
}
