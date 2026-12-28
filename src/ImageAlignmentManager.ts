import {
	App,
	Menu,
	TFile,
	EventRef,
	FileSystemAdapter,
	debounce,
	Debouncer,
	normalizePath,
	TextFileView,
} from "obsidian";
import { ImageAlignment, ImageAlignmentOptions } from "./ImageAlignment";
import { ImageAlignmentObserver } from "./ImageAlignmentObserver";
import { AlignableImages, isInNoteContent, noteText } from "./AlignableImages";
import { AsyncLock } from "./AsyncLock";
import ImageConverterPlugin from "./main";
import { SupportedImageFormats } from "./SupportedImageFormats";
import { CanvasCards, canvasCards, isCanvas } from "./utils/canvasCards";
import { cardEditorsIn } from "./utils/cardEditors";
import { findMarkdownImageLinks } from "./utils/markdownImageLinks";
import { decodeMarkdownPath } from "./utils/markdownLinkPath";
import { findHtmlImageTags } from "./utils/htmlImageTag";
import { shownText } from "./utils/shownText";
import { diskPathInAddress, vaultAddressPrefix, vaultPathOfMobileAddress } from "./utils/vaultAddress";
import { isWebUrl, olderWebAddressKeys, webAddressKey } from "./utils/webAddress";
import { isWebEmbed } from "./utils/webEmbed";
// import { ImageResizer } from './ImageResizer';

export interface ImagePositionData {
	position: "left" | "center" | "right" | "none";
	width?: string;
	height?: string;
	wrap: boolean;
	/** The note path its key is made from, when that is not the note's own (keepUnmatched()) */
	madeFrom?: string;
}

export interface ImageAlignmentCache {
	[notePath: string]: {
		[imageHash: string]: ImagePositionData;
	};
}

/** A note's saved alignments matched to image paths. See matchSavedAlignments */
type AlignmentMatcher = {
	fromNote: string;
	toNote: string;
	/** Saved keys no image has matched yet */
	unmatched: Set<string>;
	/** Saved key to the key under toNote */
	moves: Map<string, string>;
	legacyMoves: Map<string, string>;
	/** address: a web image's, as its link gives it, for the keys older versions saved it under */
	match: (keyPath: string, checkLegacy: boolean, address?: string) => void;
};

type VaultImages = { files: TFile[]; paths: Set<string> };

/**
 * The key path of an image no vault file holds, from its address alone: a web image's URL, the same as its link
 * writes it and as each view draws it (webAddressKey()), or a data: URL cut at its first "?", as an <img> tag
 * "Copy as Base64 encoded image" pastes has. Null for a path. One definition for getRelativePath(), which saves
 * alignments under it, and for the checks that keep them
 */
const addressKeyPath = (src: string): string | null => {
	if (isWebUrl(src)) return webAddressKey(src);
	if (src.startsWith("data:")) return src.split("?")[0];
	return null;
};

/** The key an image's alignment in a note is saved under. keyPath: the image's, as getRelativePath() returns it */
const alignmentKey = (notePath: string, keyPath: string) => murmurHash3128(`${notePath}:${keyPath}`, 0);

type MarkdownViewLike = {
	file?: TFile | null;
	containerEl?: HTMLElement;
	getState?: () => { file?: string } | null;
};

type WorkspaceLeafLike = {
	view?: MarkdownViewLike | null;
	getViewState?: () => { state?: { file?: string } } | null;
};

export class ImageAlignmentManager {
	private imageAlignment: ImageAlignment; // Instance of the new class

	// BE cautions of using DOT files. Obsidian Sync will not sync dot files.
	// private readonly CACHE_FILE = '.obsidian/image-converter-image-alignments.json';
	private pluginDir: string;
	private cacheFilePath = "";

	cache: ImageAlignmentCache = {};
	// Aligns images as Obsidian draws them. Public so performance checks can time it
	alignmentObserver: ImageAlignmentObserver | null = null;
	public lock = new AsyncLock();
	private imageStates: Map<string, ImageAlignmentOptions> = new Map();
	private eventRefs: EventRef[] = [];
	private workspaceEventRefs: EventRef[] = [];
	// app:// and file:// srcs, and the mobile apps' addresses, to the paths getRelativePath() resolved them to
	private relativePaths = new Map<string, string>();
	// Tells the note's images from the icons other plugins and Obsidian draw in its text (#567)
	private alignableImages: AlignableImages;
	private cleanupIntervalId: number | null = null;
	debouncedValidateNoteCache: Debouncer<
		[notePath: string, noteContent: string],
		Promise<void>
	>;

	constructor(
		private app: App,
		private plugin: ImageConverterPlugin,
		private supportedImageFormats: SupportedImageFormats
	) // private imageResizer: ImageResizer
	{
		this.pluginDir = this.getPluginDir();
		this.updateCacheFilePath();

		this.imageAlignment = new ImageAlignment(this.app, this.plugin, this);
		// An image in an embedded note is checked again once that note's text is read
		this.alignableImages = new AlignableImages(this.app, (img, notePath) => {
			void this.alignImage(img, notePath);
		});
		this.debouncedValidateNoteCache = debounce(
			this.validateNoteCache.bind(this),
			300,
			true
		);
	}

	public async initialize() {
		await this.loadCache();
		this.registerEvents();
		this.scheduleCacheCleanup();
		// Aligns the images already drawn, in every open note, and each image drawn from now on
		this.observeImages();
	}

	/**
	 * Watches every window's workspace, so each image is aligned when Obsidian draws it: on
	 * opening a note, scrolling, and switching notes or views. See ImageAlignmentObserver.
	 */
	private observeImages() {
		const observer = new ImageAlignmentObserver(this.app, (img, notePath) => {
			void this.alignImage(img, notePath);
		});
		this.alignmentObserver = observer;

		const { workspace } = this.app;
		const mainRoot = workspace.containerEl;
		if (mainRoot) observer.observe(mainRoot);
		// Pop-out windows open now, and those opened later
		const mainDocument = mainRoot?.ownerDocument;
		workspace.iterateAllLeaves?.((leaf) => {
			const doc = leaf.view?.containerEl?.ownerDocument;
			if (doc?.body && doc !== mainDocument) observer.observe(doc.body);
		});
		if (typeof workspace.on === "function") {
			this.workspaceEventRefs.push(
				workspace.on("window-open", (win) => observer.observe(win.doc.body)),
				workspace.on("window-close", (win) => observer.unobserve(win.doc.body))
			);
		}
	}

	// Simple method for imageAlignment instance
	addAlignmentOptionsToContextMenu(
		menu: Menu,
		img: HTMLImageElement,
		file: TFile
	) {
		this.imageAlignment.addAlignmentOptionsToContextMenu(menu, img, file);
	}

	public updateCacheFilePath() {
		const cacheLocation = this.plugin.settings.imageAlignmentCacheLocation;
		const { configDir } = this.app.vault;
		if (cacheLocation === "config") {
			this.cacheFilePath = `${configDir}/image-converter-image-alignments.json`;
		} else {
			// It has to be "plugin" now
			this.cacheFilePath = `${this.pluginDir}/image-converter-image-alignments.json`;
		}
	}

	private getPluginDir(): string {
		const pluginDir = this.plugin.manifest.dir;
		if (!pluginDir) {
			console.error("Could not determine plugin directory");
			return "";
		}
		return pluginDir;
	}

	public getCache(): ImageAlignmentCache {
		return this.cache;
	}

