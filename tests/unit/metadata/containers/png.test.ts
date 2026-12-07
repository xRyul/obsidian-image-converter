/** PNG-specific tests. The shared writer behaviour is in contract.test.ts. */

import { describe, it, expect } from 'vitest';

import { concat, EXIF_PREFIX } from '../../../../src/metadata/containers/bytes';
import * as png from '../../../../src/metadata/containers/png';
import { exifBlockFrom } from '../../../factories/exif';
import { buildPng, damagePngChunkAfterIdat, pngChunkCrcsValid, pngChunkTypes } from '../../../factories/containers';

describe('PNG container', () => {
  it('Given a PNG payload that starts with "Exif\\0\\0", When read, Then the prefix is removed', () => {
    // Some encoders put the JPEG APP1 prefix in the chunk. The PNG specification does not.
    const block = exifBlockFrom({ make: 'Cam' });
    const prefixed = concat([Uint8Array.from(EXIF_PREFIX), block]);

    expect(png.readExif(buildPng({ exif: prefixed }))).toEqual(block);
  });

  it('Given a PNG, When written, Then the CRCs stay valid', () => {
    const out = png.writeExif(buildPng(), exifBlockFrom({ make: 'Cam', model: 'Model' }));

    expect(pngChunkCrcsValid(out)).toBe(true);
  });

  it('Given a PNG, When written, Then eXIf is between IHDR and IDAT', () => {
    const out = png.writeExif(buildPng(), exifBlockFrom({ make: 'Cam' }));

    const types = pngChunkTypes(out);
    expect(types.indexOf('eXIf')).toBeGreaterThan(types.indexOf('IHDR'));
    expect(types.indexOf('eXIf')).toBeLessThan(types.indexOf('IDAT'));
  });

  it('Given a PNG with a damaged chunk after IDAT, When written, Then it throws instead of dropping IEND', () => {
    expect(() => png.writeExif(damagePngChunkAfterIdat(buildPng()), exifBlockFrom({ make: 'Cam' }))).toThrow();
  });

  it('Given a PNG with a damaged chunk after IDAT, When read, Then the chunks before it are still read', () => {
    const bytes = buildPng({ width: 321, height: 123 });

    // IHDR comes before the damaged chunk and holds the image size.
    expect(png.readDimensions(damagePngChunkAfterIdat(bytes))).toEqual({ width: 321, height: 123 });
  });

  it('Given a PNG truncated before IEND, When written, Then it throws', () => {
    const bytes = buildPng();

    expect(() => png.writeExif(bytes.slice(0, bytes.length - 12), exifBlockFrom({ make: 'Cam' }))).toThrow();
  });

  describe('withoutMetadata', () => {
    const text = (s: string) => new TextEncoder().encode(s);
    // What a ComfyUI image or a photo carries, and what changes how a PNG looks
    const withAll = () =>
      buildPng({
        exif: exifBlockFrom({ make: 'Cam', model: 'Model' }),
        beforeIdat: [
          ['sRGB', new Uint8Array([0])],
          ['iCCP', text('Display P3\0\0x')],
          ['tEXt', text('prompt\0{"3": {"inputs": {"seed": 42}}}')],
          ['pHYs', new Uint8Array(9)],
          ['tRNS', new Uint8Array([0, 0, 0, 0, 0, 0])],
          ['caBX', text('content credentials')],
        ],
        afterIdat: [
          ['iTXt', text('XML:com.adobe.xmp\0\0\0\0\0<x:xmpmeta/>')],
          ['zTXt', text('Comment\0\0x')],
          ['tIME', new Uint8Array(7)],
          ['prVt', text('an app of its own')],
        ],
      });

    it('Given a PNG with text, EXIF and other chunks, When its metadata is left out, Then only the chunks that change how it looks stay, in order', () => {
      expect(pngChunkTypes(png.withoutMetadata(withAll()))).toEqual(['IHDR', 'sRGB', 'iCCP', 'pHYs', 'tRNS', 'IDAT', 'IEND']);
    });

    it('Given a PNG with metadata, When it is left out, Then the PNG reads as before and its CRCs stay valid', () => {
      const out = png.withoutMetadata(withAll());

      expect(png.matches(out)).toBe(true);
      expect(png.readExif(out)).toBeNull();
      expect(png.readDimensions(out)).toEqual({ width: 100, height: 80 });
      expect(pngChunkCrcsValid(out)).toBe(true);
    });

    it('Given a PNG with no metadata, When it is left out, Then the bytes are the same', () => {
      const bytes = buildPng({ beforeIdat: [['gAMA', new Uint8Array(4)]] });

      expect(png.withoutMetadata(bytes)).toEqual(bytes);
    });

    it('Given an animated PNG, When its metadata is left out, Then its frames stay', () => {
      const bytes = buildPng({ beforeIdat: [['acTL', new Uint8Array(8)], ['fcTL', new Uint8Array(26)]], afterIdat: [['fcTL', new Uint8Array(26)], ['fdAT', new Uint8Array(8)], ['tEXt', text('Software\0app')]] });

      expect(pngChunkTypes(png.withoutMetadata(bytes))).toEqual(['IHDR', 'acTL', 'fcTL', 'IDAT', 'fcTL', 'fdAT', 'IEND']);
    });

    it('Given a PNG whose chunks end early, When its metadata is left out, Then it throws instead of giving a PNG with no IEND', () => {
      expect(() => png.withoutMetadata(damagePngChunkAfterIdat(withAll()))).toThrow('PNG has no IEND chunk');
    });
  });
});
