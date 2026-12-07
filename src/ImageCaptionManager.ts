import { App, MarkdownPostProcessorContext, MarkdownView, Platform } from "obsidian"
import ImageConverterPlugin from "./main";
import { ALIGNMENT_CLASSES } from "./ImageAlignment";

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

/**
 * Marks the embed of a web image (or of a data: URL) that a Markdown link shows, ![caption](https://…).
 * Obsidian gives a vault image's embed the link's caption as its alt, which the caption styles show. A
 * web image's caption is only on its <img>, which can have no ::after (#321):
 * - Live Preview draws a web image in a div.image-embed without an alt or src of its own. Its alt is
 *   copied from the image.
 * - Reading view, and Markdown that Live Preview renders as Reading view does (a callout, a table),
 *   draw a bare <img>. A captioned one is put in a span.image-embed, with WEB_WRAPPER_ATTR.
 */
export const WEB_EMBED_CLASS = 'image-converter-web-embed';

/** Marks the span the plugin puts around a web image, which cleanup() takes away again */
export const WEB_WRAPPER_ATTR = 'data-image-converter-caption-wrapper';

/**
 * The caption a web image's link gives, or "" for none. Live Preview gives an image whose link has no
 * caption, as `![](https://example.com/photo.png)`, the end of its address as its alt: that is no caption.
 */
export function webImageCaption(img: HTMLImageElement): string {
    const alt = img.getAttribute('alt') ?? '';
    if (!alt.trim()) return '';
    const src = img.getAttribute('src') ?? '';
    const name = src.slice(src.lastIndexOf('/') + 1);
    const same = (text: string, other: string) => text.trim().toLowerCase() === other.trim().toLowerCase();
    let decodedName = name;
    try {
        decodedName = decodeURIComponent(name);
    } catch {
        // not percent-encoded as a URL would be: compare it as it is
    }
    return same(alt, src) || same(alt, name) || same(alt, decodedName) ? '' : alt;
}

/** Whether an embed is a web image's, as WEB_EMBED_CLASS describes */
function isWebEmbed(embed: Element): boolean {
    if (embed.classList.contains(WEB_EMBED_CLASS)) return true;
    // Live Preview's. Not an embed elsewhere without a src, such as a canvas card's image or the
    // image Obsidian shows beside a link while the text cursor is in it, which are not a note's lines
    return !embed.classList.contains('internal-embed')
        && !embed.hasAttribute('src')
        && embed.closest('.cm-content') !== null;
}

