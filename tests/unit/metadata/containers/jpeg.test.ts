/** JPEG-specific tests. The shared writer behaviour is in contract.test.ts. */

import { describe, it, expect } from 'vitest';

import * as jpeg from '../../../../src/metadata/containers/jpeg';
import { exifBlockFrom } from '../../../factories/exif';
import { buildJpeg, buildJpegWithTables, damageJpegScanMarker, libjpegTables } from '../../../factories/containers';

describe('JPEG container', () => {
  it('Given a JFIF JPEG, When written, Then APP0 still directly follows SOI', () => {
    const out = jpeg.writeExif(buildJpeg(), exifBlockFrom({ make: 'Cam' }));

    expect(out[0]).toBe(0xff);
    expect(out[1]).toBe(0xd8);
    expect(out[2]).toBe(0xff);
    expect(out[3]).toBe(0xe0); // APP0
  });

  it('Given an oversized block, When written, Then it throws instead of truncating', () => {
    const huge = new Uint8Array(jpeg.MAX_EXIF_BYTES + 1);

    expect(() => jpeg.writeExif(buildJpeg(), huge)).toThrow();
  });

  it('Given a JPEG with a damaged marker before the scan, When written, Then it throws instead of dropping the image data', () => {
    expect(() => jpeg.writeExif(damageJpegScanMarker(buildJpeg()), exifBlockFrom({ make: 'Cam' }))).toThrow();
  });

  it('Given a JPEG with a damaged marker before the scan, When read, Then the segments before it are still read', () => {
    const bytes = buildJpeg({ width: 321, height: 123 });

    // SOF0 comes before the damaged marker and holds the image size.
    expect(jpeg.readDimensions(damageJpegScanMarker(bytes))).toEqual({ width: 321, height: 123 });
  });
});

describe('JPEG quantisation tables', () => {
  it('Given a DQT segment with two 8-bit tables, When read, Then each is given by its id, as stored', () => {
    const tables = libjpegTables(75);

    const read = jpeg.readQuantTables(buildJpegWithTables(tables));

    expect([...read.keys()]).toEqual([0, 1]);
    expect(read.get(0)).toEqual(tables[0]);
    expect(read.get(1)).toEqual(tables[1]);
  });

  it('Given 16-bit tables, When read, Then their values are read in two bytes', () => {
    const tables = [Array.from({ length: 64 }, (_, i) => 250 + i * 4)];

    expect(jpeg.readQuantTables(buildJpegWithTables(tables, { sixteenBit: true })).get(0)).toEqual(tables[0]);
  });

  it('Given tables in two DQT segments, When read, Then both are read', () => {
    const [luminance, chrominance] = libjpegTables(50);
    const once = buildJpegWithTables([luminance]);
    const dqt = buildJpegWithTables([chrominance]).subarray(20, 20 + 4 + 65);
    // The chrominance table's segment, its id made 1, after the luminance one's
    const second = dqt.slice();
    second[4] = 1;
    const bytes = new Uint8Array([...once.subarray(0, 20 + 4 + 65), ...second, ...once.subarray(20 + 4 + 65)]);

    const read = jpeg.readQuantTables(bytes);

    expect(read.get(0)).toEqual(luminance);
    expect(read.get(1)).toEqual(chrominance);
  });

  it('Given a DQT segment cut short, When read, Then the whole tables before the cut are read, and no more', () => {
    const tables = libjpegTables(90);
    const bytes = buildJpegWithTables(tables);
    // The segment's length made to end 10 values into the second table
    const length = 2 + 65 + 11;
    bytes[22] = length >> 8;
    bytes[23] = length & 0xff;

    const read = jpeg.readQuantTables(bytes.slice(0, 20 + 2 + length));

    expect([...read.keys()]).toEqual([0]);
  });

  it('Given a JPEG with no DQT segment, or bytes that are not a JPEG, When read, Then there are no tables', () => {
    expect(jpeg.readQuantTables(buildJpeg()).size).toBe(0);
    expect(jpeg.readQuantTables(new Uint8Array([0x89, 0x50, 0x4e, 0x47])).size).toBe(0);
    expect(jpeg.readQuantTables(new Uint8Array(0)).size).toBe(0);
  });
});
