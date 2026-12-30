/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, afterEach } from 'vitest';
import { EditorView } from '@codemirror/view';
import { PastePlaces, placeIn } from '../../src/PastePlaces';

const NOTE = { path: 'a.md' } as any;
const views: EditorView[] = [];
afterEach(() => { while (views.length) views.pop()?.destroy(); });

// A note in a real CodeMirror editor, with the one method of Obsidian's editor the places use. "‸" is the cursor
function open(text: string) {
  const places = new PastePlaces();
  const view = new EditorView({ doc: text.replace('‸', ''), selection: { anchor: text.indexOf('‸') }, extensions: [places.extension] });
  views.push(view);
  const editor = {
    cm: view,
    getCursor: (side: 'from' | 'to' | 'head' = 'head') => {
      const offset = view.state.selection.main[side];
      const line = view.state.doc.lineAt(offset);
      return { line: line.number - 1, ch: offset - line.from };
    },
  } as any;
  const change = (from: number, to: number, insert: string) => view.dispatch({ changes: { from, to, insert } });
  // The note with "▮" at a place
  const show = ({ at: { line, ch } }: { at: { line: number; ch: number } }) => {
    const offset = view.state.doc.line(line + 1).from + ch;
    return `${view.state.sliceDoc(0, offset)}▮${view.state.sliceDoc(offset)}`;
  };
  return { places, view, editor, change, show };
}

describe('Where the links of a paste go once the note has changed', () => {
  it.each([
    ['a line above', 0, 0, 'New\n', 'New\nab ▮cd\nend'],
    ['words earlier in the line', 0, 1, 'long', 'longb ▮cd\nend'],
    ['words later in the line', 4, 5, 'xyz', 'ab ▮cxyz\nend'],
    ['words right at the place, which go after it', 3, 3, 'typed ', 'ab ▮typed cd\nend'],
    ['the text around it deleted', 1, 7, '', 'a▮nd'],
  ])('Given %s, Then the place is still in the same text', (_name, from, to, insert, want) => {
    const { places, editor, change, show } = open('ab ‸cd\nend');
    const place = places.add(editor, NOTE, editor.getCursor(), () => true);
    change(from, to, insert);
    expect(show(place)).toBe(want);
  });

  it('Given the whole note is written anew, as a formatter does, Then the place stays in its line', () => {
    const { places, editor, view, change, show } = open('one\nab ‸cd\nend');
    const place = places.add(editor, NOTE, editor.getCursor(), () => true);
    change(0, view.state.doc.length, 'one\nab cd\nend\n');
    expect(show(place)).toBe('one\nab ▮cd\nend\n');
  });

  it('Given the tab shows another note, Then its changes do not move the place', () => {
    let isShown = true;
    const { places, editor, change } = open('ab ‸cd');
    const place = places.add(editor, NOTE, editor.getCursor(), () => isShown);
    isShown = false;
    change(0, 0, 'New\n');
    expect(place.at).toEqual({ line: 0, ch: 3 });
  });

  it('Given the links are in, Then the place is not followed any more', () => {
    const { places, editor, change } = open('ab ‸cd');
    const place = places.add(editor, NOTE, editor.getCursor(), () => true);
    places.delete(place);
    change(0, 0, 'New\n');
    expect(place.at).toEqual({ line: 0, ch: 3 });
  });

  it.each([
    ['nothing was done', () => {}, true],
    ['a line was added above, which moves it along', (note: any) => note.change(0, 0, 'New\n'), true],
    ['it was put elsewhere', (note: any) => note.view.dispatch({ selection: { anchor: 0 } }), false],
    ['the user typed on', (note: any) => note.view.dispatch(note.view.state.replaceSelection('typed')), false],
  ])('Given %s, Then the place knows whether the cursor stayed', (_name, act, stayed) => {
    const note = open('ab ‸cd');
    const place = note.places.add(note.editor, NOTE, note.editor.getCursor(), () => true);
    act(note);
    expect(place.hasCursorStayed()).toBe(stayed);
  });

  it.each([[0, 1], [1, 0]])('Given two pastes at one place, When paste %i is saved first, Then the links are in the order of the pastes', (first, second) => {
    const { places, view, editor, change } = open('ab ‸cd');
    const pastes = [0, 1].map(() => places.add(editor, NOTE, editor.getCursor(), () => true));
    for (const index of [first, second]) {
      const place = pastes[index];
      const links = `<${index + 1}>`;
      const together = places.togetherWith(place);
      change(place.at.ch, place.at.ch, links);
      places.keepOrder(place, together, links, (line) => view.state.doc.line(line + 1).text);
      places.delete(place);
    }
    expect(view.state.doc.toString()).toBe('ab <1><2>cd');
  });

  it('Given a paste in another note the same tab showed, at the same line and column, Then it is not at the same place', () => {
    const { places, editor } = open('ab ‸cd');
    const [one, other, again] = [NOTE, { path: 'b.md' } as any, NOTE].map((note) => places.add(editor, note, editor.getCursor(), () => true));
    expect(places.togetherWith(one)).toEqual([again]);
    expect(places.togetherWith(other)).toEqual([]);
  });
});

describe('placeIn', () => {
  // "▮" is the place
  it.each([
    ['nothing changed up to it', 'abc▮def', 'abc▮xyz'],
    ['nothing changed from it on', 'abc▮def', 'x▮def'],
    ['a table drawn anew with wider cells: the same line and column', '| 1 | 2 |\n| a▮b | c |', '| 1  | 2  |\n| a▮bc | c  |'],
    ['a text with fewer lines, the last one shorter: its end', 'one\ntwo\nthr▮ee', 'x▮'],
  ])('%s', (_name, before, after) => {
    expect(placeIn(before.replace('▮', ''), after.replace('▮', ''), before.indexOf('▮'))).toBe(after.indexOf('▮'));
  });
});
