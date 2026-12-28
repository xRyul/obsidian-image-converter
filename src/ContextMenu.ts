import {
	Menu,
	View,
	TFile,
	Notice,
	setIcon,
	Platform,
	Component,
	normalizePath,
	App,
	MenuItem,
	MarkdownView,
	Editor,
	FileSystemAdapter,
	Scope,
} from "obsidian";
// Required for path manipulation; Obsidian runs on Electron with Node.js support
import { joinVaultPath, parseVaultPath, vaultDirname } from "./utils/vaultPath";
import ImageConverterPlugin from "./main";
import { FolderAndFilenameManagement, hasCounter } from "./FolderAndFilenameManagement";
import { ConfirmDialog } from "./settings/modals/ConfirmDialog";
import { VariableProcessor, VariableContext } from "./VariableProcessor";
import { ImageAnnotationModal } from "./ImageAnnotation";
import { Crop, cropSaveFormat } from "./Crop";
import { ProcessSingleImageModal } from "./ProcessSingleImageModal";
import { isNoteImage } from "./utils/noteImage";
import { findHtmlImageTags, htmlImageTagSize, htmlTagShowsImage, setHtmlImageTagSize } from "./utils/htmlImageTag";
import { pngToDataUrl, shownImageToPng } from "./utils/clipboardImage";

import { escapeUnescapedPipes, hasUnescapedPipe, splitOnUnescapedPipes } from "./utils/markdownPipes";
import { findMarkdownImageLinks, parseMarkdownImageLink } from "./utils/markdownImageLinks";
import { replaceRangeWithoutScrolling, setLineWithoutScrolling } from "./utils/editorWithoutScrolling";

/**
 * A Markdown link's alt text, ![caption|200x100](…), as its caption (group 1) and size (group 2). In a
 * table the pipe is escaped as \|. No match when the alt holds anything else.
 */
const MARKDOWN_CAPTION_AND_SIZE = /^([^|\]]*?)(?:\\?\|(\d+(?:x\d+)?))?$/;

interface ImageMatch {
	lineNumber: number;
	line: string;
	fullMatch: string;
	/** Where fullMatch starts in line: another image's link may share the line */
	index: number;
	/** An HTML <img> tag, which takes a size and no caption, not a link */
	tag?: boolean;
}

/** A line of the note to change: what it holds, and what it is to hold, or null to take it out */
interface LineChange {
	lineNumber: number;
	before: string;
	after: string | null;
}

/** Where the panel's name and folder fields put the image. The name is without its extension. */
interface ImagePlace {
	name: string;
	folder: string;
}


/** Internal MarkdownView type with file property (not in public API) */
type MarkdownViewWithFile = MarkdownView & { file?: TFile | null };

/** Internal MenuItem type with dom property for custom menu content (not in public API) */
type MenuItemWithDom = MenuItem & { dom?: HTMLElement };

/** Internal file explorer view type with revealInFolder method (not in public API) */
type FileExplorerView = { revealInFolder?: (file: TFile) => void };

export class ContextMenu extends Component {
	private contextMenuRegistered = false;
	private currentMenu: Menu | null = null;
	private registeredContextMenuDocuments = new WeakSet<Document>();

	private readonly stopPropagationHandler = (e: Event) => e.stopPropagation();

	private decodeURIComponentSafely(value: string): string {
		try {
			return decodeURIComponent(value);
		} catch {
			return value;
		}
	}

	/**
	 * Safely gets the image path from an HTMLImageElement.
	 * Encapsulates the optional chaining pattern for FolderAndFilenameManagement.getImagePath.
	 */
	private getImagePathSafe(img: HTMLImageElement): string | null {
		return this.folderAndFilenameManagement?.getImagePath?.(img) ?? null;
	}

	/**
	 * The vault file that an image in a note shows, for the items that open it in a window and save
	 * over it: Convert/compress, Crop/rotate/flip and Annotate image. Shows a notice and gives null
	 * when there is none, as for a web image.
	 *
	 * Obsidian gives a vault image its file's own address, on every platform, so the image's address
	 * is compared with the addresses of the files of its name. An address that is a path, as an HTML
	 * <img> tag's in Live Preview, is read as the other items read it. A file is never taken for its
	 * name alone: another image of that name, beside the note or for a web image, would be opened and
	 * then saved over.
	 */
	private imageFileOrNotice(img: HTMLImageElement): TFile | null {
		const [address] = (img.currentSrc || img.src).split("?");
		const lastSegment = address.split("/").pop() ?? "";
		const name = this.decodeURIComponentSafely(lastSegment);
		const byAddress = this.app.vault.getFiles().find(
			(file) => file.name === name && this.app.vault.getResourcePath(file).split("?")[0] === address
		);
		if (byAddress) return byAddress;

		const imagePath = this.getImagePathSafe(img);
		const byPath = imagePath ? this.app.vault.getAbstractFileByPath(imagePath) : null;
		if (byPath instanceof TFile) return byPath;

		new Notice(name ? `Unable to find "${name}" in the vault` : "Unable to find the image in the vault");
		return null;
	}

	/**
	 * Gets the file from a MarkdownView, handling the internal API.
	 */
	private getFileFromView(view: MarkdownView | null): TFile | null {
		if (!view) return null;
		return (view as MarkdownViewWithFile).file ?? null;
	}

	/**
	 * Hides a menu. Obsidian exposes Menu.hide() publicly; optional chaining keeps tests with partial fakes safe.
	 */
	private hideMenu(menu: Menu): void {
		menu.hide?.();
	}

	private closeCurrentMenu(): void {
		const menu = this.currentMenu;
		if (!menu) {
			return;
		}

		this.currentMenu = null;
		this.hideMenu(menu);
	}

	/**
	 * Clears Obsidian's native image focus state so the default block edit affordances
	 * do not reappear when our custom context menu is opened.
	 */
	private clearNativeImageFocus(img: HTMLImageElement): void {
		if (!this.plugin.settings.disableObsidianImageSelectionOnClick) {
			return;
		}

		if (!img.closest(".markdown-source-view")) {
			return;
		}

		const { activeElement } = img.ownerDocument;
		if (activeElement?.instanceOf(HTMLElement) && activeElement.closest(".image-embed")) {
			activeElement.blur();
		}

		const imageEmbed = img.closest(".image-embed");
		if (imageEmbed?.instanceOf(HTMLElement)) {
			imageEmbed.blur();
		}
	}

	private readonly documentClickHandler = (event: MouseEvent) => {
		const { target } = event;
		if (!(target instanceof Element)) {
			this.closeCurrentMenu();
			return;
		}

		if (
			!target.closest(".image-converter-contextmenu-info-container") &&
			!target.closest(".menu-item")
		) {
			this.closeCurrentMenu();
		}
	};

	constructor(
		private app: App,
		private plugin: ImageConverterPlugin,
		private folderAndFilenameManagement: FolderAndFilenameManagement,
		private variableProcessor: VariableProcessor
	) {
		super();
		this.registerContextMenuListener();
	}

	/*-----------------------------------------------------------------*/
	/*                       CONTEXT MENU SETUP                        */
	/*-----------------------------------------------------------------*/

	/**
	 * Registers the context menu listener on the document.
	 * This listener will trigger the context menu when an image is right-clicked.
	 */
	private registerContextMenuListenerForDocument(ownerDocument: Document): void {
		if (this.registeredContextMenuDocuments.has(ownerDocument)) {
			return;
		}

		this.registerDomEvent(
			ownerDocument,
			"pointerdown",
			this.handleContextMenuPointerDownCapture,
			true
		);
		this.registerDomEvent(
			ownerDocument,
			"mousedown",
			this.handleContextMenuMouseDownCapture,
			true
		);
		this.registerDomEvent(
			ownerDocument,
			"contextmenu",
			this.handleContextMenuEvent,
			true
		);
		this.registerDomEvent(
			ownerDocument,
			"click",
			this.documentClickHandler
		);
		this.registeredContextMenuDocuments.add(ownerDocument);
	}

	private registerContextMenuListenersForWorkspaceDocuments(): void {
		this.registerContextMenuListenerForDocument(activeDocument);
		const workspaceDocument = this.app.workspace.containerEl?.ownerDocument;
		if (workspaceDocument) {
			this.registerContextMenuListenerForDocument(workspaceDocument);
		}

		this.app.workspace.iterateAllLeaves?.((leaf) => {
			const leafDocument = leaf.view?.containerEl?.ownerDocument;
			if (leafDocument) {
				this.registerContextMenuListenerForDocument(leafDocument);
			}
		});
	}

	registerContextMenuListener() {
		if (this.contextMenuRegistered) {
			return;
		}

		this.registerContextMenuListenersForWorkspaceDocuments();
		this.registerEvent(
			this.app.workspace.on("window-open", (_workspaceWindow, win) => {
				this.registerContextMenuListenerForDocument(win.document);
			})
		);
		this.contextMenuRegistered = true;
	}

	/**
	 * Handles the context menu event.
	 * This function is called when the context menu is triggered on an image.
	 * @param event - The MouseEvent object.
	 */
	private resolveImageFromTarget(target: HTMLElement): HTMLImageElement | null {
		if (target.instanceOf(HTMLImageElement)) {
			// A widget's <img>, such as a highlight's colour dot, gets Obsidian's own menu (#446)
			return isNoteImage(target) ? target : null;
		}

		const wrapper = target.closest(".image-wrapper, .image-embed");
		if (!wrapper) {
			return null;
		}

		const img = wrapper.querySelector(".image-resize-container img, img");
		return img?.instanceOf(HTMLImageElement) ? img : null;
	}

	private getImageTargetForNativeFocusSuppression(
		event: MouseEvent | PointerEvent
	): HTMLImageElement | null {
		if (!this.plugin.settings.disableObsidianImageSelectionOnClick) {
			return null;
		}

		if (event.button !== 2) {
			return null;
		}

		const target = event.target as Node | null;
		if (!target?.instanceOf(HTMLElement)) {
			return null;
		}

		const img = this.resolveImageFromTarget(target);
		if (!img) {
			return null;
		}

		if (!img.closest(".markdown-source-view")) {
			return null;
		}

		if (this.plugin.supportedImageFormats.isExcalidrawImage(img)) {
			return null;
		}

		return img;
	}

	private suppressNativeImageFocusOnRightMouseDown(
		event: MouseEvent | PointerEvent
	): void {
		const img = this.getImageTargetForNativeFocusSuppression(event);
		if (!img) {
			return;
		}

		event.preventDefault();
		event.stopPropagation();
		event.stopImmediatePropagation();
		this.clearNativeImageFocus(img);
	}

