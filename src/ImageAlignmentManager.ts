import {
	App,
	Menu,
	TFile,
	EventRef,
	FileSystemAdapter,
	debounce,
	Debouncer,
	normalizePath,
} from "obsidian";
import { ImageAlignment, ImageAlignmentOptions } from "./ImageAlignment";
import { ImageAlignmentObserver } from "./ImageAlignmentObserver";
import { AlignableImages } from "./AlignableImages";
import { AsyncLock } from "./AsyncLock";
import ImageConverterPlugin from "./main";
import { SupportedImageFormats } from "./SupportedImageFormats";
import { findMarkdownImageLinks } from "./utils/markdownImageLinks";
import { findHtmlImageTags } from "./utils/htmlImageTag";
import { diskPathInAddress, vaultAddressPrefix, vaultPathOfMobileAddress } from "./utils/vaultAddress";
// import { ImageResizer } from './ImageResizer';

export interface ImagePositionData {
	position: "left" | "center" | "right" | "none";
	width?: string;
	height?: string;
	wrap: boolean;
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
	match: (keyPath: string, checkLegacy: boolean) => void;
};

type VaultImages = { files: TFile[]; paths: Set<string> };

// Web images are keyed by their URL, as getRelativePath() returns it
const isWebUrl = (src: string) => src.startsWith("http://") || src.startsWith("https://");

/**
 * The key path of an image no vault file holds, from its address alone: a web image's URL, or a data: URL
 * cut at its first "?", as an <img> tag "Copy as Base64 encoded image" pastes has. Null for a path. One
 * definition for getRelativePath(), which saves alignments under it, and for the checks that keep them
 */
