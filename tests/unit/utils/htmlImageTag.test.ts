import { describe, expect, it } from 'vitest';
import { findHtmlImageTags, htmlImageTagSize, setHtmlImageTagSize } from '../../../src/utils/htmlImageTag';

const DATA = 'data:image/png;base64,iVBORw0KGgo=';

describe('findHtmlImageTags', () => {
  it('finds each <img> tag in a line, where it starts, and its src', () => {
    const line = `Before <img src="${DATA}"/> between <IMG alt='two' SRC='b.png'> after`;
    const tags = findHtmlImageTags(line);

    expect(tags.map((tag) => tag.src)).toEqual([DATA, 'b.png']);
    expect(tags.map((tag) => line.slice(tag.index, tag.index + tag.fullMatch.length))).toEqual([`<img src="${DATA}"/>`, "<IMG alt='two' SRC='b.png'>"]);
  });

  it('reads a bare src, and decodes &amp; and the like as the browser does', () => {
    expect(findHtmlImageTags('<img src=pic.png>')[0].src).toBe('pic.png');
    expect(findHtmlImageTags('<img src="https://x.test/a.png?w=1&amp;h=2&#38;q=&#x33;">')[0].src).toBe('https://x.test/a.png?w=1&h=2&q=3');
  });

  it('does not end a tag at a ">" inside a quoted value', () => {
    const tags = findHtmlImageTags('<img alt="a > b" src="c.png"> text');
    expect(tags).toHaveLength(1);
    expect(tags[0].fullMatch).toBe('<img alt="a > b" src="c.png">');
    expect(tags[0].src).toBe('c.png');
  });

  it('gives "" for a tag without a src, and nothing for a line without a tag or with <imgs>', () => {
    expect(findHtmlImageTags('<img alt="none">')[0].src).toBe('');
    expect(findHtmlImageTags('![](a.png) and ![[b.png]]')).toEqual([]);
    expect(findHtmlImageTags('<imgs src="a.png">')).toEqual([]);
  });
});

describe('htmlImageTagSize', () => {
  it.each([
    ['no size', `<img src="${DATA}">`, null, null],
    ['attributes, quoted or not', '<img width="300" height=200 src="a.png">', 300, 200],
    ['attributes with px', '<img width="300px" src="a.png">', 300, null],
    ['a style, which wins over the attributes', '<img width="100" style="border: 0; width: 250px; height:180.4px" src="a.png">', 250, 180],
    ['a style in other units: no size in pixels', '<img width="100" style="width: 50%" src="a.png">', null, null],
    ['max-width is not the width', '<img style="max-width: 400px" width="120" src="a.png">', 120, null],
    ['a percentage attribute', '<img width="50%" src="a.png">', null, null],
  ])('%s', (_name, tag, width, height) => {
    expect(htmlImageTagSize(tag)).toEqual({ width, height });
  });
});

describe('setHtmlImageTagSize', () => {
  it('adds a width after "<img" to a tag with none, and no height', () => {
    expect(setHtmlImageTagSize(`<img src="${DATA}"/>`, 320, null)).toBe(`<img width="320" src="${DATA}"/>`);
  });

  it('adds a width and a height when asked to', () => {
    expect(setHtmlImageTagSize('<img src="a.png">', 320.4, 239.6)).toBe('<img width="320" height="240" src="a.png">');
  });

  it('changes the width and height attributes in place, keeping their quotes', () => {
    expect(setHtmlImageTagSize(`<img src='${DATA}' width=280 height='210' alt="x">`, 200, 150)).toBe(`<img src='${DATA}' width=200 height='150' alt="x">`);
    expect(setHtmlImageTagSize('<img src="a.png" width="240">', 160, null)).toBe('<img src="a.png" width="160">');
  });

  it('leaves a height it is not given as it is', () => {
    expect(setHtmlImageTagSize('<img height="90" src="a.png">', 160, null)).toBe('<img width="160" height="90" src="a.png">');
  });

  it('writes into the style when the style gives the size, keeping the rest of the style and the attributes', () => {
    expect(setHtmlImageTagSize('<img alt="s" style="border: 2px solid gray; width: 260px" src="a.png">', 180, null))
      .toBe('<img alt="s" style="border: 2px solid gray; width: 180px" src="a.png">');
    expect(setHtmlImageTagSize('<img style="width:50% !important;height:auto" width="10" src="a.png">', 300, 200))
      .toBe('<img style="width:300px !important;height:200px" width="10" src="a.png">');
  });

  it('writes a height attribute when the style gives only the width', () => {
    expect(setHtmlImageTagSize('<img style="width: 260px" src="a.png">', 300, 200)).toBe('<img height="200" style="width: 300px" src="a.png">');
  });

  it('does not take max-width for the width', () => {
    expect(setHtmlImageTagSize('<img style="max-width: 400px" src="a.png">', 300, null)).toBe('<img width="300" style="max-width: 400px" src="a.png">');
  });

  it('gives a bare width attribute a value', () => {
    expect(setHtmlImageTagSize('<img width src="a.png">', 300, null)).toBe('<img width="300" src="a.png">');
  });

  it('keeps a long data: URL as it is', () => {
    const src = `data:image/png;base64,${'A'.repeat(200_000)}`;
    const result = setHtmlImageTagSize(`<img src="${src}">`, 64, null);
    expect(result).toBe(`<img width="64" src="${src}">`);
  });
});