	public async loadCache() {
		try {
			const { adapter } = this.app.vault;
			// OPTION 1. Keep it in plugins folder, but Obsidian Sync will not sync it so alignment wont work on all devices
			// const cachePath = `${this.pluginDir}/${this.CACHE_FILE}`;
			// Option 2. Keep it in the .obsidian e.g. '.obsidian/image-converter-image-alignments.json';
			// Use this.cacheFilePath instead of the hardcoded path
			if (await adapter.exists(this.cacheFilePath)) {
				const data = await adapter.read(this.cacheFilePath);
				const parsed: unknown = JSON.parse(data);
				if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
					this.cache = parsed as ImageAlignmentCache;
				}
			}
		} catch (error) {
			console.error("Error loading image alignment cache:", error);
			this.cache = {};
		}
	}

	public async saveCache() {
		try {
			if (!this.pluginDir) {
				console.error("Plugin directory not found");
				return;
			}

			const { adapter } = this.app.vault;
			// OPTION 1. Keep it in plugins folder, but Obsidian Sync will not sync it so alignment wont work on all devices
			// const cachePath = `${this.pluginDir}/${this.CACHE_FILE}`;
			// Option 2. Keep it in the .obsidian e.g. '.obsidian/image-converter-image-alignments.json';
			await adapter.write(
				this.cacheFilePath,
				JSON.stringify(this.cache, null, 2)
			);
		} catch (error) {
			console.error("Error saving image alignment cache:", error);
		}
	}

	private registerEvents() {
		// console.log("Registering events")
		// this.eventRefs.push(
		//     this.app.workspace.on("window-open", (newWindow, leaf) => {
		//         // Delay the execution slightly to ensure the new window's DOM is ready
		//         setTimeout(() => {
		//             this.setupImageObserver();
		//         }, 500);
		//         const currentFile = this.app.workspace.getActiveFile();

		//         if (currentFile) {
		//             // console.log("current file path:", currentFile.path)
		//             void this.applyAlignmentsToNote(currentFile.path);
		//         }
		//     })
		// );

		// this.eventRefs.push(
		//     this.app.workspace.on('layout-change', () => {
		//         // Trigger a full re-application of alignments for the current note
		//         const currentFile = this.app.workspace.getActiveFile();
		//         if (currentFile) {
		//             // console.log("current file path:", currentFile.path)
		//             void this.applyAlignmentsToNote(currentFile.path);
		//         }
		//     })
		// );

		this.eventRefs.push(
			this.app.vault.on("delete", async (file) => {
				if (file instanceof TFile) {
					if (file.extension === "md") {
						this.removeNoteFromCache(file.path);
					} else if (
						this.supportedImageFormats.isSupported(
							undefined,
							file.name
						)
					) {
						const allNotes = Object.keys(this.getCache());
						for (const notePath of allNotes) {
							// Get hash for the deleted image in the context of each note
							const imageHash = this.getImageHash(
								notePath,
								file.path
							);
							await this.removeImageFromCache(
								notePath,
								imageHash
							); // Pass hash instead of path
						}
					}

					// Targeted validation after a file is deleted
					const activeFile = this.app.workspace.getActiveFile();
					if (activeFile && activeFile.extension === "md") {
						const content = await this.app.vault.cachedRead(
							activeFile
						);
						void this.validateNoteCache(activeFile.path, content);
					}
				}
			})
		);

		this.eventRefs.push(
			this.app.vault.on("rename", async (file, oldPath) => {
				if (file instanceof TFile) {
					if (file.extension === "md" || isCanvas(file.path)) {
						// Renaming or moving a note or canvas: its saved alignments move to keys for its new path
						await this.lock.acquire("cacheCleanup", () =>
							this.moveNoteAlignments(file, oldPath)
						);
					} else if (
						this.supportedImageFormats.isSupported(
							undefined,
							file.name
						)
					) {
						// Renaming an image. Both paths are used as they are: no file has the old one now, so
						// looking it up found another image whose path ends with it, and moved that one's alignment
						for (const notePath of Object.keys(this.cache)) {
							const oldImageHash = this.findStoredImageHash(notePath, oldPath);
							if (!oldImageHash) continue;
							const data = this.cache[notePath][oldImageHash];
							delete this.cache[notePath][oldImageHash];
							this.cache[notePath][alignmentKey(notePath, file.path)] = data;
						}
						await this.saveCache();
					}
					// The open note's links are not checked against its saved alignments here, as they are
					// after a delete. Obsidian rewrites the links to a renamed file after this event, so the
					// note's text still names the old path: the check deleted the alignment just moved to the
					// image's new name, or to the note's new path. A rename removes no link from a note
				}
			})
		);

		// ----------------- THIS IS TOO EXPENSIVE TO RUN - AND WAS ONLY NEEDED to track ink removal which is anyway handled by cache cleanup
		// this.eventRefs.push(
		//     this.app.vault.on('modify', async (file) => {
		//         if (file instanceof TFile && file.extension === 'md') {
		//             console.count("Modifying")
		//             const content = await this.app.vault.cachedRead(file); // Use cachedRead
		//             this.debouncedValidateNoteCache(file.path, content); // Use debounced version
		//         }
		//     })
		// );
	}

	/**
	 * Internal helper to mutate cache synchronously.
	 * Used by public methods which handle disk persistence via lock.
	 */
	private setAlignmentInCacheInternal(
		notePath: string,
		imageHash: string,
		data: ImagePositionData
	): void {
		if (!this.cache[notePath]) {
			this.cache[notePath] = {};
		}
		this.cache[notePath][imageHash] = data;
	}

	/**
	 * Internal helper to remove image from cache synchronously.
	 * Used by public methods which handle disk persistence via lock.
	 */
	private removeImageFromCacheInternal(
		notePath: string,
		imageHash: string
	): boolean {
		if (this.cache[notePath] && this.cache[notePath][imageHash]) {
			delete this.cache[notePath][imageHash];
			// Remove note entry if it has no images
			if (Object.keys(this.cache[notePath]).length === 0) {
				delete this.cache[notePath];
			}
			return true;
		}
		return false;
	}

	public async saveImageAlignmentToCache(
		notePath: string,
		imageSrc: string,
		position: "left" | "center" | "right" | "none",
		width?: string,
		height?: string,
		wrap = false
	) {
		// Update in-memory cache SYNCHRONOUSLY (outside lock) for immediate UI consistency.
		// This is intentional: rapid alignment changes need instant cache reads without
		// waiting for disk I/O. The lock only serializes disk writes, not memory updates.
		// Race between concurrent calls is acceptable here because:
		// 1. Each call overwrites the entire entry (no partial updates)
		// 2. Last-write-wins semantics match user intent (final click wins)
		// 3. Disk save always writes current in-memory state at time of write
		// 4. Serialized disk writes ensure no file corruption; final disk state = final memory state
		const relativeImageSrc = this.getRelativePath(imageSrc);
		const imageHash = alignmentKey(notePath, relativeImageSrc);
		// Replace an entry saved under an older key
		const storedHash = this.findStoredImageHash(notePath, relativeImageSrc, imageSrc);
		if (storedHash && storedHash !== imageHash) {
			delete this.cache[notePath][storedHash];
		}
		this.setAlignmentInCacheInternal(notePath, imageHash, {
			position,
			width: width || "",
			height: height || "",
			wrap,
		});

		// Queue disk save inside lock (serialized for file safety)
		try {
			await this.lock.acquire("cacheOperation", async () => {
				await this.saveCache();
			});
		} catch (error) {
			console.error("Error in saveImageAlignmentToCache:", error);
		}
	}

	public getImageHash(notePath: string, imageSrc: string): string {
		// First, normalize the image source
		const relativePath = this.getRelativePath(imageSrc);

		// console.log("getImageHash DETAILS:");
		// console.log("- Note Path:", notePath);
		// console.log("- Original Image Src:", imageSrc);
		// console.log("- Normalized Relative Path:", relativePath);

		// Always use the normalized relative path for hashing
		const hash = alignmentKey(notePath, relativePath);

		// console.log("Calculated Image Hash:", hash);
		return hash;
	}

	/**
	 * Finds the key a note's entry for an image is stored under: its key path's, or else a key an older
	 * version saved it under (olderKeyPaths()), or one made from the note's path before it was renamed
	 * (keepUnmatched()).
	 *
	 * @param address - A web image's address, as drawn or as its link gives it
	 */
	private findStoredImageHash(
		notePath: string,
		relativePath: string,
		address = relativePath
	): string | undefined {
		const noteCache = this.cache[notePath];
		if (!noteCache) return undefined;

		const imageHash = alignmentKey(notePath, relativePath);
		if (noteCache[imageHash]) return imageHash;
		const olderPaths = this.olderKeyPaths(relativePath, address);
		for (const madeFrom of this.keyNotePaths(notePath)) {
			// A data: URL can be hundreds of KB: not hashed again
			for (const keyPath of madeFrom === notePath ? olderPaths : [relativePath, ...olderPaths]) {
				const olderHash = alignmentKey(madeFrom, keyPath);
				if (noteCache[olderHash]) return olderHash;
			}
		}
		return undefined;
	}

	/** The note paths a note's saved keys are made from: its own, first, and any its entries name (madeFrom) */
	private keyNotePaths(notePath: string): string[] {
		const paths = new Set([notePath]);
		for (const { madeFrom } of Object.values(this.cache[notePath] ?? {})) {
			if (madeFrom) paths.add(madeFrom);
		}
		return [...paths];
	}

	/**
	 * The key paths older versions saved an image's alignment under, besides its key path. A web image's: its
	 * address as it was drawn (olderWebAddressKeys()). A vault image's: on Windows, "/" + the vault path, as
	 * getRelativePath() kept the separator after the vault folder; the path on disk, where that differs
	 * (diskPathInAddress()), on Windows with that "/" too; on the mobile apps, the image's address there, as it
	 * is (Android's, taken for a web image's URL) and without its "?" part (iOS's). None for a data: URL.
	 *
	 * @param imageAddress - A web image's address, as drawn or as its link gives it
	 */
	private olderKeyPaths(keyPath: string, imageAddress = keyPath): string[] {
		if (isWebUrl(keyPath)) return olderWebAddressKeys(imageAddress);
		if (keyPath.startsWith("/") || addressKeyPath(keyPath) !== null) return [];
		const address = this.deviceAddressOf(keyPath);
		if (address === null) return [`/${keyPath}`];
		const diskPath = diskPathInAddress(this.app.vault.adapter, address);
		return [
			`/${keyPath}`,
			...(diskPath !== null && diskPath !== keyPath ? [diskPath, `/${diskPath}`] : []),
			...(address.startsWith("app://") ? [] : new Set([address, address.split("?")[0]])),
		];
	}

	public getImageAlignment(
		notePath: string,
		imageSrc: string
	): ImagePositionData | null {
		if (!this.cache[notePath]) return null;
		const relativePath = this.getRelativePath(imageSrc);
		const storedHash = this.findStoredImageHash(notePath, relativePath, imageSrc);
		return storedHash ? this.cache[notePath][storedHash] : null;
	}

	/**
	 * Sets a default alignment for an image only if no alignment already exists.
	 * @param notePath - Path to the note containing the image
	 * @param imageSrc - Source path of the image
	 * @param position - The alignment position to apply
	 * @param wrap - Whether to enable text wrapping (default: false)
	 * @returns true if a new alignment was created, false if one already existed
	 */
	public async ensureDefaultAlignment(
		notePath: string,
		imageSrc: string,
		position: "left" | "center" | "right",
		wrap = false
	): Promise<boolean> {
		if (!notePath || !imageSrc) return false;

		const normalizedSrc = this.getRelativePath(imageSrc);

		// Use lock to prevent TOCTOU race between check and save
		return await this.lock.acquire("cacheOperation", async () => {
			// Check inside lock to avoid race condition
			if (this.findStoredImageHash(notePath, normalizedSrc, imageSrc)) {
				return false;
			}

			const imageHash = alignmentKey(notePath, normalizedSrc);
			this.setAlignmentInCacheInternal(notePath, imageHash, {
				position,
				width: "",
				height: "",
				wrap,
			});

			await this.saveCache();
			return true;
		});
	}

	/**
	 * The alignment an image with none saved gets, or null without a default. Centred images never wrap, so
	 * no wrap is saved with one: it would show once the image is aligned left or right.
	 */
	public getDefaultAlignment(): { position: "left" | "center" | "right"; wrap: boolean } | null {
		const {
			isImageAlignmentEnabled,
			imageAlignmentDefaultAlignment: position,
			imageAlignmentDefaultWrap,
		} = this.plugin.settings;
		if (!isImageAlignmentEnabled || !position || position === "none") return null;
		return { position, wrap: position !== "center" && Boolean(imageAlignmentDefaultWrap) };
	}

	/**
	 * Wraps text around a note's images aligned left or right, or unwraps them when all are wrapped already.
	 * Centred images and those with no alignment are left out, as is an image the note does not show: one taken
	 * out of it, whose alignment stays saved while its file is in the vault, or one its text links to only in
	 * code or a comment. A file that is no note or canvas, such as an image or a PDF, has none. Rejects, with
	 * nothing changed, when the note or one it embeds cannot be read.
	 */
	public async toggleWrapForNote(notePath: string): Promise<{ wrapped: boolean; count: number }> {
		if (!/\.(?:md|canvas)$/i.test(notePath)) return { wrapped: false, count: 0 };
		const { vault } = this.app;
		// Each image's key path, and the address its link gives, or the one drawn
		const keyPaths = new Map<string, string>();
		// The note, and the notes or parts of notes it embeds or a canvas's cards show, which this loop adds as it
		// finds them
		const notes = new Map([[notePath, { path: notePath, subpath: "" }]]);
		for (const { path, subpath } of notes.values()) {
			const shown = await this.readShown(path, subpath, path !== notePath);
			for (const note of shown.notes) notes.set(note.path + note.subpath, note);
			for (const link of shown.texts.flatMap((text) => this.extractImageLinks(text))) {
				const linked = this.resolveLink(path, link);
				if (linked.path.endsWith(".md")) notes.set(linked.path + linked.subpath, linked);
				else if (!isWebEmbed(link.path)) keyPaths.set(linked.path, link.path);
			}
		}
		// And what is drawn in it now, as another plugin may draw an image from a query. Not what is hidden: a
		// view keeps its editor or Reading view, whichever is not shown, with the images it had when last drawn
		for (const img of this.getImagesForNote(notePath)) {
			const src = img.getAttribute("src");
			if (!src || img.getClientRects().length === 0 || !this.alignableImages.isAlignable(img)) continue;
			const keyPath = this.getRelativePath(src);
			// One outside the note's content, as a banner above it, gets no default: it counts once it is aligned
			if (keyPaths.has(keyPath)) continue;
			if (isInNoteContent(img) || this.findStoredImageHash(notePath, keyPath, src)) keyPaths.set(keyPath, src);
		}

		const result = await this.lock.acquire("cacheOperation", async () => {
			const defaultAlignment = this.getDefaultAlignment();
			const images = new Map<string, ImagePositionData>();
			for (const [keyPath, address] of keyPaths) {
				const storedHash = this.findStoredImageHash(notePath, keyPath, address);
				let data: ImagePositionData | null = storedHash ? this.cache[notePath][storedHash] : null;
				// An image Obsidian has not drawn yet has none saved: it will get the default
				if (!data && defaultAlignment && (addressKeyPath(keyPath) !== null || (this.supportedImageFormats.isSupported(undefined, keyPath) && vault.getAbstractFileByPath(keyPath) instanceof TFile))) {
					data = { ...defaultAlignment, width: "", height: "" };
				}
				if (data?.position === "left" || data?.position === "right") images.set(storedHash ?? alignmentKey(notePath, keyPath), data);
			}
			const wrapped = [...images.values()].some((data) => !data.wrap);
			for (const [imageHash, data] of images) {
				this.setAlignmentInCacheInternal(notePath, imageHash, { ...data, wrap: wrapped });
			}
			if (images.size > 0) await this.saveCache();
			return { wrapped, count: images.size };
		});
		if (result.count > 0) await this.applyAlignmentsToNote(notePath);
		return result;
	}

	/**
	 * The text a note shows, or the part of it an embed with a subpath does; or a canvas's text cards, each a
	 * text of its own, and the notes its other cards show. An embed or a card is shown as in Reading view, in
	 * Live Preview too. Rejects when the file cannot be read, or a canvas's is no JSON
	 */
	private async readShown(path: string, subpath: string, embedded: boolean): Promise<CanvasCards> {
		const { metadataCache, vault, workspace } = this.app;
		const file = vault.getAbstractFileByPath(path);
		let text = undefined as string | undefined;
		if (isCanvas(path)) {
			// An open canvas's view gives its cards as they are now: its data has a change only once it is saved
			workspace.iterateAllLeaves?.((leaf) => {
				if (this.getLeafNotePath(leaf) === path) text ??= (leaf.view as Partial<TextFileView>).getViewData?.();
			});
			if (text === undefined && file instanceof TFile) text = await vault.cachedRead(file);
			const { texts, notes } = canvasCards(text ?? "");
			return { texts: texts.map((card) => shownText(card, null)), notes };
		}
		let inEditor = false;
		// An open note's text is its view's: Obsidian saves a change about two seconds later. A part's is the
		// file's, which is what Obsidian has indexed
		if (!subpath) {
			workspace.iterateAllLeaves?.((leaf) => {
				const open = this.getLeafNotePath(leaf) === path ? noteText(leaf.view) : null;
				if (!open) return;
				text ??= open.read();
				inEditor ||= open.inEditor && !embedded;
			});
		}
		if (text === undefined && file instanceof TFile) text = await vault.cachedRead(file);
		if (!text) return { texts: [], notes: [] };
		const cache = file instanceof TFile ? metadataCache.getFileCache(file) : null;
		return { texts: [shownText(text, cache, { subpath, inEditor })], notes: [] };
	}

	/**
	 * The path an image's alignment is saved under: its vault path, the same on every device, or a web
	 * image's URL. An app:// or file:// src, or a mobile app's address, always gives the same path, so it is
	 * worked out once: this runs each time an image is drawn.
	 *
	 * Older versions keyed an image on the mobile apps by its address, as they took Android's for a web image's
	 * URL and found no vault path in iOS's: an alignment set on a computer never showed on a phone, and the
	 * cleanup deleted one set on a phone. They also keyed an image by its name on disk where that differs from
	 * its vault path (diskPathInAddress()), which the cleanup, going by vault paths, matched to no image.
	 */
	public getRelativePath(imageSrc: string): string {
		const cached = this.relativePaths.get(imageSrc);
		if (cached !== undefined) return cached;
		const devicePath = vaultPathOfMobileAddress(this.app.vault.adapter, imageSrc);
		const relativePath = devicePath ?? this.resolveRelativePath(imageSrc);
		if (devicePath !== null || imageSrc.startsWith("app://") || imageSrc.startsWith("file:///")) {
			if (this.relativePaths.size >= 2000) this.relativePaths.clear();
			this.relativePaths.set(imageSrc, relativePath);
		}
		return relativePath;
	}

	/** This device's address for a vault file. Null if the adapter gives none */
	private deviceAddressOf(vaultPath: string): string | null {
		const { adapter } = this.app.vault;
		if (!vaultAddressPrefix(adapter)) return null;
		try {
			return String(adapter.getResourcePath(vaultPath));
		} catch {
			return null;
		}
	}

	private resolveRelativePath(imageSrc: string): string {
		// console.log("Original image SRC:", imageSrc);

		// A web image's URL or a data: URL: no vault file to look for
		const address = addressKeyPath(imageSrc);
		if (address !== null) return address;

		// A vault path already: looked up again, "imgs/a.png" could give "notes/imgs/a.png", whose path ends
		// with it. Before a "?" is cut, as Linux and macOS allow one in a name
		if (this.app.vault.getAbstractFileByPath(imageSrc) instanceof TFile) return imageSrc;

		// Remove query parameters
		const [srcWithoutQuery] = imageSrc.split("?");
		// console.log("Clean full path after extensions:", srcWithoutQuery);
		const src = srcWithoutQuery;

		// Handle app:// and file:// URIs
		if (src.startsWith("app://") || src.startsWith("file:///")) {
			let osPath = "";
			if (src.startsWith("app://")) {
				const appUriParts = src.substring("app://".length).split("/");
				if (appUriParts.length > 1) {
					osPath = decodeURIComponent(appUriParts.slice(1).join("/"));
				}
				// console.log("Full OS path:", osPath);
			} else if (src.startsWith("file:///")) {
				osPath = decodeURIComponent(src.substring("file:///".length));
				// console.log("Full OS path:", osPath);
			}

			if (osPath) {
				let basePath: string | null = null;
				if (this.app.vault.adapter instanceof FileSystemAdapter) {
					basePath = this.app.vault.adapter.getBasePath();
				}
				// console.log("Base path:", basePath);

				if (basePath) {
					// Compare with forward slashes and no leading slash, so the
					// separator after the base path is dropped on every platform.
					const normalizedBasePath = basePath
						.replace(/\\/g, "/")
						.replace(/^\/+|\/+$/g, "");
					const normalizedOsPath = osPath
						.replace(/\\/g, "/")
						.replace(/^\/+/, "");
					const baseLength = normalizedBasePath.length;

					if (
						normalizedOsPath.slice(0, baseLength).toLowerCase() ===
							normalizedBasePath.toLowerCase() &&
						normalizedOsPath.charAt(baseLength) === "/"
					) {
						// The vault path, as Obsidian tidies it from the name on disk (diskPathInAddress())
						return normalizePath(normalizedOsPath.slice(baseLength + 1));
					}
				}
			}
		}

		// Only a file name, as the resizer gives it, or the end of a path: the file it names. Whole names
		// only: "1.png" is not "11.png"
		const pathEnd = `/${normalizePath(src)}`;
		const imageFile = src.startsWith("/")
			? undefined
			: this.app.vault.getFiles().find((file) => `/${file.path}`.endsWith(pathEnd));
		if (imageFile) {
			return imageFile.path;
		}

		// Fallback: return the original (which might be a relative path or just a filename)
		// console.log("FAILED extracting relative path (it didnt start with app file URI or basepath)", src);
		return src;
	}

	private getLeafNotePath(leaf: WorkspaceLeafLike): string | null {
		const viewFilePath = leaf.view?.file?.path;
		if (viewFilePath) return viewFilePath;

		const viewStateFile = leaf.view?.getState?.()?.file;
		if (viewStateFile) return viewStateFile;

		return leaf.getViewState?.()?.state?.file ?? null;
	}

	private getImageRootsForNote(notePath: string): HTMLElement[] {
		const roots: HTMLElement[] = [];
		const seen = new Set<HTMLElement>();
		const addRoot = (root: HTMLElement | null | undefined) => {
			if (root && !seen.has(root)) {
				seen.add(root);
				roots.push(root);
			}
		};

		this.app.workspace.iterateAllLeaves?.((leaf) => {
			const leafLike = leaf as unknown as WorkspaceLeafLike;
			if (this.getLeafNotePath(leafLike) === notePath) {
				addRoot(leafLike.view?.containerEl);
			}
		});

		return roots;
	}

	/**
	 * The images drawn in the tabs that show a note, and in a canvas's card being edited. None when no tab shows it,
	 * as a note edited in a canvas's card, which is the active file then: every image in the window was taken for
	 * its own, and those of the canvas's other cards and of other notes got alignments saved for it
	 */
	private getImagesForNote(notePath: string): HTMLImageElement[] {
		const images = new Set<HTMLImageElement>();
		for (const root of this.getImageRootsForNote(notePath)) {
			const editors = cardEditorsIn(root).flatMap(({ contentDocument }) => contentDocument?.body ?? []);
			for (const shown of [root, ...editors]) {
				for (const img of Array.from(shown.querySelectorAll("img"))) images.add(img);
			}
		}
		return [...images];
	}

	/**
	 * Aligns the images of a note that are drawn now. Images drawn later are aligned as they are
	 * drawn, by the observer; this catches up after a saved alignment changes.
	 */
	public async applyAlignmentsToNote(notePath: string) {
		try {
			await this.lock.acquire("applyAlignments", async () => {
				const defaultsSaved: Promise<unknown>[] = [];
				for (const img of this.getImagesForNote(notePath)) {
					const saving = this.alignImage(img, notePath);
					if (saving) defaultsSaved.push(saving);
				}
				await Promise.all(defaultsSaved);
			});
		} catch (error) {
			console.error("Error in applyAlignmentsToNote:", error);
		}
	}

	/**
	 * Gives an image its saved alignment, synchronously, so an image Obsidian has just drawn is
	 * aligned before the browser paints it. An image with no saved alignment gets the default
	 * alignment, if there is one and the image is in the note's content, which is then saved; the
	 * returned promise settles when it is.
	 * Otherwise any alignment classes left on a reused element are removed.
	 *
	 * An <img> that is not one of the note's images, such as an icon another plugin puts in the
	 * text, gets no alignment, neither one saved for its address nor the default (#567). A bare
	 * <img> beside text in a note the note embeds is left as it is until that note's text is read,
	 * then aligned again.
	 */
	public alignImage(img: HTMLImageElement, notePath: string): Promise<boolean> | null {
		const src = img.getAttribute("src");
		if (!src) return null;

		const defaultAlignment = isInNoteContent(img) ? this.getDefaultAlignment() : null;
		// Asked only when an alignment could apply: in Reading view it may read the note's text
		if (this.cache[notePath] || defaultAlignment) {
			const alignable = this.alignableImages.isAlignable(img);
			// Not known yet (an embedded note's text is being read): left as it is, and aligned once known
			if (alignable === null) return null;
			if (!alignable) {
				if (ImageAlignment.hasAlignmentClasses(img)) {
					this.imageAlignment.applyAlignmentToImage(img, { position: "none", wrap: false });
				}
				return null;
			}
		}

		const saved = this.cache[notePath] ? this.getImageAlignment(notePath, src) : null;
		if (saved) {
			// position 'none' is saved when alignment is turned off, and removes the classes
			this.imageAlignment.applyAlignmentToImage(img, saved);
			return null;
		}

		if (defaultAlignment) {
			this.imageAlignment.applyAlignmentToImage(img, defaultAlignment);
			return this.ensureDefaultAlignment(notePath, src, defaultAlignment.position, defaultAlignment.wrap).catch((error) => {
				console.error("Failed to save the default alignment:", error);
				return false;
			});
		}

		if (ImageAlignment.hasAlignmentClasses(img)) {
			this.imageAlignment.applyAlignmentToImage(img, { position: "none", wrap: false });
		}
		return null;
	}

	/**
	 * Matches a note's saved alignments to image paths, and works out each matched entry's key
	 * for a note path: the same note when cleaning up, the new path when a note is renamed or
	 * moved. A key is the hash of note path + ":" + key path (alignmentKey()). The key path is an image's
	 * vault path, a web image's URL, or a data: URL cut at its first "?" (addressKeyPath()). An entry an
	 * older version saved under another key (olderKeyPaths()) moves to the current key.
	 */
	private matchSavedAlignments(fromNote: string, toNote: string): AlignmentMatcher {
		const unmatched = new Set(Object.keys(this.cache[fromNote] ?? {}));
		const moves = new Map<string, string>();
		const legacyMoves = new Map<string, string>();
		const [, ...earlierNotePaths] = this.keyNotePaths(fromNote);
		const match = (keyPath: string, checkLegacy: boolean, address = keyPath) => {
			const key = alignmentKey(fromNote, keyPath);
			const target = fromNote === toNote ? key : alignmentKey(toNote, keyPath);
			if (unmatched.delete(key)) moves.set(key, target);
			for (const madeFrom of earlierNotePaths) {
				const earlierKey = alignmentKey(madeFrom, keyPath);
				if (unmatched.delete(earlierKey)) legacyMoves.set(earlierKey, target);
			}
			if (!checkLegacy) return;

			for (const olderPath of this.olderKeyPaths(keyPath, address)) {
				for (const madeFrom of [fromNote, ...earlierNotePaths]) {
					const legacyKey = alignmentKey(madeFrom, olderPath);
					if (unmatched.delete(legacyKey)) legacyMoves.set(legacyKey, target);
				}
			}
		};
		return { fromNote, toNote, unmatched, moves, legacyMoves, match };
	}

	/**
	 * Moves the matched entries to their keys, changing the cache in place, so an alignment saved
	 * while note texts were read is kept. An entry already at the target key is kept: it is the
	 * current key, or was saved meanwhile. With dropUnmatched, the entries that matched no image
	 * are deleted, and a renamed note's old path goes.
	 */
	private applyMatches(matcher: AlignmentMatcher, dropUnmatched: boolean) {
		const { fromNote, toNote } = matcher;
		const from = this.cache[fromNote];
		if (!from) return;
		const to = (this.cache[toNote] ??= {});
		for (const [key, target] of [...matcher.moves, ...matcher.legacyMoves]) {
			const data = from[key];
			if (data === undefined || (from === to && key === target)) continue;
			delete data.madeFrom;
			to[target] ??= data;
			delete from[key];
		}
		if (dropUnmatched) {
			matcher.unmatched.forEach((key) => delete from[key]);
			if (from !== to) delete this.cache[fromNote];
		}
		for (const notePath of [fromNote, toNote]) {
			const entries = this.cache[notePath];
			if (entries && Object.keys(entries).length === 0) delete this.cache[notePath];
		}
	}

	/**
	 * Keeps the entries that matched no image, when the note's text cannot tell which images it has. A renamed
	 * note takes them along under the keys they have, with the path those are made from: the address of a web
	 * image, which the key for the new path needs, is only in the text. They get that key once it is read.
	 */
	private keepUnmatched({ fromNote, toNote, unmatched }: AlignmentMatcher) {
		const from = this.cache[fromNote];
		if (from && fromNote !== toNote) {
			const to = (this.cache[toNote] ??= {});
			for (const key of unmatched) {
				if (from[key]) to[key] = { madeFrom: fromNote, ...from[key] };
			}
		}
		unmatched.clear();
	}

	/**
	 * Matches a note's saved alignments to the images in the vault: first the images the note
	 * links to, which usually match every entry, then every image. getImageHash() is bypassed
	 * deliberately: its getRelativePath() call scans all vault files every time.
	 */
	private matchVaultImages(matcher: AlignmentMatcher, linkedPaths: string[] | null, images: VaultImages) {
		for (const linkedPath of linkedPaths ?? []) {
			if (matcher.unmatched.size === 0) return;
			if (images.paths.has(linkedPath)) matcher.match(linkedPath, true);
		}
		// Older keys are only tried for linked images, so this scan hashes each image
		// once. If the note's links are not indexed yet, try them here as well
		for (const file of images.files) {
			if (matcher.unmatched.size === 0) return;
			matcher.match(file.path, !linkedPaths);
		}
	}

	/**
	 * Matches a note's saved alignments to the images its text, or that of a note it embeds, gives by address:
	 * web images and data: URLs, in Markdown links and <img> tags. Only the text has them: no vault file does
	 */
	private async matchAddressedImages(matcher: AlignmentMatcher, note: TFile) {
		if (matcher.unmatched.size === 0) return;
		try {
			const content = await this.app.vault.cachedRead(note);
			for await (const { link } of this.imageLinksIn(note.path, content)) {
				if (matcher.unmatched.size === 0) return;
				const keyPath = addressKeyPath(link.path);
				if (keyPath !== null) matcher.match(keyPath, true, link.path);
			}
		} catch {
			// A canvas only partly synced, say, or a note or embedded note that cannot be read, does not tell which
			// images it has: none is taken for gone
			this.keepUnmatched(matcher);
		}
	}

	/**
	 * The image links in a note's text, or a canvas's cards, and in the notes it embeds or its cards show, each
	 * with the note it is in: an image's alignment is saved for the note it is shown in, wherever its link is.
	 * Those in code, or in a part of an embedded note that is not shown, too: they decide what stays saved, not
	 * what is changed. Rejects when an embedded note cannot be read, or a canvas's file is no JSON.
	 *
	 * @param content - The text of the note itself
	 */
	private async *imageLinksIn(notePath: string, content: string): AsyncGenerator<{ from: string; link: ImageLink }> {
		const { vault } = this.app;
		// The note, and those it embeds, which this loop adds as it finds them
		const paths = new Set([notePath]);
		for (const from of paths) {
			let text = content;
			if (from !== notePath) {
				const file = vault.getAbstractFileByPath(from);
				if (!(file instanceof TFile)) continue;
				text = await vault.cachedRead(file);
			}
			const { texts, notes }: CanvasCards = isCanvas(from) ? canvasCards(text) : { texts: [text], notes: [] };
			for (const { path } of notes) paths.add(path);
			for (const link of texts.flatMap((shown) => this.extractImageLinks(shown))) {
				const embedded = addressKeyPath(link.path) === null ? this.linkedFile(from, link) : null;
				if (embedded?.path.endsWith(".md")) paths.add(embedded.path);
				else yield { from, link };
			}
		}
	}

	private listVaultImages(): VaultImages {
		// Listed and filtered once, instead of re-scanning the whole vault for every saved key
		// (which made cleanup O(entries x files) and blocked the main thread in large vaults)
		const files = this.app.vault.getFiles().filter((file) =>
			this.supportedImageFormats.isSupported(undefined, file.name)
		);
		return { files, paths: new Set(files.map((file) => file.path)) };
	}

	private linkedPaths(...notePaths: string[]): string[] | null {
		const { resolvedLinks } = this.app.metadataCache;
		for (const notePath of notePaths) {
			const linked = resolvedLinks?.[notePath];
			if (linked) return Object.keys(linked);
		}
		return null;
	}

	public async cleanCache() {
		await this.lock.acquire("cacheCleanup", async () => {
			const cleanupStart = Date.now();
			const images = this.listVaultImages();

			for (const notePath of Object.keys(this.cache)) {
				const noteFile = this.app.vault.getAbstractFileByPath(notePath);
				if (!noteFile) {
					delete this.cache[notePath];
					continue;
				}
				// An entry is kept when an existing image, or a web image or data: URL the note's
				// text gives, hashes to it in this note's context
				const matcher = this.matchSavedAlignments(notePath, notePath);
				this.matchVaultImages(matcher, this.linkedPaths(notePath), images);
				if (noteFile instanceof TFile) await this.matchAddressedImages(matcher, noteFile);
				this.applyMatches(matcher, true);
			}

			await this.saveCache();
			console.debug(`Cache cleanup time: ${Date.now() - cleanupStart}ms`);
			console.debug("Cache cleaned:", this.cache);
		});
	}

	/**
	 * Moves a renamed or moved note's saved alignments to its new path. Each key includes the
	 * note's path, so each entry gets a new key, from the path of the image it matches. Entries
	 * that match no image are dropped, as cleanup would.
	 */
	private async moveNoteAlignments(note: TFile, oldPath: string) {
		if (!this.cache[oldPath] || oldPath === note.path) return;
		const matcher = this.matchSavedAlignments(oldPath, note.path);
		this.matchVaultImages(matcher, this.linkedPaths(note.path, oldPath), this.listVaultImages());
		// Before anything is awaited, so the note's images find their alignment under the new path
		this.applyMatches(matcher, false);
		// Web images and data: URLs: only the note's text has them
		await this.matchAddressedImages(matcher, note);
		this.applyMatches(matcher, true);
		await this.saveCache();
	}

	public async validateNoteCache(notePath: string, noteContent: string) {
		// console.log("------------------------------------");
		// console.log(`validateNoteCache called for: ${notePath}`);
		// console.log("Note content:", noteContent);

		await this.lock.acquire("validateCache", async () => {
			// // if simply resizing the image no need to validate, this place is only to remove from cache
			// if (this.imageResizer.resizeState.isDragging || this.imageResizer.resizeState.isResizing || this.imageResizer.resizeState.isScrolling) {
			//     return;
			// }

			// **Early exit if no cache for the note**
			if (!this.cache[notePath]) {
				// console.log(`No cache found for note: ${notePath}`);
				// console.log("------------------------------------");
				return;
			}

			// **Extract image links and exit early if none are found**
			const imageLinks = this.extractImageLinks(noteContent);
			if (imageLinks.length === 0) {
				// console.log(`No image links found in note: ${notePath}`);
				// If the cache exists but there are no images, we should clear the cache for this note.
				if (this.cache[notePath]) {
					delete this.cache[notePath];
					await this.saveCache();
				}
				// console.log("------------------------------------");
				return;
			}

			// Those saved while an embedded note is read are not looked at
			const cachedImages = Object.keys(this.cache[notePath]);

			// The keys the note's images have, and the keys older versions saved them under. A data: URL has no
			// older key, and a pasted image's can be hundreds of KB to hash
			const imageHashes = new Set<string>();
			const keyNotePaths = this.keyNotePaths(notePath);
			try {
				for await (const { from, link } of this.imageLinksIn(notePath, noteContent)) {
					const keyPath = this.resolveLink(from, link).path;
					for (const path of [keyPath, ...this.olderKeyPaths(keyPath, link.path)]) {
						for (const madeFrom of keyNotePaths) imageHashes.add(alignmentKey(madeFrom, path));
					}
				}
			} catch {
				// An embedded note that cannot be read does not tell which images it has: none is taken for gone
				return;
			}
			// The note was deleted or renamed meanwhile
			if (!this.cache[notePath]) return;

			// Find cached images that are no longer in the note
			const imagesToRemove = cachedImages.filter(
				(cachedImageHash) => !imageHashes.has(cachedImageHash)
			);
			// console.log("Images to remove (hashes):", imagesToRemove);

			// Remove orphaned entries
			for (const imageToRemoveHash of imagesToRemove) {
				// console.log(`Removing orphaned image entry: ${imageToRemoveHash} from note: ${notePath}`);
				delete this.cache[notePath][imageToRemoveHash];
			}

			// If no images left in cache for this note, remove the note entry
			if (Object.keys(this.cache[notePath]).length === 0) {
				// console.log(`Removing note entry from cache (no images left): ${notePath}`);
				delete this.cache[notePath];
			}

			await this.saveCache();
			// console.log("Cache after validation:", this.cache);
			// console.log("------------------------------------");
		});
	}

	/**
	 * What a note's link names. path: an image's key path, which is its vault path, resolved as Obsidian
	 * resolves the link from the note, or its address, as a web image or a data: URL has; or an embedded
	 * note's path. subpath: the link's #part, with its "#", as in ![[image.png#part|200]] or
	 * ![[Note#Heading]], or none.
	 */
	private resolveLink(notePath: string, link: ImageLink): { path: string; subpath: string } {
		const address = addressKeyPath(link.path);
		if (address !== null) return { path: address, subpath: "" };
		const target = withoutTableEscape(link.path);
		const [linkpath] = target.split("#");
		const subpath = decodedLink(target.slice(linkpath.length));
		return { path: this.linkedFile(notePath, link)?.path ?? this.getRelativePath(decodedLink(linkpath)), subpath };
	}

	/**
	 * The file a link names, as Obsidian finds it from the note, or null. A Markdown link's path is decoded, and a
	 * wikilink's is as written: with "a b.png" and "a%20b.png" in the vault, ![](a%20b.png) shows the first and
	 * ![[a%20b.png]] the second. The other reading is tried too, for a link Obsidian finds no file for.
	 */
	private linkedFile(notePath: string, { path, wiki }: ImageLink): TFile | null {
		const { metadataCache } = this.app;
		const [linkpath] = withoutTableEscape(path).split("#");
		const readings = wiki ? [linkpath, decodedLink(linkpath)] : [decodeMarkdownPath(linkpath), linkpath];
		for (const reading of new Set(readings)) {
			const file = metadataCache.getFirstLinkpathDest?.(reading, notePath);
			if (file) return file;
		}
		return null;
	}

	/**
	 * The paths of the images a note's text links to, as written: a Markdown link's path as Obsidian
	 * reads it, with brackets, in <…> (without them) or before a title, a wikilink's, and an HTML
	 * <img> tag's src, as the browser reads it. A path read up to its first ")", as the plugin did,
	 * named no image the note shows, so its saved alignment was deleted (#565). <img> tags were left
	 * out, so the alignment of each one was deleted when another file was deleted or renamed with the
	 * note open, and at the hourly cleanup a pasted Base64 image's and a web image's tag's.
	 */
	private extractImageLinks(content: string): ImageLink[] {
		const markdownLinks = findMarkdownImageLinks(content).map(({ path }) => ({ path, wiki: false }));
		const wikiLinks = [...content.matchAll(/!\[\[([^\]]+?)(?:\|[^\]]+?)?\]\]/g)].map((match) => ({ path: match[1], wiki: true }));
		const htmlTags = findHtmlImageTags(content).flatMap(({ src }) => (src ? [{ path: src, wiki: false }] : []));
		return [...markdownLinks, ...wikiLinks, ...htmlTags];
	}

	// Add method to remove cache for specific image
	public async removeImageFromCache(notePath: string, imageSrc: string) {
		// Remove from in-memory cache SYNCHRONOUSLY (outside lock) for immediate UI consistency.
		// Same rationale as saveImageAlignmentToCache - see comments there.
		const imageHash = this.getImageHash(notePath, imageSrc);
		const wasRemoved = this.removeImageFromCacheInternal(notePath, imageHash);

		// Only queue disk save if something was actually removed
		if (wasRemoved) {
			await this.lock.acquire("cacheOperation", async () => {
				await this.saveCache();
			});
		}
	}

	// Add method to remove cache for specific note
	public removeNoteFromCache(notePath: string): void {
		void this.lock
			.acquire("cacheOperation", async () => {
				if (this.cache[notePath]) {
					delete this.cache[notePath];
					await this.saveCache();
				}
			})
			.catch((error) => {
				console.error("Failed to remove note from cache:", error);
			});
	}

	scheduleCacheCleanup() {
		// Clear any existing interval
		if (this.cleanupIntervalId) {
			window.clearInterval(this.cleanupIntervalId);
		}

		const interval =
			this.plugin.settings.imageAlignmentCacheCleanupInterval;
		if (interval > 0) {
			this.cleanupIntervalId = window.setInterval(() => {
				void this.cleanCache();
			}, interval);
		}
	}

	public cleanupObserver() {
		this.alignmentObserver?.disconnect();
		this.alignmentObserver = null;
		this.workspaceEventRefs.forEach((eventRef) => {
			this.app.workspace.offref(eventRef);
		});
		this.workspaceEventRefs = [];
	}

	onunload() {
		// Stop aligning images as they are drawn
		this.cleanupObserver();

		// Unregister all events from the emitter they were registered on.
		// These refs come from app.vault.on(...); using workspace.offref(ref) is a no-op for vault refs.
		this.eventRefs.forEach((eventRef) => {
			this.app.vault.offref(eventRef);
		});
		this.eventRefs = [];

		// Clear interval
		if (this.cleanupIntervalId) {
			window.clearInterval(this.cleanupIntervalId);
			this.cleanupIntervalId = null;
		}

		// Cleanup imageAlignment component
		if (this.imageAlignment) {
			this.imageAlignment.onunload();
		}

		// Clear other references
		this.cache = {};
		this.imageStates.clear();
		this.alignableImages.clear();
		this.debouncedValidateNoteCache?.cancel(); // Cancel any pending debounced operation
	}
}

