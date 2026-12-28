import { describe, expect, it } from 'vitest';
import { findHtmlImageTags, htmlImageTagSize, htmlTagShowsImage, setHtmlImageTagSize } from '../../../src/utils/htmlImageTag';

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

describe('setHtmlImageTagSize with removeMissing, as the menu\'s size field gives a size', () => {
  it.each([
    ['takes the height attribute off when no height is given', '<img src="a.png" width="280" height="210">', 300, null, '<img src="a.png" width="300">'],
    ['takes the width and height off when neither is given', '<img width=280 src="a.png" height=\'210\' alt="x">', null, null, '<img src="a.png" alt="x">'],
    ['takes a style\'s height off, and the ";" with it', '<img style="border: 0; width: 200px; height: 150px" src="a.png">', 240, null, '<img style="border: 0; width: 240px" src="a.png">'],
    ['takes the first declaration of a style off with the ";" after it', '<img style="height: 150px; border: 0" src="a.png">', 240, null, '<img width="240" style="border: 0" src="a.png">'],
    ['takes a style left empty off altogether', '<img style="width: 200px" src="a.png">', null, null, '<img src="a.png">'],
    ['takes a bare style left empty off, not the attribute after it', '<img style=width:200px src="a.png">', null, null, '<img src="a.png">'],
    ['takes a height off both the style and the attributes', '<img height="90" style="height: 150px" src="a.png">', 240, null, '<img width="240" src="a.png">'],
    ['keeps max-height', '<img style="max-height: 400px" height="90" src="a.png">', 240, null, '<img width="240" style="max-height: 400px" src="a.png">'],
    ['adds a height when one is given', '<img src="a.png">', 240, 180, '<img width="240" height="180" src="a.png">'],
  ])('%s', (_name, tag, width, height, want) => {
    expect(setHtmlImageTagSize(tag, width, height, { removeMissing: true })).toBe(want);
  });

  it('without removeMissing leaves a size it is not given as it is', () => {
    expect(setHtmlImageTagSize('<img width="280" height="210" src="a.png">', null, 100)).toBe('<img width="280" height="100" src="a.png">');
  });
});

describe('htmlTagShowsImage', () => {
  it.each([
    ['the same data: URL', DATA, DATA, true],
    ['another data: URL', 'data:image/png;base64,OTHER', DATA, false],
    ['the same web address', 'https://x.test/a.png?w=1&h=2', 'https://x.test/a.png?w=1&h=2', true],
    ['another web address of the same file name', 'https://y.test/a.png', 'https://x.test/a.png', false],
    ['a vault path, against the app:// address it is drawn with', 'img/Shot (1).png', 'app://123abc/C:/vault/img/Shot%20(1).png?1700000000000', true],
    ['a vault path, against its file name', 'img/Shot%20(1).png', 'Shot (1).png', true],
    ['a name with %20 in it, against the file name', 'img/Shot%2520a.png', 'Shot%20a.png', true],
    ['a name with a space, against the file name of one with %20 there', 'img/Shot%20a.png', 'Shot%20a.png', false],
    ['a vault path with backslashes', 'img\\Shot.png', 'app://123abc/vault/img/Shot.png', true],
    ['another file name', 'img/Other.png', 'app://123abc/vault/img/Shot.png', false],
    ['a web address, against a vault image of its name', 'https://x.test/Shot.png', 'app://123abc/vault/img/Shot.png', false],
    ['no src', '', DATA, false],
  ])('%s: %s', (_name, tagSrc, imageSrc, want) => {
    expect(htmlTagShowsImage(tagSrc, imageSrc)).toBe(want);
  });
});
