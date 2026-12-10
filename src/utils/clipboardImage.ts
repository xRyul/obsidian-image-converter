import { App, TFile, arrayBufferToBase64, requestUrl } from "obsidian";
import * as png from "../metadata/containers/png";
import { parseExifBlock, readOrientation } from "../metadata/ExifBlock";

/**
 * The image for the copy items of the image's right-click menu, "Copy image" and "Copy as Base64
 * encoded image". Both need a PNG: the clipboard takes no other image format.
 *
 * They read the image's bytes rather than load its address in the page. To read an image the page
 * loaded, a canvas needs it loaded with CORS, and that fails in two cases:
 * - Where app://, the scheme of the vault's images, is not registered as one that allows CORS
 *   requests, Chromium refuses them: Arch Linux's Obsidian 1.11.4 to 1.12.7 on Electron 39, which
 *   Omarchy installs, for one (#425).
 * - A web image whose server sends no CORS headers, as many don't.
 *
 * A PNG is copied without its metadata, as drawing it would leave it out: see bytesToPng.
 */

const isWebAddress = (src: string) => /^https?:\/\//i.test(src);

/**
 * True for an address on the page's own origin. Obsidian on Android gives the vault's images such
 * addresses (http://localhost/_capacitor_file_/…): the page reads those itself, with no CORS rule in
 * the way, so they need no download.
 */
function isOwnOrigin(src: string): boolean {
	try {
		return new URL(src, location.href).origin === location.origin;
	} catch {
		return false;
	}
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

function headerValue(headers: Record<string, string>, name: string): string {
	const key = Object.keys(headers).find((header) => header.toLowerCase() === name);
	return key ? headers[key] : "";
}

/**
 * The bytes of the image an <img> in a note shows, read without loading its address in the page: a
 * vault image's file, read through the vault, or a web image, downloaded through Obsidian, which no
 * CORS rule stops. Null when it can do neither, such as for a data: or blob: address, an address on
 * the page's own origin, or an image it finds no file for: the page loads those itself.
 * @param vaultPathOf - Gives the vault path of the file an <img> shows, or null.
 * @throws When the image's vault file is there but cannot be read: loading its address would read
 *   the same file, and fail too, or with a CORS error that hides why.
 */
export async function readShownImage(
	app: App,
	img: HTMLImageElement,
	vaultPathOf: (img: HTMLImageElement) => string | null
): Promise<Blob | null> {
	const src = img.getAttribute("src") ?? "";
	if (isWebAddress(src)) {
		if (isOwnOrigin(src)) return null;
		try {
			const response = await requestUrl({ url: src });
			// A type the page needs for an SVG; it reads other images' type from their bytes
			return new Blob([response.arrayBuffer], { type: headerValue(response.headers, "content-type") });
		} catch (error) {
			console.warn("Could not download the image, so it is loaded from its address instead:", error);
			return null;
		}
	}
	if (/^(data|blob):/i.test(src)) return null;

	const path = vaultPathOf(img);
	const file = path ? app.vault.getAbstractFileByPath(path) : null;
	if (!(file instanceof TFile)) return null;
	let bytes: ArrayBuffer;
	try {
		bytes = await app.vault.readBinary(file);
	} catch (error) {
		throw new Error(`Could not read ${file.path}: ${messageOf(error)}`, { cause: error });
	}
	return new Blob([bytes], { type: file.extension.toLowerCase() === "svg" ? "image/svg+xml" : "" });
}

/**
 * Loads an address into an <img>, draws it on a canvas at its own size and returns a PNG of it.
 * @param crossOrigin - Load it with CORS. A canvas can only be read if an image from another origin
 *   was. An image from a blob: address the page made is from its own origin, and needs none.
 */
async function drawToPng(src: string, crossOrigin: boolean): Promise<Blob> {
	const image = new Image();
	if (crossOrigin) image.crossOrigin = "anonymous";
	try {
		await new Promise<void>((resolve, reject) => {
			image.onload = () => resolve();
			image.onerror = () => reject(new Error("The image did not load"));
			image.src = src;
		});
	} finally {
		image.onload = null;
		image.onerror = null;
	}

	const canvas = createEl("canvas");
	try {
		canvas.width = image.naturalWidth;
		canvas.height = image.naturalHeight;
		const context = canvas.getContext("2d");
		if (!context) throw new Error("Failed to get canvas context");
		context.drawImage(image, 0, 0);
		return await new Promise<Blob>((resolve, reject) => {
			canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Failed to create blob from canvas"))), "image/png");
		});
	} finally {
		// Let go of the canvas's pixels now, not when it is collected
		canvas.width = 0;
		canvas.height = 0;
	}
}

/**
 * A PNG of an image's bytes. A PNG is given as it is, less its metadata (see pngAsIs). Drawing it
 * would leave its metadata out too, but change its colours where it has a colour profile, and keep
 * only an animated PNG's first frame. Any other image is drawn on a canvas.
 */
export async function bytesToPng(bytes: Blob): Promise<Blob> {
	// The signature's 8 bytes first: any other image is drawn from the blob, and needs no copy of it
	if (png.matches(new Uint8Array(await bytes.slice(0, 8).arrayBuffer()))) {
		const asIs = pngAsIs(new Uint8Array(await bytes.arrayBuffer()));
		if (asIs) return new Blob([asIs], { type: "image/png" });
	}
	const url = URL.createObjectURL(bytes);
	try {
		return await drawToPng(url, false);
	} finally {
		URL.revokeObjectURL(url);
	}
}

/**
 * A PNG's bytes without its metadata: its text, where apps write descriptions and AI image
 * generators their prompts, its EXIF, which can hold where a photo was taken, and any chunk that
 * doesn't change how it looks (see png.withoutMetadata). Null when the PNG is to be drawn instead:
 * - Its EXIF Orientation turns it. The note shows it turned, and drawing it turns its pixels, as the
 *   plugin's strip-all metadata mode keeps Orientation for (see MetadataMode).
 * - Its chunks end early. The page draws what it can of it.
 */
function pngAsIs(data: Uint8Array): Uint8Array<ArrayBuffer> | null {
	try {
		const exif = png.readExif(data);
		const block = exif ? parseExifBlock(exif) : null;
		if (block && readOrientation(block) !== 1) return null;
		// a new array, on an ArrayBuffer of its own
		return png.withoutMetadata(data) as Uint8Array<ArrayBuffer>;
	} catch {
		return null;
	}
}

/**
 * The PNG to copy for the image an <img> in a note shows. It reads the image's bytes when it can (see
 * readShownImage), and otherwise loads the image's address with CORS, as for a data: address.
 * @throws when there is no image to copy.
 */
export async function shownImageToPng(
	app: App,
	img: HTMLImageElement,
	vaultPathOf: (img: HTMLImageElement) => string | null
): Promise<Blob> {
	const bytes = await readShownImage(app, img, vaultPathOf);
	return bytes ? bytesToPng(bytes) : drawToPng(img.src, true);
}

/** A data: URL of a PNG */
export async function pngToDataUrl(png: Blob): Promise<string> {
	return `data:image/png;base64,${arrayBufferToBase64(await png.arrayBuffer())}`;
}
