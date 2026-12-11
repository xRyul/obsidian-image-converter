// The quality to save an image at again, in its own format: about the one it was saved at before, read
// from its own bytes, so a crop or a turn costs it as little as it can. A lossless image stays lossless.

import { readQuantTables } from '../metadata/containers/jpeg';
import { isLossless } from '../metadata/containers/webp';

/** The canvas's own default for JPEG and WebP: for an image whose bytes give no quality. */
export const DEFAULT_QUALITY = 0.92;

/**
 * The JPEG standard's luminance table (Annex K), which libjpeg scales by
 * quality. Only its sum is used, so its order does not matter.
 */
const STANDARD_LUMINANCE = [
	16, 11, 10, 16, 24, 40, 51, 61,
	12, 12, 14, 19, 26, 58, 60, 55,
	14, 13, 16, 24, 40, 57, 69, 56,
	14, 17, 22, 29, 51, 87, 80, 62,
	18, 22, 37, 56, 68, 109, 103, 77,
	24, 35, 55, 64, 81, 104, 113, 92,
	49, 64, 78, 87, 103, 121, 120, 101,
	72, 92, 95, 98, 112, 100, 103, 99,
];

/**
 * The sum of libjpeg's luminance table at this quality, 1 to 100, as
 * jpeg_set_quality makes it for a baseline JPEG. No two qualities share one.
 */
function libjpegTableSum(quality: number): number {
	const scale = quality < 50 ? Math.floor(5000 / quality) : 200 - quality * 2;
	return STANDARD_LUMINANCE.reduce(
		(sum, value) => sum + Math.min(255, Math.max(1, Math.floor((value * scale + 50) / 100))),
		0
	);
}

/**
 * The quality, 1 to 100, a JPEG was saved at, as libjpeg counts it, and so a
 * canvas: the one whose luminance table is nearest the JPEG's own. Exact for
 * libjpeg's tables, as browsers and most programs write. For an encoder's own
 * tables, as cameras and phones use, the quality that keeps about as much detail.
 * @returns null if the bytes are not a JPEG with a quantisation table.
 */
export function jpegQuality(bytes: Uint8Array): number | null {
	const tables = readQuantTables(bytes);
	// Table 0 is the luminance table, by convention
	const luminance = tables.get(0) ?? tables.values().next().value;
	if (!luminance) {
		return null;
	}
	const sum = luminance.reduce((total, value) => total + value, 0);
	let best = 100;
	let bestDistance = Infinity;
	// From the top, so a tie goes to the higher quality
	for (let quality = 100; quality >= 1; quality--) {
		const distance = Math.abs(libjpegTableSum(quality) - sum);
		if (distance < bestDistance) {
			best = quality;
			bestDistance = distance;
		}
	}
	return best;
}

/**
 * The quality for canvas.toBlob to save an image at again in its own format,
 * 0 to 1, from the image's bytes as they are now:
 * - PNG is lossless: 1, which the canvas ignores.
 * - A lossless WebP stays lossless: at 1, the canvas writes lossless WebP.
 *   A lossy one gets the default, as its bytes give no quality to read.
 * - A JPEG keeps the quality it was saved at, or the default if its bytes do not give one.
 */
export function saveQuality(format: 'jpeg' | 'png' | 'webp', source: Uint8Array): number {
	switch (format) {
		case 'png':
			return 1;
		case 'webp':
			return isLossless(source) ? 1 : DEFAULT_QUALITY;
		case 'jpeg': {
			const quality = jpegQuality(source);
			return quality === null ? DEFAULT_QUALITY : quality / 100;
		}
	}
}
