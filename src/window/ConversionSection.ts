import { App } from "obsidian";
import type ImageConverterPlugin from "../main";
import { ConversionModule } from "../modules/ConversionModule";
import { getChangedRows, summarizeConversion, useSupportedSpeed } from "../modules/conversionOptions";
import { ConversionToolSettings } from "../settings/presets/ConversionToolSettings";
import type { ConversionOptions } from "../settings/types";
import { getMissingTool } from "../utils/convertImage";
import type { WindowModule } from "./ImageWindow";
import type { ResolvedPreset } from "./presetChoices";

const TOOL_KEYS = ["pngquantExecutablePath", "ffmpegExecutablePath", "detectedEncoder"];

/** Conversion options being edited and the preset they started from. */
export class ConversionSection implements WindowModule {
    readonly title = "Conversion";
    options: ConversionOptions;
    patterns: string;
    private baseline: ConversionOptions;

    constructor(
        private readonly app: App,
        private readonly plugin: ImageConverterPlugin,
        preset: ResolvedPreset,
        private readonly onChange: () => void
    ) {
        this.baseline = preset.options;
        this.options = { ...preset.options };
        this.patterns = preset.patterns;
    }

    usePreset({ options, patterns }: ResolvedPreset): void {
        this.baseline = options;
        this.options = { ...options };
        this.patterns = patterns;
    }

    /** Uses the preset as it is now, keeping the options changed here. Tool paths always come from the settings. */
    updatePreset(preset: ResolvedPreset): void {
        const { baseline } = this;
        const changed = Object.entries(this.options).filter(([key, value]) =>
            !TOOL_KEYS.includes(key) && value !== baseline[key as keyof ConversionOptions]);
        this.usePreset(preset);
        Object.assign(this.options, Object.fromEntries(changed));
        useSupportedSpeed(this.options);
    }

    reset(): void {
        this.options = { ...this.baseline };
    }

    readonly summary = (): string => summarizeConversion(this.options);

    readonly changes = (): number => getChangedRows(this.options, this.baseline).length;

    getMissingTool(): string | null {
        return getMissingTool(this.options, this.plugin.settings);
    }

    readonly render = (containerEl: HTMLElement): void => {
        const { options, baseline } = this;
        const tools = new ConversionToolSettings(this.app, this.plugin, options, null, () => {
            baseline.detectedEncoder = options.detectedEncoder;
            useSupportedSpeed(baseline);
            conversion.refreshFormatOptions();
            this.onChange();
        });
        const conversion = new ConversionModule(options, {
            baseline,
            revertDefaults: this.plugin.settings,
            renderTools: (toolsEl) => { if (this.getMissingTool()) tools.render(toolsEl); },
            onChange: this.onChange,
        });
        conversion.render(containerEl);
    };
}
