import { readTarget } from './utils/markdownImageLinks';

/**
 * The images a note's Markdown writes: Markdown image links and HTML <img> tags, in the note's order.
 *
 * Reading view, and Markdown that Live Preview renders as Reading view does (a callout, a table), draw both
 * as a bare <img>, as they draw an image another plugin adds (a diagram drawn for a code block). Only a
 * Markdown image link gives a caption, so the caption manager finds, for each image drawn, the image the
 * Markdown writes for it. Code is left out: Obsidian shows an `<img …>` or `![…](…)` written in code as
 * text, and draws no image for it.
 */

/** An image the Markdown writes */
export interface WrittenImage {
    /** The line it starts on, counted from 0 */
    line: number;
    kind: 'markdown' | 'html';
    /** Its alt text, as the image drawn for it has it: a Markdown image's without its size (`|200`) */
    alt: string;
    /** Its address, as the browser reads it (entities decoded), then URI-decoded */
    address: string;
    /** For a file on this device (a `file:` address, or an HTML tag's path), the path to compare with */
    localPath: string | null;
}

// A quote's or a callout's ">", with the space after it
const QUOTE_MARKER = /^[ \t]{0,3}>[ \t]?/;
// A list item's marker, after the line's indent: "-", "*", "+", "1." or "1)"
const LIST_MARKER = /^([-*+]|\d{1,9}[.)])([ \t]+|$)/;
// A code fence, after the line's indent: ``` or ~~~, and a fence that ends a code block
const CODE_FENCE = /^(`{3,}|~{3,})/;
const CLOSING_CODE_FENCE = /^[ \t]*(`{3,}|~{3,})[ \t]*$/;
const HEADING = /^#{1,6}(?:[ \t]|$)/;
// A thematic break: ---, *** or ___, with spaces between or not
const THEMATIC_BREAK = /^([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
// A setext heading's underline, which makes the paragraph above it a heading: === or ---
const SETEXT_UNDERLINE = /^(?:=+|-+)[ \t]*$/;
// A table's delimiter row, under its header: | --- | :-: |
const TABLE_DELIMITER = /^\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
// ASCII punctuation, which a backslash escapes
const PUNCTUATION = /[!-/:-@[-`{-~]/;

/** The columns a line's indent takes, a tab to the next multiple of four */
function indentOf(text: string): number {
    let columns = 0;
    for (const char of text) {
        if (char === ' ') columns++;
        else if (char === '\t') columns += 4 - (columns % 4);
        else break;
    }
    return columns;
}

/** A line without the quote and callout markers of its first `levels` levels */
function unquote(line: string, levels = Infinity): { depth: number; rest: string } {
    let depth = 0;
    let rest = line;
    while (depth < levels) {
        const marker = QUOTE_MARKER.exec(rest);
        if (!marker) break;
        rest = rest.slice(marker[0].length);
        depth++;
    }
    return { depth, rest };
}

/** A line that starts a block of its own, which no paragraph line before it continues into */
const startsBlock = (content: string) => LIST_MARKER.test(content) || CODE_FENCE.test(content) || HEADING.test(content)
    || THEMATIC_BREAK.test(content);

/** A table row's cells, split at each "|" that no backslash escapes: joined with "|", the row again */
function cellsOf(row: string): string[] {
    const cells: string[] = [];
    let from = 0;
    for (let i = 0; i < row.length; i++) {
        if (row[i] === '\\') i++;
        else if (row[i] === '|') {
            cells.push(row.slice(from, i));
            from = i + 1;
        }
    }
    cells.push(row.slice(from));
    return cells;
}

/** How many cells a table row has, without the empty ones its "|" at either end leave */
function cellCount(row: string): number {
    const cells = cellsOf(row.trim());
    return cells.length - (cells[0] === '' ? 1 : 0) - (cells.length > 1 && cells.at(-1) === '' ? 1 : 0);
}

/** A line of the Markdown, as {@link linesOutsideCodeBlocks} gives it */
interface SourceLine {
    /** The line without its quote and callout markers: empty for a code block's */
    text: string;
    /** Whether it goes on with the paragraph of the line before, which inline code may go on into */
    continues: boolean;
    /** Whether it is a table's row, whose cells each have inline code of their own */
    row: boolean;
}

/**
 * Each line of the Markdown, without its quote and callout markers, with the lines of code blocks emptied:
 * fenced ones, which also end where their callout, quote or list item does, and indented ones (four spaces
 * more than the list item they are in, after a blank line). Line numbers stay as they were.
 */
function linesOutsideCodeBlocks(markdown: string): SourceLine[] {
    const kept: SourceLine[] = [];
    const empty = () => kept.push({ text: '', continues: false, row: false });
    let fence: { marker: string; depth: number; offset: number } | null = null;
    // The content offsets of the list items the line is in, innermost last
    let lists: number[] = [];
    let quoteDepth = 0;
    // Whether the line before is a paragraph's, which the next line may go on with
    let paragraph = false;
    // Whether the line before is a table's
    let table = false;
    for (const raw of markdown.split('\n')) {
        const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
        if (fence) {
            const { depth, rest } = unquote(line, fence.depth);
            const indent = indentOf(rest);
            const ended = depth < fence.depth || (rest.trim() !== '' && indent < fence.offset);
            if (!ended) {
                // A fence indented four spaces more than its block is a line of code
                const closing = indent < fence.offset + 4 ? CLOSING_CODE_FENCE.exec(rest)?.[1] : undefined;
                if (closing && closing[0] === fence.marker[0] && closing.length >= fence.marker.length) fence = null;
                empty();
                continue;
            }
            // Its callout, quote or list item ended, and the code block with it
            fence = null;
            paragraph = false;
        }

        const { depth, rest } = unquote(line);
        let content = rest.trimStart();
        // A line that leaves a quote without its ">" may still go on with the quote's paragraph
        const lazy = depth < quoteDepth && paragraph && content !== '' && !startsBlock(content);
        if (depth !== quoteDepth) {
            if (!lazy) {
                lists = [];
                paragraph = false;
                quoteDepth = depth;
            }
        }
        if (content === '') {
            empty();
            paragraph = false;
            table = false;
            continue;
        }
        const indent = indentOf(rest);
        const continues = paragraph && !startsBlock(content);
        if (!continues) {
            table = false;
            while (lists.length > 0 && indent < (lists.at(-1) ?? 0)) lists.pop();
        }
        let base = lists.at(-1) ?? 0;
        if (!paragraph && indent >= base + 4) {
            // An indented code block
            empty();
            continue;
        }
        // A thematic break, and a setext heading's underline, which no lazy line is: the paragraph above
        // ends there
        if (THEMATIC_BREAK.test(content) || (paragraph && !lazy && SETEXT_UNDERLINE.test(content))) {
            kept.push({ text: rest, continues: false, row: false });
            paragraph = false;
            table = false;
            continue;
        }
        const item = LIST_MARKER.exec(content);
        if (item && !continues) {
            const spaces = item[2] ? indentOf(item[2]) : 1;
            base = indent + item[1].length + (spaces > 4 ? 1 : spaces);
            lists.push(base);
            content = content.slice(item[0].length);
        }
        const opening = CODE_FENCE.exec(content)?.[1];
        // A ``` fence's info string has no backtick: "```a```" is inline code
        if (opening && !continues && !(opening[0] === '`' && content.slice(opening.length).includes('`'))) {
            fence = { marker: opening, depth, offset: base };
            empty();
            paragraph = false;
            continue;
        }
        // A table: a header row, a delimiter row with as many cells under it, and the rows after them
        const header = kept.at(-1);
        if (continues && !table && header && content.includes('|') && TABLE_DELIMITER.test(content)
            && cellCount(header.text) === cellCount(content)) {
            header.continues = false;
            header.row = true;
            table = true;
        }
        kept.push({ text: rest, continues: continues && !table, row: table });
        paragraph = !HEADING.test(content);
    }
    return kept;
}

/** Text emptied, but for its line breaks, so line numbers stay as they were */
const lineBreaksOf = (text: string) => text.replace(/[^\n]/g, '');
/** Text with each match of `pattern` emptied, but for its line breaks */
const emptied = (text: string, pattern: RegExp) => text.replace(pattern, lineBreaksOf);

/**
 * A paragraph without its inline code, but for its line breaks: from a run of backticks to the next run as
 * long. A run with no partner is only backticks. A backslash escapes a backtick, which then opens no code,
 * but not in code: `C:\` is code.
 */
function withoutInlineCode(paragraph: string): string {
    if (!paragraph.includes('`')) return paragraph;
    // Where each run of backticks starts, by its length, and for each length the first run not passed yet
    const runs = new Map<number, number[]>();
    for (const { 0: run, index = 0 } of paragraph.matchAll(/`+/g)) {
        const starts = runs.get(run.length);
        if (starts) starts.push(index);
        else runs.set(run.length, [index]);
    }
    const passed = new Map<number, number>();
    const closingAfter = (length: number, from: number): number => {
        const starts = runs.get(length) ?? [];
        let next = passed.get(length) ?? 0;
        while (next < starts.length && (starts[next] ?? 0) < from) next++;
        passed.set(length, next);
        return starts[next] ?? -1;
    };

    let result = '';
    let kept = 0;
    for (let i = 0; i < paragraph.length; i++) {
        const char = paragraph[i];
        if (char === '\\') {
            if (PUNCTUATION.test(paragraph[i + 1] ?? '')) i++;
            continue;
        }
        if (char !== '`') continue;
        let end = i + 1;
        while (paragraph[end] === '`') end++;
        const closing = closingAfter(end - i, end);
        if (closing === -1) {
            i = end - 1;
            continue;
        }
        const closed = closing + end - i;
        result += paragraph.slice(kept, i) + lineBreaksOf(paragraph.slice(i, closed));
        kept = closed;
        i = closed - 1;
    }
    return result + paragraph.slice(kept);
}

/**
 * The Markdown without its code (code blocks and inline code), %% comments and HTML comments, and without
 * its quote and callout markers, line for line. Inline code may go on to the next line, but ends with its
 * paragraph, as with each list item, heading and table cell: a backtick with no partner there is only a
 * backtick.
 *
 * @param keepComments - Keeps %% comments, whose images Live Preview draws
 */
export function withoutCode(markdown: string, keepComments = false): string {
    const blocks: string[] = [];
    let paragraph: string[] = [];
    const endParagraph = () => {
        if (paragraph.length > 0) blocks.push(withoutInlineCode(paragraph.join('\n')));
        paragraph = [];
    };
    for (const { text, continues, row } of linesOutsideCodeBlocks(markdown)) {
        if (!continues) endParagraph();
        if (row) blocks.push(cellsOf(text).map(withoutInlineCode).join('|'));
        else paragraph.push(text);
    }
    endParagraph();
    const text = blocks.join('\n');
    return emptied(keepComments ? text : emptied(text, /%%[\s\S]*?%%/g), /<!--[\s\S]*?-->/g);
}

// A backslash and the character it escapes, which is then no image's "!" or tag's "<"; an HTML <img> tag (a
// quoted value may hold ">"); or a Markdown image's "![alt]", not a wiki link's ![[…]], with its [label]
// if it has one. Its (address "title"), if it has one, is read after it.
const IMAGE = new RegExp([
    String.raw`\\[\s\S]`,
    String.raw`(<img(?=[\s/>])(?:[^>"']|"[^"]*"|'[^']*')*>)`,
    String.raw`!\[(?!\[)((?:[^\[\]\\\n]|\\.|\[(?:[^\[\]\\\n]|\\.)*\])*)\](?:\[((?:[^\[\]\\\n]|\\.)*)\])?`,
].join('|'), 'gi');
// A link reference definition: [label]: address, which may be on the next line
const DEFINITION = /^[ \t]{0,3}\[((?:[^[\]\\\n]|\\.)+)\]:[ \t]*\n?[ \t]*(<[^<>\n]*>|\S+)/gm;
// A backslash before ASCII punctuation, which Markdown drops
const ESCAPE = /\\([!-/:-@[-`{-~])/g;
// The size an Obsidian Markdown image gives after its alt text: |200 or |200x100
const SIZE = /\|[ \t]*\d+(?:[ \t]*x[ \t]*\d+)?[ \t]*$/;

const labelKey = (label: string) => label.trim().replace(/\s+/g, ' ').toLowerCase();
const attribute = (value: string) => value.replace(/&(?![#\w]+;)/g, '&amp;').replace(/"/g, '&quot;');

/**
 * An address URI-decoded, as decodeURI() does: each run of percent-encoded bytes that is UTF-8, so that a
 * "%" on its own, which Reading view may give as "%25", and a run that is not UTF-8 stay as they are
 */
export function decodedAddress(address: string): string {
    if (!address.includes('%')) return address;
    return address.replace(/(?:%[\da-f]{2})+/gi, (encoded) => {
        try {
            return decodeURI(encoded);
        } catch {
            return encoded;
        }
    });
}

/** The path of a file on this device that an address names, lowercase with forward slashes, or null */
function localPathOf(address: string, kind: WrittenImage['kind']): string | null {
    let path: string;
    if (/^file:/i.test(address)) path = address.replace(/^file:\/*/i, '');
    // A Markdown image of a vault path is drawn as an embed, never as a bare <img>
    else if (kind === 'markdown') return null;
    // A web or data: address, not a Windows path's "C:"
    else if (/^[a-z][\w+.-]*:/i.test(address) && !/^[a-z]:[\\/]/i.test(address)) return null;
    else path = address;
    path = (path.split(/[?#]/)[0] ?? '').replace(/\\/g, '/').replace(/^(?:\.{0,2}\/)+/, '').toLowerCase();
    return path === '' ? null : path;
}

/**
 * The path a drawn image's address names on this device, lowercase with forward slashes, as Reading view
 * gives a file's address: app://…/C:/vault/note.png, or on a phone http://localhost/_capacitor_file_/….
 */
export function drawnPath(src: string): string {
    try {
        return decodedAddress(new URL(src).pathname).replace(/\\/g, '/').toLowerCase();
    } catch {
        return '';
    }
}

/** Whether a written image's local path names the file a drawn image's path does */
export const samePath = (drawn: string, written: string) => drawn === `/${written}` || drawn.endsWith(`/${written}`);

/** The images the Markdown writes, in its order */
/** The link reference definitions of some Markdown, `[label]: address`, by label: the first of each */
export function referenceDefinitions(markdown: string): Map<string, string> {
    const definitions = new Map<string, string>();
    for (const [, label, address] of withoutCode(markdown).matchAll(DEFINITION)) {
        const key = labelKey(label ?? '');
        if (!definitions.has(key)) definitions.set(key, address ?? '');
    }
    return definitions;
}

/**
 * The images the Markdown writes, in its order. A reference-style image (`![alt][label]`) takes its
 * address from a definition in the Markdown, or else from `noteDefinitions`: the whole note's, when the
 * Markdown is one section of it.
 */
export function writtenImages(markdown: string, noteDefinitions?: () => Map<string, string>): WrittenImage[] {
    if (!/<img\b|!\[/i.test(markdown)) return [];
    const text = withoutCode(markdown);
    // Read only for a reference-style image
    let definitions: Map<string, string> | null = null;
    const definitionOf = (label: string) => {
        definitions ??= referenceDefinitions(text);
        return definitions.get(label) ?? noteDefinitions?.().get(label);
    };

    // Each image as an <img> tag, so the browser reads its address and alt text as it does in the note
    const found: Array<{ line: number; kind: WrittenImage['kind']; tag: string }> = [];
    let line = 0;
    let lineCountedTo = 0;
    const images = new RegExp(IMAGE);
    for (let match = images.exec(text); match; match = images.exec(text)) {
        const [whole, html, alt, label] = match;
        if (whole.startsWith('\\')) continue;
        const { index } = match;
        for (let i = text.indexOf('\n', lineCountedTo); i !== -1 && i < index; i = text.indexOf('\n', i + 1)) line++;
        lineCountedTo = index;
        if (html) {
            found.push({ line, kind: 'html', tag: html });
            continue;
        }
        // ![alt](address "title"), whose brackets may be in each other and which may go on to the next line
        const end = index + whole.length;
        const inline = label === undefined && text[end] === '(' ? readTarget(text, end + 1, true) : null;
        if (inline) images.lastIndex = inline.close + 1;
        // Or ![alt][label] and ![alt], with the address their label's definition gives
        const definition = inline ? undefined : definitionOf(labelKey(label || alt || ''));
        if (!inline && definition === undefined) continue;
        const shownAddress = inline?.path ?? (definition ?? '').replace(/^<([\s\S]*)>$/, '$1').replace(ESCAPE, '$1');
        const shownAlt = (alt ?? '').replace(ESCAPE, '$1').replace(SIZE, '').trim();
        found.push({ line, kind: 'markdown', tag: `<img src="${attribute(shownAddress)}" alt="${attribute(shownAlt)}">` });
    }
    if (found.length === 0) return [];

    const parsed = new DOMParser().parseFromString(found.map(({ tag }) => tag).join('\n'), 'text/html').querySelectorAll('img');
    // Each tag is a whole <img> tag, which the browser reads as one image: one image each
    const tagOf = (i: number): Element | null => parsed.length === found.length
        ? parsed[i] ?? null
        : new DOMParser().parseFromString(found[i]?.tag ?? '', 'text/html').querySelector('img');
    return found.map(({ line: at, kind }, i) => {
        const tag = tagOf(i);
        const address = tag?.getAttribute('src') ?? '';
        return {
            line: at,
            kind,
            alt: tag?.getAttribute('alt') ?? '',
            address: decodedAddress(address),
            localPath: localPathOf(decodedAddress(address), kind),
        };
    });
}
