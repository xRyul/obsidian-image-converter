import { MarkdownPostProcessorContext, MarkdownSectionInformation, MarkdownView } from "obsidian"
import type { EditorView } from "@codemirror/view";
import ImageConverterPlugin from "./main";
import { ALIGNMENT_CLASSES } from "./ImageAlignment";
import { WrittenImage, decodedAddress, drawnPath, referenceDefinitions, samePath, writtenImages } from "./ImageCaptionSource";
import { toggleBodyClass } from './utils/windowBodies';
import { remember } from './utils/remember';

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

// A data: URL's image type, and the file extensions it goes by where they differ from it
const DATA_IMAGE_TYPE = /^data:image\/([\w.+-]+)/i;
const TYPE_EXTENSIONS = new Map([['jpeg', ['jpeg', 'jpg']], ['svg+xml', ['svg']], ['x-icon', ['ico']], ['vnd.microsoft.icon', ['ico']]]);

/**
 * The file extension of an image's address, without its query or fragment, or for a data: URL, which has
 * none, the extensions its image type goes by: data:image/png is "png", data:image/jpeg "jpeg" and "jpg"
 */
function extensionsOf(src: string): string[] {
    const dataType = DATA_IMAGE_TYPE.exec(src)?.[1]?.toLowerCase();
    if (dataType) return TYPE_EXTENSIONS.get(dataType) ?? [dataType];
    if (/^data:/i.test(src)) return [];
    const path = src.split(/[?#]/)[0] ?? '';
    const name = path.slice(path.lastIndexOf('/') + 1);
    return name.includes('.') ? [(name.split('.').pop() ?? '').toLowerCase()] : [];
}

/**
 * A vault image's link as Obsidian writes it for the alt of an image whose link gives no caption:
 * image.png#invert is "image.png > invert", and the empty parts of image.png# and image.png##invert are left
 * out. In Reading view, a link with a size and no caption has the link itself as its alt, which this makes
 * the same.
 */
const linkAsAlt = (link: string) => link.split('#').filter(Boolean).join(' > ').trim().toLowerCase();

const skippedExtensions = (setting: string) => setting.split(',').map(ext => ext.trim().toLowerCase());

/** The CodeMirror view of a note's editor */
const editorViewOf = (view: MarkdownView): EditorView | undefined =>
    (view.editor as unknown as { cm?: EditorView } | undefined)?.cm;

/** The web images of rendered Markdown that may get a caption: bare, not emoji, with a caption */
const captionedImagesIn = (el: HTMLElement) => Array.from(el.querySelectorAll('img')).filter((img) =>
    !img.closest('.image-embed') && !img.classList.contains('emoji') && webImageCaption(img) !== '');

/** The images a version of a note writes */
interface WrittenNote {
    version: unknown;
    images: WrittenImage[];
}

/**
 * A version of a note's text, as Reading view gives it, and what has been read of it. Only the note's
 * latest version is kept: a section of an earlier one, kept as a key, would keep its whole text, one for
 * each edit.
 */
interface NoteVersion {
    text: string;
    /** Where each line starts */
    starts: number[];
    /** Its link reference definitions, once a section's reference-style image needs them */
    definitions?: Map<string, string>;
    /** All its images, once the footnotes need them */
    images?: WrittenImage[];
    /** The images of each section read, by its first and last line */
    sections: Map<string, WrittenImage[]>;
}

/**
 * The images the Markdown drawn writes: exactly, or, when where it is in the note is not known, all the
 * note's, which a drawn image is then matched with only when it is not a toss-up
 */
interface WrittenThere {
    images: WrittenImage[];
    exact: boolean;
}

/** The first of a sorted list's images on `line` or after it */
function firstFrom(images: WrittenImage[], line: number): number {
    let low = 0;
    let high = images.length;
    while (low < high) {
        const middle = (low + high) >> 1;
        if ((images[middle]?.line ?? 0) < line) low = middle + 1;
        else high = middle;
    }
    return low;
}

/** Written images with one key, in the Markdown's order, and how many of each kind are not taken yet */
interface Group {
    images: WrittenImage[];
    // Where the first not taken yet may be: those before it are taken
    next: number;
    left: Record<WrittenImage['kind'], number>;
}

function groupsBy(images: WrittenImage[], keyOf: (image: WrittenImage) => string): Map<string, Group> {
    const groups = new Map<string, Group>();
    for (const image of images) {
        const key = keyOf(image);
        let group = groups.get(key);
        if (!group) {
            group = { images: [], next: 0, left: { markdown: 0, html: 0 } };
            groups.set(key, group);
        }
        group.images.push(image);
        group.left[image.kind]++;
    }
    return groups;
}

const addressAndAlt = (address: string, alt: string) => JSON.stringify([address, alt]);

/**
 * The image the Markdown writes for each drawn image, in their order: the first not taken yet with its
 * address and alt text, and then, for each drawn image still without one, the first with its address. An
 * image of a file on this device has the file's own address by then (app://… on a desktop), which a path
 * or file: address in the Markdown is compared with. Undefined for an image the Markdown does not write,
 * such as one another plugin draws, and, unless `exact`, for one both a Markdown image and an HTML <img>
 * tag could be: an image of the note elsewhere may be the one that matches.
 */
function writtenForEach(drawn: HTMLImageElement[], written: WrittenImage[], exact: boolean): Array<WrittenImage | undefined> {
    const taken = new Set<WrittenImage>();
    const byAddress = groupsBy(written, (image) => image.address);
    const byAlt = groupsBy(written, (image) => addressAndAlt(image.address, image.alt));
    const onDevice = written.filter((image) => image.localPath !== null);
    const firstLeft = (group: Group | undefined): WrittenImage | undefined => {
        if (!group) return undefined;
        while (group.next < group.images.length && taken.has(group.images[group.next])) group.next++;
        return group.images[group.next];
    };
    const take = (image: WrittenImage) => {
        taken.add(image);
        for (const group of [byAddress.get(image.address), byAlt.get(addressAndAlt(image.address, image.alt))]) {
            if (group) group.left[image.kind]--;
        }
        return image;
    };

    const drawnImages = drawn.map((img) => {
        const src = img.getAttribute('src') ?? '';
        return { src, alt: img.getAttribute('alt') ?? '', address: decodedAddress(src) };
    });
    /** The images a drawn image may be: of its address, or else of the file it shows; with `sameAlt` its alt text's */
    const candidatesFor = ({ src, alt, address }: typeof drawnImages[number], sameAlt: boolean): Group | undefined => {
        if (firstLeft(byAddress.get(address))) return sameAlt ? byAlt.get(addressAndAlt(address, alt)) : byAddress.get(address);
        const path = drawnPath(src);
        if (path === '') return undefined;
        const left = onDevice.filter((image) => !taken.has(image) && samePath(path, image.localPath ?? '') && (!sameAlt || image.alt === alt));
        return groupsBy(left, () => '').get('');
    };

    const matches: Array<WrittenImage | undefined> = drawn.map(() => undefined);
    const decided = drawn.map(() => false);
    for (const sameAlt of [true, false]) {
        drawnImages.forEach((image, i) => {
            if (decided[i]) return;
            const candidates = candidatesFor(image, sameAlt);
            const first = firstLeft(candidates);
            if (!candidates || !first) return;
            decided[i] = true;
            if (!exact && candidates.left.markdown > 0 && candidates.left.html > 0) return;
            matches[i] = take(first);
        });
    }
    return matches;
}

export class ImageCaptionManager {
    private observer: MutationObserver | null = null;
    // Images with a load listener, so an image processed again before it loads does not get another
    private awaitingLoad = new WeakSet<HTMLImageElement>();
    // The images each note open in an editor writes, read once for each version of the note: Live Preview
    // renders each callout and table of a long note as it comes into view, and the note changes with each key
    private written = new Map<string, WrittenNote>();
    // What has been read of the text Reading view gives for each note, its latest version: Reading view
    // draws a section again as it comes back into view, and after an edit, the edited section
    private notes = new Map<string, NoteVersion>();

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
        const extension = embedSrc.split('#')[0].split('.').pop()?.split('?')[0]?.toLowerCase() || '';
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
        const isFilename = linkAsAlt(altText) === linkAsAlt(embedSrc);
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
        const skipped = skippedExtensions(skipCaptionExtensions);
        embed.classList.toggle(NO_CAPTION_CLASS, extensionsOf(img.getAttribute('src') ?? '').some((extension) => skipped.includes(extension)));
    }

    /**
     * A Markdown post-processor: puts each web image of the rendered Markdown whose link gives a caption
     * in a span.image-embed, as Obsidian does a vault image, so the caption styles apply to it. Reading
     * view, and Markdown that Live Preview renders as Reading view does (a callout, a table), draw a web
     * image as a bare <img>, as they do an HTML <img> tag and an image another plugin draws, which are
     * left as they are: only an image the Markdown writes as a Markdown image link is put in an embed.
     */
    public wrapWebImages(el: HTMLElement, ctx: MarkdownPostProcessorContext) {
        if (!this.plugin.settings.enableImageCaptions) return;
        const images = captionedImagesIn(el);
        if (images.length === 0) return;
        const info = ctx.getSectionInfo(el);
        // Live Preview renders a callout or a table without saying where in the note it is, and before it
        // puts it in the editor, which tells
        if (info === null && !el.isConnected) this.onceInPage(el, () => this.wrapImages(el, ctx, null, captionedImagesIn(el)));
        else this.wrapImages(el, ctx, info, images);
    }

    private wrapImages(el: HTMLElement, ctx: MarkdownPostProcessorContext, info: MarkdownSectionInformation | null, images: HTMLImageElement[]) {
        const { enableImageCaptions, skipCaptionExtensions } = this.plugin.settings;
        if (!enableImageCaptions || images.length === 0) return;

        // Reading view draws footnotes in a section of their own, whose lines are not theirs: they are
        // written where they are referred to (^[…]) or defined ([^1]: …), anywhere in the note
        const inFootnotes = images.some((img) => img.closest('.footnotes') !== null);
        const written = this.writtenImagesOf(el, ctx.sourcePath, info, inFootnotes);
        // Without them, a Markdown image cannot be told from an HTML <img> tag: none gets a caption
        if (written === null) return;
        // Images in the Markdown's order: the first image written with its address is the first drawn
        const matches = writtenForEach(images, written.images, written.exact);
        for (const [i, img] of images.entries()) {
            if (matches[i]?.kind !== 'markdown') continue;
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
     * Runs `then` once the element is in the page, before the frame that shows it, or after a few frames
     * if it never is. Not once the plugin or its captions are off.
     */
    private onceInPage(el: HTMLElement, then: () => void, framesLeft = 10) {
        (el.ownerDocument.defaultView ?? activeWindow).requestAnimationFrame(() => {
            if (!this.observer) return;
            if (el.isConnected || framesLeft <= 0) then();
            else this.onceInPage(el, then, framesLeft - 1);
        });
    }

    /**
     * The images the Markdown a post-processor renders writes: those of its section of the note, or with
     * `wholeNote` all the note's. Live Preview renders a callout or a table without saying where in the
     * note it is (getSectionInfo() gives null), but the note is open in an editor then, which tells where
     * the block drawn is. Null when neither is known.
     */
    private writtenImagesOf(el: HTMLElement, path: string, info: MarkdownSectionInformation | null, wholeNote: boolean): WrittenThere | null {
        if (!info) return this.writtenInBlock(el, path);
        const { text, lineStart, lineEnd } = info;
        // info.text is the whole note. Obsidian may give the section's lines without it: as it draws an
        // open note again once a plugin is turned on
        const note = text === '' ? null : this.versionOf(path, text);
        if (note && note.starts.length > lineEnd) {
            if (wholeNote) return { images: (note.images ??= writtenImages(text)), exact: false };
            return { images: this.writtenInSection(note, lineStart, lineEnd), exact: true };
        }
        const view = this.editorOf(path);
        if (!view) return null;
        const { images } = this.writtenInView(view);
        return wholeNote ? { images, exact: false } : { images: images.slice(firstFrom(images, lineStart), firstFrom(images, lineEnd + 1)), exact: true };
    }

    /**
     * The images of a block of a note that Live Preview renders as Reading view does, a callout or a table:
     * those written on its lines, from where the block is in the editor to the next blank line. When that
     * cannot be told, all the note's images, as an approximate match.
     */
    private writtenInBlock(el: HTMLElement, path: string): WrittenThere | null {
        const view = this.editorOf(path, el) ?? this.editorOf(path);
        if (!view) return null;
        const { images } = this.writtenInView(view);
        const lines = view.contentEl?.contains(el) ? this.blockLines(view, el) : null;
        if (!lines) return { images, exact: false };
        return { images: images.slice(firstFrom(images, lines.start), firstFrom(images, lines.end + 1)), exact: true };
    }

    /** The lines of the block an element of a Live Preview editor draws, counted from 0, or null */
    private blockLines(view: MarkdownView, el: HTMLElement): { start: number; end: number } | null {
        const editor = editorViewOf(view);
        if (typeof editor?.posAtDOM !== 'function') return null;
        try {
            const { doc } = editor.state;
            const first = doc.lineAt(editor.posAtDOM(el.closest('.cm-embed-block') ?? el)).number;
            let last = first;
            while (last < doc.lines && doc.line(last + 1).text.trim() !== '') last++;
            return { start: first - 1, end: last - 1 };
        } catch {
            return null;
        }
    }

    /** An editor that has the note open, and with `el` the one that holds it */
    private editorOf(path: string, el?: HTMLElement): MarkdownView | null {
        for (const leaf of this.plugin.app.workspace.getLeavesOfType('markdown')) {
            const { view } = leaf;
            if (view instanceof MarkdownView && view.file?.path === path && (!el || view.contentEl?.contains(el))) return view;
        }
        return null;
    }

    /** What has been read of a note's text: nothing yet, when it is not the text last given */
    private versionOf(path: string, text: string): NoteVersion {
        const cached = this.notes.get(path);
        if (cached?.text === text) return cached;
        const starts = [0];
        for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
        return remember(this.notes, path, { text, starts, sections: new Map() });
    }

    /**
     * The images a section of a version of a note writes, read once. A section is a whole block of the note,
     * never in another block's code: it is read on its own, with the note's link reference definitions.
     */
    private writtenInSection(note: NoteVersion, lineStart: number, lineEnd: number): WrittenImage[] {
        const key = `${lineStart}:${lineEnd}`;
        const cached = note.sections.get(key);
        if (cached) return cached;
        const { text, starts } = note;
        const end = lineEnd + 1 < starts.length ? (starts[lineEnd + 1] ?? text.length) - 1 : text.length;
        const images = writtenImages(text.slice(starts[lineStart] ?? 0, end), () => (note.definitions ??= referenceDefinitions(text)));
        note.sections.set(key, images);
        return images;
    }

    /** The images of a note open in an editor */
    private writtenInView(view: MarkdownView): WrittenNote {
        const path = view.file?.path ?? '';
        // The editor's document, which changes with each edit, is the version; or else its text
        const doc = editorViewOf(view)?.state?.doc;
        if (doc !== undefined) return this.writtenIn(`editor:${path}`, doc, () => view.getViewData());
        const text = view.getViewData();
        return this.writtenIn(`editor:${path}`, text, () => text);
    }

    /** The images a note's Markdown writes, read again only when `version` is another */
    private writtenIn(key: string, version: unknown, read: () => string): WrittenNote {
        const cached = this.written.get(key);
        if (cached && cached.version === version) return cached;
        return remember(this.written, key, { version, images: writtenImages(read()) });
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

        toggleBodyClass(this.plugin.app, 'image-captions-enabled', enableImageCaptions);
        if (enableImageCaptions) {

            document.querySelectorAll<HTMLElement>('.image-embed').forEach(embed => {
                const img = embed.querySelector('img');
                if (img && isWebEmbed(embed)) {
                    this.processWebEmbed(embed, img, skipCaptionExtensions);
                } else if (img) {
                    const embedSrc = embed.getAttribute('src') ?? '';
                    let altText = img.getAttribute('alt') ?? '';
                    const extension = embedSrc.split('#')[0].split('.').pop()?.split('?')[0]?.toLowerCase() ?? '';

                    // Fix: Strip trailing backslash from alt text in tables
                    const isInTable = embed.closest('table, .table-cell-wrapper, .cm-table-widget') !== null;
                    if (isInTable && altText.endsWith('\\')) {
                        altText = altText.slice(0, -1);
                        img.setAttribute('alt', altText);
                        embed.setAttribute('alt', altText);
                    }

                    const isFilename = linkAsAlt(altText) === linkAsAlt(embedSrc);
                    const shouldHideCaption = excludedExtensions.includes(extension) || isFilename;

                    embed.classList.toggle(NO_CAPTION_CLASS, shouldHideCaption);
                }
            });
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
        this.written.clear();
        this.notes.clear();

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

