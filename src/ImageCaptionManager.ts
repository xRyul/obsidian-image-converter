import { MarkdownView } from "obsidian"
import ImageConverterPlugin from "./main";

/**
 * Marks an image embed whose caption is hidden: one whose type is in "Skip caption extensions", or
 * whose alt is only its file path. The caption styles leave such an embed out. Its alt stays: it is
 * the image's alt text, which screen readers read and themes and CSS snippets select on (#230).
 */
export const NO_CAPTION_CLASS = 'image-converter-no-caption';

/**
 * Marks an image embed whose image has loaded. Its caption is then as wide as the image (styles.css).
 * Before, the image has no width, and a caption as wide would stand one word to a line (#372).
 */
export const IMAGE_LOADED_CLASS = 'image-converter-image-loaded';

export class ImageCaptionManager {
    private observer: MutationObserver | null = null;
    // Images with a load listener, so an image processed again before it loads does not get another
    private awaitingLoad = new WeakSet<HTMLImageElement>();

    constructor(private plugin: ImageConverterPlugin) {
        this.initializeObserver();
        this.applyCaptionStyles();
        this.applyCaptionClass();
    }

    initializeObserver() {
        // Cleanup existing observer if any
        this.cleanup();

        this.observer = new MutationObserver((mutations) => this.handleMutations(mutations));

        // Start observing with specific configuration
        this.startObserving();
    }

    private startObserving() {
        if (!this.observer) return;

        // Not class: Obsidian adds is-loaded with the image, which is a childList change, and class
        // changes come with every cursor move in the editor and every alignment change
        const config = {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['alt', 'src']
        };

        const activeView = this.plugin.app.workspace.getActiveViewOfType(MarkdownView);
        if (!activeView) return;

        this.observer.observe(activeView.contentEl, config);
    }

    /**
     * Processes each image embed as Obsidian draws it or changes its alt or src. Obsidian draws a
     * note lazily, section by section in Reading view and line by line in Live Preview, and an
     * embed's alt is its file path until it is processed, which the caption showed meanwhile.
     * - Embeds of any element count: Reading view draws them as spans, Live Preview as divs.
     * - The embeds a batch touches are processed in the observer's callback, which runs before the
     *   browser paints, and no batch is dropped.
     */
    private handleMutations(mutations: MutationRecord[]) {
        const embeds = new Set<HTMLElement>();
        const collect = (node: Node) => {
            if (node.nodeType !== Node.ELEMENT_NODE) return;
            const element = node as HTMLElement;
            const own = element.closest<HTMLElement>('.image-embed');
            if (own) embeds.add(own);
            element.querySelectorAll<HTMLElement>('.image-embed').forEach((embed) => embeds.add(embed));
        };
        for (const mutation of mutations) {
            if (mutation.type === 'childList') mutation.addedNodes.forEach(collect);
            else collect(mutation.target);
        }
        if (embeds.size === 0) return;

        // The changes made here must not wake the observer again
        this.observer?.disconnect();
        try {
            embeds.forEach((embed) => {
                if (embed.isConnected) this.processImageEmbed(embed, embed.closest('.callout') !== null);
            });
        } catch (error) {
            console.error('Error processing image captions:', error);
        } finally {
            this.startObserving();
        }
    }

    private processImageCaptions() {
        // Temporarily disconnect observer to prevent infinite loops
        this.observer?.disconnect();

        try {
            const activeView = this.plugin.app.workspace.getActiveViewOfType(MarkdownView);
            if (activeView) {
                activeView.contentEl.querySelectorAll('.image-embed').forEach(embed => {
                    this.processImageEmbed(embed as HTMLElement);
                });
            }

            // Process images in callouts specifically
            document.querySelectorAll('.callout .image-embed').forEach(embed => {
                this.processImageEmbed(embed as HTMLElement, true);
            });
        } finally {
            // Reconnect observer
            this.startObserving();
        }
    }

