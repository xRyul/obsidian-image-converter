import { describe, it, expect } from 'vitest';
import { isInMarkdownTable } from '../../../src/utils/markdownTables';

const inTable = (markdown: string, line: number) => {
	const lines = markdown.split('\n');
	return isInMarkdownTable((index) => lines[index] ?? '', lines.length, line);
};

interface Case {
	name: string;
	markdown: string;
	/** The lines Obsidian 1.15.1 drew in a table: Source mode's table rows (its editor's parser), and the rows
	 * Live Preview and Reading view drew, which Source mode doesn't mark in a callout, quote or list item */
	drawn: number[];
	/** Lines with no table that isInMarkdownTable says are in one: a link there is escaped, which does no harm */
	harmless?: number[];
	why?: string;
}

// Recorded in Obsidian 1.15.1 (default theme and Shimmering Focus gave the same), each case a note of its own
const CASES: Case[] = [
	{ name: "basic", markdown: "| 1 | 2 |\n| --- | --- |\n|  |  |\n|  |  |", drawn: [0, 1, 2, 3] },
	{ name: "noOuterPipes", markdown: "a | b\n--- | ---\nc | d", drawn: [0, 1, 2] },
	{ name: "aligned", markdown: "| a | b |\n|:---|---:|\n| c | d |", drawn: [0, 1, 2] },
	{ name: "oneColumn", markdown: "| a |\n| --- |\n| b |", drawn: [0, 1, 2] },
	{ name: "setextNotTable", markdown: "a | b\n---\nc", drawn: [], why: "\"---\" under text makes it a heading" },
	{ name: "countMismatch", markdown: "| a | b |\n| --- |\n| c | d |", drawn: [0, 1, 2], why: "Obsidian doesn't compare the header's and delimiter row's cells" },
	{ name: "pipelessRow", markdown: "| a | b |\n| --- | --- |\n| c | d |\ne\n\nafter", drawn: [0, 1, 2], why: "a line with no \"|\" ends the table" },
	{ name: "afterParagraph", markdown: "intro text\n| a | b |\n| --- | --- |\n| c | d |", drawn: [], why: "a table can't follow a paragraph's line directly" },
	{ name: "paragraphAfter", markdown: "| a | b |\n| --- | --- |\n| c | d |\nplain text continues", drawn: [0, 1, 2], why: "a line with no \"|\" ends the table" },
	{ name: "headingAfter", markdown: "| a | b |\n| --- | --- |\n| c | d |\n# Heading", drawn: [0, 1, 2] },
	{ name: "listAfter", markdown: "| a | b |\n|---|---|\n| c | d |\n- item | x", drawn: [0, 1, 2], harmless: [3], why: "the list item ends the table; escaping it does no harm" },
	{ name: "quoteAfter", markdown: "| a | b |\n|---|---|\n| c | d |\n> quote | x", drawn: [0, 1, 2], harmless: [3], why: "the quote ends the table; escaping it does no harm" },
	{ name: "fenceAfter", markdown: "| a | b |\n|---|---|\n| c | d |\n```\ncode | x\n```", drawn: [0, 1, 2] },
	{ name: "callout", markdown: "> [!note] Title\n> | a | b |\n> | --- | --- |\n> | c | d |", drawn: [1, 2, 3], why: "Live Preview and Reading view draw a callout's table" },
	{ name: "calloutNoSpace", markdown: ">[!note]\n>| a | b |\n>| --- | --- |\n>| c | d |", drawn: [1, 2, 3], why: "as a callout with a space after \">\"" },
	{ name: "quote", markdown: "> | a | b |\n> | --- | --- |\n> | c | d |", drawn: [0, 1, 2], why: "Reading view draws a quote's table; Live Preview shows its lines as text" },
	{ name: "nestedQuote", markdown: "> > | a | b |\n> > | --- | --- |\n> > | c | d |", drawn: [0, 1, 2], why: "Reading view draws it" },
	{ name: "quoteLeft", markdown: "> | a | b |\n> | --- | --- |\n| c | d |", drawn: [0, 1, 2], why: "Reading view takes the row without \">\" into the quote's table" },
	{ name: "quoteLazyPipeless", markdown: "> | a | b |\n> | --- | --- |\n> | c | d |\nlazy text", drawn: [0, 1, 2], why: "a line with no \"|\" ends the table" },
	{ name: "listItemBlank", markdown: "- item\n\n  | a | b |\n  | --- | --- |\n  | c | d |", drawn: [2, 3, 4], why: "Reading view draws a list item's table" },
	{ name: "listItemDirect", markdown: "- item\n  | a | b |\n  | --- | --- |\n  | c | d |", drawn: [], why: "a table can't follow the item's text directly" },
	{ name: "listItemUnindented", markdown: "- item\n| a | b |\n| --- | --- |\n| c | d |", drawn: [], why: "the lines go on with the list item's text" },
	{ name: "listMarkerHeader", markdown: "- | a | b |\n  | --- | --- |\n  | c | d |", drawn: [0, 1, 2], why: "Reading view draws it, the header on the list marker's line" },
	{ name: "fenced", markdown: "```\n| a | b |\n| --- | --- |\n| c | d |\n```", drawn: [], harmless: [1, 2, 3], why: "the lines are code; escaping there does no harm" },
	{ name: "fencedTilde", markdown: "~~~md\n| a | b |\n| --- | --- |\n| c | d |\n~~~", drawn: [], harmless: [1, 2, 3], why: "the lines are code; escaping there does no harm" },
	{ name: "indentedCode", markdown: "    | a | b |\n    | --- | --- |\n    | c | d |", drawn: [], harmless: [0, 1, 2], why: "the lines are code; escaping there does no harm" },
	{ name: "indented3", markdown: "   | a | b |\n   | --- | --- |\n   | c | d |", drawn: [0, 1, 2], why: "Reading view draws a table indented 1 to 3 spaces" },
	{ name: "noDelimiter", markdown: "a | b\nc | d", drawn: [] },
	{ name: "escapedHeader", markdown: "| a \\| x | b |\n| --- | --- |\n| c | d |", drawn: [0, 1, 2] },
	{ name: "escapedMismatch", markdown: "| a \\| b |\n| --- | --- |\n| c | d |", drawn: [0, 1, 2], why: "Obsidian doesn't compare the cells" },
	{ name: "delimiterSpaces", markdown: "| a | b |\n --- | --- \n| c | d |", drawn: [], harmless: [0, 1, 2], why: "Obsidian turns down a delimiter row with a space before it and no \"|\"; escaping does no harm" },
	{ name: "codeSpanPipe", markdown: "| `a|b` | c |\n| --- | --- |\n| d | e |", drawn: [0, 1, 2], why: "Obsidian doesn't compare the cells" },
	{ name: "wikilinkPipeHeader", markdown: "| [[a|b]] | c |\n| --- | --- |\n| d | e |", drawn: [0, 1, 2], why: "Obsidian doesn't compare the cells" },
	{ name: "wikilinkPipeRow", markdown: "| a | b |\n| --- | --- |\n| [[x|y]] | e |", drawn: [0, 1, 2] },
	{ name: "blankInside", markdown: "| a | b |\n| --- | --- |\n\n| c | d |", drawn: [0, 1] },
	{ name: "twoTables", markdown: "| a | b |\n| --- | --- |\n| c | d |\n\n| e | f |\n| --- | --- |\n| g | h |", drawn: [0, 1, 2, 4, 5, 6] },
	{ name: "dashRow", markdown: "| a | b |\n| --- | --- |\n| --- | --- |\n| c | d |", drawn: [0, 1, 2, 3] },
	{ name: "afterHeading", markdown: "# H\n| a | b |\n| --- | --- |\n| c | d |", drawn: [1, 2, 3] },
	{ name: "frontmatter", markdown: "---\ntitle: x\n---\n| a | b |\n| --- | --- |\n| c | d |", drawn: [3, 4, 5] },
	{ name: "oneDash", markdown: "| a | b |\n| - | - |\n| c | d |", drawn: [0, 1, 2] },
	{ name: "mathBlock", markdown: "$$\n| a | b |\n| --- | --- |\n$$", drawn: [], harmless: [1, 2], why: "the lines are math; escaping there does no harm" },
	{ name: "commentBlock", markdown: "%%\n| a | b |\n| --- | --- |\n| c | d |\n%%", drawn: [], harmless: [1, 2, 3], why: "the lines are a comment; escaping there does no harm" },
	{ name: "htmlBlock", markdown: "<div>\n| a | b |\n| --- | --- |\n| c | d |\n</div>", drawn: [], why: "an HTML block's lines go on with its \"<div>\"" },
	{ name: "multiParagraphHeader", markdown: "line one\nline two | x\n--- | ---\nc | d", drawn: [], why: "a table can't follow a paragraph's line directly" },
	{ name: "thematicAfter", markdown: "| a | b |\n| --- | --- |\n| c | d |\n***", drawn: [0, 1, 2] },
	{ name: "tabs", markdown: "|\ta\t|\tb\t|\n|\t---\t|\t---\t|\n|\tc\t|\td\t|", drawn: [0, 1, 2] },
	{ name: "emptyCells", markdown: "|  |  |\n| --- | --- |\n|  |  |", drawn: [0, 1, 2] },
	{ name: "trailingSpaces", markdown: "| a | b |   \n| --- | --- |   \n| c | d |   ", drawn: [0, 1, 2] },
];

