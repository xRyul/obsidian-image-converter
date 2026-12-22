import { describe, expect, it } from 'vitest';
import { formatLinkSize, hasFileShape } from '../../../src/utils/linkSize';

const RATIO = 800 / 737;

describe('hasFileShape', () => {
  it.each([
    { what: 'the exact size', size: [800, 737], ratio: RATIO, want: true },
    { what: 'both numbers rounded', size: [355, 327], ratio: RATIO, want: true },
    { what: 'a size that drifted 3px from rounding', size: [440, 402], ratio: RATIO, want: true },
    // Half a pixel of width is 5px of height in an image ten times as tall as it is wide
    { what: 'a tall image, its width rounded', size: [22, 215], ratio: 0.1, want: true },
    { what: 'a small image, both numbers rounded', size: [22, 20], ratio: RATIO, want: true },
    { what: 'a stretched image', size: [400, 150], ratio: RATIO, want: false },
    { what: 'an image stretched by 3%', size: [400, 380], ratio: RATIO, want: false },
    { what: 'a file whose shape is not known', size: [400, 369], ratio: 0, want: false },
    { what: 'no size', size: [0, 0], ratio: RATIO, want: false },
  ])('$what: $want', ({ size: [width, height], ratio, want }) => {
    expect(hasFileShape(width, height, ratio)).toBe(want);
  });
});

describe('formatLinkSize', () => {
  it.each([
    { what: 'width only', size: [354.6, 326.7], ratio: RATIO, linkSize: 'width', want: '355' },
    { what: 'width only, stretched: the height keeps the stretch', size: [400, 150], ratio: RATIO, linkSize: 'width', want: '400x150' },
    { what: 'width only, the file\'s shape not known: the height is kept', size: [400, 369], ratio: 0, linkSize: 'width', want: '400x369' },
    { what: 'width and height', size: [354.6, 326.7], ratio: RATIO, linkSize: 'width-and-height', want: '355x327' },
  ] as const)('$what', ({ size: [width, height], ratio, linkSize, want }) => {
    expect(formatLinkSize(width, height, ratio, linkSize)).toBe(want);
  });
});
