/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument */
import { describe, it, expect, vi } from 'vitest';
import { insertBeforeCursor, isInView, replaceRangeWithoutScrolling, setLineWithoutScrolling, transactionWithoutScrolling } from '../../../src/utils/editorWithoutScrolling';

/**
 * A note in an editor with a CodeMirror view. posToOffset works as Obsidian's does: a line past the end
 * is the end of the note, and a ch past the end of a line runs on.
 */
function makeEditor(text: string, withView = true) {
  let doc = text;
  const lines = () => doc.split('\n');
  const posToOffset = ({ line, ch }: { line: number; ch: number }) => {
    if (line < 0) return 0;
    if (line >= lines().length) return doc.length;
    return lines().slice(0, line).reduce((sum, l) => sum + l.length + 1, 0) + ch;
  };
  const dispatch = vi.fn((spec: any) => {
    // every change refers to the note as it was before the transaction
    const changes = [].concat(spec.changes).sort((a: any, b: any) => b.from - a.from);
    for (const change of changes as any[]) doc = `${doc.slice(0, change.from)}${change.insert}${doc.slice(change.to)}`;
  });
  const editor: any = {
    getLine: (line: number) => lines()[line],
    posToOffset,
    transaction: vi.fn(),
    setLine: vi.fn(),
    replaceRange: vi.fn(),
    text: () => doc,
  };
  if (withView) editor.cm = { dispatch };
  return { editor, dispatch };
}

describe('Changing the note without scrolling it', () => {
  it('transactionWithoutScrolling makes every change in one transaction, without scrolling', () => {
    const { editor, dispatch } = makeEditor('a ![[x.png|200]] b ![[x.png|200]]');

    transactionWithoutScrolling(editor, [
      { from: { line: 0, ch: 2 }, to: { line: 0, ch: 16 }, text: '![[x.png|300]]' },
      { from: { line: 0, ch: 19 }, to: { line: 0, ch: 33 }, text: '![[x.png|300]]' },
    ]);

    expect(editor.text()).toBe('a ![[x.png|300]] b ![[x.png|300]]');
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch.mock.calls[0][0].scrollIntoView).toBeUndefined();
    expect(editor.transaction).not.toHaveBeenCalled();
  });

  it('setLineWithoutScrolling replaces the whole line, without scrolling', () => {
    const { editor, dispatch } = makeEditor('top\n![[x.png|200]]\nbottom');

    setLineWithoutScrolling(editor, 1, '![[x.png|Caption|300]]');

    expect(editor.text()).toBe('top\n![[x.png|Caption|300]]\nbottom');
    expect(dispatch.mock.calls[0][0].scrollIntoView).toBeUndefined();
    expect(editor.setLine).not.toHaveBeenCalled();
  });

  it('replaceRangeWithoutScrolling removes a range, and a whole last line, without scrolling', () => {
    const { editor, dispatch } = makeEditor('top\nsee ![[x.png]] here\n![[y.png]]');

    replaceRangeWithoutScrolling(editor, '', { line: 1, ch: 4 }, { line: 1, ch: 15 });
    expect(editor.text()).toBe('top\nsee here\n![[y.png]]');

    // Obsidian removes a line by replacing up to the start of the next one, which past the end is the end of the note
    replaceRangeWithoutScrolling(editor, '', { line: 2, ch: 0 }, { line: 3, ch: 0 });
    expect(editor.text()).toBe('top\nsee here\n');

    for (const [spec] of dispatch.mock.calls) expect(spec.scrollIntoView).toBeUndefined();
    expect(editor.replaceRange).not.toHaveBeenCalled();
  });

  it('replaceRangeWithoutScrolling without an end inserts at the start', () => {
    const { editor } = makeEditor('ab');

    replaceRangeWithoutScrolling(editor, 'X', { line: 0, ch: 1 });

    expect(editor.text()).toBe('aXb');
  });

  it('without a CodeMirror view, each falls back to Obsidian\'s own method', () => {
    const { editor } = makeEditor('line', false);
    const changes = [{ from: { line: 0, ch: 0 }, to: { line: 0, ch: 4 }, text: 'new' }];

    transactionWithoutScrolling(editor, changes);
    setLineWithoutScrolling(editor, 0, 'new');
    replaceRangeWithoutScrolling(editor, '', { line: 0, ch: 0 }, { line: 0, ch: 2 });

    expect(editor.transaction).toHaveBeenCalledWith({ changes });
    expect(editor.setLine).toHaveBeenCalledWith(0, 'new');
    expect(editor.replaceRange).toHaveBeenCalledWith('', { line: 0, ch: 0 }, { line: 0, ch: 2 });
  });

  it.each([true, false])('insertBeforeCursor puts the cursor after the text in the same change, scrolling to it: %s', (scroll) => {
    const { editor, dispatch } = makeEditor('one\ntwo');
    editor.cm.dispatch = vi.fn();

    insertBeforeCursor(editor, 'XY', { line: 1, ch: 1 }, scroll);

    expect(editor.cm.dispatch).toHaveBeenCalledExactlyOnceWith({ changes: { from: 5, insert: 'XY' }, selection: { anchor: 7 }, scrollIntoView: scroll });
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('insertBeforeCursor falls back to Obsidian\'s own methods without a CodeMirror view', () => {
    const { editor } = makeEditor('one', false);
    editor.setCursor = vi.fn();

    insertBeforeCursor(editor, 'XY', { line: 0, ch: 1 }, true);

    expect(editor.replaceRange).toHaveBeenCalledWith('XY', { line: 0, ch: 1 });
    expect(editor.setCursor).toHaveBeenCalledWith({ line: 0, ch: 3 });
  });

  it.each([
    ['on screen', { top: 50, bottom: 60 }, true],
    ['above it', { top: -30, bottom: -10 }, false],
    ['below it', { top: 120, bottom: 140 }, false],
    ['not drawn', null, false],
  ])('isInView, given a position %s', (_name, coords, want) => {
    const { editor } = makeEditor('one');
    editor.cm.coordsAtPos = () => coords;
    editor.cm.scrollDOM = { getBoundingClientRect: () => ({ top: 0, bottom: 100 }) };
    expect(isInView(editor, { line: 0, ch: 0 })).toBe(want);
  });
});
