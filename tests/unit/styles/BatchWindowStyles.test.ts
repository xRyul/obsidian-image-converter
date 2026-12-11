// eslint-disable-next-line import/no-nodejs-modules -- this test reads the plugin stylesheet from disk.
import { readFileSync } from 'node:fs';
// eslint-disable-next-line import/no-nodejs-modules -- this test reads the plugin stylesheet from disk.
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { renderBatchWindowHeader } from '../../../src/utils/batchWindowHeader';

const pluginStyles = readFileSync(resolve(process.cwd(), 'styles.css'), 'utf8');
// The selectors of styles.css, comments left out
const selectors = pluginStyles
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .split('}')
  .map((block) => block.split('{')[0].trim())
  .filter(Boolean);

describe('batch window styles', () => {
  // Obsidian's .modal-header is its window's own: on phones it lays it out as a row (#564)
  it("has no rule for Obsidian's .modal-header", () => {
    expect(selectors.filter((s) => /\.modal-header(?![\w-])/.test(s))).toEqual([]);
  });

  describe('the header', () => {
    beforeEach(() => {
      document.head.replaceChildren();
      document.body.replaceChildren();
      document.body.className = 'is-mobile is-phone';
      // eslint-disable-next-line obsidianmd/no-forbidden-elements -- the stylesheet must be applied to verify computed CSS.
      const style = document.createElement('style');
      // Obsidian's own rule for its phone windows' header, which the batch windows' header used to match
      style.textContent = `${pluginStyles}\n.is-phone .modal-header { display: flex; align-items: flex-end; }`;
      document.head.appendChild(style);
    });

    afterEach(() => {
      document.head.replaceChildren();
      document.body.className = '';
      document.body.replaceChildren();
    });

    function render() {
      const contentEl = document.body.createDiv({ cls: 'modal-content image-convert-modal' });
      renderBatchWindowHeader(contentEl, { title: 'Convert, compress and resize', subtitle: 'all images in: 未命名 2.md', warning: '⚠️ This will modify all images in the current note.' });
      return {
        header: contentEl.querySelector<HTMLElement>('.image-converter-batch-header')!,
        subtitle: contentEl.querySelector<HTMLElement>('.image-converter-batch-subtitle')!,
        warning: contentEl.querySelector<HTMLElement>('.image-converter-batch-warning')!,
      };
    }

    it("stacks its title and what the window works on on a phone, which Obsidian's header rule does not reach", () => {
      expect(getComputedStyle(render().header).display).toBe('block');
    });

    it('wraps a long note or folder name with no spaces', () => {
      expect(getComputedStyle(render().subtitle).overflowWrap).toBe('anywhere');
    });

    it('pulls nothing up over the text above it', () => {
      const { subtitle, warning } = render();

      expect(parseFloat(getComputedStyle(subtitle).marginTop)).toBeGreaterThanOrEqual(0);
      expect(parseFloat(getComputedStyle(warning).marginTop)).toBeGreaterThanOrEqual(0);
    });
  });
});
