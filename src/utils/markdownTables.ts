// Whether a line of a note is in a Markdown table, so that a link put in it escapes its "|" as "\|" (#568).
//
// Live Preview draws a table at the top level and in a callout, and Reading view in a quote and a list item
// too. In any of them a "|" left as it is ends the cell, and an image link with a size ("![|300](…)",
// "![[….png|300]]") is cut in two and shows no image. Where there is no table, Obsidian reads "\|" as "|",
// so escaping there does no harm, and where this can't tell cheaply it says "in a table":
//   - lines in a code block, a math block or a %% comment that look like a table count as one, as telling
//     would mean reading the note from its start, and a link there shows as text anyway;
//   - an indented table counts, as Reading view draws one indented 1 to 3 spaces;
//   - a delimiter row Obsidian turns down (" --- | --- ") counts.
//
// It reads the line's block only, from the line up to the block's first line and the line before it, not the
// note from its start: a line of text takes about 0.2 µs in Obsidian 1.15, a small table's row about 1 µs,
// and each row above the line in its table about 0.16 µs more. Like markdownPipes.ts, it scans the text
// instead of using a lookbehind regex, which iOS before 16.4 cannot parse.

const QUOTE = 62; // >
const SPACE = 32;
const TAB = 9;
const HASH = 35; // #
const BRACKET = 91; // [
const BANG = 33; // !

// A table's delimiter row, under its header: | --- | :-: |
const DELIMITER_ROW = /^\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const HEADING = /^#{1,6}(?:[ \t]|$)/;
// A thematic break, or a properties block's fence: ---, *** or ___
const THEMATIC_BREAK = /^([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
// A code block's fence (``` or ~~~), a math block's $$ and a comment's %%
const FENCE = /^(?:`{3,}|~{3,}|\$\$|%%)/;

/** Where the line's text starts: after its indent and its quote and callout markers (">") */
function contentStart(line: string): number {
	let index = 0;
	for (;;) {
		let code = line.charCodeAt(index);
		while (code === SPACE || code === TAB) code = line.charCodeAt(++index);
		if (code !== QUOTE) return index;
		index++;
	}
}

/** A heading or a callout's title: a line of its own, which no table row is, whatever "|" it has */
function isOwnLine(line: string, start: number): boolean {
	const code = line.charCodeAt(start);
	if (code === HASH) return HEADING.test(line.slice(start));
	return code === BRACKET && line.charCodeAt(start + 1) === BANG;
}

/** A line that a table row could be: it has a "|", and is no heading or callout title */
function mayBeRow(line: string): boolean {
	const start = contentStart(line);
	return line.indexOf("|", start) !== -1 && !isOwnLine(line, start);
}

function isDelimiterRow(line: string): boolean {
	const content = line.slice(contentStart(line));
	return content.includes("|") && DELIMITER_ROW.test(content);
}

/**
 * Whether a table may start on the line after this one. Not after a line of a paragraph, which the table
 * would go on: Obsidian draws no table there.
 */
function endsBlock(line: string): boolean {
	const content = line.slice(contentStart(line)).trimEnd();
	return content === ""
		|| isOwnLine(content, 0)
		|| THEMATIC_BREAK.test(content)
		|| FENCE.test(content);
}

/**
 * Whether the line (counted from 0) is in a Markdown table: a header row, a delimiter row under it, or a row
 * after them, at the top level or in a callout, quote or list item. `lineAt` gives a line's text, and
 * `lineCount` the note's number of lines.
 */
export function isInMarkdownTable(lineAt: (line: number) => string, lineCount: number, line: number): boolean {
	if (line < 0 || line >= lineCount || !mayBeRow(lineAt(line))) return false;
	// The block's rows: each has a "|". The first is the header.
	let header = line;
	while (header > 0 && mayBeRow(lineAt(header - 1))) header--;
	if (header + 1 >= lineCount || !isDelimiterRow(lineAt(header + 1))) return false;
	return header === 0 || endsBlock(lineAt(header - 1));
}