/** An image's link in a note's text: its path as written, and whether it is a wikilink, whose path is not encoded */
interface ImageLink {
	path: string;
	wiki: boolean;
}

/** A link as it is outside a table, where a "|" is escaped, which leaves a trailing "\" */
const withoutTableEscape = (link: string) => link.replace(/\\$/, "");

/** A link's path or #part, URI-decoded, or as it is with a literal % in it */
function decodedLink(text: string): string {
	try {
		return decodeURIComponent(text);
	} catch {
		return text;
	}
}

// MurmurHash3 (32-bit)
// - For quick hashing of relative image paths
function murmurHash3128(key: string, seed: number): string {
	let h1 = seed >>> 0;
	let h2 = seed >>> 0;
	let h3 = seed >>> 0;
	let h4 = seed >>> 0;

	const c1 = 0x87c37b91;
	const c2 = 0x4cf5ad43;

	const { length } = key;
	const nblocks = length >>> 4; // for performance use bitshift instead of equivalent Math.floor(length / 16)

	for (let i = 0; i < nblocks; i++) {
		const i16 = i * 16;

		let k1 =
			(key.charCodeAt(i16) & 0xff) |
			((key.charCodeAt(i16 + 1) & 0xff) << 8) |
			((key.charCodeAt(i16 + 2) & 0xff) << 16) |
			((key.charCodeAt(i16 + 3) & 0xff) << 24);

		let k2 =
			(key.charCodeAt(i16 + 4) & 0xff) |
			((key.charCodeAt(i16 + 5) & 0xff) << 8) |
			((key.charCodeAt(i16 + 6) & 0xff) << 16) |
			((key.charCodeAt(i16 + 7) & 0xff) << 24);

		let k3 =
			(key.charCodeAt(i16 + 8) & 0xff) |
			((key.charCodeAt(i16 + 9) & 0xff) << 8) |
			((key.charCodeAt(i16 + 10) & 0xff) << 16) |
			((key.charCodeAt(i16 + 11) & 0xff) << 24);

		let k4 =
			(key.charCodeAt(i16 + 12) & 0xff) |
			((key.charCodeAt(i16 + 13) & 0xff) << 8) |
			((key.charCodeAt(i16 + 14) & 0xff) << 16) |
			((key.charCodeAt(i16 + 15) & 0xff) << 24);

		k1 = Math.imul(k1, c1);
		k1 = (k1 << 15) | (k1 >>> 17);
		k1 = Math.imul(k1, c2);
		h1 ^= k1;

		h1 = (h1 << 19) | (h1 >>> 13);
		h1 = (Math.imul(h1, 5) + 0xe6546b64) >>> 0;

		k2 = Math.imul(k2, c1);
		k2 = (k2 << 15) | (k2 >>> 17);
		k2 = Math.imul(k2, c2);
		h2 ^= k2;

		h2 = (h2 << 17) | (h2 >>> 15);
		h2 = (Math.imul(h2, 5) + 0xe6546b64) >>> 0;

		k3 = Math.imul(k3, c1);
		k3 = (k3 << 15) | (k3 >>> 17);
		k3 = Math.imul(k3, c2);
		h3 ^= k3;

		h3 = (h3 << 15) | (h3 >>> 17);
		h3 = (Math.imul(h3, 5) + 0xe6546b64) >>> 0;

		k4 = Math.imul(k4, c1);
		k4 = (k4 << 15) | (k4 >>> 17);
		k4 = Math.imul(k4, c2);
		h4 ^= k4;

		h4 = (h4 << 13) | (h4 >>> 19);
		h4 = (Math.imul(h4, 5) + 0xe6546b64) >>> 0;
	}

	// Tail handling for remaining bytes
	let k1 = 0;
	let k2 = 0;
	let k3 = 0;
	let k4 = 0;
	const tailStart = nblocks * 16;
	const tailLen = length % 16;

	if (tailLen > 0) {
		switch (tailLen) {
			case 15:
				k4 ^= (key.charCodeAt(tailStart + 14) & 0xff) << 16; // fallthrough
			case 14:
				k4 ^= (key.charCodeAt(tailStart + 13) & 0xff) << 8; // fallthrough
			case 13:
				k4 ^= (key.charCodeAt(tailStart + 12) & 0xff) << 0;
				k4 = Math.imul(k4, c1);
				k4 = (k4 << 15) | (k4 >>> 17);
				k4 = Math.imul(k4, c2);
				h4 ^= k4; // fallthrough
			case 12:
				k3 ^= (key.charCodeAt(tailStart + 11) & 0xff) << 24; // fallthrough
			case 11:
				k3 ^= (key.charCodeAt(tailStart + 10) & 0xff) << 16; // fallthrough
			case 10:
				k3 ^= (key.charCodeAt(tailStart + 9) & 0xff) << 8; // fallthrough
			case 9:
				k3 ^= (key.charCodeAt(tailStart + 8) & 0xff) << 0;
				k3 = Math.imul(k3, c1);
				k3 = (k3 << 15) | (k3 >>> 17);
				k3 = Math.imul(k3, c2);
				h3 ^= k3; // fallthrough
			case 8:
				k2 ^= (key.charCodeAt(tailStart + 7) & 0xff) << 24; // fallthrough
			case 7:
				k2 ^= (key.charCodeAt(tailStart + 6) & 0xff) << 16; // fallthrough
			case 6:
				k2 ^= (key.charCodeAt(tailStart + 5) & 0xff) << 8; // fallthrough
			case 5:
				k2 ^= (key.charCodeAt(tailStart + 4) & 0xff) << 0;
				k2 = Math.imul(k2, c1);
				k2 = (k2 << 15) | (k2 >>> 17);
				k2 = Math.imul(k2, c2);
				h2 ^= k2; // fallthrough
			case 4:
				k1 ^= (key.charCodeAt(tailStart + 3) & 0xff) << 24; // fallthrough
			case 3:
				k1 ^= (key.charCodeAt(tailStart + 2) & 0xff) << 16; // fallthrough
			case 2:
				k1 ^= (key.charCodeAt(tailStart + 1) & 0xff) << 8; // fallthrough
			case 1:
				k1 ^= (key.charCodeAt(tailStart + 0) & 0xff) << 0;
				k1 = Math.imul(k1, c1);
				k1 = (k1 << 15) | (k1 >>> 17);
				k1 = Math.imul(k1, c2);
				h1 ^= k1;
		}
	}

	// Finalization
	h1 ^= length;
	h2 ^= length;
	h3 ^= length;
	h4 ^= length;

	h1 = (h1 + h2) >>> 0;
	h1 = (h1 + h3) >>> 0;
	h1 = (h1 + h4) >>> 0;
	h2 = (h2 + h1) >>> 0;
	h2 = (h2 + h3) >>> 0;
	h2 = (h2 + h4) >>> 0;
	h3 = (h3 + h1) >>> 0;
	h3 = (h3 + h2) >>> 0;
	h3 = (h3 + h4) >>> 0;
	h4 = (h4 + h1) >>> 0;
	h4 = (h4 + h2) >>> 0;
	h4 = (h4 + h3) >>> 0;

	h1 ^= h1 >>> 16;
	h1 = Math.imul(h1, 0x85ebca6b);
	h1 ^= h1 >>> 13;
	h1 = Math.imul(h1, 0xc2b2ae35);
	h1 ^= h1 >>> 16;
	h2 ^= h2 >>> 16;
	h2 = Math.imul(h2, 0x85ebca6b);
	h2 ^= h2 >>> 13;
	h2 = Math.imul(h2, 0xc2b2ae35);
	h2 ^= h2 >>> 16;
	h3 ^= h3 >>> 16;
	h3 = Math.imul(h3, 0x85ebca6b);
	h3 ^= h3 >>> 13;
	h3 = Math.imul(h3, 0xc2b2ae35);
	h3 ^= h3 >>> 16;
	h4 ^= h4 >>> 16;
	h4 = Math.imul(h4, 0x85ebca6b);
	h4 ^= h4 >>> 13;
	h4 = Math.imul(h4, 0xc2b2ae35);
	h4 ^= h4 >>> 16;

	return `${(h4 >>> 0).toString(16).padStart(8, "0")}${(h3 >>> 0)
		.toString(16)
		.padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}${(
		h1 >>> 0
	)
		.toString(16)
		.padStart(8, "0")}`;
}