/** The file extension of an image's address, without its query or fragment */
function extensionOf(src: string): string {
    const path = src.split(/[?#]/)[0] ?? '';
    const name = path.slice(path.lastIndexOf('/') + 1);
    return name.includes('.') ? (name.split('.').pop() ?? '').toLowerCase() : '';
}

const skippedExtensions = (setting: string) => setting.split(',').map(ext => ext.trim().toLowerCase());

/**
 * The Markdown a post-processor renders: its section of the note. Live Preview renders a callout or a
 * table without saying where in the note it is (getSectionInfo() gives null), but the note is open in
 * an editor then, whose text is used. Null when neither is known.
 */
function markdownSourceOf(app: App, el: HTMLElement, ctx: MarkdownPostProcessorContext): string | null {
    const info = ctx.getSectionInfo(el);
    if (info) {
        // info.text is the whole note: most have no <img> tag, and their lines are not split
        if (!/<img\b/i.test(info.text)) return '';
        return info.text.split('\n').slice(info.lineStart, info.lineEnd + 1).join('\n');
    }
    for (const leaf of app.workspace.getLeavesOfType('markdown')) {
        const { view } = leaf;
        if (view instanceof MarkdownView && view.file?.path === ctx.sourcePath) return view.getViewData();
    }
    return null;
}

/**
 * Whether an image shows a file on this device: the vault's, or on a desktop any other. Obsidian draws a
 * Markdown link to a vault image as its own embed, so a bare <img> that shows a file is an HTML <img> tag.
 * Reading view has given it the file's address by then (app://… on a desktop), which the path in the
 * Markdown, as `<img src="attachments/a.png">`, no longer matches.
 */
function showsDeviceFile(app: App, src: string): boolean {
    const { resourcePathPrefix } = Platform;
    if (resourcePathPrefix && src.startsWith(resourcePathPrefix)) return true;
    // On a phone the vault's files have addresses of their own, as http://localhost/_capacitor_file_/…
    const vaultAddress = (app.vault.adapter.getResourcePath('').split('?')[0] ?? '').replace(/\/+$/, '');
    return vaultAddress !== '' && src.startsWith(`${vaultAddress}/`);
}

// A code fence (``` or ~~~), also in a quote or a callout ("> ```"), and one that ends a code block
const CODE_FENCE = /^(?:\s*>)*\s{0,3}(`{3,}|~{3,})/;
const CLOSING_CODE_FENCE = /^(?:\s*>)*\s{0,3}(`{3,}|~{3,})\s*$/;

/**
 * Markdown without its code blocks, inline code and %% comments. Obsidian shows an `<img …>` written
 * there as text, or not at all, and never draws it as an image.
 */
export function withoutCode(markdown: string): string {
    const kept: string[] = [];
    let fence = '';
    for (const line of markdown.split('\n')) {
        if (fence) {
            const closing = CLOSING_CODE_FENCE.exec(line)?.[1];
            if (closing && closing[0] === fence[0] && closing.length >= fence.length) fence = '';
            continue;
        }
        const opening = CODE_FENCE.exec(line)?.[1];
        if (opening) fence = opening;
        else kept.push(line);
    }
    return kept.join('\n')
        .replace(/(`+)[\s\S]*?\1/g, '')
        .replace(/%%[\s\S]*?%%/g, '');
}

/** An image's address and alt text, as one key */
const imageKey = (img: Element) => JSON.stringify([img.getAttribute('src') ?? '', img.getAttribute('alt')]);

/**
 * The HTML <img> tags in some Markdown, counted by address and alt text. Reading view draws
 * `<img src="…" alt="…">` as it draws a Markdown image link, and Live Preview gives it no caption.
 */
function htmlImageTags(markdown: string): Map<string, number> {
    const tags = new Map<string, number>();
    if (!/<img\b/i.test(markdown)) return tags;
    // As the browser reads the tags: entities decoded, any quotes
    new DOMParser().parseFromString(withoutCode(markdown), 'text/html').querySelectorAll('img').forEach((img) => {
        const key = imageKey(img);
        tags.set(key, (tags.get(key) ?? 0) + 1);
    });
    return tags;
}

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

        if (isWebEmbed(embed)) {
            this.processWebEmbed(embed, img, skipCaptionExtensions);
            return;
        }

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
     * Gives a web image's embed the caption its link gives as its alt, which the caption styles show,
     * or no alt when the link gives none. The image keeps its own alt.
     */
    private processWebEmbed(embed: HTMLElement, img: HTMLImageElement, skipCaptionExtensions: string) {
        embed.classList.add(WEB_EMBED_CLASS);
        const caption = webImageCaption(img);
        if (!caption) embed.removeAttribute('alt');
        else if (embed.getAttribute('alt') !== caption) embed.setAttribute('alt', caption);
        const extension = extensionOf(img.getAttribute('src') ?? '');
        embed.classList.toggle(NO_CAPTION_CLASS, extension !== '' && skippedExtensions(skipCaptionExtensions).includes(extension));
    }

    /**
     * A Markdown post-processor: puts each web image of the rendered Markdown whose link gives a caption
     * in a span.image-embed, as Obsidian does a vault image, so the caption styles apply to it. Reading
     * view, and Markdown that Live Preview renders as Reading view does (a callout, a table), draw a web
     * image as a bare <img>. An image without a caption, an HTML <img> tag, and an image of a file on
     * this device (which only an HTML tag shows as a bare <img>) are left as they are.
     */
    public wrapWebImages(el: HTMLElement, ctx: MarkdownPostProcessorContext) {
        const { enableImageCaptions, skipCaptionExtensions } = this.plugin.settings;
        if (!enableImageCaptions) return;

        const images = Array.from(el.querySelectorAll('img')).filter((img) =>
            !img.closest('.image-embed') && !img.classList.contains('emoji') && webImageCaption(img) !== ''
            && !showsDeviceFile(this.plugin.app, img.getAttribute('src') ?? ''));
        if (images.length === 0) return;

        const source = markdownSourceOf(this.plugin.app, el, ctx);
        // Without it, an HTML <img> tag cannot be told from a Markdown image: none gets a caption
        if (source === null) return;
        const htmlTags = htmlImageTags(source);
        for (const img of images) {
            // An image the Markdown holds as an HTML tag with the same address and alt text. A Markdown
            // image with the same address keeps its caption; with the same alt text too, the first is left
            const key = imageKey(img);
            const tagsLeft = htmlTags.get(key) ?? 0;
            if (tagsLeft > 0) {
                htmlTags.set(key, tagsLeft - 1);
                continue;
            }
            const wrapper = img.ownerDocument.createElement('span');
            wrapper.classList.add('image-embed', WEB_EMBED_CLASS);
            wrapper.setAttribute(WEB_WRAPPER_ATTR, '');
            // An alignment the image already has, which the embed now takes part in
            wrapper.classList.add(...ALIGNMENT_CLASSES.filter((className) => img.classList.contains(className)));
            img.replaceWith(wrapper);
            wrapper.appendChild(img);
            this.processWebEmbed(wrapper, img, skipCaptionExtensions);
            this.markWhenLoaded(wrapper, img);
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

            document.querySelectorAll<HTMLElement>('.image-embed').forEach(embed => {
                const img = embed.querySelector('img');
                if (img && isWebEmbed(embed)) {
                    this.processWebEmbed(embed, img, skipCaptionExtensions);
                } else if (img) {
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

        // Web images as Obsidian draws them, in every window: the spans put around them taken away, and
        // Live Preview's embeds without the alt they were given
        const documents = new Set<Document>([activeDocument]);
        this.plugin.app.workspace.iterateAllLeaves?.((leaf) => {
            const doc = leaf.view?.containerEl?.ownerDocument;
            if (doc) documents.add(doc);
        });
        documents.forEach((doc) => doc.querySelectorAll(`.${WEB_EMBED_CLASS}`).forEach((embed) => {
            if (embed.hasAttribute(WEB_WRAPPER_ATTR)) {
                embed.replaceWith(...Array.from(embed.childNodes));
            } else {
                embed.classList.remove(WEB_EMBED_CLASS);
                embed.removeAttribute('alt');
            }
        }));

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

