/**
 * The quality Crop saves an image at again: the JPEG's own, read from its quantisation tables, and
 * lossless for a lossless WebP.
 */

import { describe, it, expect } from 'vitest';

import { DEFAULT_QUALITY, jpegQuality, saveQuality } from '../../../src/utils/saveQuality';
import {
  buildJpeg,
  buildJpegWithTables,
  buildPng,
  buildWebpExtended,
  buildWebpLossless,
  buildWebpLossy,
  libjpegTables,
} from '../../factories/containers';

describe('jpegQuality', () => {
  it.each([1, 10, 25, 49, 50, 51, 60, 75, 85, 90, 92, 95, 99, 100])('Given a JPEG libjpeg saved at %i, When read, Then that is its quality', (quality) => {
    expect(jpegQuality(buildJpegWithTables(libjpegTables(quality)))).toBe(quality);
  });

  it('Given every quality, When read back, Then each is its own: no two share a table', () => {
    const read = Array.from({ length: 100 }, (_, i) => jpegQuality(buildJpegWithTables(libjpegTables(i + 1))));

    expect(read).toEqual(Array.from({ length: 100 }, (_, i) => i + 1));
  });

  it('Given its luminance table alone, or in 16-bit values, When read, Then the quality is the same', () => {
    const [luminance] = libjpegTables(70);

    expect(jpegQuality(buildJpegWithTables([luminance]))).toBe(70);
    expect(jpegQuality(buildJpegWithTables([luminance], { sixteenBit: true }))).toBe(70);
  });

  it("Given a camera's own table, a little off libjpeg's at 85, When read, Then the quality is about 85", () => {
    const [luminance, chrominance] = libjpegTables(85);
    const own = luminance.map((value, i) => value + (i % 3) - 1);

    const quality = jpegQuality(buildJpegWithTables([own, chrominance]));

    expect(quality).toBeGreaterThanOrEqual(84);
    expect(quality).toBeLessThanOrEqual(86);
  });

  it('Given a JPEG with no quantisation table, or bytes that are not a JPEG, When read, Then there is no quality', () => {
    expect(jpegQuality(buildJpeg())).toBeNull();
    expect(jpegQuality(buildPng())).toBeNull();
    expect(jpegQuality(new Uint8Array(32))).toBeNull();
  });
});

describe('saveQuality', () => {
  it('Given a PNG, When asked, Then 1: PNG is lossless', () => {
    expect(saveQuality('png', buildPng())).toBe(1);
  });

  it.each([
    ['a simple lossless WebP', buildWebpLossless()],
    ['an extended lossless WebP with transparency', buildWebpExtended({ lossless: true, alpha: true })],
  ])('Given %s, When asked, Then 1, at which the canvas writes lossless WebP', (_what, bytes) => {
    expect(saveQuality('webp', bytes)).toBe(1);
  });

  it.each([
    ['a simple lossy WebP', buildWebpLossy()],
    ['a lossy WebP with transparency', buildWebpExtended({ alpha: true })],
    ['an animated WebP', buildWebpExtended({ animated: true })],
    ['a .webp file that is a JPEG', buildJpegWithTables(libjpegTables(60))],
  ])('Given %s, When asked, Then the default quality', (_what, bytes) => {
    expect(saveQuality('webp', bytes)).toBe(DEFAULT_QUALITY);
  });

  it.each([60, 80, 95, 100])('Given a JPEG saved at %i, When asked, Then that quality', (quality) => {
    expect(saveQuality('jpeg', buildJpegWithTables(libjpegTables(quality)))).toBe(quality / 100);
  });

  it('Given a JPEG whose bytes give no quality, When asked, Then the default quality', () => {
    expect(saveQuality('jpeg', buildJpeg())).toBe(DEFAULT_QUALITY);
    expect(saveQuality('jpeg', new Uint8Array(0))).toBe(DEFAULT_QUALITY);
  });
});
