// eslint-disable-next-line import/no-nodejs-modules -- this test reads the plugin stylesheet from disk.
import { readFileSync } from 'node:fs';
// eslint-disable-next-line import/no-nodejs-modules -- this test reads the plugin stylesheet from disk.
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const pluginStyles = readFileSync(resolve(process.cwd(), 'styles.css'), 'utf8');

/** The stylesheet from one heading comment to the next one given */
function section(heading: string, nextHeading: string): string {
  const start = pluginStyles.indexOf(heading);
  const end = pluginStyles.indexOf(nextHeading, start);
  expect(start, `"${heading}" in styles.css`).toBeGreaterThan(-1);
  expect(end, `"${nextHeading}" after it`).toBeGreaterThan(start);
  return pluginStyles.slice(start, end);
}

const withoutComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');

describe('image alignment and caption styles', () => {
  // The plugin owns its classes and out-specifies themes instead. !important also beat a theme's
  // press-to-zoom and a user's own snippets
  it.each([
    ['image alignment', 'IMAGE ALIGNMENT ----', 'MODAL - BATCH PROCESSING'],
    ['image captions', 'IMAGE CAPTION STYLING', 'MODAL WINDOW - each drop'],
  ])('%s use no !important', (_name, heading, nextHeading) => {
    const rules = withoutComments(section(heading, nextHeading));
    expect(rules).toContain('{');
    expect(rules.match(/[^{}]*!important[^{}]*/g) ?? []).toEqual([]);
  });
});

describe('list, quote and indented lines beside a left-wrapped image (Live Preview)', () => {
  // The rules that lay such a line out as its own block, with width auto
  const blockRules = () => [...withoutComments(pluginStyles).matchAll(/([^{}]*\.cm-content:has\(> \.cm-line > \.image-embed\.image-wrap\.image-position-left\)[^{}]*)\{([^}]*)\}/g)]
    .filter(([, , body]) => /display:\s*flow-root/.test(body));

  it('are laid out as their own block, so a bullet starts after the image', () => {
    expect(blockRules()).toHaveLength(2);
    blockRules().forEach(([, , body]) => expect(body).toMatch(/width:\s*auto/));
  });

  // Width auto took away Minimal's line width, and with it the readable column: its auto margins came to 0
  // and the text ran across the whole pane. Minimal's margin reads --content-margin
  describe("keep Minimal's readable column, through the margin variable it reads", () => {
    const css = withoutComments(pluginStyles);
    const start = css.indexOf('@container style(--content-margin: auto)');
    const marginRule = css.slice(start, css.indexOf('\n}\n', start));
    const marginSelectors = () => marginRule.slice(marginRule.indexOf('{') + 1, marginRule.lastIndexOf('{')).split(',\n').map((selector) => selector.trim());

    it('on the same lines as the block rules', () => {
      expect(start).toBeGreaterThan(-1);
      expect(marginSelectors()).toEqual(blockRules().map(([, selector]) => selector.trim()));
    });

    // Minimal works out --content-margin-start on body, with its default --line-width: cssclasses wide and
    // max set a wider one on the note, so the line works the margin out itself
    it("from the note's own line width", () => {
      expect(marginRule).toMatch(/--content-margin:\s*max\(calc\(50% - var\(--line-width\) \/ 2\), calc\(50% - var\(--max-width\) \/ 2\)\)/);
      expect(css).not.toContain('var(--content-margin-start)');
    });

    // Only where the theme's margin is auto, which width auto brings to 0: a theme or snippet that sets
    // --content-margin to a length keeps it, rather than losing it to an undefined variable
    it('only where the theme leaves that margin auto', () => {
      blockRules().forEach(([, , body]) => expect(body).not.toContain('--content-margin'));
    });
  });
});
