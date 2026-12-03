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
