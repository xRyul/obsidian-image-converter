import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it } from 'vitest';
import { INDENTED_LINE_CLASS, indentedLines, isIndentedLine } from '@/ImageAlignmentIndentedLines';

describe('isIndentedLine', () => {
  it.each([
    ['\tunder a list item', true],
    ['    four spaces', true],
    ['  two spaces', true],
    ['\t\ttwo tabs', true],
    ['\t![[image.png|200]]', true],
    ['\t![|200](https://example.com/image.png)', true],
    ['\t-no space after the dash', true],
  ])('%j starts with tabs or spaces', (text, want) => {
    expect(isIndentedLine(text)).toBe(want);
  });

  // List and quote lines have Obsidian's own classes; a blank line has no text to indent
  it.each([
    ['- a list item'],
    ['\t- a nested list item'],
    ['\t* a nested list item'],
    ['\t1. a nested numbered item'],
    ['\t2) a nested numbered item'],
    ['> a quote'],
    ['\t> a quote in a list item'],
    ['plain text'],
    ['![[image.png]]'],
    ['\t'],
    ['   '],
    [''],
  ])('%j is not an indented line', (text) => {
    expect(isIndentedLine(text)).toBe(false);
  });
});

describe('indentedLines editor extension', () => {
  let view: EditorView | null = null;

  afterEach(() => {
    view?.destroy();
    view = null;
  });

  const marked = (editor: EditorView) =>
    Array.from(editor.contentDOM.querySelectorAll('.cm-line')).map((line) => line.classList.contains(INDENTED_LINE_CLASS));

  it('marks the lines that start with tabs or spaces', () => {
    view = new EditorView({
      doc: '- item\n\tunder it ![[image.png]]\n\t- nested\nplain\n    spaces',
      extensions: [indentedLines],
      parent: document.body,
    });

    expect(marked(view)).toEqual([false, true, false, false, true]);
  });

  it('follows edits', () => {
    view = new EditorView({ doc: '- item\nplain', extensions: [indentedLines], parent: document.body });
    expect(marked(view)).toEqual([false, false]);

    view.dispatch({ changes: { from: view.state.doc.line(2).from, insert: '\t' } });
    expect(marked(view)).toEqual([false, true]);

    view.dispatch({ changes: { from: view.state.doc.line(2).from, to: view.state.doc.line(2).from + 1 } });
    expect(marked(view)).toEqual([false, false]);
  });
});
