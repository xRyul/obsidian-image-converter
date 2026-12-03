import { Decoration, DecorationSet, EditorView, ViewPlugin, ViewUpdate } from "@codemirror/view";

/** The class on a Live Preview line that starts with tabs or spaces */
export const INDENTED_LINE_CLASS = "image-converter-indented-line";

// Where Obsidian takes a line's hanging indent to end: tabs, spaces and quote marks, then a list marker
const LINE_PREFIX = /^([>\s]*)((?:[*+-]|\d+[.)]) )?/;

/**
 * Whether a line starts with tabs or spaces and has text after them, such as a line under a list
 * item, indented like its text. Obsidian gives such a line a hanging indent, as it does list and
 * quote lines. A list or quote line is left out, because Obsidian gives it a class of its own
 * (HyperMD-list-line, HyperMD-quote).
 */
export function isIndentedLine(text: string): boolean {
	const match = LINE_PREFIX.exec(text);
	if (!match || !match[1] || match[2] || match[1].includes(">")) return false;
	return match[0].length < text.length;
}

const indentedLine = Decoration.line({ class: INDENTED_LINE_CLASS });

function decorate(view: EditorView): DecorationSet {
	const { doc } = view.state;
	const ranges: ReturnType<typeof indentedLine.range>[] = [];
	let lastLine = 0;
	for (const { from, to } of view.visibleRanges) {
		for (let pos = from; pos <= to;) {
			const line = doc.lineAt(pos);
			if (line.number > lastLine && isIndentedLine(line.text)) ranges.push(indentedLine.range(line.from));
			lastLine = line.number;
			pos = line.to + 1;
		}
	}
	return Decoration.set(ranges);
}

/**
 * Marks the lines that start with tabs or spaces, for the alignment CSS.
 *
 * Obsidian measures a line's hanging indent with the indent cleared, as where its leading tab, or
 * its "- " or "> ", ends. An image floated left in the line, or beside it, pushes that point right,
 * so the image's width was measured into the indent: the line and its image moved right by that
 * much, and text was drawn over the image. The CSS starts an image in such a line one line down,
 * and lays out the line as its own block beside an image. It knows list and quote lines by
 * Obsidian's classes. An indented line has no class of its own, and the indentation guides that
 * mark its tabs can be turned off, so this adds one.
 */
export const indentedLines = ViewPlugin.fromClass(
	class {
		decorations: DecorationSet;

		constructor(view: EditorView) {
			this.decorations = decorate(view);
		}

		update(update: ViewUpdate) {
			if (update.docChanged || update.viewportChanged) this.decorations = decorate(update.view);
		}
	},
	{ decorations: (plugin) => plugin.decorations }
);
