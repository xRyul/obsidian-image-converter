import {
	Menu,
	Modal,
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
} from "obsidian";
// Required for path manipulation; Obsidian runs on Electron with Node.js support
import * as path from "path";
import ImageConverterPlugin from "./main";
import { FolderAndFilenameManagement } from "./FolderAndFilenameManagement";
import { ConfirmDialog } from "./ImageConverterSettings";
import { VariableProcessor, VariableContext } from "./VariableProcessor";
import { ImageAnnotationModal } from "./ImageAnnotation";
import { Crop } from "./Crop";
import { ProcessSingleImageModal } from "./ProcessSingleImageModal";
import { getVaultConfigBoolean } from "./utils/vaultConfig";

interface EditorImageClick {
	img: HTMLImageElement;
	view: MarkdownView;
	file: TFile;
	recordedAt: number;
}

interface ImageMatch {
	lineNumber: number;
	line: string;
	fullMatch: string;
}


/** Internal MarkdownView type with file property (not in public API) */
type MarkdownViewWithFile = MarkdownView & { file?: TFile | null };

/** Internal MenuItem type with dom property for custom menu content (not in public API) */
type MenuItemWithDom = MenuItem & { dom?: HTMLElement };

/** Internal file explorer view type with revealInFolder method (not in public API) */
type FileExplorerView = { revealInFolder?: (file: TFile) => void };

export class ContextMenu extends Component {
	private pendingEditorImage: EditorImageClick | null = null;
	private contextMenuRegistered = false;
	private currentMenu: Menu | null = null;
	private registeredContextMenuDocuments = new WeakSet<Document>();

	private readonly stopPropagationHandler = (e: Event) => e.stopPropagation();

	/**
	 * Safely gets the image path from an HTMLImageElement.
	 * Encapsulates the optional chaining pattern for FolderAndFilenameManagement.getImagePath.
	 */
	private getImagePathSafe(img: HTMLImageElement): string | null {
		return this.folderAndFilenameManagement?.getImagePath?.(img) ?? null;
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
		if (activeElement instanceof HTMLElement && activeElement.closest(".image-embed")) {
			activeElement.blur();
		}

		const imageEmbed = img.closest(".image-embed");
		if (imageEmbed instanceof HTMLElement) {
			imageEmbed.blur();
		}
	}

	/**
	 * Gets the native menus config from the vault.
	 */
	private isNativeMenusEnabled(): boolean {
		return getVaultConfigBoolean(this.app, "nativeMenus");
	}

	/**
	 * Converts a canvas element to a Blob.
	 * @param canvas - The canvas element to convert.
	 * @param type - Optional MIME type for the blob (defaults to image/png).
	 * @returns A promise that resolves to a Blob.
	 */
	private canvasToBlob(canvas: HTMLCanvasElement, type?: string): Promise<Blob> {
		return new Promise((resolve, reject) => {
			canvas.toBlob(
				(result) => {
					if (result) resolve(result);
					else reject(new Error("Failed to create blob from canvas"));
				},
				type
			);
		});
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
		this.registerDomEvent(ownerDocument, "keydown", () => {
			this.pendingEditorImage = null;
		}, true);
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
		// Both workspace events can expose a menu for the same click. Consume the
		// recorded image after the first match so the actions are added only once.
		this.registerEvent(this.app.workspace.on("editor-menu", (menu, editor, info) => {
			const click = this.pendingEditorImage;
			if (!click || click.view.editor !== editor || info.file !== click.file ||
				click.view.file !== click.file || !click.img.isConnected ||
				performance.now() - click.recordedAt > 1000) return;

			this.pendingEditorImage = null;
			this.appendImageActions(menu, click, "editor");
		}));
		this.registerEvent(this.app.workspace.on("file-menu", (menu, file, source, leaf) => {
			const click = this.pendingEditorImage;
			if (source !== "link-context-menu" || !(file instanceof TFile) || !click ||
				(leaf && leaf.view !== click.view) || this.getImagePathSafe(click.img) !== file.path ||
				click.view.file !== click.file || !click.img.isConnected ||
				performance.now() - click.recordedAt > 1000) return;

			this.pendingEditorImage = null;
			this.appendImageActions(menu, click, "image-file");
		}));
		this.contextMenuRegistered = true;
	}

