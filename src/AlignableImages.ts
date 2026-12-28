import { App, TFile, View } from "obsidian";
import type { EditorView } from "@codemirror/view";
import { decodedAddress, drawnPath, samePath, writtenImages } from "./ImageCaptionSource";
import { inPage } from "./utils/cardEditors";
import { remember } from "./utils/remember";

/** The addresses of the images one version of a note's text writes */
interface WrittenAddresses {
	version: unknown;
	addresses: Set<string>;
	// For HTML tags of files on this device, which Reading view draws with an app:// address
	localPaths: string[];
}

/** A note another note embeds: the images its text writes, as last read from the vault */
interface EmbeddedNote {
	// The note's modification time when its text was read
	mtime: number | null;
	written: WrittenAddresses | null;
	// A read in progress, by the modification time it reads, and the images to check again after it
	reading: number | null;
	waiting: Map<HTMLImageElement, string>;
}

/** A canvas's card, as its view has it: a text card's Markdown as it is now, or the file another card shows */
interface CanvasCard {
	id: string;
	nodeEl?: HTMLElement;
	text?: string;
	file?: TFile | null;
}

/** Where a note's content is drawn: Live Preview and Source mode, and Reading view */
const NOTE_CONTENT = ".cm-content, .markdown-preview-sizer";

// The views of a note's Markdown, a canvas's text card and an embed too: where an image's menu has alignment
const MARKDOWN_VIEW = ".markdown-source-view, .markdown-preview-view";

// The blocks of rendered Markdown that hold lines of text, a callout's title too
const TEXT_BLOCK = "p, li, td, th, h1, h2, h3, h4, h5, h6, dt, dd, .callout-title-inner";

