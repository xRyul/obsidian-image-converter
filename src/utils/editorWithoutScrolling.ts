import type { Editor, EditorChange, EditorPosition } from "obsidian";
import type { EditorView } from "@codemirror/view";

/*
 * Change the note without scrolling it.
 *
 * Obsidian's editor.transaction(), replaceRange() and setLine() always scroll the text cursor into view.
 * When the plugin changes an image's link (a resize, or the right-click menu's size, caption, Cut and
 * "Delete image and link"), the text cursor is often somewhere else, such as the top of the note, so the
 * note jumped there and the image left the screen. These make the same change through CodeMirror without
 * asking it to scroll. Positions become offsets with editor.posToOffset(), as Obsidian's own methods do.
 * Without a CodeMirror view they fall back to Obsidian's method.
 */

/** The editor's CodeMirror view, which is not in Obsidian's API, or null */
export const viewOf = (editor: Editor): EditorView | null => {
    const view = (editor as unknown as { cm?: EditorView }).cm;
    return view && typeof view.dispatch === "function" ? view : null;
};

/** Like editor.transaction({ changes }): one undo step, every position refers to the note before any change */
export function transactionWithoutScrolling(editor: Editor, changes: EditorChange[]): void {
    const view = viewOf(editor);
    if (!view) {
        editor.transaction({ changes });
        return;
    }
    view.dispatch({
        changes: changes.map((change) => ({
            from: editor.posToOffset(change.from),
            to: editor.posToOffset(change.to ?? change.from),
            insert: change.text,
        })),
    });
}

/** Like editor.setLine(line, text) */
export function setLineWithoutScrolling(editor: Editor, line: number, text: string): void {
    const view = viewOf(editor);
    if (!view) {
        editor.setLine(line, text);
        return;
    }
    view.dispatch({
        changes: {
            from: editor.posToOffset({ line, ch: 0 }),
            to: editor.posToOffset({ line, ch: editor.getLine(line).length }),
            insert: text,
        },
    });
}

/** Like editor.replaceRange(text, from, to) */
export function replaceRangeWithoutScrolling(editor: Editor, text: string, from: EditorPosition, to?: EditorPosition): void {
    const view = viewOf(editor);
    if (!view) {
        editor.replaceRange(text, from, to);
        return;
    }
    view.dispatch({
        changes: {
            from: editor.posToOffset(from),
            to: editor.posToOffset(to ?? from),
            insert: text,
        },
    });
}

/**
 * Like editor.replaceRange(text, at), with the text cursor after the text. In one change, as a second one would
 * make the note jump when the text goes in above what is on screen.
 *
 * @param scroll - Whether to scroll the cursor into view.
 */
export function insertBeforeCursor(editor: Editor, text: string, at: EditorPosition, scroll: boolean): void {
    const view = viewOf(editor);
    if (!view) {
        editor.replaceRange(text, at);
        editor.setCursor({ line: at.line, ch: at.ch + text.length });
        return;
    }
    const from = editor.posToOffset(at);
    view.dispatch({ changes: { from, insert: text }, selection: { anchor: from + text.length }, scrollIntoView: scroll });
}

/** Whether a position is in the part of the note on screen. True without a CodeMirror view, which can't tell. */
export function isInView(editor: Editor, position: EditorPosition): boolean {
    const view = viewOf(editor);
    if (!view) return true;
    const coords = view.coordsAtPos(editor.posToOffset(position));
    const { top, bottom } = view.scrollDOM.getBoundingClientRect();
    return coords !== null && coords.bottom > top && coords.top < bottom;
}