	/**
	 * Handles the context menu event.
	 * This function is called when the context menu is triggered on an image.
	 * @param event - The MouseEvent object.
	 */
	private resolveImageFromTarget(target: HTMLElement): HTMLImageElement | null {
		if (target.instanceOf(HTMLImageElement)) {
			return target;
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
		if (!this.plugin.settings.enableContextMenu || !this.plugin.settings.disableObsidianImageSelectionOnClick) {
			return null;
		}

		if (event.button !== 2) {
			return null;
		}

		const { target } = event;
		if (!(target instanceof HTMLElement)) {
			return null;
		}

		const img = this.resolveImageFromTarget(target);
		if (!(img instanceof HTMLImageElement)) {
			return null;
		}

		if (!img.closest(".markdown-source-view")) {
			return null;
		}

		if (this.plugin.supportedImageFormats.isExcalidrawImage(img)) {
			return null;
		}

		if (!Platform.isMobile && target.closest(".cm-content")) {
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
		this.pendingEditorImage = null;
		if (event.pointerType && event.pointerType !== "mouse") {
			return;
		}

		this.suppressNativeImageFocusOnRightMouseDown(event);
	};

	handleContextMenuMouseDownCapture = (event: MouseEvent) => {
		this.suppressNativeImageFocusOnRightMouseDown(event);
	};

	handleContextMenuEvent = (event: MouseEvent) => {
		this.pendingEditorImage = null;
		const { target } = event;
		if (!this.plugin.settings.enableContextMenu || event.defaultPrevented || !(target instanceof HTMLElement)) return;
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

		const source = img.closest(".markdown-source-view");
		const editorContent = target.closest(".cm-content");
		if (!Platform.isMobile && source && editorContent && source.contains(editorContent)) {
			const leaf = this.app.workspace.getLeavesOfType("markdown").find(({ view }) =>
				view instanceof MarkdownView && view.containerEl.contains(target)
			);
			const view = leaf?.view;
			if (view instanceof MarkdownView && view.file) {
				// Obsidian's rendered attachment menu can emit file-menu without editor-menu.
				// Let Obsidian open it so its actions and other plugins' actions remain available.
				this.closeCurrentMenu();
				this.pendingEditorImage = { img, view, file: view.file, recordedAt: performance.now() };
			}
			return;
		}

		event.preventDefault(); // prevents the default context menu from appearing (if any)
		event.stopPropagation(); // prevents the event from bubbling up to parent elements (like the callout)
		this.clearNativeImageFocus(img);

		this.closeCurrentMenu();

		const menu = new Menu();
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
	 * @param event - The context-menu event for the standalone menu.
	 * @returns True if the menu was created successfully.
	 */
	createContextMenuItems(menu: Menu, img: HTMLImageElement, activeFile: TFile, event?: MouseEvent) {
		this.addRenameAndMoveInputs(menu, img, activeFile);

		menu.addSeparator();

		if (!Platform.isMobile) {
			this.addOpenInNewWindowMenuItem(menu, img);
			this.addOpenWithDefaultAppMenuItem(menu, img);
			menu.addSeparator();
			if (event) this.addCutImageMenuItem(menu, event);
		}

		this.addCopyImageMenuItem(menu, img);
		this.addCopyBase64ImageMenuItem(menu, img);

		menu.addSeparator();

		this.addAlignmentMenuItems(menu, img, activeFile);

		this.addProcessImageMenuItem(menu, img, activeFile);

		this.addCropRotateFlipMenuItem(menu, img);

		this.addAnnotateImageMenuItem(menu, img);

		menu.addSeparator();

		if (!Platform.isMobile) {
			this.addShowInNavigationMenuItem(menu, img);
			this.addShowInSystemExplorerMenuItem(menu, img);
		}

		menu.addSeparator();
		if (event) this.addDeleteImageAndLinkMenuItem(menu, event);

		return true;
	}

	/**
	 * Adds image actions to the existing Obsidian menu for the clicked embed.
	 * The attachment menu already includes file actions and the existing Process image entry.
	 */
	private appendImageActions(menu: Menu, { img, view, file }: EditorImageClick, source: "editor" | "image-file"): void {
		this.addRenameAndMoveInputs(menu, img, file, view, source === "image-file" ? "layout" : "details");
		if (source === "editor") this.addProcessImageMenuItem(menu, img, file);
		this.addCropRotateFlipMenuItem(menu, img);
		this.addAnnotateImageMenuItem(menu, img);
		this.addAlignmentMenuItems(menu, img, file);
		this.addCopyBase64ImageMenuItem(menu, img);
	}

	private addAlignmentMenuItems(menu: Menu, img: HTMLImageElement, file: TFile): void {
		if (
			this.plugin.settings.isImageAlignmentEnabled &&
			this.plugin.ImageAlignmentManager
		) {
			this.plugin.ImageAlignmentManager.addAlignmentOptionsToContextMenu(
				menu,
				img,
				file
			);
		}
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
			const hasUnescapedPipes = /(?<!\\)\|/.test(inner);

			let parts: string[];
			if (hasEscapedPipes && !hasUnescapedPipes) {
				// Obsidian-escaped format: ![[path\|caption\|dimensions]]
				parts = inner.split(/\\\|/);
			} else {
				// Standard format: ![[path|caption|dimensions]]
				// Split on unescaped pipes, keeping escaped pipes intact
				parts = inner.split(/(?<!\\)\|/);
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

		// Handle markdown-style links in tables: ![caption\|dimensions](path)
		// For markdown links in tables, the pipe between caption and dimensions IS escaped.
		if (inTable) {
			const mdTableMatch = fullMatch.match(/!\[([^\]]*)\]\(([^)]+)\)/);
			if (mdTableMatch) {
				const alt = mdTableMatch[1] ?? "";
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

		// Handle markdown-style links (non-table)
		const markdownMatch = fullMatch.match(
			/!\[([^|\]]*?)(?:\\?\|(\d+x\d+))?\]\(([^)]+)\)/
		);
		if (markdownMatch) {
			const caption = markdownMatch[1] || "";
			// If the delimiter pipe was escaped (\\|), markdownMatch[1] may end with a stray '\\'.
			return this.unescapePipes(caption.replace(/\\$/, "").trim());
		}

		return "";
	}

	private async loadCurrentCaption(
		img: HTMLImageElement,
		activeFile: TFile,
		view = this.app.workspace.getActiveViewOfType(MarkdownView)
	): Promise<string> {
		try {
			const imagePath = this.getImagePathSafe(img);
			if (!imagePath) return "";

			if (!view) return "";

			const { editor } = view;
			const isExternal = !imagePath;
			const matches = await this.findImageMatches(
				editor,
				imagePath,
				isExternal,
				activeFile
			);

			if (matches && matches.length > 0) {
				const [firstMatch] = matches;
				const inTable = this.isTableRow(firstMatch.line);
				return this.getCaptionFromFullMatch(firstMatch.fullMatch, inTable);
			}
			return "";
		} catch (error) {
			console.error("Error loading caption:", error);
			return "";
		}
	}

	private async loadCurrentDimensions(
		img: HTMLImageElement,
		activeFile: TFile,
		view = this.app.workspace.getActiveViewOfType(MarkdownView)
	): Promise<{ width: string; height: string }> {
		try {
			const imagePath = this.getImagePathSafe(img);
			if (!imagePath) return { width: "", height: "" };

			if (!view) return { width: "", height: "" };

			const { editor } = view;
			const isExternal = !imagePath;
			const matches = await this.findImageMatches(
				editor,
				imagePath,
				isExternal,
				activeFile
			);

			if (matches && matches.length > 0) {
				const [firstMatch] = matches;

				const inTable = this.isTableRow(firstMatch.line);

				// Handle wiki-style links
				if (firstMatch.fullMatch.startsWith("![[") && firstMatch.fullMatch.endsWith("]]")) {
					const inner = firstMatch.fullMatch.slice(3, -2);

					// Check if this wikilink uses escaped delimiters (Obsidian may auto-escape in tables)
					// If it contains \| but no unescaped |, parse with escaped delimiters
					const hasEscapedPipes = inner.includes("\\|");
					const hasUnescapedPipes = /(?<!\\)\|/.test(inner);

					const isDimensions = (part: string) =>
						/^\s*\d+(?:x\d+)?\s*$/.test(part);

					let parts: string[];
					if (hasEscapedPipes && !hasUnescapedPipes) {
						// Obsidian-escaped format: ![[path\|caption\|dimensions]]
						parts = inner.split(/\\\|/);
					} else {
						// Standard format: ![[path|caption|dimensions]]
						// Split on unescaped pipes, keeping escaped pipes intact
						parts = inner.split(/(?<!\\)\|/);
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

				// Handle markdown-style links in tables: ![caption\|dimensions](path)
				// For markdown links in tables, the pipe between caption and dimensions IS escaped.
				if (inTable) {
					const mdTableMatch = firstMatch.fullMatch.match(/!\[([^\]]*)\]\(([^)]+)\)/);
					if (mdTableMatch) {
						const alt = mdTableMatch[1] ?? "";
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
				const markdownMatch = firstMatch.fullMatch.match(
					/!\[([^|\]]*?)(?:\\?\|(\d+(?:x\d+)?))?\]\(([^)]+)\)/
				);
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

	private updateImageLinkWithDimensions(
		match: ImageMatch,
		newCaption: string | null,
		width: string,
		height: string
	): string {
		// Format dimensions based on what's provided
		const dimensionsPart = width
			? height
				? `${width}x${height}`
				: width
			: "";

		const { line } = match;

		// Check if line is inside a table row
		const inTable = this.isTableRow(line);

		// Pipe character: escaped in tables to prevent table column split
		const wikiPipe = inTable ? "\\|" : "|";

		// Handle Wiki-style links
		if (match.fullMatch.startsWith("![[")) {
			return line.replace(
				/!\[\[([^\]]+?)(?:\\?\|([^|\]]+?))?\s*(?:\\?\|([^|\]]+?))?\]\]/g,
				(fullMatch, path) => {
					if (fullMatch !== match.fullMatch) return fullMatch;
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

		// Handle Markdown-style links
		// For markdown, the pipe between caption and dimension in alt text needs escaping in tables
		const mdPipe = inTable ? "\\|" : "|";
		return line.replace(
			/!\[([^|\]]*?)(?:\\?\|(\d+(?:x\d+)?))?\]\(([^)]+)\)/g,
			(fullMatch, caption, dimensions, path) => {
				if (fullMatch !== match.fullMatch) return fullMatch;
				const effectiveCaption = newCaption === null
					? this.getCaptionFromFullMatch(fullMatch, inTable)
					: newCaption;
				const escapedCaption = inTable
					? this.escapePipesForTable(effectiveCaption)
					: effectiveCaption;

				if (escapedCaption && dimensionsPart) {
					return `![${escapedCaption}${mdPipe}${dimensionsPart}](${path})`;
				}
				if (escapedCaption) {
					return `![${escapedCaption}](${path})`;
				}
				if (dimensionsPart) {
					return `![${mdPipe}${dimensionsPart}](${path})`;
				}
				return `![](${path})`;
			}
		);
	}

	private async handleDimensionsAndCaptionUpdate(
		newCaption: string | null,
		width: string,
		height: string,
		imagePath: string,
		activeFile: TFile,
		view: MarkdownView
	) {
		if (view.file !== activeFile) return;

		const { editor } = view;
		const matches = await this.findImageMatches(editor, imagePath, false, activeFile);

		if (matches.length === 0) {
			new Notice("Failed to find image link in the current note.");
			return;
		}

		const handleConfirmation = () => {
			if (view.file !== activeFile || matches.some((match) => editor.getLine(match.lineNumber) !== match.line)) {
				new Notice("The note changed. Reopen image details and try again.");
				return;
			}
			// Apply all matches on a line together so updating one embed cannot undo another.
			const updatedLines = new Map<number, string>();
			for (const match of matches) {
				const line = updatedLines.get(match.lineNumber) ?? match.line;
				updatedLines.set(match.lineNumber, this.updateImageLinkWithDimensions(
					{ ...match, line }, newCaption, width, height
				));
			}
			for (const [lineNumber, line] of updatedLines) {
				editor.setLine(lineNumber, line);
			}
			new Notice(
				newCaption === null
					? "Image dimensions updated successfully."
					: "Image caption and dimensions updated successfully."
			);
			this.plugin.captionManager?.refresh();
		};

		if (matches.length > 1) {
			new ConfirmDialog(
				this.app,
				"Confirm Updates",
				`Found ${matches.length} matching image links. Update all?`,
				"Update",
				handleConfirmation
			).open();
		} else {
			handleConfirmation();
		}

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
		activeFile: TFile,
		view = this.app.workspace.getActiveViewOfType(MarkdownView),
		dialog?: "details" | "layout"
	) {
		if (Platform.isMobile) return;

		if (dialog || this.isNativeMenusEnabled()) {
			if (!view || !this.getImagePathSafe(img)) return;
			const layoutOnly = dialog === "layout";
			const title = layoutOnly
				? this.plugin.settings.enableImageCaptions ? "Resize and caption…" : "Resize in note…"
				: "Edit image details…";
			menu.addItem((item) => {
				item.setTitle(title).setIcon("aspect-ratio").onClick(() => {
					const modal = new Modal(this.app);
					modal.titleEl.setText(title.slice(0, -1));
					modal.contentEl.appendChild(this.createImageDetailsForm(
						modal.contentEl.ownerDocument, img, activeFile, view, () => modal.close(), layoutOnly ? "layout" : "details"
					));
					modal.open();
				});
			});
			return;
		}

		menu.addItem((item) => {
			const { dom } = item as MenuItemWithDom;
			if (!dom) return;

			dom.replaceChildren(this.createImageDetailsForm(
				dom.ownerDocument, img, activeFile, view, () => this.hideMenu(menu), "inline", menu
			));
		});
	}

	private createImageDetailsForm(
		ownerDocument: Document,
		img: HTMLImageElement,
		activeFile: TFile,
		view: MarkdownView | null,
		close: () => void,
		mode: "inline" | "details" | "layout",
		menu?: Menu
	): HTMLElement {
		const inline = mode === "inline";
		const imagePath = this.getImagePathSafe(img);
		const isImageResolvable = imagePath !== null;
		const parsedPath = imagePath ? path.parse(imagePath) : null;
		const fileNameWithoutExt = parsedPath?.name ?? "";
		const directoryPath = parsedPath ? parsedPath.dir || "/" : "";
		const file = imagePath ? this.app.vault.getAbstractFileByPath(imagePath) : null;
		const imageFile = file instanceof TFile ? file : null;

		// Create main container
		const inputContainer = ownerDocument.createElement("div");
		inputContainer.className = inline
			? "image-converter-contextmenu-info-container"
			: "image-converter-image-details-form";

		// Create name input group
		const nameGroup = ownerDocument.createElement("div");
		nameGroup.className = "image-converter-contextmenu-input-group";

		const nameIcon = ownerDocument.createElement("div");
		nameIcon.className =
			"image-converter-contextmenu-icon-container";
		setIcon(nameIcon, "file-text");
		nameGroup.appendChild(nameIcon);

		const nameLabel = ownerDocument.createElement("label");
		nameLabel.textContent = "Name:";
		nameLabel.setAttribute("for", "image-converter-name-input");
		nameGroup.appendChild(nameLabel);

		const nameInput = ownerDocument.createElement("input");
		nameInput.type = "text";
		nameInput.value = fileNameWithoutExt;
		nameInput.placeholder = "Enter a new image name";
		nameInput.className = "image-converter-contextmenu-name-input";
		nameInput.id = "image-converter-name-input";
		if (!isImageResolvable) {
			nameInput.classList.add(
				"image-converter-contextmenu-disabled"
			);
		}
		nameGroup.appendChild(nameInput);

		// Create path input group
		const pathGroup = ownerDocument.createElement("div");
		pathGroup.className = "image-converter-contextmenu-input-group";

		const pathIcon = ownerDocument.createElement("div");
		pathIcon.className =
			"image-converter-contextmenu-icon-container";
		setIcon(pathIcon, "folder");
		pathGroup.appendChild(pathIcon);

		const pathLabel = ownerDocument.createElement("label");
		pathLabel.textContent = "Folder:";
		pathLabel.setAttribute("for", "image-converter-path-input");
		pathGroup.appendChild(pathLabel);

		const pathInput = ownerDocument.createElement("input");
		pathInput.type = "text";
		pathInput.value = directoryPath;
		pathInput.placeholder = "Enter a new path for the image";
		pathInput.className = "image-converter-contextmenu-path-input";
		pathInput.id = "image-converter-path-input";
		if (!isImageResolvable) {
			pathInput.classList.add(
				"image-converter-contextmenu-disabled"
			);
		}
		pathGroup.appendChild(pathInput);

		const shouldShowCaptionInput =
			this.plugin.settings.enableImageCaptions === true;
		let captionGroup: HTMLDivElement | null = null;
		let captionInput: HTMLInputElement | null = null;

		if (shouldShowCaptionInput) {
			captionGroup = ownerDocument.createElement("div");
			captionGroup.className =
				"image-converter-contextmenu-input-group";

			const captionIcon = ownerDocument.createElement("div");
			captionIcon.className =
				"image-converter-contextmenu-icon-container";
			setIcon(captionIcon, "subtitles");
			captionGroup.appendChild(captionIcon);

			const captionLabel = ownerDocument.createElement("label");
			captionLabel.textContent = "Caption:";
			captionLabel.setAttribute(
				"for",
				"image-converter-caption-input"
			);
			captionGroup.appendChild(captionLabel);

			captionInput = ownerDocument.createElement("input");
			captionInput.type = "text";
			captionInput.placeholder = "Loading caption...";
			captionInput.className =
				"image-converter-contextmenu-caption-input";
			captionInput.id = "image-converter-caption-input";
			captionGroup.appendChild(captionInput);
		}

		// Create dimensions input group
		const dimensionsGroup = ownerDocument.createElement("div");
		dimensionsGroup.className =
			"image-converter-contextmenu-input-group";

		const dimensionsIcon = ownerDocument.createElement("div");
		dimensionsIcon.className =
			"image-converter-contextmenu-icon-container";
		setIcon(dimensionsIcon, "aspect-ratio");
		dimensionsGroup.appendChild(dimensionsIcon);

		const dimensionsLabel = ownerDocument.createElement("label");
		dimensionsLabel.textContent = "Size:";
		dimensionsLabel.setAttribute(
			"for",
			"image-converter-width-input"
		);
		dimensionsGroup.appendChild(dimensionsLabel);

		// Create width input
		const widthInput = ownerDocument.createElement("input");
		widthInput.type = "number";
		widthInput.min = "1";
		widthInput.placeholder = "W";
		widthInput.className =
			"image-converter-contextmenu-dimension-input";
		widthInput.id = "image-converter-width-input";

		// Create height input
		const heightInput = ownerDocument.createElement("input");
		heightInput.type = "number";
		heightInput.min = "1";
		heightInput.placeholder = "H";
		heightInput.className =
			"image-converter-contextmenu-dimension-input";
		heightInput.id = "image-converter-height-input";

		// Create dimension inputs container
		const dimensionInputsContainer = ownerDocument.createElement("div");
		dimensionInputsContainer.className =
			"image-converter-contextmenu-dimension-inputs";
		dimensionInputsContainer.appendChild(widthInput);
		dimensionInputsContainer.appendChild(
			ownerDocument.createTextNode("×")
		); // multiplication symbol
		dimensionInputsContainer.appendChild(heightInput);

		dimensionsGroup.appendChild(dimensionInputsContainer);

		// Load current dimensions
		this.loadCurrentDimensions(img, activeFile, view)
			.then(({ width, height }) => {
				if (!widthInput.value) widthInput.value = width;
				if (!heightInput.value) heightInput.value = height;
			})
			.catch((error: unknown) => {
				console.error("Failed to load dimensions:", error);
			});

		// Add all groups to container
		if (mode !== "layout") {
			inputContainer.appendChild(nameGroup);
			inputContainer.appendChild(pathGroup);
		}
		if (captionGroup) {
			inputContainer.appendChild(captionGroup);
		}
		inputContainer.appendChild(dimensionsGroup);

		// Add single confirm button
		const confirmButton = ownerDocument.createElement("button");
		confirmButton.type = "button";
		confirmButton.setAttribute("aria-label", "Apply image details");
		if (inline) {
			confirmButton.className = "image-converter-contextmenu-button image-converter-contextmenu-confirm";
			setIcon(confirmButton, "check");
		} else {
			confirmButton.className = "mod-cta image-converter-image-details-apply";
			confirmButton.textContent = "Apply";
		}
		inputContainer.appendChild(confirmButton);

		// Register menu-local listeners on the transient Menu component, not on the long-lived ContextMenu.
		if (menu) {
			for (const control of [nameInput, pathInput, captionInput, widthInput, heightInput, confirmButton]) {
				if (!control) continue;
				menu.registerDomEvent(control, "mousedown", this.stopPropagationHandler);
				menu.registerDomEvent(control, "click", this.stopPropagationHandler);
				menu.registerDomEvent(control, "keydown", this.stopPropagationHandler);
			}
		}

		if (captionInput) {
			// Load the current caption asynchronously
			this.loadCurrentCaption(img, activeFile, view)
				.then((currentCaption) => {
					if (!captionInput.value) captionInput.value = currentCaption;
					captionInput.placeholder = "Enter a custom caption";
				})
				.catch((error: unknown) => {
					console.error("Failed to load caption:", error);
					captionInput.placeholder = "Enter a custom caption";
				});
		}

		confirmButton.disabled = !imageFile || !view;
		const applyDetails = () => {
			if (!imageFile || !view || confirmButton.disabled) return;

			// Validate dimensions before renaming or moving anything in the vault.
			const width = widthInput.value.trim();
			const height = heightInput.value.trim();
			const validDimension = (value: string) => !value || /^\d+$/.test(value) && Number(value) > 0;
			if (widthInput.validity.badInput || heightInput.validity.badInput ||
				!validDimension(width) || !validDimension(height)) {
				new Notice("Dimensions must be positive whole numbers.");
				return;
			}

			// Capture the submitted values before the asynchronous file operation.
			const caption = captionInput ? captionInput.value.trim() : null;
			confirmButton.disabled = true;
			void (async () => {
				try {
					if (mode !== "layout") {
						// Update the file path first so caption and size edits find the renamed link.
						const saved = await this.handleRenameAndMove(
							nameInput, pathInput, img, imageFile, activeFile, view
						);
						if (!saved) return;
					}

					await this.handleDimensionsAndCaptionUpdate(
						caption, width, height, imageFile.path, activeFile, view
					);
					close();
				} catch (error) {
					console.error("Failed to update image details:", error);
					new Notice("Failed to update image details.");
				} finally {
					confirmButton.disabled = false;
				}
			})();
		};

		if (menu) {
			menu.registerDomEvent(confirmButton, "click", applyDetails);
		} else {
			confirmButton.addEventListener("click", applyDetails);
		}
		return inputContainer;
	}

	/**
	 * Renames or moves the image using the note's filename and folder variables.
	 * @param nameInput - The input containing the new image name, without its extension.
	 * @param pathInput - The input containing the destination folder in the vault.
	 * @param img - The rendered image to refresh after the file moves.
	 * @param file - The image file selected when the form opened.
	 * @param activeFile - The note containing the selected image.
	 * @param view - The view used to verify that the same note is still open.
	 * @returns Whether the requested file update completed.
	 * @see FolderAndFilenameManagement.sanitizeFilename for invalid characters and edge whitespace and dots.
	 */
	private readonly handleRenameAndMove = async (
		nameInput: HTMLInputElement,
		pathInput: HTMLInputElement,
		img: HTMLImageElement,
		file: TFile,
		activeFile: TFile,
		view: MarkdownView
	): Promise<boolean> => {
		const { path: obsidianVaultPathForRename, basename: fileNameWithoutExt, extension } = file;
		const fileExtension = extension ? `.${extension}` : "";
		let newName = nameInput.value;
		let newDirectoryPath = pathInput.value;

		// --- Process variables in the input fields ---
		const variableContext: VariableContext = { file, activeFile };
		newName = await this.variableProcessor.processTemplate(
			newName,
			variableContext
		);
		newDirectoryPath = await this.variableProcessor.processTemplate(
			newDirectoryPath,
			variableContext
		);

		if (!newName.trim()) {
			new Notice("Please enter a new file name.");
			return false;
		}

		newName = this.folderAndFilenameManagement.sanitizeFilename(newName);

		if (!newName.trim() || /^[.]+$/.test(newName.trim())) {
			new Notice("Please enter a valid file name");
			return false;
		}
		if (!newDirectoryPath.trim()) {
			new Notice("Please enter a new path.");
			return false;
		}

		// Template expansion is asynchronous. Check that the dialog still refers to
		// the same note and attachment before modifying the vault.
		if (view.file !== activeFile || file.path !== obsidianVaultPathForRename ||
			this.app.vault.getAbstractFileByPath(obsidianVaultPathForRename) !== file) {
			new Notice("The note or image changed. Reopen image details and try again.");
			return false;
		}

		const destination = normalizePath(path.join(newDirectoryPath, `${newName}${fileExtension}`));
		if (destination === obsidianVaultPathForRename) return true;

		try {
			await this.folderAndFilenameManagement.ensureFolderExists(newDirectoryPath);
			// Case-only changes need the existing safe rename path for case-insensitive filesystems.
			if (obsidianVaultPathForRename.toLowerCase() === destination.toLowerCase()) {
				const renamed = await this.folderAndFilenameManagement.safeRenameFile(file, destination);
				if (!renamed) {
					new Notice("Image path update failed (case-sensitive change).");
					return false;
				}
			} else {
				await this.app.fileManager.renameFile(file, destination);
			}
			img.src = this.app.vault.getResourcePath(file);
			new Notice(newName === fileNameWithoutExt ? "Image path updated successfully" : "Image name updated successfully");
			return true;
		} catch (error) {
			console.error("Failed to update image path:", error);
			new Notice("Failed to update image path");
			return false;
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
		// Use negative lookbehind to only escape pipes not already escaped
		return text.replace(/(?<!\\)\|/g, "\\|");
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
	 * Normalizes an image path for consistent comparison.
	 * Converts backslashes to forward slashes, replaces '%20' with spaces,
	 * removes query parameters, converts to lowercase, and trims whitespace.
	 *
	 * @param path - The image path to normalize.
	 * @returns The normalized image path, always starting with a '/'.
	 */
	private normalizeImagePath(path: string): string {
		if (!path) return "";

		// Decode URL encoded characters first
		let normalizedPath = decodeURIComponent(path);

		// Remove any URL parameters
		const [pathWithoutQuery] = normalizedPath.split("?");
		normalizedPath = pathWithoutQuery;

		// Convert backslashes to forward slashes
		normalizedPath = normalizedPath.replace(/\\/g, "/");

		// Handle spaces in paths
		normalizedPath = normalizedPath.replace(/%20/g, " ");

		// Ensure consistent leading slash
		if (!normalizedPath.startsWith("/")) {
			normalizedPath = `/${normalizedPath}`;
		}

		// Normalize any '../' or './' sequences
		normalizedPath = normalizePath(normalizedPath);

		return normalizedPath.toLowerCase();
	}

	/**
	 * Finds the line number where the frontmatter section ends in the editor.
	 *
	 * @param editor - The Obsidian Editor instance.
	 * @returns The line number of the frontmatter end, or -1 if not found.
	 */
	private findFrontmatterEnd(editor: Editor): number {
		let inFrontmatter = false;
		const lineCount = editor.getDoc().lineCount();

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

		const markdownMatch = link.match(/!\[.*?\]\(\s*(.*?)\s*\)/);
		if (markdownMatch) {
			return markdownMatch[1].trim(); // Trim spaces
		}

		return null;
	}

	/**
	 * Finds image links in the editor's content based on the provided criteria.
	 *
	 * @param editor - The Obsidian Editor instance.
	 * @param imagePath - The path of the image (for local images) or null (for external images).
	 * @param isExternal - A flag indicating whether the image is external.
	 * @returns An array of objects, each containing the line number, line content, and full match
	 *          for each matching image link found. Returns an empty array if no matches are found.
	 */
	private async findImageMatches(
		editor: Editor,
		imagePath: string | null,
		isExternal: boolean,
		activeFile = this.app.workspace.getActiveFile()
	): Promise<{ lineNumber: number; line: string; fullMatch: string }[]> {
		// Helper function to resolve relative paths
		const resolveRelativePath = (
			linkPath: string,
			activeFilePath: string
		): string => {
			const activeFileDir = path.dirname(activeFilePath);
			if (linkPath.startsWith("./") || linkPath.startsWith("../")) {
				return normalizePath(path.join(activeFileDir, linkPath));
			}
			return normalizePath(linkPath);
		};

		const lineCount = editor.getDoc().lineCount();
		const frontmatterEnd = this.findFrontmatterEnd(editor);
		const matches: {
			lineNumber: number;
			line: string;
			fullMatch: string;
		}[] = [];

		if (!activeFile) return matches;

		for (let i = frontmatterEnd + 1; i < lineCount; i++) {
			const line = editor.getLine(i);

			// Check wiki-style links (![[path/to/image.png]])  Added ? after last ] to be non-greedy
			const wikiMatches = [
				...line.matchAll(/!\[\[([^\]]+?)(?:\|[^\]]+?)??\]\]/g),
			];
			for (const match of wikiMatches) {
				const fullMatch = match[0].trim();

				const filename = this.extractFilenameFromLink(fullMatch);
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

						// Check for exact match or if the normalized image path ends with the resolved path
						if (
							normalizedImagePath === normalizedResolvedPath ||
							normalizedImagePath.endsWith(normalizedResolvedPath)
						) {
							matches.push({ lineNumber: i, line, fullMatch });
							// console.log('Wiki match found:', {
							// 	normalizedImagePath,
							// 	normalizedResolvedPath,
							// 	fullMatch
							// });
						}
					}
				}
			}

			// Check markdown-style links (![alt](path/to/image.png))
			const mdMatches = [
				...line.matchAll(
					/!\[([^\]]*?)(?:\|\d+(?:\|\d+)?)?\]\(([^)]+)\)/g
				),
			];
			for (const match of mdMatches) {
				const [fullMatch, , linkPath] = match;

				if (!isExternal && linkPath) {
					const resolvedPath = resolveRelativePath(
						linkPath,
						activeFile.path
					);

					if (imagePath) {
						const normalizedImagePath =
							this.normalizeImagePath(imagePath);
						const normalizedResolvedPath =
							this.normalizeImagePath(resolvedPath);

						// Check for exact match or if the normalized image path ends with the resolved path
						if (
							normalizedImagePath === normalizedResolvedPath ||
							normalizedImagePath.endsWith(normalizedResolvedPath)
						) {
							matches.push({ lineNumber: i, line, fullMatch });
							// console.log('Markdown match found:', {
							// 	normalizedImagePath,
							// 	normalizedResolvedPath,
							// 	fullMatch
							// });
						}

						// Additional check for paths starting with ./
						if (linkPath.startsWith("./")) {
							const linkPathWithoutDotSlash =
								linkPath.substring(2);
							const normalizedLinkPathWithoutDotSlash =
								this.normalizeImagePath(
									linkPathWithoutDotSlash
								);

							if (
								normalizedImagePath.endsWith(
									normalizedLinkPathWithoutDotSlash
								)
							) {
								matches.push({
									lineNumber: i,
									line,
									fullMatch,
								});
								// console.log('Markdown dot-slash match found:', {
								// 	normalizedImagePath,
								// 	normalizedLinkPathWithoutDotSlash,
								// 	fullMatch
								// });
							}
						}
					}
				} else if (
					isExternal &&
					(linkPath.startsWith("http://") ||
						linkPath.startsWith("https://"))
				) {
					matches.push({ lineNumber: i, line, fullMatch });
					// console.log('External link match found:', {
					// 	linkPath,
					// 	fullMatch
					// });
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
		const lineCount = editor.getDoc().lineCount();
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
		copyToClipboard: boolean
	) {
		if (copyToClipboard) {
			await navigator.clipboard.writeText(fullMatch);
		}

		const startPos = {
			line: lineNumber,
			ch: line.indexOf(fullMatch),
		};
		const endPos = {
			line: lineNumber,
			ch: startPos.ch + fullMatch.length,
		};

		// Calculate trailing whitespace
		let trailingWhitespace = 0;
		while (
			line[endPos.ch + trailingWhitespace] === " " ||
			line[endPos.ch + trailingWhitespace] === "\t"
		) {
			trailingWhitespace++;
		}

		// If this is the only content on the line, delete the entire line
		if (line.trim() === fullMatch.trim()) {
			editor.replaceRange(
				"",
				{ line: lineNumber, ch: 0 },
				{ line: lineNumber + 1, ch: 0 }
			);
		} else {
			// Otherwise, just delete the match and its trailing whitespace
			editor.replaceRange("", startPos, {
				line: lineNumber,
				ch: endPos.ch + trailingWhitespace,
			});
		}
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
							true
						);
					}
				);
				if (!found) {
					new Notice("Failed to find Base64 image link");
				}
				return;
			}

			const imagePath =
				src.startsWith("http://") || src.startsWith("https://")
					? null
					: this.folderAndFilenameManagement.getImagePath(img);

			const isExternal = !imagePath;

			// Use the modified findImageMatches
			const matches = await this.findImageMatches(
				editor,
				imagePath,
				isExternal
			);

			if (matches.length === 0) {
				new Notice("Failed to find image link in the current note.");
				return;
			}

			const handleConfirmation = async () => {
				for (const match of matches) {
					await this.removeImageLinkFromEditor(
						editor,
						match.lineNumber,
						match.line,
						match.fullMatch,
						true
					);
				}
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
	addCopyImageMenuItem(menu: Menu, img: HTMLImageElement) {
		menu.addItem((item: MenuItem) =>
			item
				.setTitle("Copy image")
				.setIcon("copy")
				.onClick(async () => {
					await this.copyImageToClipboard(img);
				})
		);
	}

	/**
	 * Copies the image to the clipboard.
	 * @param img - The image from the context menu.
	 */
	async copyImageToClipboard(targetImg: HTMLImageElement) {
		const img = new Image();
		img.crossOrigin = "anonymous";

		const clearImageHandlers = () => {
			img.onload = null;
			img.onerror = null;
		};

		img.onload = async () => {
			try {
				const canvas = targetImg.ownerDocument.createElement("canvas");
				canvas.width = img.naturalWidth;
				canvas.height = img.naturalHeight;
				const ctx = canvas.getContext("2d");
				if (!ctx) {
					new Notice("Failed to get canvas context");
					return;
				}
				ctx.drawImage(img, 0, 0);
				const blob = await this.canvasToBlob(canvas);
				const item = new ClipboardItem({ [blob.type]: blob });
				await navigator.clipboard.write([item]);
				new Notice("Image copied to clipboard");
			} catch (error) {
				console.error("Failed to copy image:", error);
				new Notice("Failed to copy image to clipboard");
			} finally {
				clearImageHandlers();
			}
		};

		img.onerror = () => {
			clearImageHandlers();
			new Notice("Failed to load image for clipboard");
		};

		img.src = targetImg.src;
	}

	/*-----------------------------------------------------------------*/
	/*                      COPY BASE64 IMAGE                          */
	/*-----------------------------------------------------------------*/

	/**
	 * Adds the "Copy as Base64 encoded image" menu item.
	 * @param menu - The Menu object to add the item to.
	 * @param event - The MouseEvent object.
	 */
	addCopyBase64ImageMenuItem(menu: Menu, img: HTMLImageElement) {
		menu.addItem((item: MenuItem) =>
			item
				.setTitle("Copy as Base64 encoded image")
				.setIcon("copy")
				.onClick(() => {
					void this.copyImageAsBase64(img);
				})
		);
	}

	/**
	 * Copies the image as a Base64 encoded string to the clipboard.
	 * @param img - The image from the context menu.
	 */
	async copyImageAsBase64(targetImg: HTMLImageElement) {
		const img = new Image();
		img.crossOrigin = "anonymous";

		const clearImageHandlers = () => {
			img.onload = null;
			img.onerror = null;
		};

		img.onload = async () => {
			try {
				const canvas = targetImg.ownerDocument.createElement("canvas");
				canvas.width = img.naturalWidth;
				canvas.height = img.naturalHeight;
				const ctx = canvas.getContext("2d");
				if (!ctx) {
					new Notice("Failed to get canvas context");
					return;
				}
				ctx.drawImage(img, 0, 0);
				const dataURL = canvas.toDataURL();
				await navigator.clipboard.writeText(`<img src="${dataURL}"/>`);
				new Notice("Image copied to clipboard as Base64");
			} catch (error) {
				console.error("Failed to copy image as Base64:", error);
				new Notice("Failed to copy image as Base64");
			} finally {
				clearImageHandlers();
			}
		};

		img.onerror = () => {
			clearImageHandlers();
			new Notice("Failed to load image for base64 copy");
		};

		img.src = targetImg.src;
	}

	/*-----------------------------------------------------------------*/
	/*                            Convert/Compress                     */
	/*-----------------------------------------------------------------*/

	/**
	 * Adds the "Convert/Compress" menu item.
	 *
	 * @param menu - The Menu object to add the item to.
	 * @param img - The HTMLImageElement representing the image.
	 * @param currentFile - The note containing the image.
	 */
	addProcessImageMenuItem(
		menu: Menu,
		img: HTMLImageElement,
		currentFile: TFile
	) {
		menu.addItem((item) => {
			item.setTitle("Convert/compress...")
				.setIcon("cog")
				.onClick(async () => {
					try {
						// Extract the filename from the img's src attribute
						const srcAttribute = img.getAttribute("src");
						if (!srcAttribute) {
							new Notice(
								"No source attribute found on the image"
							);
							return;
						}

						// Decode the filename from the src attribute
						const filename = decodeURIComponent(
							srcAttribute.split("?")[0].split("/").pop() || ""
						);
						if (!filename) {
							new Notice(
								"Unable to extract filename from the image source"
							);
							return;
						}

						// Search for matching files in the vault
						const matchingFiles = this.app.vault
							.getFiles()
							.filter((file) => file.name === filename);
						if (matchingFiles.length === 0) {
							console.error(
								"No matching files found for:",
								filename
							);
							new Notice(`Unable to find image: ${filename}`);
							return;
						}

						// If multiple matches, prefer files in the same folder as the current note
						const file =
							matchingFiles.length === 1
								? matchingFiles[0]
								: matchingFiles.find((fileItem) => {
										const parentPath =
											currentFile.parent?.path;
										return parentPath
											? fileItem.path.startsWith(
													parentPath
											  )
											: false;
								  }) || matchingFiles[0];

						// Process the found file
						if (file instanceof TFile) {
							new ProcessSingleImageModal(
								this.app,
								this.plugin,
								file
							).open();
					} else {
						new Notice("Not a valid image file");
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

					// Get the current file (note) being viewed
					const currentFile = activeView.file;
					if (!currentFile) {
						new Notice("No current file found");
						return;
					}

					// Get the filename from the src attribute
					const srcAttribute = img.getAttribute("src");
					if (!srcAttribute) {
						new Notice("No source attribute found");
						return;
					}

					// Extract just the filename
					const filename = decodeURIComponent(
						srcAttribute.split("?")[0].split("/").pop() || ""
					);

					// Search for the file in the vault
					const matchingFiles = this.app.vault
						.getFiles()
						.filter((file) => file.name === filename);

					if (matchingFiles.length === 0) {
						console.error("No matching files found for:", filename);
						new Notice(`Unable to find image: ${filename}`);
						return;
					}

					// If multiple matches, try to find the one in the same folder as the current note
					const file =
						matchingFiles.length === 1
							? matchingFiles[0]
							: matchingFiles.find((fileItem) => {
									// Get the parent folder of the current file
									const parentPath = currentFile.parent?.path;
									return parentPath
										? fileItem.path.startsWith(parentPath)
										: false;
							  }) || matchingFiles[0];

					if (file instanceof TFile) {
						new Crop(this.app, file, this.plugin.settings.metadataMode).open();
					} else {
						new Notice("Unable to locate image file");
					}
				});
		});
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

					// Get the current file (note) being viewed
					const currentFile = activeView.file;
					if (!currentFile) {
						new Notice("No current file found");
						return;
					}

					// Get the filename from the src attribute
					const srcAttribute = img.getAttribute("src");
					if (!srcAttribute) {
						new Notice("No source attribute found");
							return;
						}

						// Extract just the filename
						const filename = decodeURIComponent(
							srcAttribute.split("?")[0].split("/").pop() || ""
						);
						// console.log('Extracted filename:', filename);

						// Search for the file in the vault
						const matchingFiles = this.app.vault
							.getFiles()
							.filter((file) => file.name === filename);

						if (matchingFiles.length === 0) {
							console.error(
								"No matching files found for:",
								filename
							);
							new Notice(`Unable to find image: ${filename}`);
							return;
						}

						// If multiple matches, try to find the one in the same folder as the current note
						const file =
							matchingFiles.length === 1
								? matchingFiles[0]
								: matchingFiles.find((fileItem) => {
										// Get the parent folder of the current file
										const parentPath =
											currentFile.parent?.path;
										return parentPath
											? fileItem.path.startsWith(
													parentPath
											  )
											: false;
								  }) || matchingFiles[0];

						if (file instanceof TFile) {
							// console.log('Found file:', file.path);
							new ImageAnnotationModal(
								this.app,
								this.plugin,
								file
							).open();
						} else {
							new Notice("Unable to locate image file");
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
							false
						);
					}
				);
			if (!found) {
				new Notice("Failed to find Base64 image link");
			}
				return;
			}

			const imagePath =
				src.startsWith("http://") || src.startsWith("https://")
					? null
					: this.folderAndFilenameManagement.getImagePath(img);

			const isExternal = !imagePath;
			const matches = await this.findImageMatches(
				editor,
				imagePath,
				isExternal
			);

			if (matches.length === 0) {
				new Notice("Failed to find image link in the current note.");
				return;
			}

			// Identify unique matches based on line number, line content, and full match
			const uniqueMatchesMap: Map<string, ImageMatch> = new Map();
			for (const match of matches) {
				const key = `${match.lineNumber}-${match.line}-${match.fullMatch}`; // Create a unique key
				if (!uniqueMatchesMap.has(key)) {
					uniqueMatchesMap.set(key, match); // Add to map if not already present
				}
			}
			const uniqueMatches: ImageMatch[] = Array.from(
				uniqueMatchesMap.values()
			);

			if (uniqueMatches.length === 0) {
				new Notice(
					"Failed to find unique image links in the current note."
				); // Should not happen ideally as 'matches.length > 0' check is before, but good to have.
				return;
			}

			const handleConfirmation = async () => {
				// Sort matches by line number in descending order to handle deletions from bottom to top
				// This prevents line number shifting from affecting subsequent deletions
				const sortedMatches = uniqueMatches.sort(
					(matchA, matchB) => matchB.lineNumber - matchA.lineNumber
				);

				for (const match of sortedMatches) {
					await this.removeImageLinkFromEditor(
						editor,
						match.lineNumber,
						match.line,
						match.fullMatch,
						false
					);
				}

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
			if (uniqueMatches.length > 1) {
				// Create a DocumentFragment for the details
				const detailsFragment = activeDocument.createDocumentFragment();

				// Create a container div for the message within the fragment
				const messageContainer = activeDocument.createElement("div");
				detailsFragment.appendChild(messageContainer);

				// Add introductory text
				const introText = activeDocument.createElement("p");
				introText.textContent = `Found ${uniqueMatches.length} unique matching image links inside current note. Do you want to delete all of them?`; // Updated message
				messageContainer.appendChild(introText);

				// Add details to the message container
				uniqueMatches.forEach((match, index) => {
					// Iterate over uniqueMatches
					const lineNumber = match.lineNumber + 1;
					const lineContent = match.line.trim();
					const detailDiv = activeDocument.createElement("div");
					detailDiv.addClass("image-converter-confirm-detail");
					detailDiv.createSpan({ text: `  ${index + 1}. Line ${lineNumber}: ${lineContent}` });
					messageContainer.appendChild(detailDiv); // Append to messageContainer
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
			} else if (uniqueMatches.length === 1) {
				// if only 1 unique match, proceed directly without confirmation for multiple
				await handleConfirmation();
			} else {
				// This case should not happen because of the initial check `if (uniqueMatches.length === 0)` but for completeness.
				new Notice("No unique image links found to delete.");
			}
		} catch (error) {
			console.error("Error deleting image:", error);
			new Notice("Failed to delete image. Check console for details.");
		}
	}

	onunload() {
		super.onunload(); // Important! Calls Component's cleanup
		this.closeCurrentMenu();
		this.pendingEditorImage = null;
		this.contextMenuRegistered = false;
	}
}
