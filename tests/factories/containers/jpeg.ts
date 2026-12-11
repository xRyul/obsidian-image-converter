/** JPEG builder and inspectors, which do not use the code under test. */

import { makeJpegBytes } from '../image';

export function buildJpeg(options: { width?: number; height?: number; exif?: Uint8Array } = {}): Uint8Array {
  return new Uint8Array(makeJpegBytes(options));
}

/**
 * The JPEG standard's luminance and chrominance tables (Annex K), in zigzag
 * order, as a DQT segment stores them.
 */
const STANDARD_TABLES = [
  [16, 11, 12, 14, 12, 10, 16, 14, 13, 14, 18, 17, 16, 19, 24, 40, 26, 24, 22, 22, 24, 49, 35, 37, 29, 40, 58, 51, 61, 60, 57, 51,
    56, 55, 64, 72, 92, 78, 64, 68, 87, 69, 55, 56, 80, 109, 81, 87, 95, 98, 103, 104, 103, 62, 77, 113, 121, 112, 100, 120, 92, 101, 103, 99],
  [17, 18, 18, 24, 21, 24, 47, 26, 26, 47, 99, 66, 56, 66, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
    99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99],
];

/** The tables libjpeg makes for a quality, 1 to 100, as its jpeg_set_quality does for a baseline JPEG. */
export function libjpegTables(quality: number): number[][] {
  const scale = quality < 50 ? Math.floor(5000 / quality) : 200 - quality * 2;
  return STANDARD_TABLES.map((table) => table.map((value) => Math.min(255, Math.max(1, Math.floor((value * scale + 50) / 100)))));
}

/**
 * A JPEG with these quantisation tables, ids 0 up, in one DQT segment before
 * the frame, as libjpeg writes them. `sixteenBit` stores the values in two bytes.
 */
export function buildJpegWithTables(tables: number[][], options: { sixteenBit?: boolean } = {}): Uint8Array {
  const size = options.sixteenBit ? 2 : 1;
  const payload: number[] = [];
  tables.forEach((table, id) => {
    payload.push(((options.sixteenBit ? 1 : 0) << 4) | id);
    for (const value of table) {
      if (size === 2) payload.push(value >> 8);
      payload.push(value & 0xff);
    }
  });
  const length = payload.length + 2;
  const dqt = Uint8Array.from([0xff, 0xdb, length >> 8, length & 0xff, ...payload]);
  const jpeg = buildJpeg();
  // After SOI and the 18-byte APP0
  return concatBytes([jpeg.subarray(0, 20), dqt, jpeg.subarray(20)]);
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export function countApp1ExifSegments(bytes: Uint8Array): number {
  let count = 0;
  let offset = 2;

  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) break;
    const marker = bytes[offset + 1];
    if (marker === 0xda || marker === 0xd9) break;

    const length = (bytes[offset + 2] << 8) | bytes[offset + 3];
    const payload = offset + 4;
    const isExif = marker === 0xe1
      && bytes[payload] === 0x45
      && bytes[payload + 1] === 0x78
      && bytes[payload + 2] === 0x69
      && bytes[payload + 3] === 0x66;

    if (isExif) count++;
    offset = offset + 2 + length;
  }

  return count;
}

/**
 * Sets the 0xFF byte of the SOS marker to zero, so the segment reader stops
 * before it gets to the scan.
 */
export function damageJpegScanMarker(bytes: Uint8Array): Uint8Array {
  const out = bytes.slice();
  let offset = 2;

  while (offset + 4 <= out.length) {
    if (out[offset + 1] === 0xda) break;

    const length = (out[offset + 2] << 8) | out[offset + 3];
    const next = offset + 2 + length;

    if (next + 1 < out.length && out[next + 1] === 0xda) {
      out[next] = 0x00;
      return out;
    }

    offset = next;
  }

  throw new Error('fixture has no segment before the scan');
}

/**
 * Returns all bytes from the SOS marker to the end (the compressed scan
 * data). Throws if there is no SOS marker, so that two broken fixtures cannot
 * compare as equal.
 */
export function jpegScanData(bytes: Uint8Array): Uint8Array {
  let offset = 2;

  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) break;
    const marker = bytes[offset + 1];
    if (marker === 0xda) return bytes.slice(offset);
    const length = (bytes[offset + 2] << 8) | bytes[offset + 3];
    offset = offset + 2 + length;
  }

  throw new Error('no start-of-scan segment found');
}