	handleContextMenuPointerDownCapture = (event: PointerEvent) => {
		if (event.pointerType && event.pointerType !== "mouse") {
			return;
		}

		this.suppressNativeImageFocusOnRightMouseDown(event);
	};

	handleContextMenuMouseDownCapture = (event: MouseEvent) => {
		this.suppressNativeImageFocusOnRightMouseDown(event);
	};

	handleContextMenuEvent = (event: MouseEvent) => {
		const target = event.target as HTMLElement;
		const activeView = this.app.workspace.getActiveViewOfType(View);
		const isCanvasView = activeView?.getViewType() === "canvas";

		if (isCanvasView) {
			return;
		}

		const img = this.resolveImageFromTarget(target);
		if (!img) {
			return;
		}

		// Skip Excalidraw images
		if (this.plugin.supportedImageFormats.isExcalidrawImage(img)) {
			return;
		}

		const isImageInSupportedContainer = !!(
			(
				img.closest(".markdown-preview-view") ||
				img.closest(".markdown-source-view")
			)
			// img.closest('.view-content > div') // uncomment this to enable it inside its individual window
		);
		if (!isImageInSupportedContainer) {
			if (target.closest(".map-view-main")) {
				return;
			}
			return;
		}

		event.preventDefault(); // prevents the default context menu from appearing (if any)
		event.stopPropagation(); // prevents the event from bubbling up to parent elements (like the callout)
		this.clearNativeImageFocus(img);

		this.closeCurrentMenu();

		// Always Obsidian's own menu: a native one shows only the items' titles, so with "Native menus" on,
		// as it is on macOS until it is changed, the name, folder, caption and size fields were a blank row (#215)
		const menu = new Menu().setUseNativeMenu(false);
		this.currentMenu = menu;
		menu.onHide(() => {
			if (this.currentMenu === menu) {
				this.currentMenu = null;
			}
		});

		let activeFile = this.app.workspace.getActiveFile();
		if (!activeFile) {
			// Fallback: try to get file from MarkdownView (file property exists but isn't in public types)
			const mv = this.app.workspace.getActiveViewOfType(MarkdownView);
			activeFile = this.getFileFromView(mv);
		}

		if (activeFile) {
			this.createContextMenuItems(menu, img, activeFile, event);
		}

		menu.showAtMouseEvent(event);
	};

	/*-----------------------------------------------------------------*/
	/*                     CONTEXT MENU ITEM CREATION                  */
	/*-----------------------------------------------------------------*/

	/**
	 * Creates the items for the context menu.
	 * @param menu - The Menu object to add items to.
	 * @param img - The HTMLImageElement that was right-clicked.
	 * @param activeFile - The currently active TFile.
	 * @param event - The MouseEvent object.
	 * @returns True if the menu was created successfully.
	 */
	createContextMenuItems(
		menu: Menu,
		img: HTMLImageElement,
		activeFile: TFile,
		event: MouseEvent
	) {
		this.currentMenu = menu;

		this.addRenameAndMoveInputs(menu, img, activeFile);

		menu.addSeparator();

		if (!Platform.isMobile) {
			this.addOpenInNewWindowMenuItem(menu, img);
			this.addOpenWithDefaultAppMenuItem(menu, img);
			menu.addSeparator();
			this.addCutImageMenuItem(menu, event);
		}

		this.addCopyImageMenuItem(menu, event);
		this.addCopyBase64ImageMenuItem(menu, event);

		menu.addSeparator();

		// Only add image alignment if enabled
		if (
			this.plugin.settings.isImageAlignmentEnabled &&
			this.plugin.ImageAlignmentManager
		) {
			this.plugin.ImageAlignmentManager.addAlignmentOptionsToContextMenu(
				menu,
				img,
				activeFile
			);
		}

		this.addProcessImageMenuItem(menu, img, event); // Pass the event here

		this.addCropRotateFlipMenuItem(menu, img);

		this.addAnnotateImageMenuItem(menu, img);

		menu.addSeparator();

		if (!Platform.isMobile) {
			this.addShowInNavigationMenuItem(menu, img);
			this.addShowInSystemExplorerMenuItem(menu, img);
		}

		menu.addSeparator();
		this.addDeleteImageAndLinkMenuItem(menu, event);

		return true;
	}

	/*-----------------------------------------------------------------*/
	/*                        CAPTION INPUT                            */
	/*-----------------------------------------------------------------*/

	private isDimensionsPart(part: string): boolean {
		return /^\s*\d+(?:x\d+)?\s*$/.test(part);
	}

	private getCaptionFromFullMatch(fullMatch: string, inTable: boolean): string {
		// Handle wiki-style links
		if (fullMatch.startsWith("![[") && fullMatch.endsWith("]]")) {
			const inner = fullMatch.slice(3, -2);

			// Check if this wikilink uses escaped delimiters (Obsidian may auto-escape in tables)
			// If it contains \| but no unescaped |, parse with escaped delimiters
			const hasEscapedPipes = inner.includes("\\|");
			const hasUnescapedPipes = hasUnescapedPipe(inner);

			let parts: string[];
			if (hasEscapedPipes && !hasUnescapedPipes) {
				// Obsidian-escaped format: ![[path\|caption\|dimensions]]
				parts = inner.split(/\\\|/);
			} else {
				// Standard format: ![[path|caption|dimensions]]
				// Split on unescaped pipes, keeping escaped pipes intact
				parts = splitOnUnescapedPipes(inner);
			}

			if (parts.length >= 2) {
				const secondPart = parts[1] ?? "";
				const thirdPart = parts[2] ?? "";

				// If third part exists and is a dimension, second part is caption
				if (thirdPart && this.isDimensionsPart(thirdPart)) {
					return this.unescapePipes(secondPart.trim());
				}
				// If third part exists but is not a dimension, second part is caption if not dimension-like
				if (thirdPart && !this.isDimensionsPart(secondPart)) {
					return this.unescapePipes(secondPart.trim());
				}
				// If only second part exists and is not a dimension, it's the caption
				if (!thirdPart && !this.isDimensionsPart(secondPart)) {
					return this.unescapePipes(secondPart.trim());
				}
			}
			return "";
		}

		const markdownLink = parseMarkdownImageLink(fullMatch);

		// Handle markdown-style links in tables: ![caption\|dimensions](path)
		// For markdown links in tables, the pipe between caption and dimensions IS escaped.
		if (inTable) {
			if (markdownLink) {
				const { alt } = markdownLink;
				const parts = alt.split(/\\\|/);
				if (parts.length > 1) {
					const last = parts[parts.length - 1] ?? "";
					const captionParts = this.isDimensionsPart(last) ? parts.slice(0, -1) : parts;
					return captionParts.join("|").trim();
				}
				// Single part means no escaped pipe - just return it
				return this.unescapePipes(parts[0].trim());
			}
		}

		// Handle markdown-style links (non-table). The size may give a width only: ![caption|200](path)
		const markdownMatch = markdownLink ? MARKDOWN_CAPTION_AND_SIZE.exec(markdownLink.alt) : null;
		if (markdownMatch) {
			const caption = markdownMatch[1] || "";
			// If the delimiter pipe was escaped (\\|), markdownMatch[1] may end with a stray '\\'.
			return this.unescapePipes(caption.replace(/\\$/, "").trim());
		}

		return "";
	}

	/** The caption the image's first link gives, or null when only HTML <img> tags show it, which take none */
	private async loadCurrentCaption(
		img: HTMLImageElement,
		activeFile: TFile
	): Promise<string | null> {
		try {
			const activeView =
				this.app.workspace.getActiveViewOfType(MarkdownView);
			if (!activeView) return "";

			const matches = await this.findLinksToImage(activeView.editor, img);

			if (matches && matches.length > 0) {
				const [firstMatch] = matches;
				const inTable = this.isTableRow(firstMatch.line);
				return this.getCaptionFromFullMatch(firstMatch.fullMatch, inTable);
			}
			return this.findTagsOfImage(activeView.editor, img).length > 0 ? null : "";
		} catch (error) {
			console.error("Error loading caption:", error);
			return "";
		}
	}

	private async loadCurrentDimensions(
		img: HTMLImageElement,
		activeFile: TFile
	): Promise<{ width: string; height: string }> {
		try {
			const activeView =
				this.app.workspace.getActiveViewOfType(MarkdownView);
			if (!activeView) return { width: "", height: "" };

			const matches = await this.findLinksToImage(activeView.editor, img);

			// An image only HTML <img> tags show: the size its first tag gives
			const [firstTag] = matches.length === 0 ? this.findTagsOfImage(activeView.editor, img) : [];
			if (firstTag) {
				const { width, height } = htmlImageTagSize(firstTag.fullMatch);
				return { width: width === null ? "" : `${width}`, height: height === null ? "" : `${height}` };
			}

			if (matches && matches.length > 0) {
				const [firstMatch] = matches;

				const inTable = this.isTableRow(firstMatch.line);

				// Handle wiki-style links
				if (firstMatch.fullMatch.startsWith("![[") && firstMatch.fullMatch.endsWith("]]")) {
					const inner = firstMatch.fullMatch.slice(3, -2);

					// Check if this wikilink uses escaped delimiters (Obsidian may auto-escape in tables)
					// If it contains \| but no unescaped |, parse with escaped delimiters
					const hasEscapedPipes = inner.includes("\\|");
					const hasUnescapedPipes = hasUnescapedPipe(inner);

					const isDimensions = (part: string) =>
						/^\s*\d+(?:x\d+)?\s*$/.test(part);

					let parts: string[];
					if (hasEscapedPipes && !hasUnescapedPipes) {
						// Obsidian-escaped format: ![[path\|caption\|dimensions]]
						parts = inner.split(/\\\|/);
					} else {
						// Standard format: ![[path|caption|dimensions]]
						// Split on unescaped pipes, keeping escaped pipes intact
						parts = splitOnUnescapedPipes(inner);
					}

					if (parts.length >= 2) {
						const secondPart = parts[1] ?? "";
						const thirdPart = parts[2] ?? "";

						// Check third part first, then second part for dimensions
						let dimensionPart = "";
						if (isDimensions(thirdPart)) {
							dimensionPart = thirdPart.trim();
						} else if (isDimensions(secondPart)) {
							dimensionPart = secondPart.trim();
						}

						if (dimensionPart) {
							const dimParts = dimensionPart.split("x");
							return {
								width: dimParts[0],
								height: dimParts.length > 1 ? dimParts[1] : "",
							};
						}
					}
					return { width: "", height: "" };
				}

				const markdownLink = parseMarkdownImageLink(firstMatch.fullMatch);

				// Handle markdown-style links in tables: ![caption\|dimensions](path)
				// For markdown links in tables, the pipe between caption and dimensions IS escaped.
				if (inTable) {
					if (markdownLink) {
						const { alt } = markdownLink;
						const parts = alt.split(/\\\|/);
						if (parts.length > 1) {
							const last = parts[parts.length - 1] ?? "";
							const isDimensions = (part: string) => /^\s*\d+(?:x\d+)?\s*$/.test(part);
							if (isDimensions(last)) {
								const dimParts = last.trim().split("x");
								return { width: dimParts[0], height: dimParts.length > 1 ? dimParts[1] : "" };
							}
						}
					}
				}

				// Handle markdown-style links (non-table)
				const markdownMatch = markdownLink ? MARKDOWN_CAPTION_AND_SIZE.exec(markdownLink.alt) : null;
				if (markdownMatch && markdownMatch[2]) {
					const parts = markdownMatch[2].split("x");
					return {
						width: parts[0],
						height: parts.length > 1 ? parts[1] : "",
					};
				}
			}
			return { width: "", height: "" };
		} catch (error) {
			console.error("Error loading dimensions:", error);
			return { width: "", height: "" };
		}
	}

