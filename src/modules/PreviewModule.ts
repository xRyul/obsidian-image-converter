import { App, TFile } from "obsidian";
import ImageConverterPlugin from "../main";
import { ConversionOptions } from "../settings/types";
import { convertImage } from "../utils/convertImage";
import { isInOutputFormat } from "../utils/keepOriginal";

const REFRESH_DELAY_MS = 250;

/** Shows the converted image while the preview module is open. */
export class PreviewModule {
    readonly title = "Preview";
    private containerEl: HTMLElement | null = null;
    private imageUrl: string | null = null;
    private timer: number | null = null;
    private latest = 0;

    constructor(
        private readonly app: App,
        private readonly plugin: ImageConverterPlugin,
        private readonly file: TFile,
        private readonly getOptions: () => ConversionOptions
    ) {}

    summary(): string {
        return "See the result before you convert";
    }

    render(containerEl: HTMLElement): void {
        this.containerEl = containerEl.createDiv("image-converter-window-preview");
        void this.draw();
    }

    /** Redraws after the options stop changing. */
    refresh(): void {
        if (!this.containerEl) return;
        if (this.timer !== null) window.clearTimeout(this.timer);
        this.timer = window.setTimeout(() => {
            this.timer = null;
            void this.draw();
        }, REFRESH_DELAY_MS);
    }

    unload(): void {
        this.latest++;
        if (this.timer !== null) window.clearTimeout(this.timer);
        this.timer = null;
        this.containerEl = null;
        this.releaseImage();
    }

    private async draw(): Promise<void> {
        const { containerEl } = this;
        const options = { ...this.getOptions() };
        const current = ++this.latest;
        if (!containerEl) return;

        const { outputFormat } = options;
        if (outputFormat === "AVIF" || outputFormat === "PNGQUANT") {
            this.showText("Preview not available for this format");
            return;
        }
        if (!this.imageUrl) this.showText("Generating preview…");

        try {
            const original = await this.app.vault.readBinary(this.file);
            const image = new File([original], this.file.name, { type: `image/${this.file.extension}` });
            const converted = await convertImage(this.plugin.imageProcessor, image, options, this.plugin.settings);
            // The options changed, or the preview was folded, while this one was made.
            if (current !== this.latest) return;
            if (!isInOutputFormat(converted, outputFormat)) {
                this.showText("This image could not be converted");
                return;
            }
            this.releaseImage();
            this.imageUrl = URL.createObjectURL(new Blob([converted]));
            containerEl.empty();
            const imageEl = containerEl.createEl("img", { attr: { src: this.imageUrl, alt: "Preview of the converted image" } });
            imageEl.onerror = () => this.showText("Obsidian cannot show this image");
        } catch (error) {
            if (current !== this.latest) return;
            console.error("Preview generation failed:", error);
            this.showText(`Preview failed: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    private showText(text: string): void {
        this.releaseImage();
        this.containerEl?.empty();
        this.containerEl?.createSpan({ text });
    }

    private releaseImage(): void {
        if (this.imageUrl) URL.revokeObjectURL(this.imageUrl);
        this.imageUrl = null;
    }
}
