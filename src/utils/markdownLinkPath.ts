// The path in a Markdown link, as Obsidian writes and reads it. Obsidian decodes it once, with decodeURI(), and a
// wikilink's path never: ![](my%20photo.png) shows "my photo.png", ![[my%20photo.png]] a file with "%20" in its name.

/**
 * A file's path as a Markdown link gives it. Its "%" is encoded as well as its spaces: Obsidian, which leaves a "%"
 * as it is in the links it writes, draws no image from "50%%20off.png", which cannot be decoded, and looks for
 * "my photo.png" when the file is named "my%20photo.png" (#572).
 */
export function encodeMarkdownPath(path: string): string {
	return path.replace(/%/g, "%25").replace(/\s/g, "%20");
}

/**
 * The path a Markdown link names. In one that cannot be decoded, as Obsidian and older versions of the plugin write
 * for a name with a "%", a "%20" is still a space.
 */
export function decodeMarkdownPath(path: string): string {
	try {
		return decodeURI(path);
	} catch {
		return path.replace(/%20/g, " ");
	}
}
