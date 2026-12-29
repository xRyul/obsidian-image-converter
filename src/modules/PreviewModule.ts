import ImageConverterPlugin from "../main";
import { ConversionOptions } from "../settings/types";
import { convertImage } from "../utils/convertImage";
import { describeSmallSaving, getRevertPolicy, reasonToKeepOriginal } from "../utils/keepOriginal";

const REFRESH_DELAY_MS = 250;

/** Shows the converted image and its size while the preview module is open. */
export class PreviewModule {
    readonly title = "Preview";
    private containerEl: HTMLElement | null = null;
    private sizeEl: HTMLElement | null = null;
    private imageUrl: string | null = null;
    private timer: number | null = null;
    private latest = 0;

    constructor(
        private readonly plugin: ImageConverterPlugin,
        private readonly getImage: () => File | Promise<File>,
        private readonly getOptions: () => ConversionOptions,
        /** Whether the preset leaves the image as it is */
        private readonly isSkipped: () => boolean = () => false
    ) {}

    summary(): string {
        return "See the converted image and its size";
    }

    render(containerEl: HTMLElement): void {
        this.containerEl = containerEl.createDiv("image-converter-window-preview");
        this.sizeEl = containerEl.createDiv("image-converter-window-preview-size");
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
        this.sizeEl = null;
        this.releaseImage();
    }

    private async draw(): Promise<void> {
        const { containerEl } = this;
        const options = { ...this.getOptions() };
        const current = ++this.latest;
        if (!containerEl) return;

        if (this.isSkipped()) {
            this.showText("The preset leaves this image as it is");
            return;
        }
        const { outputFormat } = options;
        if (outputFormat === "AVIF" || outputFormat === "PNGQUANT") {
            this.showText("Preview not available for this format");
            return;
        }
        if (!this.imageUrl) this.showText("Generating preview…");

        try {
            const image = await this.getImage();
            const converted = await convertImage(this.plugin.imageProcessor, image, options, this.plugin.settings);
            // The options changed, or the preview was folded, while this one was made.
            if (current !== this.latest) return;
            const policy = getRevertPolicy(this.plugin.settings, options);
            const keepReason = reasonToKeepOriginal(image.size, converted, outputFormat, policy);
            if (keepReason === "notConverted") {
                this.showText("This image could not be converted");
                return;
            }
            this.releaseImage();
            this.imageUrl = URL.createObjectURL(new Blob([converted]));
            containerEl.empty();
            const imageEl = containerEl.createEl("img", { attr: { src: this.imageUrl, alt: "Preview of the converted image" } });
            imageEl.onerror = () => {
                containerEl.empty();
                containerEl.createSpan({ text: "Obsidian cannot show this image" });
            };
            const sizes = `${this.plugin.formatFileSize(image.size)} → ${this.plugin.formatFileSize(converted.byteLength)}`;
            this.sizeEl?.setText(keepReason ? `${sizes}. The original will be kept: ${describeSmallSaving(policy)}.` : sizes);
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
        this.sizeEl?.empty();
    }

    private releaseImage(): void {
        if (this.imageUrl) URL.revokeObjectURL(this.imageUrl);
        this.imageUrl = null;
    }
}