	/**
	 * The line with the matched link given the new caption and size. Only that link changes: other
	 * images on the line keep their own captions and sizes (#284).
	 */
	private async updateImageLinkWithDimensions(
		editor: Editor,
		match: ImageMatch,
		newCaption: string | null,
		width: string,
		height: string
	): Promise<string> {
		// Format dimensions based on what's provided
		const dimensionsPart = width
			? height
				? `${width}x${height}`
				: width
			: "";

		const { line, fullMatch, index } = match;
		// The line changed since the link was found: leave it as it is
		if (!line.startsWith(fullMatch, index)) return line;

		const updatedLink = this.rewriteImageLink(fullMatch, this.isTableRow(line), newCaption, dimensionsPart);
		return `${line.slice(0, index)}${updatedLink}${line.slice(index + fullMatch.length)}`;
	}

	/**
	 * The line with the matched HTML <img> tag given exactly the size typed: a width or height left empty
	 * is taken off it, as from a link. A tag takes no caption.
	 */
	private updateImageTagWithDimensions(match: ImageMatch, width: string, height: string): string {
		const { line, fullMatch, index } = match;
		// The line changed since the tag was found: leave it as it is
		if (!line.startsWith(fullMatch, index)) return line;
		const size = (value: string) => (value ? Number(value) : null);
		const updatedTag = setHtmlImageTagSize(fullMatch, size(width), size(height), { removeMissing: true });
		return `${line.slice(0, index)}${updatedTag}${line.slice(index + fullMatch.length)}`;
	}

