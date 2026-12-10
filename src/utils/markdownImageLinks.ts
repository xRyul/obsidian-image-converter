// Markdown image links, ![alt](path), found the way Obsidian finds them.
//
// Obsidian reads a link's path as CommonMark does: the path may hold brackets that match, as in
// "Pasted image (1).png", which Obsidian links as ![](Pasted%20image%20(1).png); it may escape a
// bracket as \( or \); it may be written in <…>, which may hold spaces and brackets of any kind; and a
// title may follow it, as in ![](image.png "A title"). Reading the path up to its first ")" missed all
// of these (#377, #447).
//
// A link Obsidian's link index does not read is read as before, with its path up to the first ")":
// Live Preview still draws ![](a(b.png), whose "(" is never closed.
//
// The links are found by scanning the text, not with a regex, as in markdownPipes.ts.

export interface MarkdownImageLink {
	/** The whole link, from "![" to its closing ")" */
	fullMatch: string;
	/** Where the link starts in the text */
	index: number;
	/** What is between "![" and "]": the alt text, which also holds a caption and a size */
	alt: string;
	/** What is between "(" and ")", as written: the path, in <…> or not, and any title */
	target: string;
	/**
	 * The path, without its <…> and its backslash escapes. A percent-encoded character, such as %20,
	 * stays encoded.
	 */
	path: string;
}

const BACKSLASH = "\\";

// CommonMark lets a backslash escape any ASCII punctuation character
const ASCII_PUNCTUATION = "!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~";
const isAsciiPunctuation = (char: string): boolean => char.length === 1 && ASCII_PUNCTUATION.includes(char);
// A link's path ends at a space or a control character
const endsBarePath = (char: string): boolean => char.charCodeAt(0) <= 0x20;
const isSpaceOrTab = (char: string | undefined): boolean => char === " " || char === "\t";

/** Removes the backslash before each escaped ASCII punctuation character */
function unescapePunctuation(text: string): string {
	let result = "";
	for (let index = 0; index < text.length; index++) {
		const char = text[index];
		const next = text[index + 1];
		if (char === BACKSLASH && next !== undefined && isAsciiPunctuation(next)) {
			result += next;
			index++;
		} else {
			result += char;
		}
	}
	return result;
}

/** Skips spaces and tabs, and with `lineBreak` one line break among them */
function skipSpaces(text: string, from: number, lineBreak = false): number {
	let index = from;
	while (isSpaceOrTab(text[index])) index++;
	if (!lineBreak) return index;
	const nextLine = text.startsWith("\r\n", index) ? index + 2 : index + (text[index] === "\n" || text[index] === "\r" ? 1 : 0);
	if (nextLine === index) return index;
	index = nextLine;
	while (isSpaceOrTab(text[index])) index++;
	return index;
}

/** A path in <…> from "<" at start: where it ends after ">", or null when it is not one */
function readAngledPath(text: string, start: number): { end: number; raw: string } | null {
	for (let index = start + 1; index < text.length; index++) {
		const char = text[index];
		if (char === BACKSLASH) {
			index++;
		} else if (char === ">") {
			return { end: index + 1, raw: text.slice(start + 1, index) };
		} else if (char === "<" || char === "\n" || char === "\r") {
			return null;
		}
	}
	return null;
}

/** A path not in <…>: where it ends, or null when its brackets do not match */
function readBarePath(text: string, start: number): { end: number; raw: string } | null {
	let depth = 0;
	let index = start;
	for (; index < text.length; index++) {
		const char = text[index];
		if (char === BACKSLASH && index + 1 < text.length && isAsciiPunctuation(text[index + 1])) {
			index++;
		} else if (char === "(") {
			depth++;
		} else if (char === ")") {
			if (depth === 0) break;
			depth--;
		} else if (endsBarePath(char)) {
			break;
		}
	}
	return depth === 0 ? { end: index, raw: text.slice(start, index) } : null;
}

/** A title from its opening quote or bracket: where it ends, or -1 when it is not one */
function readTitle(text: string, start: number): number {
	const open = text[start];
	const close = open === "(" ? ")" : open;
	for (let index = start + 1; index < text.length; index++) {
		const char = text[index];
		if (char === BACKSLASH) {
			index++;
		} else if (char === close) {
			return index + 1;
		} else if (open === "(" && char === "(") {
			return -1;
		}
	}
	return -1;
}

/**
 * What follows "](" at start, as CommonMark reads it: the path and any title, up to the link's ")".
 * Null when it is not a link Obsidian reads. With `lineBreaks`, as Obsidian draws an image whose link goes on
 * to the next line: a line break before the path, after it and after the title.
 */
export function readTarget(text: string, start: number, lineBreaks = false): { close: number; path: string } | null {
	let index = skipSpaces(text, start, lineBreaks);
	const angled = text[index] === "<";
	const read = angled ? readAngledPath(text, index) : readBarePath(text, index);
	if (!read || (!angled && read.raw === "")) return null;
	index = read.end;

	const afterPath = skipSpaces(text, index, lineBreaks);
	const opensTitle = text[afterPath] === '"' || text[afterPath] === "'" || text[afterPath] === "(";
	// a title must be set apart from the path by a space
	if (opensTitle && afterPath > index) {
		const titleEnd = readTitle(text, afterPath);
		if (titleEnd < 0) return null;
		index = skipSpaces(text, titleEnd, lineBreaks);
	} else {
		index = afterPath;
	}
	if (text[index] !== ")") return null;

	const path = unescapePunctuation(read.raw).trim();
	return path ? { close: index, path } : null;
}

/** The link that starts at "![" at start, or null when none does */
function readLinkAt(text: string, start: number): MarkdownImageLink | null {
	const altEnd = text.indexOf("]", start + 2);
	if (altEnd < 0 || text[altEnd + 1] !== "(") return null;
	const alt = text.slice(start + 2, altEnd);
	const targetStart = altEnd + 2;

	const read = readTarget(text, targetStart);
	// as before: the path is what comes before the first ")"
	const close = read ? read.close : text.indexOf(")", targetStart);
	if (close < 0) return null;
	const target = text.slice(targetStart, close);
	const path = read ? read.path : target.trim();
	if (!path) return null;

	return { fullMatch: text.slice(start, close + 1), index: start, alt, target, path };
}

/** Every Markdown image link in the text, in order. Links do not overlap. */
export function findMarkdownImageLinks(text: string): MarkdownImageLink[] {
	const links: MarkdownImageLink[] = [];
	let from = 0;
	while (from < text.length) {
		const start = text.indexOf("![", from);
		if (start < 0) break;
		const link = readLinkAt(text, start);
		if (link) {
			links.push(link);
			from = start + link.fullMatch.length;
		} else {
			from = start + 1;
		}
	}
	return links;
}

/** The Markdown image link at the very start of the text, or null when it does not start with one */
export function parseMarkdownImageLink(text: string): MarkdownImageLink | null {
	return text.startsWith("![") ? readLinkAt(text, 0) : null;
}
