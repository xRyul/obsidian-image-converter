import { afterEach, describe, expect, it } from 'vitest';
import { isNoteImage } from '../../../src/utils/noteImage';

// Builds nested elements from class lists, outermost first, and puts an <img> in the innermost
function imgIn(...classLists: string[]): HTMLImageElement {
  let parent: HTMLElement = document.body;
  for (const classes of classLists) {
    const el = document.createElement('div');
    el.className = classes;
    parent.appendChild(el);
    parent = el;
  }
  const img = document.createElement('img');
  parent.appendChild(img);
  return img;
}

describe('isNoteImage', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it.each([
    ['an image embed in a Live Preview line', ['markdown-source-view', 'cm-content', 'cm-line', 'internal-embed image-embed', 'image-wrapper']],
    ['a web image embed in a Live Preview line', ['markdown-source-view', 'cm-content', 'cm-line', 'image-embed', 'image-wrapper']],
    ['an HTML <img> tag in a Live Preview line (#402)', ['markdown-source-view', 'cm-content', 'cm-line', 'cm-html-embed']],
    ['an HTML <img> tag inside other HTML in a Live Preview line', ['markdown-source-view', 'cm-content', 'cm-line', 'cm-html-embed', 'some-html-div']],
    ['a bare web image in Reading view', ['markdown-preview-view markdown-rendered', 'markdown-preview-sizer', 'el-p']],
    ['a bare web image in a Live Preview table', ['cm-content', 'cm-embed-block cm-table-widget markdown-rendered', 'table-cell-wrapper']],
    ['a bare web image in a note embedded in Live Preview', ['cm-content', 'cm-line', 'internal-embed markdown-embed', 'markdown-embed-content', 'markdown-preview-view markdown-rendered']],
    ['an image outside any note', ['some-view']],
  ])('%s is the note\'s image', (_name, classLists) => {
    expect(isNoteImage(imgIn(...classLists))).toBe(true);
  });

  it.each([
    ['a highlight colour dot (#446)', ['markdown-source-view', 'cm-content', 'cm-line', 'cm-highlight-color-widget']],
    ['a CodeMirror widget buffer', ['markdown-source-view', 'cm-content', 'cm-line']],
  ])('%s is not', (_name, classLists) => {
    expect(isNoteImage(imgIn(...classLists))).toBe(false);
  });
});
