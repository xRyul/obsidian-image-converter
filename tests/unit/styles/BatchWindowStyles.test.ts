// eslint-disable-next-line import/no-nodejs-modules -- this test reads the plugin stylesheet from disk.
import { readFileSync } from 'node:fs';
// eslint-disable-next-line import/no-nodejs-modules -- this test reads the plugin stylesheet from disk.
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const pluginStyles = readFileSync(resolve(process.cwd(), 'styles.css'), 'utf8');
// The selectors of styles.css, comments left out
const selectors = pluginStyles
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .split('}')
  .map((block) => block.split('{')[0].trim())
  .filter(Boolean);

describe('image window styles', () => {
  afterEach(() => {
    document.head.replaceChildren();
    document.body.replaceChildren();
  });

  // Obsidian's .modal-header is its window's own: on phones it lays it out as a row (#564)
  it("has no rule for Obsidian's .modal-header", () => {
    expect(selectors.filter((s) => /\.modal-header(?![\w-])/.test(s))).toEqual([]);
  });

  it('wraps a long note or folder name with no spaces', () => {
    // eslint-disable-next-line obsidianmd/no-forbidden-elements -- the stylesheet must be applied to verify computed CSS.
    const style = document.createElement('style');
    style.textContent = pluginStyles;
    document.head.appendChild(style);
    const textEl = document.body.createDiv({ cls: 'image-converter-window-subject-text' });

    expect(getComputedStyle(textEl).overflowWrap).toBe('anywhere');
  });
});
