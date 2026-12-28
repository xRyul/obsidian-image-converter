import { CachedMetadata, getFrontMatterInfo, resolveSubpath } from "obsidian";
import { withoutCode } from "../ImageCaptionSource";

// Emptied, but for its line breaks, so that line numbers stay as they were
const lineBreaksOf = (text: string) => text.replace(/[^\n]/g, "");

/**
 * A note's Markdown as Obsidian shows it: without its properties, its code, its comments and the start of an
 * escaped image link (`\![[…`), where a link is only text or is not shown. With a subpath, as an embed's
 * `#Heading` or `#^block`, only the part of the note the embed shows: none when the note has no such part, and
 * the whole note while Obsidian has not indexed it.
 *
 * @param cache - What Obsidian has indexed of this text: the places of its headings and blocks.
 * @param inEditor - Whether it is shown in the editor, where Live Preview draws the images in %% comments
 */
export function shownText(text: string, cache: CachedMetadata | null, { subpath = "", inEditor = false } = {}): string {
	const { contentStart } = getFrontMatterInfo(text);
	const shown = withoutCode(lineBreaksOf(text.slice(0, contentStart)) + text.slice(contentStart), inEditor)
		// A backslash may itself be escaped, and then escapes nothing
		.replace(/\\(?:\\|!\[)/g, (escaped) => (escaped === "\\\\" ? escaped : ""));
	if (!subpath || !cache) return shown;

	const part = resolveSubpath(cache, subpath);
	if (!part) return "";
	const lines = shown.split("\n");
	// A heading's part ends where the next heading starts, on that line
	if (part.type === "heading") return lines.slice(part.start.line, part.end?.line).join("\n");
	let last = part.end?.line ?? part.start.line;
	if (part.type === "block" && part.list) {
		// A list item is shown with the items under it, which the list has after it
		const items = new Set([part.list.position.start.line]);
		for (const { parent, position } of cache.listItems ?? []) {
			if (!items.has(parent)) continue;
			items.add(position.start.line);
			last = Math.max(last, position.end.line);
		}
	}
	return lines.slice(part.start.line, last + 1).join("\n");
}