    private processImageEmbed(embed: HTMLElement, isInCallout = false) {
        const img = embed.querySelector('img');
        if (!img) return;

        const { enableImageCaptions, skipCaptionExtensions } = this.plugin.settings;
        if (!enableImageCaptions) return;

        this.markWhenLoaded(embed, img);

        const embedSrc = embed.getAttribute('src') || '';
        let altText = img.getAttribute('alt') || '';
        const extension = embedSrc.split('.').pop()?.split('?')[0]?.toLowerCase() || '';
        const excludedExtensions = skipCaptionExtensions.split(',').map(ext => ext.trim().toLowerCase());

        // Fix: Strip trailing backslash from alt text
        // This occurs when Obsidian escapes pipes in wikilinks inside tables (e.g., ![[path\|caption\|450]])
        // Obsidian's rendering incorrectly includes the backslash in the caption (alt="sample\")
        // Check if we're in a table context and the alt ends with backslash
        const isInTable = embed.closest('table, .table-cell-wrapper, .cm-table-widget') !== null;
        if (isInTable && altText.endsWith('\\')) {
            altText = altText.slice(0, -1);
            // Update both img and embed alt attributes to fix the rendered caption
            img.setAttribute('alt', altText);
            embed.setAttribute('alt', altText);
        }

        // Handle caption visibility
        const isFilename = altText.trim().toLowerCase() === embedSrc.trim().toLowerCase();
        const shouldHideCaption = excludedExtensions.includes(extension) || isFilename;

        // Both ways: an extension taken off the skip list brings its captions back
        embed.classList.toggle(NO_CAPTION_CLASS, shouldHideCaption);
        if (!shouldHideCaption && isInCallout) {
            // Special handling for callout images
            embed.setAttribute('data-in-callout', 'true');
            if (altText) {
                embed.setAttribute('alt', altText);
            }
        }
    }

    /**
     * Gives the embed IMAGE_LOADED_CLASS once its image has loaded, and takes it away while another
     * image loads into it. Nothing is measured: the stylesheet makes the caption as wide as the image.
     * The caption once took the image's width from here, which was the file's whole width when the
     * view was hidden (Obsidian keeps the view it leaves, hidden), and kept it when the pane got
     * narrower: the image then stretched to it, wider than the note (#372).
     */
    private markWhenLoaded(embed: HTMLElement, img: HTMLImageElement) {
        const loaded = img.complete && img.naturalWidth > 0;
        embed.classList.toggle(IMAGE_LOADED_CLASS, loaded);
        if (loaded || this.awaitingLoad.has(img)) return;

        this.awaitingLoad.add(img);
        img.addEventListener('load', () => {
            this.awaitingLoad.delete(img);
            // Not once the plugin or its captions are off: cleanup() took the class away
            if (!this.observer) return;
            // Obsidian may have moved the image to another embed meanwhile
            img.closest<HTMLElement>('.image-embed')?.classList.add(IMAGE_LOADED_CLASS);
        }, { once: true });
    }

    applyCaptionClass() {
        const { enableImageCaptions, skipCaptionExtensions } = this.plugin.settings;
        const excludedExtensions = skipCaptionExtensions.split(',').map(ext => ext.trim().toLowerCase());

        if (enableImageCaptions) {
            document.body.classList.add('image-captions-enabled');

            document.querySelectorAll('.image-embed').forEach(embed => {
                const img = embed.querySelector('img');
                if (img) {
                    const embedSrc = embed.getAttribute('src') ?? '';
                    let altText = img.getAttribute('alt') ?? '';
                    const extension = embedSrc.split('.').pop()?.split('?')[0]?.toLowerCase() ?? '';

                    // Fix: Strip trailing backslash from alt text in tables
                    const isInTable = embed.closest('table, .table-cell-wrapper, .cm-table-widget') !== null;
                    if (isInTable && altText.endsWith('\\')) {
                        altText = altText.slice(0, -1);
                        img.setAttribute('alt', altText);
                        embed.setAttribute('alt', altText);
                    }

                    const isFilename = altText.trim().toLowerCase() === embedSrc.trim().toLowerCase();
                    const shouldHideCaption = excludedExtensions.includes(extension) || isFilename;

                    embed.classList.toggle(NO_CAPTION_CLASS, shouldHideCaption);
                }
            });
        } else {
            document.body.classList.remove('image-captions-enabled');
        }
    }

