import type { Editor, EditorPosition, TFile } from "obsidian";
import { EditorView, type ViewUpdate } from "@codemirror/view";
import { viewOf } from "./utils/editorWithoutScrolling";

/*
 * Where the links of dropped or pasted images go.
 *
 * The links go in once the images are saved, which can take seconds, and the note can change meanwhile: a line
 * typed above, a sync, another paste. A line and column kept from the start would then be in the middle of other
 * text. So each place moves along with the text around it, as CodeMirror's own positions do.
 */

type Doc = EditorView["state"]["doc"];

const isSame = (one: EditorPosition, other: EditorPosition): boolean => one.line === other.line && one.ch === other.ch;

/** Where a drop or paste puts its links, and where the text cursor was then. */
export class PastePlace {
	cursor: EditorPosition;

	/**
	 * @param at - Where the images were dropped or pasted, and now where that is.
	 * @param isShown - Whether the editor still shows the note. Its tab can show another one, whose changes say
	 * nothing about this place.
	 */
	constructor(readonly editor: Editor, readonly note: TFile, public at: EditorPosition, readonly isShown: () => boolean) {
		this.cursor = editor.getCursor();
	}

	/** Whether the text cursor is where the drop or paste left it, or where the links go. */
	hasCursorStayed(): boolean {
		const head = this.editor.getCursor();
		return isSame(head, this.at) || isSame(head, this.cursor);
	}

	/** Whether the text cursor is where the links go, with no text selected. */
	isAtCursor(): boolean {
		return isSame(this.editor.getCursor("from"), this.at) && isSame(this.editor.getCursor("to"), this.at);
	}
}

/** The places of the drops and pastes whose images are being saved, in the order they were made. */
export class PastePlaces {
	private readonly places = new Set<PastePlace>();

	/** Moves the places along with each change to a note. It does nothing while no image is being saved. */
	readonly extension = EditorView.updateListener.of((update) => {
		if (!update.docChanged) return;
		for (const place of this.places) {
			if (viewOf(place.editor) !== update.view || !place.isShown()) continue;
			place.at = follow(place.at, update);
			place.cursor = follow(place.cursor, update);
		}
	});

	add(editor: Editor, note: TFile, at: EditorPosition, isShown: () => boolean): PastePlace {
		const place = new PastePlace(editor, note, at, isShown);
		this.places.add(place);
		return place;
	}

	delete(place: PastePlace): void {
		this.places.delete(place);
	}

	/**
	 * Keeps the links of several pastes at one place in the order of the pastes, whichever is saved first: the
	 * place of a later one goes after the links just put in, that of an earlier one before them.
	 *
	 * @param together - The other places that were at the same place before the links went in.
	 * @param lineAt - A line of the note as it is now, with the links in it.
	 */
	keepOrder(inserted: PastePlace, together: PastePlace[], links: string, lineAt: (line: number) => string): void {
		const order = [...this.places];
		for (const place of together) {
			const from = lineAt(place.at.line).indexOf(links);
			if (from === -1) continue;
			const isLater = order.indexOf(place) > order.indexOf(inserted);
			place.at = { line: place.at.line, ch: isLater ? from + links.length : from };
		}
	}

	/** The other drops and pastes that put their links in the same place of the same note. A tab has one editor for all the notes it shows. */
	togetherWith(place: PastePlace): PastePlace[] {
		return [...this.places].filter((other) => other !== place
			&& other.editor === place.editor && other.note === place.note && isSame(other.at, place.at));
	}
}

/** Where a position is after a change. Text typed right at it goes after it. */
function follow(at: EditorPosition, { startState, state, changes }: ViewUpdate): EditorPosition {
	const before = offsetOf(startState.doc, at);
	let after = changes.mapPos(before, -1);
	changes.iterChanges((fromA, toA, fromB, _toB, inserted) => {
		// CodeMirror takes a position inside replaced text to its start. But a formatter replaces the whole note,
		// and Obsidian a whole table when one of its cells closes
		if (fromA < before && before < toA) {
			after = fromB + placeIn(startState.doc.sliceString(fromA, toA), inserted.toString(), before - fromA);
		}
	});
	const line = state.doc.lineAt(after);
	return { line: line.number - 1, ch: after - line.from };
}

function offsetOf(doc: Doc, { line, ch }: EditorPosition): number {
	if (line >= doc.lines) return doc.length;
	const { from, to } = doc.line(line + 1);
	return Math.min(from + ch, to);
}

/**
 * Where an index of a text is in the text that replaces it: as far from the start, or from the end, when nothing
 * changed up to there, or else in the same line and column.
 */
export function placeIn(before: string, after: string, index: number): number {
	const shorter = Math.min(before.length, after.length);
	let same = 0;
	while (same < index && same < shorter && before[same] === after[same]) same++;
	if (same === index) return index;

	const rest = before.length - index;
	same = 0;
	while (same < rest && same < shorter && before[before.length - 1 - same] === after[after.length - 1 - same]) same++;
	if (same === rest) return after.length - rest;

	const linesBefore = before.slice(0, index).split("\n");
	const lines = after.split("\n");
	const line = Math.min(linesBefore.length, lines.length) - 1;
	const ch = Math.min(linesBefore[linesBefore.length - 1].length, lines[line].length);
	return lines.slice(0, line).reduce((sum, text) => sum + text.length + 1, 0) + ch;
}