const addressKeyPath = (src: string): string | null => {
	if (isWebUrl(src)) return src;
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
					if (file.extension === "md") {
						// Renaming or moving a note: its saved alignments move to keys for its new path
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
		const storedHash = this.findStoredImageHash(notePath, relativeImageSrc);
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
	 * version saved it under (olderKeyPaths()).
	 */
	private findStoredImageHash(
		notePath: string,
		relativePath: string
	): string | undefined {
		const noteCache = this.cache[notePath];
		if (!noteCache) return undefined;

		const imageHash = alignmentKey(notePath, relativePath);
		if (noteCache[imageHash]) return imageHash;
		for (const keyPath of this.olderKeyPaths(relativePath)) {
			const olderHash = alignmentKey(notePath, keyPath);
			if (noteCache[olderHash]) return olderHash;
		}
		return undefined;
	}

	/**
	 * The key paths older versions saved a vault image's alignment under, besides its vault path: on Windows,
	 * "/" + the vault path, as getRelativePath() kept the separator after the vault folder; the path on disk,
	 * where that differs (diskPathInAddress()), on Windows with that "/" too; on the mobile apps, the image's
	 * address there, as it is (Android's, taken for a web image's URL) and without its "?" part (iOS's). None for
	 * a web image or a data: URL.
	 */
	private olderKeyPaths(keyPath: string): string[] {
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
		const storedHash = this.findStoredImageHash(notePath, relativePath);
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
			if (this.findStoredImageHash(notePath, normalizedSrc)) {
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

	private isImageKeyPath(keyPath: string): boolean {
		if (!keyPath) return false;
		if (/^data:image\//i.test(keyPath) || /^https?:\/\//i.test(keyPath)) return true;
		return this.supportedImageFormats.isSupported(undefined, keyPath);
	}

	/**
	 * Reads a markdown note and returns deduplicated canonical image key paths
	 * (including off-screen / unrendered images not yet present in `this.cache`).
	 */
	private async discoverNoteImageKeys(notePath: string): Promise<string[]> {
		const { vault } = this.app;
		if (!notePath || typeof vault.getAbstractFileByPath !== "function" || typeof vault.cachedRead !== "function") return [];

		const file = vault.getAbstractFileByPath(notePath);
		if (!file || (file as TFile).extension !== "md") return [];

		const content = await vault.cachedRead(file as TFile);
		if (!content.includes("![") && !content.toLowerCase().includes("<img")) return [];

		const links = this.extractImageLinks(content);
		if (links.length === 0) return [];

		const keyPaths = this.linkedImageKeyPaths(notePath, links);
		const unique = new Set<string>();
		for (const keyPath of keyPaths) {
			if (this.isImageKeyPath(keyPath)) {
				unique.add(keyPath);
			}
		}
		return Array.from(unique);
	}

	/**
	 * Toggles text wrapping for all images in a note (including off-screen / unrendered images).
	 * If any aligned or uncached image is unwrapped, wraps all of them; otherwise unwraps all of them.
	 * Saved entries remain normal cache entries so individual images can be toggled afterwards.
	 */
	public async toggleWrapForNote(notePath: string): Promise<{ wrapped: boolean; count: number }> {
		if (!notePath) return { wrapped: false, count: 0 };

		// Read note outside cacheOperation lock to avoid blocking concurrent cache reads/writes
		const discoveredKeys = await this.discoverNoteImageKeys(notePath);
		const defaultAlign = this.plugin.settings.imageAlignmentDefaultAlignment;
		const fallbackPos = defaultAlign && defaultAlign !== "none" ? defaultAlign : null;

		const result = await this.lock.acquire("cacheOperation", async () => {
			const noteCache = this.cache[notePath] ?? {};
			const aligned = Object.entries(noteCache).filter(([, entry]) => entry.position !== "none");
			const uncachedKeys = fallbackPos
				? discoveredKeys.filter((keyPath) => !this.findStoredImageHash(notePath, keyPath))
				: [];

			if (aligned.length === 0 && uncachedKeys.length === 0) {
				return { wrapped: false, count: 0 };
			}

			const shouldWrap = aligned.some(([, entry]) => !entry.wrap) || uncachedKeys.length > 0;
			for (const [imageHash, entry] of aligned) {
				this.setAlignmentInCacheInternal(notePath, imageHash, {
					...entry,
					wrap: shouldWrap,
				});
			}

			if (fallbackPos) {
				for (const keyPath of uncachedKeys) {
					const imageHash = alignmentKey(notePath, keyPath);
					this.setAlignmentInCacheInternal(notePath, imageHash, {
						position: fallbackPos,
						width: "",
						height: "",
						wrap: shouldWrap,
					});
				}
			}

			await this.saveCache();
			return { wrapped: shouldWrap, count: aligned.length + uncachedKeys.length };
		});

		if (result.count > 0) {
			await this.applyAlignmentsToNote(notePath);
		}
		return result;
	}

	/**
	 * Applies a wrap setting to all aligned images across the vault, and when enabling wrap
	 * with a default alignment set, also discovers and wraps uncached images in unopened notes
	 * and off-screen areas of long notes.
	 * Saved entries remain normal cache entries so individual images can be toggled afterwards.
	 */
	public async applyWrapToAllImages(wrap: boolean): Promise<{ noteCount: number; imageCount: number }> {
		const defaultAlign = this.plugin.settings.imageAlignmentDefaultAlignment;
		const fallbackPos = defaultAlign && defaultAlign !== "none" ? defaultAlign : null;

		// Scan vault markdown files outside cacheOperation lock
		const discoveredByNote = new Map<string, string[]>();
		if (wrap && fallbackPos && typeof this.app.vault.getMarkdownFiles === "function" && typeof this.app.vault.cachedRead === "function") {
			const files = this.app.vault.getMarkdownFiles();
			for (const file of files) {
				const keys = await this.discoverNoteImageKeys(file.path);
				if (keys.length > 0) {
					discoveredByNote.set(file.path, keys);
				}
			}
		}

		const result = await this.lock.acquire("cacheOperation", async () => {
			const updatedNotes = new Set<string>();
			let imageCount = 0;

			for (const [notePath, noteCache] of Object.entries(this.cache)) {
				for (const [imageHash, entry] of Object.entries(noteCache)) {
					if (entry.position === "none" || entry.wrap === wrap) continue;
					this.setAlignmentInCacheInternal(notePath, imageHash, {
						...entry,
						wrap,
					});
					imageCount++;
					updatedNotes.add(notePath);
				}
			}

			if (wrap && fallbackPos) {
				for (const [notePath, keys] of discoveredByNote.entries()) {
					for (const keyPath of keys) {
						if (this.findStoredImageHash(notePath, keyPath)) continue;
						const imageHash = alignmentKey(notePath, keyPath);
						this.setAlignmentInCacheInternal(notePath, imageHash, {
							position: fallbackPos,
							width: "",
							height: "",
							wrap: true,
						});
						imageCount++;
						updatedNotes.add(notePath);
					}
				}
			}

			if (imageCount > 0) {
				await this.saveCache();
			}
			return { noteCount: updatedNotes.size, imageCount };
		});

		if (result.imageCount > 0) {
			const activeFile = this.app.workspace.getActiveFile();
			if (activeFile) {
				await this.applyAlignmentsToNote(activeFile.path);
			}
		}
		return result;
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

		// A web image's URL, as it is, or a data: URL: no vault file to look for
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

	private getImagesForNote(notePath: string): HTMLImageElement[] {
		const roots = this.getImageRootsForNote(notePath);
		if (roots.length === 0) {
			return Array.from(activeDocument.querySelectorAll("img"));
		}

		const images: HTMLImageElement[] = [];
		const seen = new Set<HTMLImageElement>();
		for (const root of roots) {
			for (const img of Array.from(root.querySelectorAll("img"))) {
				if (!seen.has(img)) {
					seen.add(img);
					images.push(img);
				}
			}
		}

		return images;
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
	 * alignment, if there is one, which is then saved; the returned promise settles when it is.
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

		const {
			isImageAlignmentEnabled,
			imageAlignmentDefaultAlignment: defaultAlign,
			imageAlignmentDefaultWrap: defaultWrap,
		} = this.plugin.settings;
		const useDefault = isImageAlignmentEnabled && defaultAlign && defaultAlign !== "none";
		// Asked only when an alignment could apply: in Reading view it may read the note's text
		if (this.cache[notePath] || useDefault) {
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

		if (useDefault) {
			const wrap = Boolean(defaultWrap);
			this.imageAlignment.applyAlignmentToImage(img, { position: defaultAlign, wrap });
			return this.ensureDefaultAlignment(notePath, src, defaultAlign, wrap).catch((error) => {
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
	 * older version saved under another key for a vault image (olderKeyPaths()) moves to the current key.
	 */
	private matchSavedAlignments(fromNote: string, toNote: string): AlignmentMatcher {
		const unmatched = new Set(Object.keys(this.cache[fromNote] ?? {}));
		const moves = new Map<string, string>();
		const legacyMoves = new Map<string, string>();
		const match = (keyPath: string, checkLegacy: boolean) => {
			const key = alignmentKey(fromNote, keyPath);
			const target = fromNote === toNote ? key : alignmentKey(toNote, keyPath);
			if (unmatched.delete(key)) moves.set(key, target);
			if (!checkLegacy) return;

			for (const olderPath of this.olderKeyPaths(keyPath)) {
				const legacyKey = alignmentKey(fromNote, olderPath);
				if (unmatched.delete(legacyKey)) legacyMoves.set(legacyKey, target);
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
	 * Matches a note's saved alignments to the images its text gives by address: web images and data:
	 * URLs, in Markdown links and <img> tags. Only the text has them: no vault file does
	 */
	private async matchAddressedImages(matcher: AlignmentMatcher, note: TFile) {
		if (matcher.unmatched.size === 0) return;
		let content: string;
		try {
			content = await this.app.vault.cachedRead(note);
		} catch {
			return;
		}
		for (const link of this.extractImageLinks(content)) {
			if (matcher.unmatched.size === 0) return;
			const keyPath = addressKeyPath(link);
			if (keyPath !== null) matcher.match(keyPath, false);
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

			const cachedImages = Object.keys(this.cache[notePath]);

			// The keys the note's images have, and the keys older versions saved a vault image's under. A web
			// image or data: URL has no older key, and a pasted image's data: URL can be hundreds of KB to hash
			const imageHashes = this.linkedImageKeyPaths(notePath, imageLinks).flatMap((keyPath) =>
				[keyPath, ...this.olderKeyPaths(keyPath)].map((path) => alignmentKey(notePath, path))
			);

			// Find cached images that are no longer in the note
			const imagesToRemove = cachedImages.filter(
				(cachedImageHash) => !imageHashes.includes(cachedImageHash)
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
	 * The key paths of the images a note links to: each image's vault path, resolved as Obsidian
	 * resolves the link from the note, or its address, as a web image or a data: URL has. A link's
	 * #subpath, as in ![[image.png#part|200]], is not part of the image's path.
	 */
	private linkedImageKeyPaths(notePath: string, links: string[]): string[] {
		return links.map((link) => {
			const address = addressKeyPath(link);
			if (address !== null) return address;
			// A "|" escaped in a table leaves a trailing "\"
			const [linkpath] = link.replace(/\\$/, "").split("#");
			let decoded = linkpath;
			try {
				decoded = decodeURIComponent(linkpath);
			} catch {
				// a literal % in the name
			}
			const { metadataCache } = this.app;
			const file =
				metadataCache.getFirstLinkpathDest?.(linkpath, notePath) ??
				(decoded !== linkpath ? metadataCache.getFirstLinkpathDest?.(decoded, notePath) : null);
			return file ? file.path : this.getRelativePath(decoded);
		});
	}

	/**
	 * The paths of the images a note's text links to, as written: a Markdown link's path as Obsidian
	 * reads it, with brackets, in <…> (without them) or before a title, a wikilink's, and an HTML
	 * <img> tag's src, as the browser reads it. A path read up to its first ")", as the plugin did,
	 * named no image the note shows, so its saved alignment was deleted (#565). <img> tags were left
	 * out, so the alignment of each one was deleted when another file was deleted or renamed with the
	 * note open, and at the hourly cleanup a pasted Base64 image's and a web image's tag's.
	 */
	private extractImageLinks(content: string): string[] {
		const markdownLinks = findMarkdownImageLinks(content).map((link) => link.path);
		const wikiLinks = [...content.matchAll(/!\[\[([^\]]+?)(?:\|[^\]]+?)?\]\]/g)].map((match) => match[1]);
		const htmlTags = findHtmlImageTags(content).flatMap((tag) => (tag.src ? [tag.src] : []));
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