    applyCaptionStyles() {
        const {
            captionFontSize,
            captionColor,
            captionFontStyle,
            captionBackgroundColor,
            captionPadding,
            captionBorderRadius,
            captionMarginTop,
            captionOpacity,
            captionFontWeight,
            captionTextTransform,
            captionLetterSpacing,
            captionBorder,
            captionAlignment
        } = this.plugin.settings;

        // Compute align-items value from alignment setting
        const alignItems = captionAlignment === 'left' ? 'flex-start'
            : captionAlignment === 'right' ? 'flex-end' : 'center';

        // Helper to set or remove CSS custom properties based on value
        const rootStyle = document.body.style;
        const setOrRemove = (name: string, value: string | number | null | undefined) => {
            if (value != null && value !== '') {
                rootStyle.setProperty(name, String(value));
            } else {
                rootStyle.removeProperty(name);
            }
        };

        // Set CSS custom properties on document.body for caption styling
        rootStyle.setProperty('--image-converter-caption-align-items', alignItems);
        setOrRemove('--image-converter-caption-font-size', captionFontSize);
        setOrRemove('--image-converter-caption-color', captionColor);
        setOrRemove('--image-converter-caption-bg', captionBackgroundColor);
        setOrRemove('--image-converter-caption-opacity', captionOpacity);
        setOrRemove('--image-converter-caption-margin-top', captionMarginTop);
        setOrRemove('--image-converter-caption-padding', captionPadding);
        setOrRemove('--image-converter-caption-border-radius', captionBorderRadius);
        setOrRemove('--image-converter-caption-font-style', captionFontStyle);
        setOrRemove('--image-converter-caption-font-weight', captionFontWeight);
        setOrRemove('--image-converter-caption-text-transform', captionTextTransform);
        setOrRemove('--image-converter-caption-letter-spacing', captionLetterSpacing);
        setOrRemove('--image-converter-caption-border', captionBorder);
        setOrRemove('--image-converter-caption-text-align', captionAlignment);
    }

    public refresh() {
        this.processImageCaptions();
        this.applyCaptionClass();
        this.applyCaptionStyles();
    }

    public updateStyles() {
        this.applyCaptionStyles();
    }

    public cleanup() {
        if (this.observer) {
            this.observer.disconnect();
            this.observer = null;
        }

        document.querySelectorAll(`.${NO_CAPTION_CLASS}, .${IMAGE_LOADED_CLASS}`)
            .forEach((embed) => embed.classList.remove(NO_CAPTION_CLASS, IMAGE_LOADED_CLASS));

        // Remove CSS custom properties
        document.body.style.removeProperty('--image-converter-caption-align-items');
        document.body.style.removeProperty('--image-converter-caption-font-size');
        document.body.style.removeProperty('--image-converter-caption-color');
        document.body.style.removeProperty('--image-converter-caption-bg');
        document.body.style.removeProperty('--image-converter-caption-opacity');
        document.body.style.removeProperty('--image-converter-caption-margin-top');
        document.body.style.removeProperty('--image-converter-caption-padding');
        document.body.style.removeProperty('--image-converter-caption-border-radius');
        document.body.style.removeProperty('--image-converter-caption-font-style');
        document.body.style.removeProperty('--image-converter-caption-font-weight');
        document.body.style.removeProperty('--image-converter-caption-text-transform');
        document.body.style.removeProperty('--image-converter-caption-letter-spacing');
        document.body.style.removeProperty('--image-converter-caption-border');
        document.body.style.removeProperty('--image-converter-caption-text-align');
    }
}