describe('isInMarkdownTable', () => {
	describe.each(CASES)('$name', ({ markdown, drawn, harmless = [], why }) => {
		const lines = markdown.split('\n');
		it.each(lines.map((text, line) => ({ line, text })))(`line $line: $text${why ? ` (${why})` : ''}`, ({ line }) => {
			expect(inTable(markdown, line)).toBe(drawn.includes(line) || harmless.includes(line));
		});
	});

	it('says no for a line outside the note', () => {
		const table = '| a | b |\n| --- | --- |\n| c | d |';
		expect(inTable(table, -1)).toBe(false);
		expect(inTable(table, 3)).toBe(false);
	});

	it('finds the header of a long table from its last row', () => {
		const rows = Array.from({ length: 5000 }, (_, i) => `| ${i} | x |`);
		const markdown = ['Intro', '', '| a | b |', '| --- | --- |', ...rows].join('\n');
		expect(inTable(markdown, 5003)).toBe(true);
		expect(inTable(markdown, 0)).toBe(false);
	});

	it('takes a heading or callout title with a "|" for a line of its own, not a header row', () => {
		expect(inTable('# a | b\n| --- | --- |\n| c | d |', 0)).toBe(false);
		expect(inTable('# a | b\n| --- | --- |\n| c | d |', 2)).toBe(false);
		expect(inTable('> [!note] a | b\n> | c | d |\n> | --- | --- |\n> | e | f |', 0)).toBe(false);
		expect(inTable('> [!note] a | b\n> | c | d |\n> | --- | --- |\n> | e | f |', 3)).toBe(true);
	});

	it('reads only the lines of the block it is asked about, from that line up, and the one before the block', () => {
		const table = ['Text', '', '| a | b |', '| --- | --- |', '| c | d |', '| e | f |', '', 'After'];
		const read = new Set<number>();
		isInMarkdownTable((index) => {
			read.add(index);
			return table[index] ?? '';
		}, table.length, 4);
		expect([...read].sort()).toEqual([1, 2, 3, 4]);
	});
});
