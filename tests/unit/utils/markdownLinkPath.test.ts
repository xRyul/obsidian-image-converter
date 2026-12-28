import { describe, it, expect } from 'vitest';
import { decodeMarkdownPath, encodeMarkdownPath } from '../../../src/utils/markdownLinkPath';

// What Obsidian 1.16.2 draws for each, as seen in Live Preview and Reading view (#572)
describe('Markdown link paths', () => {
  it.each([
    ['a space', 'img/my photo.png', 'img/my%20photo.png'],
    ['a % and spaces', 'sale 50% off.png', 'sale%2050%25%20off.png'],
    ['a % and no spaces', 'half-50%.png', 'half-50%25.png'],
    ['%20 in the name', 'my%20photo.png', 'my%2520photo.png'],
    ['%25 in the name', 'cent-100%25.png', 'cent-100%2525.png'],
    ['a % in the folder', '50% off/a.png', '50%25%20off/a.png'],
    ['no spaces and no %', 'img/é (1).png', 'img/é%20(1).png'],
  ])('%s: encoded, and decoded to the same path', (_name, path, link) => {
    expect(encodeMarkdownPath(path)).toBe(link);
    expect(decodeMarkdownPath(link)).toBe(path);
  });

  it.each([
    ['an accented letter other apps encode', 'caf%C3%A9.png', 'café.png'],
    ['%26, which decodeURI() leaves as Obsidian does', 'a%26b.png', 'a%26b.png'],
    ['a % that cannot be decoded, as Obsidian writes it', 'sale%2050%%20off.png', 'sale 50% off.png'],
    ['a % that cannot be decoded, with no spaces', 'half-50%.png', 'half-50%.png'],
  ])('reads %s', (_name, link, path) => {
    expect(decodeMarkdownPath(link)).toBe(path);
  });
});