// An emoji drawn as an image gives the emoji as its alt text, as Twemoji, which Iconize uses, does
const EMOJI = /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|[#*0-9]\uFE0F?\u20E3)/u;

// The notes whose images' addresses are kept, as their text was last read: each holds a note's whole
// text, data: URLs and all, in Reading view
const NOTES_KEPT = 8;

/**
 * Which <img> elements in a note image alignment is for: the note's own images.
 *
 * Other plugins and Obsidian draw small <img> elements in a note's text: Iconize draws an emoji as a
 * Twemoji image, Link Favicons puts a site's icon before its link, and Obsidian 1.14 draws a
 * highlight's colour (`==🔴text==`) as a dot while the text cursor is in it. With a default
 * alignment, each got it: it became a block on a line of its own, the dot (an SVG with no size of
 * its own) 300px wide, and the default was saved for it, so it stayed so after the default was set
 * back to none (#567).
 *
 * - In the editor's lines (Live Preview and Source mode), Obsidian draws each image a link embeds
 *   in an .image-embed, and the note's HTML, such as an <img> tag, in a .cm-html-embed. Any other
 *   <img> there belongs to a widget, as isNoteImage() says for the resizer and the menu (#446).
 * - In rendered Markdown (Reading view, and a callout or table in Live Preview), an image a link
 *   embeds from the vault is in an .image-embed too, but a web image and an <img> tag are bare
 *   <img> elements, as another plugin's are. A bare <img> is the note's when the note's text writes
 *   it, as the caption manager finds them (#321). One outside any line of text is taken as before:
 *   a diagram a code block draws stands on its own, as an embed does. An emoji drawn as an image never
 *   stands on its own: alone in a table cell, list item or quote, as in a priority column of a Tasks or
 *   Dataview query, it is the note's only when the note's text writes it.
 * - A note another note embeds (`![[Other note]]`), or a canvas's card shows, is rendered Markdown
 *   inside the note that embeds it, and its bare <img> elements are its own when its own text writes
 *   them. Its text is read from the vault, which takes a moment: until then whether such an image is
 *   alignable is not known, it is left as it is, and it is checked again once the text is read. So an
 *   icon in it is never aligned for a moment, nor its default saved, and an image just aligned from the
 *   menu stays so.
 *
 * An image another plugin draws in the note's view but not in its content, such as a banner above the text,
 * can be aligned from its menu, but never gets the default (isInNoteContent()). One in no Markdown at all, a
 * canvas's image card or an image in a tab of its own, has no such menu: opening the file gave it the default
 * all the same, which moved the image in its tab to the left. What was saved for it then is not used.
 */
export class AlignableImages {
	// A view's container (.workspace-leaf-content) to its view
	private readonly views = new WeakMap<Element, View>();
	// The latest version of the text of each of the last few notes a bare image was checked against
	private readonly written = new Map<string, WrittenAddresses>();
	// The last few notes other notes embed, by path
	private readonly embedded = new Map<string, EmbeddedNote>();

	/**
	 * @param realign - Aligns an image again, in the note it is drawn in: called for an image in an
	 * embedded note once that note's text is read
	 */
	constructor(
		private app: App,
		private realign: (img: HTMLImageElement, notePath: string) => void = () => {}
	) {}

	/**
	 * Whether alignment is for the image, or null while that is not known: for an image in an embedded
	 * note whose text is being read. The image is then checked again with realign()
	 */
	isAlignable(img: HTMLImageElement): boolean | null {
		const drawnIn = img.closest(".cm-content, .markdown-rendered");
		if (!drawnIn) return img.closest(MARKDOWN_VIEW) !== null;
		if (img.closest(".image-embed, .cm-html-embed")) return true;
		if (drawnIn.classList.contains("cm-content")) return false;
		return (!inTextLine(img) && !isEmoji(img)) || this.noteWrites(img);
	}

	clear(): void {
		this.written.clear();
		this.embedded.clear();
	}

	/**
	 * Whether the text of the note the image is drawn in writes it, as a Markdown image or an <img> tag:
	 * the note open in the view, the note it embeds the image is in, or a canvas's card. Null while the text
	 * of a note it embeds, or a card shows, is first read
	 */
	private noteWrites(img: HTMLImageElement): boolean | null {
		const view = this.viewOf(img);
		const file = (view as { file?: { path: string } | null } | null)?.file;
		if (!view || !file) return false;
		const card = canvasCardOf(view, img);
		const embed = img.closest(".markdown-embed[src]");
		if (embed || card?.file) {
			const embeddedFile = embed ? this.embeddedFile(embed, card?.file?.path ?? file.path) : card?.file;
			if (embeddedFile?.extension !== "md") return false;
			const written = this.embeddedWrites(embeddedFile, img, file.path);
			return written && writes(written, img);
		}
		const cardText = card?.text;
		const text = cardText === undefined ? noteText(view) : { version: cardText, read: () => cardText };
		if (!text) return false;
		const key = card ? `${file.path}#${card.id}` : file.path;
		let written = this.written.get(key);
		if (!written || written.version !== text.version) {
			written = { version: text.version, ...addressesOf(text.read()) };
		}
		remember(this.written, key, written, NOTES_KEPT);
		return writes(written, img);
	}

	/** The note an embed shows, its link resolved from the note it is in, an embed too if it is nested */
	private embeddedFile(embed: Element, notePath: string): TFile | null {
		const link = embed.getAttribute("src") ?? "";
		const outer = embed.parentElement?.closest(".markdown-embed[src]");
		const sourcePath = (outer && this.embeddedFile(outer, notePath)?.path) || notePath;
		const file = this.app.metadataCache.getFirstLinkpathDest(link.split(/[#|]/)[0], sourcePath);
		return file?.extension === "md" ? file : null;
	}

	/**
	 * The images an embedded note's text writes, as last read. Its text is read again when the note
	 * has changed since, and the image checked again once it is; meanwhile the text read before is
	 * used, if any
	 */
	private embeddedWrites(file: TFile, img: HTMLImageElement, notePath: string): WrittenAddresses | null {
		const { mtime } = file.stat;
		const known = this.embedded.get(file.path);
		if (known?.written && known.mtime === mtime) return this.keepEmbedded(file.path, known).written;
		if (known?.reading === mtime) {
			known.waiting.set(img, notePath);
			return known.written;
		}
		const entry: EmbeddedNote = {
			mtime: known?.mtime ?? null,
			written: known?.written ?? null,
			reading: mtime,
			waiting: new Map([...(known?.waiting ?? []), [img, notePath]]),
		};
		this.keepEmbedded(file.path, entry);
		void this.app.vault.cachedRead(file).then(
			(text) => this.embeddedRead(file.path, entry, text),
			() => this.embeddedReadFailed(file.path, entry)
		);
		return entry.written;
	}

	private embeddedRead(path: string, entry: EmbeddedNote, text: string): void {
		// Cleared, let go of, or a newer read has taken over the images waiting
		if (this.embedded.get(path) !== entry) return;
		this.keepEmbedded(path, { mtime: entry.reading, written: { version: entry.reading, ...addressesOf(text) }, reading: null, waiting: new Map() });
		for (const [img, notePath] of entry.waiting) {
			if (img.isConnected) this.realign(img, notePath);
		}
	}

	/**
	 * A read that failed: the text read before, if any, is still used, and the note is read again the next
	 * time one of its images is drawn. The images waiting are not checked again, as that would read
	 * again, and could fail again, over and over
	 */
	private embeddedReadFailed(path: string, entry: EmbeddedNote): void {
		if (this.embedded.get(path) !== entry) return;
		this.embedded.set(path, { ...entry, reading: null, waiting: new Map() });
	}

	/**
	 * Keeps what is known of an embedded note as the one used last, and lets go of those used longest
	 * ago past NOTES_KEPT, but not of one being read, whose images wait for it, nor of this one
	 */
	private keepEmbedded(path: string, entry: EmbeddedNote): EmbeddedNote {
		this.embedded.delete(path);
		this.embedded.set(path, entry);
		for (const [key, known] of this.embedded) {
			if (this.embedded.size <= NOTES_KEPT) break;
			if (known.reading === null && key !== path) this.embedded.delete(key);
		}
		return entry;
	}

	private viewOf(img: HTMLImageElement): View | null {
		const viewEl = inPage(img).closest(".workspace-leaf-content");
		if (!viewEl) return null;
		let view = this.views.get(viewEl);
		if (!view) {
			this.app.workspace.iterateAllLeaves((leaf) => {
				if (leaf.view?.containerEl) this.views.set(leaf.view.containerEl, leaf.view);
			});
			view = this.views.get(viewEl);
		}
		return view ?? null;
	}
}

/** Whether an image is in a note's content: only one there gets the default alignment */
export function isInNoteContent(img: HTMLImageElement): boolean {
	return img.closest(NOTE_CONTENT) !== null;
}

/** The addresses of the images a note's text writes */
function addressesOf(text: string): Omit<WrittenAddresses, "version"> {
	const images = writtenImages(text);
	return {
		addresses: new Set(images.map((image) => image.address)),
		localPaths: images.flatMap((image) => (image.localPath ? [image.localPath] : [])),
	};
}

/** Whether an <img> is one of the images a note's text writes */
function writes(written: WrittenAddresses, img: HTMLImageElement): boolean {
	const src = img.getAttribute("src") ?? "";
	if (written.addresses.has(decodedAddress(src))) return true;
	if (written.localPaths.length === 0) return false;
	const path = drawnPath(src);
	return path !== "" && written.localPaths.some((localPath) => samePath(path, localPath));
}

/** The card of a canvas an image is drawn in, or null in a note */
function canvasCardOf(view: View, img: HTMLImageElement): CanvasCard | null {
	const cards = (view as View & { canvas?: { nodes?: Map<string, CanvasCard> } }).canvas?.nodes;
	const cardEl = cards && inPage(img).closest(".canvas-node");
	return (cardEl && [...cards.values()].find((card) => card.nodeEl === cardEl)) || null;
}

/**
 * A Markdown view's text and its version: in the editor its document, which CodeMirror replaces at
 * each change, so the text is read only for a new version; in Reading view the view's data
 */
export function noteText(view: View): { version: unknown; read: () => string; inEditor: boolean } | null {
	const markdownView = view as View & { getMode?: () => string; data?: unknown; editor?: { cm?: EditorView } };
	const doc = markdownView.getMode?.() === "source" ? markdownView.editor?.cm?.state.doc : undefined;
	if (doc) return { version: doc, read: () => doc.toString(), inEditor: true };
	const { data } = markdownView;
	return typeof data === "string" ? { version: data, read: () => data, inEditor: false } : null;
}

/** Whether an <img> is an emoji drawn as an image */
function isEmoji(img: HTMLImageElement): boolean {
	return EMOJI.test(img.getAttribute("alt") ?? "");
}

/** Whether the image is in a line of text, as an icon in a sentence is, not on a line of its own */
function inTextLine(img: HTMLImageElement): boolean {
	const block = img.closest(TEXT_BLOCK);
	return block !== null && /\S/.test(block.textContent ?? "");
}
