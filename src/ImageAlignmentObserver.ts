import { App, View } from "obsidian";
import { isInNoteContent } from "./AlignableImages";
import { cardEditorsIn, inPage } from "./utils/cardEditors";

/**
 * Aligns each image the moment Obsidian draws it.
 *
 * Obsidian draws a note lazily: Live Preview draws only the lines in CodeMirror's viewport,
 * Reading view only the sections near the screen, and an embed adds its <img> after the embed
 * itself is drawn. So aligning the images in the DOM when a note opens or the layout changes
 * missed every image drawn later, on scrolling, and after switching notes or views.
 *
 * One MutationObserver per window watches the workspace for added nodes and for changes to an
 * image's src. It does not watch class or style changes, so CodeMirror's own class updates, and
 * the alignment classes it adds itself, never wake it. Its callback looks only at <img> elements
 * inside a note's content and aligns them from the in-memory cache, synchronously. The callback
 * runs as a microtask, before the browser paints, so an image never shows unaligned.
 *
 * A canvas's card is edited in an iframe, whose changes the window's observer does not see: it is given one
 * of its own while the card is edited, or an image on the right was on the left until the card was left.
 */
export class ImageAlignmentObserver {
	private readonly observers = new Map<Node, MutationObserver>();
	// A view's container (.workspace-leaf-content) to its view, so an image finds its note
	private readonly views = new WeakMap<Element, View>();

	constructor(
		private app: App,
		private alignImage: (img: HTMLImageElement, notePath: string) => void
	) {}

	/** Starts watching a window's workspace and aligns the images already drawn in it */
	observe(root: HTMLElement): void {
		if (this.observers.has(root)) return;
		// A pop-out window's own MutationObserver, for nodes in its document
		const observerClass = root.ownerDocument.defaultView?.MutationObserver ?? MutationObserver;
		const observer = new observerClass((records) => this.handleMutations(records));
		observer.observe(root, {
			childList: true,
			subtree: true,
			attributes: true,
			attributeFilter: ["src"],
		});
		this.observers.set(root, observer);
		this.alignImagesIn(root);
		this.observeCardEditors(root);
	}

	/** Obsidian adds the iframe empty, then draws the card's editor in the same document */
	private observeCardEditors(root: Element): void {
		for (const { contentDocument, contentWindow } of cardEditorsIn(root)) {
			const body = contentDocument?.body;
			if (!body) continue;
			this.observe(body);
			contentWindow?.addEventListener("pagehide", () => this.unobserve(body), { once: true });
		}
	}

	unobserve(root: Node): void {
		this.observers.get(root)?.disconnect();
		this.observers.delete(root);
	}

	disconnect(): void {
		this.observers.forEach((observer) => observer.disconnect());
		this.observers.clear();
	}

	/** Aligns every image already drawn inside an element */
	alignImagesIn(root: Element): void {
		const images = root.getElementsByTagName("img");
		for (let i = 0; i < images.length; i++) {
			this.alignIfInNote(images[i]);
		}
	}

	private handleMutations(records: MutationRecord[]): void {
		const images = new Set<HTMLImageElement>();
		for (const record of records) {
			if (record.type === "attributes") {
				const target = record.target as Element;
				if (target.tagName === "IMG") images.add(target as HTMLImageElement);
				continue;
			}
			const { addedNodes } = record;
			for (let i = 0; i < addedNodes.length; i++) {
				const node = addedNodes[i];
				if (node.nodeType !== 1) continue;
				const element = node as Element;
				if (element.tagName === "IMG") images.add(element as HTMLImageElement);
				else if (element.firstElementChild) {
					const found = element.getElementsByTagName("img");
					for (let j = 0; j < found.length; j++) images.add(found[j]);
				}
				this.observeCardEditors(element);
			}
		}
		images.forEach((img) => this.alignIfInNote(img));
	}

	private alignIfInNote(img: HTMLImageElement): void {
		if (!img.isConnected || !isInNoteContent(img)) return;
		const notePath = this.notePathOf(img);
		if (!notePath) return;
		try {
			this.alignImage(img, notePath);
		} catch (error) {
			// one image must not stop the others from being aligned
			console.error("Failed to align image:", error);
		}
	}

	private notePathOf(img: HTMLImageElement): string | null {
		const viewEl = inPage(img).closest(".workspace-leaf-content");
		if (!viewEl) return null;
		let view = this.views.get(viewEl);
		if (!view) {
			this.app.workspace.iterateAllLeaves((leaf) => {
				if (leaf.view?.containerEl) this.views.set(leaf.view.containerEl, leaf.view);
			});
			view = this.views.get(viewEl);
		}
		// Markdown views, and other views of a file, have one
		const { file } = (view ?? {}) as { file?: { path: string } | null };
		return file?.path ?? null;
	}
}