	/** One image link, wiki or Markdown, with the new caption and size */
	private rewriteImageLink(
		link: string,
		inTable: boolean,
		newCaption: string | null,
		dimensionsPart: string
	): string {
		// Pipe character: escaped in tables to prevent table column split
		const wikiPipe = inTable ? "\\|" : "|";

		// Handle Wiki-style links
		if (link.startsWith("![[")) {
			return link.replace(
				/!\[\[([^\]]+?)(?:\\?\|([^|\]]+?))?\s*(?:\\?\|([^|\]]+?))?\]\]/,
				(fullMatch, path) => {
					const effectiveCaption = newCaption === null
						? this.getCaptionFromFullMatch(fullMatch, inTable)
						: newCaption;
					const escapedCaption = inTable
						? this.escapePipesForTable(effectiveCaption)
						: effectiveCaption;

					if (escapedCaption && dimensionsPart) {
						return `![[${path}${wikiPipe}${escapedCaption}${wikiPipe}${dimensionsPart}]]`;
					}
					if (escapedCaption) {
						return `![[${path}${wikiPipe}${escapedCaption}]]`;
					}
					if (dimensionsPart) {
						return `![[${path}${wikiPipe}${dimensionsPart}]]`;
					}
					return `![[${path}]]`;
				}
			);
		}

		// Handle Markdown-style links. The link keeps its path as written: in <…> or not, with any title.
		// A link whose alt holds more than a caption and a size is left as it is.
		const markdownLink = parseMarkdownImageLink(link);
		if (!markdownLink || !MARKDOWN_CAPTION_AND_SIZE.test(markdownLink.alt)) return link;
		const { fullMatch, target } = markdownLink;
		const rest = link.slice(fullMatch.length);

		// For markdown, the pipe between caption and dimension in alt text needs escaping in tables
		const mdPipe = inTable ? "\\|" : "|";
		const effectiveCaption = newCaption === null
			? this.getCaptionFromFullMatch(fullMatch, inTable)
			: newCaption;
		const escapedCaption = inTable
			? this.escapePipesForTable(effectiveCaption)
			: effectiveCaption;

		if (escapedCaption && dimensionsPart) {
			return `![${escapedCaption}${mdPipe}${dimensionsPart}](${target})${rest}`;
		}
		if (escapedCaption) {
			return `![${escapedCaption}](${target})${rest}`;
		}
		if (dimensionsPart) {
			return `![${mdPipe}${dimensionsPart}](${target})${rest}`;
		}
		return `![](${target})${rest}`;
	}

	/**
	 * Gives each matched link the new caption and size. The links on a line change from its right end, so
	 * those before them keep their places, and each line is written once.
	 *
	 * readingViewFile: the note, when it is open in Reading view (see writeLineChanges).
	 */
	private async applyLinkUpdates(
		editor: Editor,
		matches: ImageMatch[],
		newCaption: string | null,
		width: string,
		height: string,
		readingViewFile: TFile | null = null
	): Promise<void> {
		const byLine = new Map<number, ImageMatch[]>();
		for (const match of matches) {
			byLine.set(match.lineNumber, [...(byLine.get(match.lineNumber) ?? []), match]);
		}
		const changes: LineChange[] = [];
		for (const [lineNumber, lineMatches] of byLine) {
			const before = editor.getLine(lineNumber);
			let after = before;
			for (const match of [...lineMatches].sort((left, right) => right.index - left.index)) {
				after = match.tag
					? this.updateImageTagWithDimensions({ ...match, line: after }, width, height)
					: await this.updateImageLinkWithDimensions(editor, { ...match, line: after }, newCaption, width, height);
			}
			if (after !== before) changes.push({ lineNumber, before, after });
		}
		await this.writeLineChanges(editor, changes, readingViewFile);
	}

	/**
	 * Writes changed lines into the note, from the bottom, so the line numbers above still hold. A line
	 * changes only if it still holds `before`; `after: null` takes it out.
	 *
	 * readingViewFile: the note, when it is open in Reading view. Reading view shows the note from the
	 * view's own copy, not from its editor, and a change made in the editor there is neither shown nor
	 * saved. So there the change goes to the file, and Obsidian shows it.
	 */
	private async writeLineChanges(editor: Editor, changes: LineChange[], readingViewFile: TFile | null): Promise<void> {
		if (changes.length === 0) return;
		const fromBottom = [...changes].sort((left, right) => right.lineNumber - left.lineNumber);

		if (readingViewFile) {
			await this.app.vault.process(readingViewFile, (data) => {
				const lines = data.split("\n");
				for (const { lineNumber, before, after } of fromBottom) {
					// A note saved with Windows line endings keeps them
					const line = lines[lineNumber] ?? "";
					const lineEnd = line.endsWith("\r") ? "\r" : "";
					if (line.slice(0, line.length - lineEnd.length) !== before) continue;
					if (after === null) lines.splice(lineNumber, 1);
					else lines[lineNumber] = `${after}${lineEnd}`;
				}
				return lines.join("\n");
			});
			return;
		}

		for (const { lineNumber, before, after } of fromBottom) {
			if (editor.getLine(lineNumber) !== before) continue;
			if (after === null) {
				replaceRangeWithoutScrolling(editor, "", { line: lineNumber, ch: 0 }, { line: lineNumber + 1, ch: 0 });
			} else {
				setLineWithoutScrolling(editor, lineNumber, after);
			}
		}
	}

	/** Whether the panel's size fields hold a size a link can take. Shows a notice when they do not. */
	private isSizeValidOrNotice(widthInput: HTMLInputElement, heightInput: HTMLInputElement): boolean {
		const isValid = [widthInput, heightInput].every((field) => /^\d*$/.test(field.value.trim()));
		if (!isValid) new Notice("Dimensions must be positive numbers");
		return isValid;
	}

	/**
	 * Gives the image's links in the note the caption and size in the panel's fields. An image with more
	 * than one is asked about first, and this waits for the answer.
	 *
	 * @returns False when the panel is to change nothing more: the question was cancelled, or the links
	 *          could not be written.
	 */
	private async handleDimensionsAndCaptionUpdate(
		menu: Menu,
		captionInput: HTMLInputElement | null,
		widthInput: HTMLInputElement,
		heightInput: HTMLInputElement,
		img: HTMLImageElement
	): Promise<boolean> {
		const newCaption = captionInput ? captionInput.value.trim() : null;
		const width = widthInput.value.trim();
		const height = heightInput.value.trim();

		const activeView = this.app.workspace.getActiveViewOfType(MarkdownView);
		if (!activeView) return true;

		const { editor } = activeView;
		// The image's links take the caption and the size, and its HTML <img> tags the size (#402)
		const matches = [...(await this.findLinksToImage(editor, img)), ...this.findTagsOfImage(editor, img)];

		if (matches.length === 0) {
			new Notice("Failed to find image link in the current note.");
			return true;
		}

		this.hideMenu(menu);

		if (matches.length > 1) {
			const confirmed = await new Promise<boolean>((resolve) => {
				new ConfirmDialog(
					this.app,
					"Confirm Updates",
					`Found ${matches.length} matching image links. Update all?`,
					"Update",
					() => resolve(true),
					() => resolve(false)
				).open();
			});
			if (!confirmed) return false;
		}

		const readingViewFile = activeView.getMode() === "preview" ? this.getFileFromView(activeView) : null;
		try {
			await this.applyLinkUpdates(editor, matches, newCaption, width, height, readingViewFile);
		} catch (error) {
			console.error("Failed to update image caption and dimensions:", error);
			new Notice("Failed to update. See console for details.");
			return false;
		}
		new Notice(
			newCaption === null
				? "Image dimensions updated successfully."
				: "Image caption and dimensions updated successfully."
		);
		this.plugin.captionManager?.refresh();
		return true;
	}

	/*-----------------------------------------------------------------*/
	/*                      RENAME AND MOVE IMAGE                      */
	/*-----------------------------------------------------------------*/

	// Long-lived document listeners are registered on this Component once.
	// Menu-local listeners are attached directly to transient menu elements so opening
	// many menus does not grow Component._events until plugin unload.
	/**
	 * Adds input fields for renaming and moving the image to the context menu.
	 * @param menu - The Menu object to add the input fields to.
	 * @param img - The HTMLImageElement that was right-clicked.
	 * @param activeFile - The currently active TFile.
	 */
	addRenameAndMoveInputs(
		menu: Menu,
		img: HTMLImageElement,
		activeFile: TFile
	) {
		if (!Platform.isMobile) {
			const imagePath = this.getImagePathSafe(img);
			const isImageResolvable = imagePath !== null;

			let fileNameWithoutExt = "";
			let directoryPath = "";
			let fileExtension = "";
			let obsidianVaultPathForRename: string | undefined;
			let file: TFile | File;

			if (isImageResolvable) {
				const parsedPath = parseVaultPath(imagePath);
				fileNameWithoutExt = parsedPath.name;
				directoryPath = parsedPath.dir;
				fileExtension = parsedPath.ext;
				obsidianVaultPathForRename = imagePath;
				if (!directoryPath) {
					directoryPath = "/";
				}

				const abstractFile =
					this.app.vault.getAbstractFileByPath(imagePath);
				file =
					abstractFile instanceof TFile
						? abstractFile
						: new File([""], imagePath);
			}

		menu.addItem((item) => {
				const menuItem = item as MenuItemWithDom;
				const menuItemEl = menuItem.dom;
				if (!menuItemEl) {
					// Minimal fallback for test environment without MenuItem DOM
					menuItem.setTitle?.("Image tools");
					return;
				}

				// Build the panel inside the menu item, so every element is created in
				// the menu's own window (popout windows included).
				menuItemEl.empty();
				const inputContainer = menuItemEl.createDiv({
					cls: "image-converter-contextmenu-info-container",
				});

				// Create name input group
				const nameGroup = inputContainer.createDiv({
					cls: "image-converter-contextmenu-input-group",
				});
				setIcon(
					nameGroup.createDiv({ cls: "image-converter-contextmenu-icon-container" }),
					"file-text"
				);
				nameGroup.createEl("label", {
					text: "Name:",
					attr: { for: "image-converter-name-input" },
				});
				const nameInput = nameGroup.createEl("input", {
					cls: "image-converter-contextmenu-name-input",
					attr: { id: "image-converter-name-input" },
				});
				nameInput.type = "text";
				nameInput.value = fileNameWithoutExt;
				nameInput.placeholder = "Enter a new image name";
				if (!isImageResolvable) {
					nameInput.addClass("image-converter-contextmenu-disabled");
				}

				// Create path input group
				const pathGroup = inputContainer.createDiv({
					cls: "image-converter-contextmenu-input-group",
				});
				setIcon(
					pathGroup.createDiv({ cls: "image-converter-contextmenu-icon-container" }),
					"folder"
				);
				pathGroup.createEl("label", {
					text: "Folder:",
					attr: { for: "image-converter-path-input" },
				});
				const pathInput = pathGroup.createEl("input", {
					cls: "image-converter-contextmenu-path-input",
					attr: { id: "image-converter-path-input" },
				});
				pathInput.type = "text";
				pathInput.value = directoryPath;
				pathInput.placeholder = "Enter a new path for the image";
				if (!isImageResolvable) {
					pathInput.addClass("image-converter-contextmenu-disabled");
				}

				const shouldShowCaptionInput =
					this.plugin.settings.enableImageCaptions === true;
				let captionInput: HTMLInputElement | null = null;
				let captionGroup: HTMLElement | null = null;

				if (shouldShowCaptionInput) {
					captionGroup = inputContainer.createDiv({
						cls: "image-converter-contextmenu-input-group",
					});
					setIcon(
						captionGroup.createDiv({ cls: "image-converter-contextmenu-icon-container" }),
						"subtitles"
					);
					captionGroup.createEl("label", {
						text: "Caption:",
						attr: { for: "image-converter-caption-input" },
					});
					captionInput = captionGroup.createEl("input", {
						cls: "image-converter-contextmenu-caption-input",
						attr: { id: "image-converter-caption-input" },
					});
					captionInput.type = "text";
					captionInput.placeholder = "Loading caption...";
				}

				// Create dimensions input group
				const dimensionsGroup = inputContainer.createDiv({
					cls: "image-converter-contextmenu-input-group",
				});
				setIcon(
					dimensionsGroup.createDiv({ cls: "image-converter-contextmenu-icon-container" }),
					"aspect-ratio"
				);
				dimensionsGroup.createEl("label", {
					text: "Size:",
					attr: { for: "image-converter-width-input" },
				});

				const dimensionInputsContainer = dimensionsGroup.createDiv({
					cls: "image-converter-contextmenu-dimension-inputs",
				});
				const widthInput = dimensionInputsContainer.createEl("input", {
					cls: "image-converter-contextmenu-dimension-input",
					attr: { id: "image-converter-width-input" },
				});
				widthInput.type = "number";
				widthInput.min = "1";
				widthInput.placeholder = "W";
				dimensionInputsContainer.append("×"); // multiplication symbol
				const heightInput = dimensionInputsContainer.createEl("input", {
					cls: "image-converter-contextmenu-dimension-input",
					attr: { id: "image-converter-height-input" },
				});
				heightInput.type = "number";
				heightInput.min = "1";
				heightInput.placeholder = "H";

				// What the fields hold once they are filled from the link: the panel writes the caption and
				// size only when one of them was changed
				const filled = { caption: "", width: "", height: "" };

				// Load current dimensions
				this.loadCurrentDimensions(img, activeFile)
					.then(({ width, height }) => {
						widthInput.value = width;
						heightInput.value = height;
						filled.width = widthInput.value;
						filled.height = heightInput.value;
					})
					.catch((error: unknown) => {
						console.error("Failed to load dimensions:", error);
					});

				// Add single confirm button
				const confirmButton = inputContainer.createDiv({
					cls: "image-converter-contextmenu-button image-converter-contextmenu-confirm",
				});
				setIcon(confirmButton, "check");

				// Register menu-local listeners on the transient Menu component, not on the long-lived ContextMenu.
				const interactiveInputs = [
					nameInput,
					pathInput,
					widthInput,
					heightInput,
				];
				if (captionInput) {
					interactiveInputs.splice(2, 0, captionInput);
				}

				interactiveInputs.forEach((input) => {
					menu.registerDomEvent(input, "mousedown", this.stopPropagationHandler);
					menu.registerDomEvent(input, "click", this.stopPropagationHandler);
					menu.registerDomEvent(input, "keydown", this.stopPropagationHandler);
				});

				if (captionInput) {
					// Load the current caption asynchronously
					this.loadCurrentCaption(img, activeFile)
						.then((currentCaption) => {
							if (currentCaption === null) {
								// Only HTML <img> tags show the image, and a tag takes no caption (#321): no field for one
								captionGroup?.remove();
								captionInput = null;
								return;
							}
							if (!captionInput) return;
							captionInput.value = currentCaption;
							filled.caption = captionInput.value;
							captionInput.placeholder = "Enter a custom caption";
						})
						.catch((error: unknown) => {
							console.error("Failed to load caption:", error);
							if (captionInput) captionInput.placeholder = "Enter a custom caption";
						});
				}

				const isLinkChanged = () =>
					(captionInput !== null && captionInput.value.trim() !== filled.caption.trim()) ||
					widthInput.value.trim() !== filled.width ||
					heightInput.value.trim() !== filled.height;

				// The tick and Enter apply the panel: change the caption and size in the image's link, which a
				// web image has too, then rename and move the image when it is a vault file. In that order, as
				// the link is found by the image's path: after a rename the note's editor still holds the
				// old path, for a moment or, in Reading view, for longer, so the new caption was lost (#407).
				// Name and size are checked first, so a refused one leaves nothing half done. One at a time,
				// so a second Enter cannot rename the image again while the first is still at work.
				let applying = false;
				const applyPanel = async () => {
					if (applying) return;
					applying = true;
					try {
						const place = isImageResolvable
							? await this.typedPlaceOrNotice(nameInput, pathInput, file, activeFile)
							: null;
						if (isImageResolvable && !place) return;
						if (!this.isSizeValidOrNotice(widthInput, heightInput)) return;

						const linkChanged = isLinkChanged();
						if (linkChanged) {
							const goOn = await this.handleDimensionsAndCaptionUpdate(
								menu,
								captionInput,
								widthInput,
								heightInput,
								img
							);
							if (!goOn) return;
						}
						if (place && obsidianVaultPathForRename) {
							await this.handleRenameAndMove(
								img,
								place,
								fileNameWithoutExt,
								fileExtension,
								obsidianVaultPathForRename
							);
						}
						// Left open when a web image's link was not found, with what was typed
						if (place || !linkChanged) this.hideMenu(menu);
					} finally {
						applying = false;
					}
				};

				// Registered on the transient Menu component, so they are disposed when the menu hides.
				menu.registerDomEvent(confirmButton, "click", applyPanel);
				this.handlePanelKeys(menu, interactiveInputs, applyPanel);
			});
		}
	}

	/**
	 * Obsidian's menu takes Enter, Escape and the arrow keys before a field in it sees them. Enter ran the
	 * highlighted item, the panel itself, and closed the menu without applying the panel (#346). The arrow
	 * keys moved the highlight instead of the cursor, so the up arrow then Enter ran the menu's last item,
	 * "Delete image and link". While a field of the panel has focus, a scope of its own sits above the
	 * menu's: Enter applies the panel, Escape closes the menu, and every other key is the field's. Its
	 * parent is the app's scope, not the menu's, so the app's hotkeys still work.
	 */
	private handlePanelKeys(menu: Menu, fields: HTMLInputElement[], apply: () => Promise<void>): void {
		const scope = new Scope(this.app.scope);
		scope.register([], "Enter", (evt: KeyboardEvent) => {
			// This Enter ends an IME composition: it is the field's
			if (evt.isComposing) return true;
			apply().catch((error: unknown) => {
				console.error("Failed to apply the image tools panel:", error);
			});
			return false;
		});
		scope.register([], "Escape", () => {
			this.hideMenu(menu);
			return false;
		});

		let pushed = false;
		const push = () => {
			if (pushed) return;
			this.app.keymap.pushScope(scope);
			pushed = true;
		};
		const pop = () => {
			if (!pushed) return;
			this.app.keymap.popScope(scope);
			pushed = false;
		};
		fields.forEach((field) => {
			menu.registerDomEvent(field, "focus", push);
			menu.registerDomEvent(field, "blur", pop);
		});
		// The menu takes its fields away when it hides, and a field taken away may not fire blur
		menu.register(pop);
	}

	/**
	 * The name and folder in the panel's fields, with their variables worked out. Null, with a notice that
	 * says why, when an image cannot have them.
	 */
	// - `\ / : * ? " < > | [ ] ( )` - INVALID characters
	// Leading and trailing dots (`.`) are removed.
	// Leading and trailing spaces are removed.
	// For more examples check sanitizeFilename inside FolderAndFilenameManagement.ts
	private async typedPlaceOrNotice(
		nameInput: HTMLInputElement,
		pathInput: HTMLInputElement,
		file: TFile | File,
		activeFile: TFile
	): Promise<ImagePlace | null> {
		// The folder first: {counter:N} in the name takes the next number in that folder
		const variableContext: VariableContext = { file, activeFile };
		const folder = await this.variableProcessor.processTemplate(pathInput.value, variableContext);
		const counter = hasCounter(nameInput.value)
			? await this.folderAndFilenameManagement.nextCounter(nameInput.value, variableContext, folder)
			: undefined;
		const typedName = await this.variableProcessor.processTemplate(nameInput.value, { ...variableContext, counter });

		if (!typedName.trim()) {
			new Notice("Please enter a new file name.");
			return null;
		}

		const name = this.folderAndFilenameManagement.sanitizeFilename(typedName);

		// Nothing is left of a name of dots, such as ".", once its leading dots are removed
		if (!name.trim() || /^[.]+$/.test(name.trim())) {
			new Notice("Please enter a valid file name");
			return null;
		}
		if (!folder.trim()) {
			new Notice("Please enter a new path.");
			return null;
		}
		return { name, folder };
	}

	/**
	 * Saves the note being edited. Live Preview saves two seconds after a change, and a rename changes the
	 * image's link in the note's file: with a caption not saved yet, Obsidian has two versions of the note
	 * to merge, and says so. Reading view has nothing to save: changes there go to the file.
	 */
	private async saveEditedNote(): Promise<void> {
		const view = this.app.workspace.getActiveViewOfType(MarkdownView);
		if (view?.getMode() === "source") await view.save();
	}

	/**
	 * Renames and moves the image to the name and folder given, when they are not the ones it has.
	 * @param img - The HTMLImageElement to rename/move.
	 * @param place - The image's new name and folder, from typedPlaceOrNotice.
	 * @param fileNameWithoutExt - The current file name without extension.
	 * @param fileExtension - The file extension.
	 * @param oldPath - The image's path in the vault.
	 */
	private readonly handleRenameAndMove = async (
		img: HTMLImageElement,
		place: ImagePlace,
		fileNameWithoutExt: string,
		fileExtension: string,
		oldPath: string
	) => {
		const { name: newName, folder: newDirectoryPath } = place;
		const newPath = normalizePath(
			joinVaultPath(newDirectoryPath, `${newName}${fileExtension}`)
		);
		if (newPath === oldPath) return;

		try {
			await this.saveEditedNote();

			// Handle Rename
			if (newName !== fileNameWithoutExt) {
				const abstractFile = this.app.vault.getAbstractFileByPath(oldPath);
				if (abstractFile instanceof TFile) {
					await this.folderAndFilenameManagement.ensureFolderExists(
						newDirectoryPath
					);
					await this.app.fileManager.renameFile(
						abstractFile,
						newPath
					);
					img.src = this.app.vault.getResourcePath(abstractFile);
					new Notice("Image name updated successfully");
				}
			}
			// Handle Move
			const abstractFile = this.app.vault.getAbstractFileByPath(oldPath);
			if (abstractFile instanceof TFile) {
				await this.folderAndFilenameManagement.ensureFolderExists(
					newDirectoryPath
				);

				if (oldPath.toLowerCase() === newPath.toLowerCase()) {
					const safeRenameSuccessful =
						await this.folderAndFilenameManagement.safeRenameFile(
							abstractFile,
							newPath
						);
					if (safeRenameSuccessful) {
						new Notice(
							"Image path updated (case-sensitive change)."
						);
					} else {
						new Notice(
							"Image path update failed (case-sensitive change)."
						);
					}
				} else {
					await this.app.fileManager.renameFile(
						abstractFile,
						newPath
					);
					new Notice("Image path updated successfully");
				}
				img.src = this.app.vault.getResourcePath(abstractFile);
				const leaf = this.app.workspace.getMostRecentLeaf();
				if (leaf) {
					const currentState = leaf.getViewState();
					await leaf.setViewState({
						type: "empty",
						state: {},
					});
					await leaf.setViewState(currentState);
				}
			}
		} catch (error) {
			console.error("Failed to update image path:", error);
			new Notice("Failed to update image path");
		}
	};

	/*-----------------------------------------------------------------*/
	/*                         OPEN IN NEW WINDOW                      */
	/*-----------------------------------------------------------------*/

	/**
	 * Adds the "Open in new window" menu item.
	 * @param menu - The Menu object to add the item to.
	 * @param img - The HTMLImageElement that was right-clicked.
	 */
	addOpenInNewWindowMenuItem(menu: Menu, img: HTMLImageElement) {
		menu.addItem((item) => {
			item.setTitle("Open in new window")
				.setIcon("square-arrow-out-up-right")
				.onClick(async () => {
					try {
						const imagePath =
							this.folderAndFilenameManagement.getImagePath(img);
						if (imagePath) {
							const file =
								this.app.vault.getAbstractFileByPath(imagePath);
							if (file instanceof TFile) {
								const leaf =
									this.app.workspace.getLeaf("window");
								if (leaf) {
									await leaf.openFile(file);
								}
							}
						}
					} catch (error) {
						new Notice("Failed to open in new window");
						console.error(error);
					}
				});
		});
	}

	/*-----------------------------------------------------------------*/
	/*                    OPEN WITH DEFAULT APP                        */
	/*-----------------------------------------------------------------*/

	/**
	 * Adds the "Open with default app" menu item.
	 * @param menu - The Menu object to add the item to.
	 * @param img - The HTMLImageElement that was right-clicked.
	 */
	addOpenWithDefaultAppMenuItem(menu: Menu, img: HTMLImageElement) {
		menu.addItem((item) => {
			item.setTitle("Open with default app")
				.setIcon("external-link")
				.onClick(async () => {
					await this.openImageWithDefaultApp(img);
				});
		});
	}

	/**
	 * Opens the image file with the operating system's default app.
	 * Only images stored in the vault can be opened.
	 * @param img - The HTMLImageElement whose file needs to be opened.
	 */
	async openImageWithDefaultApp(img: HTMLImageElement) {
		try {
			const imagePath =
				this.folderAndFilenameManagement.getImagePath(img);
			const file = imagePath
				? this.app.vault.getAbstractFileByPath(imagePath)
				: null;
			if (!(file instanceof TFile)) {
				new Notice("Cannot open with default app: image is not a file in this vault");
				return;
			}

			// openWithDefaultApp is undocumented and does nothing without a
			// FileSystemAdapter, so check both instead of failing silently.
			if (
				!(this.app.vault.adapter instanceof FileSystemAdapter) ||
				typeof this.app.openWithDefaultApp !== "function"
			) {
				new Notice("Open with default app is not available in this version of Obsidian");
				return;
			}

			// Same call as Obsidian's own "Open in default app" menu: it goes
			// through the active window and skips the unknown file type prompt.
			await this.app.openWithDefaultApp(file.path, true);
		} catch (error) {
			new Notice("Failed to open with default app");
			console.error(error);
		}
	}

	/*-----------------------------------------------------------------*/
	/*                        HELPER METHODS                           */
	/*-----------------------------------------------------------------*/

	/**
	 * Detects if a line is a markdown table row (not a separator line).
	 * A table row starts with `|` after trimming, but separator lines
	 * (e.g., `|---|---|`) are excluded unless they contain an image.
	 * @param line - The line to check.
	 * @returns True if the line is a table data row.
	 */
	private isTableRow(line: string): boolean {
		const trimmed = line.trim();
		if (!trimmed.startsWith("|")) return false;
		// Exclude separator lines like |---|---| unless they contain an image
		return !/^\|[\s-:]+\|$/.test(trimmed) || trimmed.includes("!");
	}

	/**
	 * Escapes unescaped pipe characters for use in table cells.
	 * Avoids double-escaping already escaped pipes.
	 * @param text - The text to escape.
	 * @returns The text with unescaped pipes escaped as `\|`.
	 */
	private escapePipesForTable(text: string): string {
		// Only escape pipes that are not already escaped
		return escapeUnescapedPipes(text);
	}

	/**
	 * Unescapes pipe characters for display in UI input fields.
	 * Converts `\|` back to `|`.
	 * @param text - The text to unescape.
	 * @returns The text with escaped pipes unescaped.
	 */
	private unescapePipes(text: string): string {
		return text.replace(/\\\|/g, "|");
	}

	/**
	 * Whether a link's path, normalized, names the image's: the same path, or its end after a folder, as a
	 * link by file name gives. "img/antipasta.png" ends with "pasta.png", but a link to "pasta.png" is
	 * another image.
	 */
	private linkPathNamesImage(normalizedImagePath: string, normalizedLinkPath: string): boolean {
		const image = normalizedImagePath.replace(/^\/+/, "");
		const link = normalizedLinkPath.replace(/^\/+/, "");
		if (!link) return false;
		return image === link || image.endsWith(`/${link}`);
	}

	/**
	 * Normalizes an image path for consistent comparison.
	 * Converts backslashes to forward slashes, replaces '%20' with spaces,
	 * removes query parameters and converts to lowercase.
	 *
	 * @param path - The image path to normalize.
	 * @returns Decoded and raw normalized forms, and whether decoding failed.
	 */
	private normalizeImagePath(path: string): { path: string; rawPath: string; exactPath: string; literal: boolean } {
		if (!path) return { path: "", rawPath: "", exactPath: "", literal: false };

		const normalize = (value: string, decoded: boolean) => {
			// Remove any URL parameters
			const [pathWithoutQuery] = value.split("?");
			let normalizedPath = pathWithoutQuery;

			// Convert backslashes to forward slashes
			normalizedPath = normalizedPath.replace(/\\/g, "/");

			// Handle spaces in paths; a name compared as written keeps its "%20"
			if (decoded) normalizedPath = normalizedPath.replace(/%20/g, " ");

			// Ensure consistent leading slash
			if (!normalizedPath.startsWith("/")) {
				normalizedPath = `/${normalizedPath}`;
			}

			// Normalize any '../' or './' sequences
			normalizedPath = normalizePath(normalizedPath);

			return normalizedPath.toLowerCase();
		};

		const rawPath = normalize(path, false);
		try {
			// Preserve the base behavior for every path that can be decoded.
			const decodedPath = decodeURIComponent(path);
			return { path: normalize(decodedPath, true), rawPath, exactPath: normalize(decodedPath, false), literal: false };
		} catch {
			// Obsidian encodes the spaces in a Markdown link's path and leaves a "%" as it is: "50%%20off.png"
			return { path: rawPath, rawPath, exactPath: normalize(path, true), literal: true };
		}
	}

	private normalizedLinkPathNamesImage(
		image: { path: string; rawPath: string; exactPath: string; literal: boolean },
		link: { path: string; rawPath: string; exactPath: string; literal: boolean },
		markdown = false
	): boolean {
		if (!image.literal && !link.literal) {
			return this.linkPathNamesImage(image.path, link.path);
		}

		// A Markdown link's target is URL-encoded once; decoded, it is the name as written
		const linkPath = markdown ? link.exactPath : link.rawPath;
		return this.linkPathNamesImage(image.rawPath, linkPath);
	}

	/**
	 * Finds the line number where the frontmatter section ends in the editor.
	 *
	 * @param editor - The Obsidian Editor instance.
	 * @returns The line number of the frontmatter end, or -1 if not found.
	 */
	private findFrontmatterEnd(editor: Editor): number {
		let inFrontmatter = false;
		const lineCount = editor.lineCount();

		for (let i = 0; i < lineCount; i++) {
			const line = editor.getLine(i).trim();
			if (line === "---") {
				if (!inFrontmatter && i === 0) {
					inFrontmatter = true;
				} else if (inFrontmatter) {
					return i;
				}
			}
		}
		return -1;
	}

	/**
	 * Extracts the filename from an image link, handling both wiki and markdown formats.
	 *
	 * @param link - The full image link.
	 * @returns The extracted filename, or null if not found.
	 */
	private extractFilenameFromLink(link: string): string | null {
		const wikiMatch = link.match(/!\[\[\s*([^|\]]+?)\s*(?:\|[^\]]+)?\]\]/);
		if (wikiMatch) {
			// In tables, delimiter pipes may be written as \\|, which leaves a trailing '\\' in group 1.
			return wikiMatch[1].trim().replace(/\\$/, "");
		}

		const markdownLink = parseMarkdownImageLink(link);
		if (markdownLink) {
			return markdownLink.path;
		}

		return null;
	}

	/**
	 * The links in the note to the image, which the caption and size fields change, and Cut and "Delete
	 * image and link" take out: a vault image's by its path, a web image's or a data: URL's by its address
	 * (#402). None for an image that is neither. Cut and Delete took every web image's link for a web image,
	 * and for an image with no path found, as a vault image was on the mobile apps.
	 */
	private async findLinksToImage(editor: Editor, img: HTMLImageElement): Promise<ImageMatch[]> {
		const imagePath = this.getImagePathSafe(img);
		if (imagePath) return this.findImageMatches(editor, imagePath, false);
		const src = img.getAttribute("src") ?? "";
		if (!/^(?:https?:\/\/|data:)/i.test(src)) return [];
		return this.findImageMatches(editor, null, true, src);
	}

	/**
	 * The HTML <img> tags in the note that show the image, which the size field changes too: as the
	 * resizer finds them, by the same data: URL or web address, or the same file name (#402).
	 */
	private findTagsOfImage(editor: Editor, img: HTMLImageElement): ImageMatch[] {
		const src = img.getAttribute("src") ?? "";
		if (!src) return [];
		const matches: ImageMatch[] = [];
		for (let lineNumber = this.findFrontmatterEnd(editor) + 1; lineNumber < editor.lineCount(); lineNumber++) {
			const line = editor.getLine(lineNumber);
			for (const tag of findHtmlImageTags(line)) {
				if (htmlTagShowsImage(tag.src, src)) matches.push({ lineNumber, line, fullMatch: tag.fullMatch, index: tag.index, tag: true });
			}
		}
		return matches;
	}

	/**
	 * Whether a Markdown link's target gives this web address: the link may follow it with a title, or
	 * encode it differently from the image's src.
	 */
	private isSameWebAddress(linkTarget: string, address: string): boolean {
		const decoded = (value: string) => {
			try {
				return decodeURI(value);
			} catch {
				return value;
			}
		};
		// A Markdown link's target holds no space: what follows one is the link's title
		const [target] = linkTarget.trim().split(/\s+/);
		return decoded(target) === decoded(address.trim());
	}

	/**
	 * Finds image links in the editor's content based on the provided criteria.
	 *
	 * @param editor - The Obsidian Editor instance.
	 * @param imagePath - The path of the image (for local images) or null (for external images).
	 * @param isExternal - A flag indicating whether the image is external.
	 * @param webAddress - For an external image, the address its links must give.
	 * @returns An array of objects, each containing the line number, line content, and full match
	 *          for each matching image link found. Returns an empty array if no matches are found.
	 */
	private async findImageMatches(
		editor: Editor,
		imagePath: string | null,
		isExternal: boolean,
		webAddress?: string
	): Promise<ImageMatch[]> {
		// Helper function to resolve relative paths
		const resolveRelativePath = (
			linkPath: string,
			activeFilePath: string
		): string => {
			const activeFileDir = vaultDirname(activeFilePath);
			if (linkPath.startsWith("./") || linkPath.startsWith("../")) {
				return normalizePath(joinVaultPath(activeFileDir, linkPath));
			}
			return normalizePath(linkPath);
		};

		const lineCount = editor.lineCount();
		const frontmatterEnd = this.findFrontmatterEnd(editor);
		const matches: ImageMatch[] = [];
		// A link is listed once, even when more than one of the checks below finds it
		const addMatch = (lineNumber: number, line: string, fullMatch: string, index: number) => {
			if (!matches.some((found) => found.lineNumber === lineNumber && found.index === index)) {
				matches.push({ lineNumber, line, fullMatch, index });
			}
		};
		const activeFile = this.app.workspace.getActiveFile();

		if (!activeFile) return matches;

		for (let i = frontmatterEnd + 1; i < lineCount; i++) {
			const line = editor.getLine(i);

			// Check wiki-style links (![[path/to/image.png]])  Added ? after last ] to be non-greedy
			const wikiMatches = [
				...line.matchAll(/!\[\[([^\]]+?)(?:\|[^\]]+?)??\]\]/g),
			];
			for (const match of wikiMatches) {
				const fullMatch = match[0].trim();

				// A #… after the name, such as #invert, is no part of it
				const filename = this.extractFilenameFromLink(fullMatch)?.split("#")[0];
				if (filename && !isExternal) {
					const resolvedPath = resolveRelativePath(
						filename,
						activeFile.path
					);

					if (imagePath) {
						const normalizedImagePath =
							this.normalizeImagePath(imagePath);
						const normalizedResolvedPath =
							this.normalizeImagePath(resolvedPath);

						if (this.normalizedLinkPathNamesImage(normalizedImagePath, normalizedResolvedPath)) {
							addMatch(i, line, fullMatch, match.index);
						}
					}
				}
			}

			// Check markdown-style links (![alt](path/to/image.png)). A path may hold brackets, be written
			// in <…> or be followed by a title (#377, #447).
			for (const markdownLink of findMarkdownImageLinks(line)) {
				const { fullMatch, path: linkPath, index } = markdownLink;

				if (!isExternal && linkPath) {
					const [filePath] = linkPath.split("#");
					const resolvedPath = resolveRelativePath(
						filePath,
						activeFile.path
					);

					if (imagePath) {
						const normalizedImagePath =
							this.normalizeImagePath(imagePath);
						const normalizedResolvedPath =
							this.normalizeImagePath(resolvedPath);

						if (this.normalizedLinkPathNamesImage(normalizedImagePath, normalizedResolvedPath, true)) {
							addMatch(i, line, fullMatch, index);
						}

						// Additional check for paths starting with ./
						if (filePath.startsWith("./")) {
							const normalizedLinkPathWithoutDotSlash =
								this.normalizeImagePath(filePath.substring(2));
							if (this.normalizedLinkPathNamesImage(normalizedImagePath, normalizedLinkPathWithoutDotSlash, true)) {
								addMatch(i, line, fullMatch, index);
							}
						}
					}
				} else if (
					isExternal &&
					(linkPath.startsWith("http://") ||
						linkPath.startsWith("https://")) &&
					webAddress !== undefined &&
					this.isSameWebAddress(linkPath, webAddress)
				) {
					addMatch(i, line, fullMatch, index);
				} else if (isExternal && webAddress?.startsWith("data:") && linkPath === webAddress) {
					// A data: URL's link, such as Zotero's notes have (#402), by the same URL
					addMatch(i, line, fullMatch, index);
				}
			}
		}

		// Log all matches for debugging
		// if (matches.length > 0) {
		// 	console.log('All matches found:', matches);
		// } else {
		// 	console.log('No matches found for:', {
		// 		imagePath,
		// 		isExternal
		// 	});
		// }

		return matches;
	}

	/**
	 * Processes the first Base64 image found in the editor's content.
	 *
	 * @param editor - The Obsidian Editor instance.
	 * @param src - The `src` attribute of the Base64 image to search for.
	 * @param processor - A callback function to process the matched Base64 image.
	 *                    This function takes the editor, line number, line content, and full match as arguments.
	 * @returns True if a Base64 image was found and processed, false otherwise.
	 */
	private async processBase64Image(
		editor: Editor,
		src: string,
		processor: (
			editor: Editor,
			lineNumber: number,
			line: string,
			fullMatch: string
		) => Promise<void>
	): Promise<boolean> {
		const lineCount = editor.lineCount();
		for (let i = 0; i < lineCount; i++) {
			const line = editor.getLine(i);
			const base64Matches = [
				...line.matchAll(/<img\s+src="data:image\/[^"]+"\s*\/?>/g),
			];

			for (const match of base64Matches) {
				if (match[0].includes(src)) {
					await processor(editor, i, line, match[0]);
					return true;
				}
			}
		}
		return false;
	}

	/**
	 * Helper method to remove an image link from the editor.
	 * @param editor - The Editor instance.
	 * @param lineNumber - The line number where the match was found.
	 * @param line - The line content.
	 * @param fullMatch - The full matched text.
	 * @param copyToClipboard - Whether to copy the text to clipboard before removing.
	 */
	private async removeImageLinkFromEditor(
		editor: Editor,
		lineNumber: number,
		line: string,
		fullMatch: string,
		copyToClipboard: boolean,
		readingViewFile: TFile | null = null
	) {
		if (copyToClipboard) {
			await navigator.clipboard.writeText(fullMatch);
		}
		await this.removeImageLinks(
			editor,
			[{ lineNumber, line, fullMatch, index: line.indexOf(fullMatch) }],
			readingViewFile
		);
	}

	/**
	 * Takes the matched links out of the note, each with the spaces after it. A line left with nothing
	 * but white space goes too, except the note's last line, which is left empty. The links on a line go
	 * from its right end and the lines from the bottom, so the places found for the others still hold.
	 *
	 * readingViewFile: the note, when it is open in Reading view (see writeLineChanges).
	 */
	private async removeImageLinks(
		editor: Editor,
		matches: ImageMatch[],
		readingViewFile: TFile | null = null
	): Promise<void> {
		const byLine = new Map<number, ImageMatch[]>();
		for (const match of matches) {
			byLine.set(match.lineNumber, [...(byLine.get(match.lineNumber) ?? []), match]);
		}
		const lastLine = editor.lineCount() - 1;
		const changes: LineChange[] = [];
		for (const [lineNumber, lineMatches] of byLine) {
			const before = editor.getLine(lineNumber);
			let after = before;
			for (const { fullMatch, index } of [...lineMatches].sort((left, right) => right.index - left.index)) {
				if (!after.startsWith(fullMatch, index)) continue;
				let end = index + fullMatch.length;
				while (after[end] === " " || after[end] === "\t") end++;
				after = `${after.slice(0, index)}${after.slice(end)}`;
			}
			if (after === before) continue;
			const empty = after.trim() === "";
			changes.push({ lineNumber, before, after: empty ? (lineNumber < lastLine ? null : "") : after });
		}
		await this.writeLineChanges(editor, changes, readingViewFile);
	}

	/*-----------------------------------------------------------------*/
	/*                           CUT IMAGE                             */
	/*-----------------------------------------------------------------*/

	/**
	 * Adds the "Cut" menu item.
	 * @param menu - The Menu object to add the item to.
	 * @param event - The MouseEvent object.
	 */
	addCutImageMenuItem(menu: Menu, event: MouseEvent) {
		menu.addItem((item) => {
			item.setTitle("Cut")
				.setIcon("scissors")
				.onClick(async () => {
					await this.cutImageAndLinkFromNote(event);
				});
		});
	}

	/**
	 * Cuts the image and its link from the note, copying the link to clipboard.
	 * @param event - The MouseEvent object.
	 */
	async cutImageAndLinkFromNote(event: MouseEvent) {
		const img = event.target as HTMLImageElement;
		const src = img.getAttribute("src");
		if (!src) return;

		const activeView = this.app.workspace.getActiveViewOfType(MarkdownView);
		if (!activeView) {
			new Notice("No active Markdown view found");
			return;
		}

		try {
			const { editor } = activeView;
			const readingViewFile = activeView.getMode() === "preview" ? this.getFileFromView(activeView) : null;

			if (src.startsWith("data:image/")) {
				const found = await this.processBase64Image(
					editor,
					src,
					async (editor, lineNumber, line, fullMatch) => {
						await this.removeImageLinkFromEditor(
							editor,
							lineNumber,
							line,
							fullMatch,
							true,
							readingViewFile
						);
					}
				);
				if (!found) {
					new Notice("Failed to find Base64 image link");
				}
				return;
			}

			const matches = await this.findLinksToImage(editor, img);

			if (matches.length === 0) {
				new Notice("Failed to find image link in the current note.");
				return;
			}

			const handleConfirmation = async () => {
				// the first link: for links to one image, the one at the top of the note
				await navigator.clipboard.writeText(matches[0].fullMatch);
				await this.removeImageLinks(editor, matches, readingViewFile);
				new Notice(
					"Image link(s) cut from note and copied to clipboard"
				);
			};

		if (matches.length > 1) {
				// Show confirmation modal
				new ConfirmDialog(
					this.app,
					"Confirm Cut",
					`Found ${matches.length} matching image links inside current note. Do you want to cut all of them?`,
					"Cut",
					() => {
						handleConfirmation().catch((error: unknown) => {
							console.error("Failed to cut image links:", error);
							new Notice("Failed to cut. See console for details.");
						});
					}
				).open();
			} else {
				// Proceed directly if only one match
				await handleConfirmation();
			}
		} catch (error) {
			console.error("Error cutting image:", error);
			new Notice("Failed to cut image. Check console for details.");
		}
	}

	/*-----------------------------------------------------------------*/
	/*                          COPY IMAGE                             */
	/*-----------------------------------------------------------------*/

	/**
	 * Adds the "Copy image" menu item.
	 * @param menu - The Menu object to add the item to.
	 * @param event - The MouseEvent object.
	 */
	addCopyImageMenuItem(menu: Menu, event: MouseEvent) {
		menu.addItem((item: MenuItem) =>
			item
				.setTitle("Copy image")
				.setIcon("copy")
				.onClick(async () => {
					await this.copyImageToClipboard(event);
				})
		);
	}

	/**
	 * Copies the image to the clipboard, as a PNG: the clipboard takes no other image format.
	 * @param event - The MouseEvent object.
	 */
	async copyImageToClipboard(event: MouseEvent) {
		const png = await this.shownImageAsPng(event.target as HTMLImageElement, "Failed to load image for clipboard");
		if (!png) return;
		try {
			await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
			new Notice("Image copied to clipboard");
		} catch (error) {
			console.error("Failed to copy image:", error);
			new Notice("Failed to copy image to clipboard");
		}
	}

	/**
	 * The PNG to copy for an image in a note, read from its file or the web rather than loaded from its
	 * address (see shownImageToPng). Null, after a notice that says so, when there is none.
	 * @param img - The image.
	 * @param failure - The notice to give when there is no image to copy.
	 */
	private async shownImageAsPng(img: HTMLImageElement, failure: string): Promise<Blob | null> {
		try {
			return await shownImageToPng(this.app, img, (image) => this.folderAndFilenameManagement.getImagePath(image));
		} catch (error) {
			console.error(`${failure}:`, error);
			new Notice(failure);
			return null;
		}
	}

	/*-----------------------------------------------------------------*/
	/*                      COPY BASE64 IMAGE                          */
	/*-----------------------------------------------------------------*/

	/**
	 * Adds the "Copy as Base64 encoded image" menu item.
	 * @param menu - The Menu object to add the item to.
	 * @param event - The MouseEvent object.
	 */
	addCopyBase64ImageMenuItem(menu: Menu, event: MouseEvent) {
		menu.addItem((item: MenuItem) =>
			item
				.setTitle("Copy as Base64 encoded image")
				.setIcon("copy")
				.onClick(() => {
					void this.copyImageAsBase64(event);
				})
		);
	}

	/**
	 * Copies the image to the clipboard as an <img> whose src is a Base64 data URL of a PNG.
	 * @param event - The MouseEvent object.
	 */
	async copyImageAsBase64(event: MouseEvent) {
		const png = await this.shownImageAsPng(event.target as HTMLImageElement, "Failed to load image for base64 copy");
		if (!png) return;
		try {
			await navigator.clipboard.writeText(`<img src="${await pngToDataUrl(png)}"/>`);
			new Notice("Image copied to clipboard as Base64");
		} catch (error) {
			console.error("Failed to copy image as Base64:", error);
			new Notice("Failed to copy image as Base64");
		}
	}

	/*-----------------------------------------------------------------*/
	/*                            Convert/Compress                     */
	/*-----------------------------------------------------------------*/

	/**
	 * Adds the "Convert/Compress" menu item.
	 *
	 * @param menu - The Menu object to add the item to.
	 * @param img - The HTMLImageElement representing the image.
	 * @param event - The MouseEvent representing the context menu event.
	 */
	addProcessImageMenuItem(
		menu: Menu,
		img: HTMLImageElement,
		event: MouseEvent
	) {
		menu.addItem((item) => {
			item.setTitle("Convert/compress...")
				.setIcon("cog")
				.onClick(async () => {
					try {
						// Ensure there is an active markdown view
						const activeView =
							this.app.workspace.getActiveViewOfType(
								MarkdownView
							);
						if (!activeView) {
							new Notice("No active Markdown view");
							return;
						}

						const file = this.imageFileOrNotice(img);
						if (file) {
							new ProcessSingleImageModal(this.app, this.plugin, file).open();
						}
					} catch (error) {
						console.error("Error processing image:", error);
						new Notice("Error processing image");
					}
				});
		});
	}

	/*-----------------------------------------------------------------*/
	/*                            CROP                                 */
	/*-----------------------------------------------------------------*/

	/**
	 * Adds the "Crop/Rotate/Flip" menu item.
	 * @param menu - The Menu object to add the item to.
	 * @param img - The HTMLImageElement that was right-clicked.
	 */
	addCropRotateFlipMenuItem(menu: Menu, img: HTMLImageElement) {
		// Not for an image it cannot save in its own format, such as an SVG or a GIF, nor for an
		// AVIF image on mobile, which has no FFmpeg
		const format = cropSaveFormat(this.addressExtension(img));
		if (!format || (format === "avif" && Platform.isMobile)) {
			return;
		}
		menu.addItem((item) => {
			item.setTitle("Crop/rotate/flip")
				.setIcon("scissors")
				.onClick(async () => {
					// Get the active markdown view
					const activeView =
						this.app.workspace.getActiveViewOfType(MarkdownView);
					if (!activeView) {
						new Notice("No active Markdown view");
						return;
					}

					const file = this.imageFileOrNotice(img);
					if (!file) {
						return;
					}
					const fileFormat = cropSaveFormat(file.extension);
					if (!fileFormat) {
						new Notice(`Crop/rotate/flip cannot save .${file.extension} images`);
						return;
					}
					// Before any work in the dialog that Save could not keep
					if (fileFormat === "avif" && !this.ffmpegSettings().ffmpegExecutablePath) {
						new Notice("Crop/rotate/flip saves AVIF images with FFmpeg. Set where FFmpeg is first: in Convert/compress, with AVIF chosen, or in an AVIF conversion preset.");
						return;
					}
					new Crop(this.app, file, this.plugin.settings.metadataMode, {
						encodeAvif: (png) => this.encodeAvif(png),
					}).open();
				});
		});
	}

	/** The extension of the file an image's address names, lowercase, or "" if it names none. */
	private addressExtension(img: HTMLImageElement): string {
		const [address] = (img.currentSrc || img.src).split("?");
		const name = address.split("/").pop() ?? "";
		const dotIndex = name.lastIndexOf(".");
		return dotIndex > -1 ? name.substring(dotIndex + 1).toLowerCase() : "";
	}

	/** FFmpeg's path and AVIF settings, as the Convert/compress window starts from them. */
	private ffmpegSettings() {
		const { settings } = this.plugin;
		const fromWindow = settings.singleImageModalSettings ?? {};
		return {
			ffmpegExecutablePath: fromWindow.ffmpegExecutablePath || settings.ffmpegExecutablePath || "",
			ffmpegCrf: fromWindow.ffmpegCrf ?? settings.ffmpegCrf ?? 23,
			ffmpegPreset: fromWindow.ffmpegPreset || settings.ffmpegPreset || "medium",
			detectedEncoder: fromWindow.detectedEncoder ?? settings.detectedEncoder,
		};
	}

	/** Encodes a cropped image, given as a PNG, into AVIF with FFmpeg, as Convert/compress does. */
	private encodeAvif(png: Blob): Promise<ArrayBuffer> {
		return this.plugin.imageProcessor.processImage(
			new File([png], "crop.png", { type: "image/png" }),
			"AVIF", 1, 1, "None", 0, 0, 0, "Auto", true,
			{
				name: "Crop/rotate/flip",
				outputFormat: "AVIF",
				quality: 100,
				colorDepth: 1,
				resizeMode: "None",
				desiredWidth: 0,
				desiredHeight: 0,
				desiredLongestEdge: 0,
				enlargeOrReduce: "Auto",
				allowLargerFiles: true,
				skipConversionPatterns: "",
				...this.ffmpegSettings(),
			},
			this.plugin.settings
		);
	}

	/*-----------------------------------------------------------------*/
	/*                      Image Annotation                           */
	/*-----------------------------------------------------------------*/

	addAnnotateImageMenuItem(menu: Menu, img: HTMLImageElement) {
		menu.addItem((item) => {
			item.setTitle("Annotate image")
				.setIcon("pencil")
				.onClick(async () => {
					try {
						// Get the active markdown view
						const activeView =
							this.app.workspace.getActiveViewOfType(
								MarkdownView
							);
						if (!activeView) {
							new Notice("No active Markdown view");
							return;
						}

						const file = this.imageFileOrNotice(img);
						if (file) {
							new ImageAnnotationModal(this.app, this.plugin, file).open();
						}
					} catch (error) {
						console.error("Image location error:", error);
						new Notice("Error processing image path");
					}
				});
		});
	}

	/*-----------------------------------------------------------------*/
	/*                      SHOW IN NAVIGATION                         */
	/*-----------------------------------------------------------------*/

	/**
	 * Adds the "Show in navigation" menu item.
	 * @param menu - The Menu object to add the item to.
	 * @param img - The HTMLImageElement whose file needs to be shown.
	 */
	addShowInNavigationMenuItem(menu: Menu, img: HTMLImageElement) {
		menu.addItem((item) => {
			item.setTitle("Show in navigation")
				.setIcon("folder-open")
				.onClick(async () => {
					await this.showImageInNavigation(img);
				});
		});
	}

	/**
	 * Shows the image file in the navigation pane.
	 * @param img - The HTMLImageElement whose file needs to be shown.
	 */
	async showImageInNavigation(img: HTMLImageElement) {
		try {
			const imagePath =
				this.folderAndFilenameManagement.getImagePath(img);
			if (imagePath) {
				const file = this.app.vault.getAbstractFileByPath(imagePath);
				if (file instanceof TFile) {
					// First, try to get existing file explorer
					let [fileExplorerLeaf] =
						this.app.workspace.getLeavesOfType("file-explorer");

					// If file explorer isn't open, create it
					if (!fileExplorerLeaf) {
						const newLeaf = this.app.workspace.getLeftLeaf(false);
						if (newLeaf) {
							await newLeaf.setViewState({
								type: "file-explorer",
							});
							fileExplorerLeaf = newLeaf;
						}
					}

					// Proceed only if we have a valid leaf
					if (fileExplorerLeaf) {
						// Ensure the left sidebar is expanded
						if (this.app.workspace.leftSplit) {
							this.app.workspace.leftSplit.expand();
						}

						// Now reveal the file using internal file explorer API
						const fileExplorerView = fileExplorerLeaf.view as FileExplorerView;
						fileExplorerView.revealInFolder?.(file);
					}
				}
			}
		} catch (error) {
			new Notice("Failed to show in navigation");
			console.error(error);
		}
	}

	/*-----------------------------------------------------------------*/
	/*                  SHOW IN SYSTEM EXPLORER                        */
	/*-----------------------------------------------------------------*/
	/**
	 * Adds the "Show in system explorer" menu item.
	 * @param menu - The Menu object to add the item to.
	 * @param img - The HTMLImageElement whose file needs to be shown in the system explorer.
	 */
	addShowInSystemExplorerMenuItem(menu: Menu, img: HTMLImageElement) {
		menu.addItem((item) => {
			item.setTitle("Show in system explorer")
				.setIcon("arrow-up-right")
				.onClick(async () => {
					await this.showImageInSystemExplorer(img);
				});
		});
	}

	/**
	 * Shows the image file in the system explorer.
	 * @param img - The HTMLImageElement whose file needs to be shown in the system explorer.
	 */
	async showImageInSystemExplorer(img: HTMLImageElement) {
		try {
			const imagePath =
				this.folderAndFilenameManagement.getImagePath(img);
			if (imagePath) {
				// Use the Obsidian API to reveal the file in the system explorer
				await this.app.showInFolder(imagePath);
			}
		} catch (error) {
			new Notice("Failed to show in system explorer");
			console.error(error);
		}
	}

	/*-----------------------------------------------------------------*/
	/*                  DELETE IMAGE AND LINK                          */
	/*-----------------------------------------------------------------*/

	/**
	 * Adds the "Delete Image and Link" menu item.
	 * @param menu - The Menu object to add the item to.
	 * @param event - The MouseEvent object.
	 */
	addDeleteImageAndLinkMenuItem(menu: Menu, event: MouseEvent) {
		menu.addItem((item) => {
			item.setTitle("Delete image and link")
				.setIcon("trash")
				.onClick(async () => {
					await this.deleteImageAndLinkFromNote(event);
				});
		});
	}

	/**
	 * Deletes both the image file and its link from the note.
	 * @param event - The MouseEvent object.
	 */
	async deleteImageAndLinkFromNote(event: MouseEvent) {
		const img = event.target as HTMLImageElement;
		const src = img.getAttribute("src");
		if (!src) return;

		const activeView = this.app.workspace.getActiveViewOfType(MarkdownView);
		if (!activeView) {
			new Notice("No active Markdown view found");
			return;
		}

		try {
			const { editor } = activeView;
			const readingViewFile = activeView.getMode() === "preview" ? this.getFileFromView(activeView) : null;

			if (src.startsWith("data:image/")) {
				const found = await this.processBase64Image(
					editor,
					src,
					async (editor, lineNumber, line, fullMatch) => {
						await this.removeImageLinkFromEditor(
							editor,
							lineNumber,
							line,
							fullMatch,
							false,
							readingViewFile
						);
					}
				);
			if (!found) {
				new Notice("Failed to find Base64 image link");
			}
				return;
			}

			const imagePath = this.getImagePathSafe(img);
			const matches = await this.findLinksToImage(editor, img);

			if (matches.length === 0) {
				new Notice("Failed to find image link in the current note.");
				return;
			}

			// findImageMatches lists each link once, by its place: two links on one line are two matches
			const handleConfirmation = async () => {
				await this.removeImageLinks(editor, matches, readingViewFile);

				new Notice("Image link(s) removed from note");

				// Delete the actual image file if it exists in the vault
				if (imagePath) {
					const imageFile =
						this.app.vault.getAbstractFileByPath(imagePath);
					if (imageFile instanceof TFile) {
						// Use FileManager.trashFile instead of direct deletion so that Obsidian's
						// file deletion settings are honored (e.g., "Move to system trash" vs
						// "Permanently delete").
						await this.app.fileManager.trashFile(imageFile);
						new Notice("Image file moved to trash");
					}
				}
			};

			// Show info in confirmation MODAL if more than 1 UNIQUE image were found
			if (matches.length > 1) {
				// Build the details as a DocumentFragment
				const detailsFragment = createFragment((fragment) => {
					const messageContainer = fragment.createDiv();
					messageContainer.createEl("p", {
						text: `Found ${matches.length} unique matching image links inside current note. Do you want to delete all of them?`,
					});

					matches.forEach((match, index) => {
						const lineNumber = match.lineNumber + 1;
						const lineContent = match.line.trim();
						messageContainer
							.createDiv({ cls: "image-converter-confirm-detail" })
							.createSpan({ text: `  ${index + 1}. Line ${lineNumber}: ${lineContent}` });
					});
				});

				new ConfirmDialog(
					this.app,
					"Confirm Delete",
					detailsFragment,
					"Delete",
					() => {
						handleConfirmation().catch((error: unknown) => {
							console.error("Failed to delete image:", error);
							new Notice("Failed to delete. See console for details.");
						});
					}
				).open();
			} else {
				// One link: no need to ask
				await handleConfirmation();
			}
		} catch (error) {
			console.error("Error deleting image:", error);
			new Notice("Failed to delete image. Check console for details.");
		}
	}

	onunload() {
		super.onunload(); // Important! Calls Component's cleanup
		this.closeCurrentMenu();
		this.contextMenuRegistered = false;
	}
}
