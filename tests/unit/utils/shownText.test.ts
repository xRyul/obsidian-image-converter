import { describe, expect, it } from 'vitest';
import type { CachedMetadata } from 'obsidian';
import { shownText } from '../../../src/utils/shownText';
import { isWebEmbed } from '../../../src/utils/webEmbed';

const at = (line: number, endLine = line) => ({ position: { start: { line, col: 0, offset: 0 }, end: { line: endLine, col: 1, offset: 0 } } });

describe('shownText', () => {
  it('leaves out properties, code and comments, and keeps each line in its place', () => {
    const text = ['---', 'banner: "![[a.png]]"', '---', '![[b.png]]', '```', '![[c.png]]', '```', '%% ![[d.png]] %%', '![[e.png]]'].join('\n');
    expect(shownText(text, null).split('\n')).toEqual(['', '', '', '![[b.png]]', '', '', '', '', '![[e.png]]']);
  });

  it('keeps %% comments in the editor, as Live Preview draws the images in them, but no HTML comments', () => {
    expect(shownText('%% ![[a.png]] %%\n<!-- ![[b.png]] -->', null, { inEditor: true })).toBe('%% ![[a.png]] %%\n');
  });

  it('leaves out the start of an escaped image link, not of one after an escaped backslash', () => {
    expect(shownText('\\![[a.png]] \\\\![[b.png]] ![[c.png\\|200]]', null)).toBe('[a.png]] \\\\![[b.png]] ![[c.png\\|200]]');
  });

  describe('with a subpath', () => {
    const text = ['# One', 'a', '## Under one', 'b', '# Two', 'c ^two', '', '- d ^item', '\t- e', '\t\t- f', '- g'].join('\n');
    const cache = {
      headings: [{ heading: 'One', level: 1, ...at(0) }, { heading: 'Under one', level: 2, ...at(2) }, { heading: 'Two', level: 1, ...at(4) }],
      blocks: { two: { id: 'two', ...at(5) }, item: { id: 'item', ...at(7) } },
      listItems: [{ id: 'item', parent: -7, ...at(7) }, { parent: 7, ...at(8) }, { parent: 8, ...at(9) }, { parent: -7, ...at(10) }],
    } as unknown as CachedMetadata;

    it.each([
      ['a heading, with those under it', '#One', '# One\na\n## Under one\nb'],
      ['a heading under another', '#One#Under one', '## Under one\nb'],
      ['the last heading, to the end of the note', '#Two', text.slice(text.indexOf('# Two'))],
      ['a block', '#^two', 'c ^two'],
      ['a list item, with the items under it', '#^item', '- d ^item\n\t- e\n\t\t- f'],
      ['a heading the note does not have', '#Three', ''],
      ['a block the note does not have', '#^three', ''],
    ])('gives %s', (_what, subpath, shown) => {
      expect(shownText(text, cache, { subpath })).toBe(shown);
    });

    it('gives the whole note while Obsidian has not indexed it', () => {
      expect(shownText(text, null, { subpath: '#One' })).toBe(text);
    });
  });
});

describe('isWebEmbed', () => {
  it.each([
    'https://www.youtube.com/watch?v=NnTvZWp5Q7o',
    'https://youtu.be/NnTvZWp5Q7o?t=10',
    'https://m.youtube.com/watch?list=x&v=NnTvZWp5Q7o',
    'https://twitter.com/obsdmd/status/1580548874246443010',
    'https://x.com/obsdmd/status/1580548874246443010',
  ])('is a video or a post: %s', (address) => expect(isWebEmbed(address)).toBe(true));

  it.each([
    'https://i.ytimg.com/vi/NnTvZWp5Q7o/hqdefault.jpg',
    'https://pbs.twimg.com/media/abc.jpg',
    'https://example.com/youtube.com/a.png',
    'https://youtube.com.example.com/a.png',
    'https://x.com/logo.png',
    'imgs/youtube.com/a.png',
  ])('is an image: %s', (address) => expect(isWebEmbed(address)).toBe(false));
});
