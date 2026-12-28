import { decodeEntities } from "./htmlImageTag";

export const isWebUrl = (src: string): boolean => src.startsWith("http://") || src.startsWith("https://");

// What new URL() leaves as it is, in all or part of an address, and Reading view percent-encodes
const LEFT_BY_URL = /%(?![\da-f]{2})|[[\]\\^`{|}]/gi;
// Of those, what an address Live Preview draws has not encoded, where Reading view's has
const NOT_ENCODED_IN_LIVE_PREVIEW = /%(?:5B|5D|7C|25(?![\da-f]{2}))/gi;

/**
 * One address for a web image, however its link writes it and Obsidian draws it. As of 1.16, Live Preview draws
 * a Markdown link's address as new URL() gives it, with an "&amp;" and a "%" on its own as they are. Reading
 * view decodes "&amp;" and percent-encodes more, "[" and "|" too, but leaves the host's capitals. An <img> tag's
 * address is drawn as written. Most addresses, and "é" in a link, come out as Obsidian draws them in both views.
 */
export function webAddressKey(address: string): string {
	try {
		return new URL(decodeEntities(address).replace(LEFT_BY_URL, (char) => encodeURIComponent(char))).href;
	} catch {
		// No URL, such as one with an IPv6 host, whose "[" is encoded above
		return address;
	}
}

/**
 * The addresses older versions keyed a web image by, where they differ from webAddressKey(): each as it was
 * drawn, so the views had one each. The cleanup kept only one drawn as its link writes it: the address given, if
 * it is that, or Live Preview's, which these are for when the address is Reading view's.
 */
export function olderWebAddressKeys(address: string): string[] {
	const key = webAddressKey(address);
	const inLivePreview = key.replace(NOT_ENCODED_IN_LIVE_PREVIEW, decodeURIComponent);
	const older = [address, inLivePreview, ...[key, inLivePreview].map((drawn) => drawn.replace(/&/g, "&amp;"))];
	return [...new Set(older)].filter((drawn) => drawn !== key);
}
