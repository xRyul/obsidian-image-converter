// Helpers for "|" in wikilinks and table cells, where "\|" is an escaped pipe.
// A pipe counts as escaped when the character right before it is a backslash.
// They scan the text instead of using a lookbehind regex, which iOS before 16.4
// cannot parse.

const PIPE = "|";
const BACKSLASH = "\\";

function isUnescapedPipeAt(text: string, index: number): boolean {
	return text[index] === PIPE && (index === 0 || text[index - 1] !== BACKSLASH);
}

/** Whether the text has a "|" that is not escaped as "\|". */
export function hasUnescapedPipe(text: string): boolean {
	for (let index = 0; index < text.length; index++) {
		if (isUnescapedPipeAt(text, index)) {
			return true;
		}
	}
	return false;
}

/** Splits the text on every "|" that is not escaped as "\|". Escaped pipes stay in the parts. */
export function splitOnUnescapedPipes(text: string): string[] {
	const parts: string[] = [];
	let start = 0;
	for (let index = 0; index < text.length; index++) {
		if (isUnescapedPipeAt(text, index)) {
			parts.push(text.slice(start, index));
			start = index + 1;
		}
	}
	parts.push(text.slice(start));
	return parts;
}

/** Escapes every "|" that is not already escaped, so "a|b\|c" becomes "a\|b\|c". */
export function escapeUnescapedPipes(text: string): string {
	let result = "";
	for (let index = 0; index < text.length; index++) {
		result += isUnescapedPipeAt(text, index) ? `${BACKSLASH}${PIPE}` : text[index];
	}
	return result;
}
