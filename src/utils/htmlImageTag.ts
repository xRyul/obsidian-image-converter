/**
 * HTML <img> tags in a note's text: finding them, reading the size they give, and writing a new one.
 *
 * Live Preview draws an <img> tag the note writes, such as the one "Copy as Base64 encoded image"
 * pastes or Zotero's notes have (#402), and the resizer resizes it as it does a Markdown image. Its
 * size goes into the tag: into its style when the style gives a width or a height in pixels, as a
 * style wins over the width and height attributes, and into those attributes otherwise.
 */

/** An <img> tag in a line of the note */
export interface HtmlImageTag {
	/** The tag as written, from "<img" to its ">" */
	fullMatch: string;
	/** Where the tag starts in its line */
	index: number;
	/** Its src as the browser reads it, with &amp; and the like decoded, or "" for none */
	src: string;
}

/** The size an <img> tag gives, in pixels: from its style, or its width and height attributes */
export interface HtmlImageTagSize {
	width: number | null;
	height: number | null;
}

// An <img> tag on one line. A ">" inside a quoted value does not end it.
const IMG_TAG = /<img\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi;

// An attribute after the tag's name: its name, then its value in "…", '…' or bare, if it has one
const ATTRIBUTE = /\s([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

interface Attribute {
	name: string;
	value: string | null;
	/** Where the value starts and ends in the tag, quotes left out, when it has one */
	valueStart: number;
	valueEnd: number;
}

const NAMED_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** An attribute's value as the browser reads it: &amp;, &quot;, &#39; and the like decoded */
function decodeEntities(value: string): string {
	return value.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (entity: string, name: string) => {
		if (name.startsWith("#x") || name.startsWith("#X")) return String.fromCodePoint(parseInt(name.slice(2), 16));
		if (name.startsWith("#")) return String.fromCodePoint(parseInt(name.slice(1), 10));
		return NAMED_ENTITIES[name.toLowerCase()] ?? entity;
	});
}

// What comes before an attribute in a tag: "<img"
const TAG_NAME_LENGTH = 4;

function attributesOf(tag: string): Attribute[] {
	// After "<img", up to the ">" or "/>" that ends the tag
	const body = tag.slice(TAG_NAME_LENGTH, tag.endsWith("/>") ? -2 : -1);
	return [...body.matchAll(ATTRIBUTE)].map((match) => {
		const [whole, name, doubleQuoted, singleQuoted, bare] = match;
		const value = doubleQuoted ?? singleQuoted ?? bare ?? null;
		// The value is at the end of the match, before its closing quote if it has one
		const closing = doubleQuoted !== undefined || singleQuoted !== undefined ? 1 : 0;
		const valueEnd = TAG_NAME_LENGTH + match.index + whole.length - closing;
		return { name: name.toLowerCase(), value, valueStart: value === null ? valueEnd : valueEnd - value.length, valueEnd };
	});
}

/** The <img> tags a line of the note writes, in order */
export function findHtmlImageTags(line: string): HtmlImageTag[] {
	if (!/<img\b/i.test(line)) return [];
	return [...line.matchAll(IMG_TAG)].map((match) => {
		const src = attributesOf(match[0]).find((attribute) => attribute.name === "src")?.value;
		return { fullMatch: match[0], index: match.index, src: src ? decodeEntities(src) : "" };
	});
}

/** A width or height declaration in a style: where its value starts and ends in the style, and the value */
interface StyleDeclaration {
	value: string;
	start: number;
	end: number;
}

// "width: 300px" in a style, not "max-width: …": its value, without "!important"
function styleDeclaration(style: string, name: "width" | "height"): StyleDeclaration | null {
	const match = new RegExp(`(^|;)(\\s*${name}\\s*:\\s*)([^;]*?)(?=\\s*(?:!important\\s*)?(?:;|$))`, "i").exec(style);
	if (!match || match[3] === "") return null;
	const start = match.index + match[1].length + match[2].length;
	return { value: match[3], start, end: start + match[3].length };
}

const pixels = (value: string | null | undefined): number | null => {
	if (!value) return null;
	const match = /^\s*(\d+(?:\.\d+)?)(?:px)?\s*$/i.exec(value);
	return match ? Math.round(Number(match[1])) : null;
};

/** The width and height an <img> tag gives in pixels: its style's, or its attributes'. null for none. */
export function htmlImageTagSize(tag: string): HtmlImageTagSize {
	const attributes = attributesOf(tag);
	const valueOf = (name: string) => attributes.find((attribute) => attribute.name === name)?.value ?? null;
	const style = valueOf("style") ?? "";
	// A style's size is the one drawn: one in other units than pixels is no size in pixels
	const sizeOf = (name: "width" | "height") => {
		const declaration = styleDeclaration(style, name);
		return declaration ? pixels(declaration.value) : pixels(valueOf(name));
	};
	return { width: sizeOf("width"), height: sizeOf("height") };
}

/**
 * The tag with a new size written into it. A width or height its style gives, which wins over the
 * attributes, takes the new one there, in pixels. Otherwise its width attribute does, and its height
 * attribute when height is not null, each added after "<img" when the tag has none. Everything else in
 * the tag is kept as written.
 *
 * @param height - The new height, or null to leave the tag's height as it is, or to add none
 */
export function setHtmlImageTagSize(tag: string, width: number, height: number | null): string {
	const attributes = attributesOf(tag);
	const edits: { start: number; end: number; text: string }[] = [];
	const added: string[] = [];
	const style = attributes.find((attribute) => attribute.name === "style" && attribute.value !== null);
	const sizes: [name: "width" | "height", value: number | null][] = [["width", width], ["height", height]];

	for (const [name, value] of sizes) {
		if (value === null) continue;
		const text = `${Math.round(value)}`;
		const inStyle = style?.value ? styleDeclaration(style.value, name) : null;
		if (style && inStyle) {
			edits.push({ start: style.valueStart + inStyle.start, end: style.valueStart + inStyle.end, text: `${text}px` });
			continue;
		}
		const attribute = attributes.find((candidate) => candidate.name === name);
		if (attribute?.value !== null && attribute?.value !== undefined) {
			edits.push({ start: attribute.valueStart, end: attribute.valueEnd, text });
		} else if (attribute) {
			// A bare attribute, with no value: give it one
			edits.push({ start: attribute.valueEnd, end: attribute.valueEnd, text: `="${text}"` });
		} else {
			added.push(` ${name}="${text}"`);
		}
	}

	let result = tag;
	// From the end of the tag back, so each edit's place is as it was found
	for (const edit of edits.sort((first, second) => second.start - first.start)) {
		result = result.slice(0, edit.start) + edit.text + result.slice(edit.end);
	}
	return added.length ? `${result.slice(0, TAG_NAME_LENGTH)}${added.join("")}${result.slice(TAG_NAME_LENGTH)}` : result;
}
