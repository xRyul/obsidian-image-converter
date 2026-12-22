import { describe, it, expect } from 'vitest';
import { captionForLink, readsAsSize } from '../../../src/utils/linkCaption';

describe('captionForLink', () => {
  it.each([
    ['A red fox', 'A red fox'],
    ['  spaces   around\tand between ', 'spaces around and between'],
    ['', ''],
    ['   ', ''],
    // A bracket ends a Markdown link's caption early, and the last one of a wikilink's is lost
    ['Figure [1]', 'Figure (1)'],
    ['a ] b [ c', 'a ) b ( c'],
    // "|" sets the caption apart from the size
    ['Before | After', 'Before / After'],
    ['Cat|300', 'Cat/300'],
    // A "\" at the end would escape the "]" or "|" after the caption
    ['C:\\images\\', 'C:\\images'],
    ['ends in \\ \\', 'ends in'],
    ['50% #1 *fan* (really)', '50% #1 *fan* (really)'],
    ['中文说明', '中文说明'],
  ])('%j goes in the link as %j', (typed, inLink) => {
    expect(captionForLink(typed)).toBe(inLink);
  });
});

describe('readsAsSize', () => {
  it.each([['2024', true], ['300x200', true], ['x300', false], ['1.5', false], ['2024.', false], ['In 2024', false], ['', false]])(
    '%j: %s',
    (caption, isSize) => expect(readsAsSize(caption)).toBe(isSize)
  );
});
