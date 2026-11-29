import { describe, expect, it, vi } from "vitest";
import { Canvas, createCanvas } from "canvas";
import {
	applyH,
	homographyFromPoints,
	mat3Invert,
	mat3Multiply,
	mat3Translate,
	outputSizeFor,
	warpPerspective,
	warpPerspectiveWholeImage,
	type PerspectiveQuad,
} from "@/utils/perspectiveTransform";

type Rgba = [number, number, number, number];

const RED: Rgba = [255, 0, 0, 255];
const GREEN: Rgba = [0, 255, 0, 255];
const BLUE: Rgba = [0, 0, 255, 255];
const YELLOW: Rgba = [255, 255, 0, 255];

/** Route happy-dom's document.createElement('canvas') to node-canvas. */
function useRealCanvas(): void {
	const realCreateElement = document.createElement.bind(document);
	vi.spyOn(document, "createElement").mockImplementation(((tagName: string) =>
		tagName === "canvas"
			? createCanvas(1, 1)
			: realCreateElement(tagName)) as typeof document.createElement);
}

/** 4 solid quadrants: TL red, TR green, BL yellow, BR blue. */
function quadrantSource(size = 100): Canvas {
	const source = createCanvas(size, size);
	const ctx = source.getContext("2d");
	const half = size / 2;
	ctx.fillStyle = "rgb(255,0,0)";
	ctx.fillRect(0, 0, half, half);
	ctx.fillStyle = "rgb(0,255,0)";
	ctx.fillRect(half, 0, half, half);
	ctx.fillStyle = "rgb(255,255,0)";
	ctx.fillRect(0, half, half, half);
	ctx.fillStyle = "rgb(0,0,255)";
	ctx.fillRect(half, half, half, half);
	return source;
}

function pixelAt(canvas: Canvas, x: number, y: number): Rgba {
	const px = canvas.getContext("2d").getImageData(x, y, 1, 1).data;
	return [px[0], px[1], px[2], px[3]];
}

function warp(
	source: Canvas,
	quad: PerspectiveQuad,
	outW: number,
	outH: number,
): Canvas {
	return warpPerspective(
		source as unknown as HTMLCanvasElement,
		quad,
		outW,
		outH,
	) as unknown as Canvas;
}

function expectPixelNear(actual: Rgba, expected: Rgba, tolerance = 30): void {
	for (let i = 0; i < 4; i++) {
		expect(Math.abs(actual[i] - expected[i])).toBeLessThanOrEqual(tolerance);
	}
}

describe("warpPerspective pixels (node-canvas)", () => {
	it("identity quad reproduces the source image", () => {
		useRealCanvas();
		const source = quadrantSource();
		const quad: PerspectiveQuad = [
			{ x: 0, y: 0 },
			{ x: 100, y: 0 },
			{ x: 100, y: 100 },
			{ x: 0, y: 100 },
		];
		const out = warp(source, quad, 100, 100);

		expectPixelNear(pixelAt(out, 25, 25), RED);
		expectPixelNear(pixelAt(out, 75, 25), GREEN);
		expectPixelNear(pixelAt(out, 25, 75), YELLOW);
		expectPixelNear(pixelAt(out, 75, 75), BLUE);
	});

	it("trapezoid quad maps output corners to the quad corners' colors", () => {
		useRealCanvas();
		const source = quadrantSource();
		// Skewed "slide": TL (25,20) → red zone, TR (75,20) → green,
		// BR (90,80) → blue, BL (10,80) → yellow.
		const quad: PerspectiveQuad = [
			{ x: 25, y: 20 },
			{ x: 75, y: 20 },
			{ x: 90, y: 80 },
			{ x: 10, y: 80 },
		];
		const outW = 80;
		const outH = 60;
		const out = warp(source, quad, outW, outH);

		// Sample slightly inside each corner to avoid clip edge AA.
		expectPixelNear(pixelAt(out, 3, 3), RED);
		expectPixelNear(pixelAt(out, outW - 4, 3), GREEN);
		expectPixelNear(pixelAt(out, outW - 4, outH - 4), BLUE);
		expectPixelNear(pixelAt(out, 3, outH - 4), YELLOW);
	});

	it("every sampled output pixel matches the homography-mapped source pixel", () => {
		useRealCanvas();
		const source = quadrantSource();
		const quad: PerspectiveQuad = [
			{ x: 30, y: 15 },
			{ x: 80, y: 25 },
			{ x: 90, y: 85 },
			{ x: 15, y: 70 },
		];
		const outW = 70;
		const outH = 60;
		const out = warp(source, quad, outW, outH);

		const rect: PerspectiveQuad = [
			{ x: 0, y: 0 },
			{ x: outW, y: 0 },
			{ x: outW, y: outH },
			{ x: 0, y: outH },
		];
		const forward = homographyFromPoints(quad, rect);
		expect(forward).not.toBeNull();
		const inverse = mat3Invert(forward!);
		expect(inverse).not.toBeNull();

		// 6×6 grid of interior samples; skip ones that land near the
		// quadrant borders where bilinear smoothing legitimately blends.
		let checked = 0;
		for (let gy = 0; gy < 6; gy++) {
			for (let gx = 0; gx < 6; gx++) {
				const ox = Math.round(((gx + 0.5) / 6) * outW);
				const oy = Math.round(((gy + 0.5) / 6) * outH);
				const srcPt = applyH(inverse!, { x: ox, y: oy });
				const sx = Math.round(srcPt.x);
				const sy = Math.round(srcPt.y);
				if (sx < 1 || sx >= 99 || sy < 1 || sy >= 99) continue;
				if (Math.abs(sx - 50) < 3 || Math.abs(sy - 50) < 3) continue;

				const expected = pixelAt(source, sx, sy);
				const actual = pixelAt(out, ox, oy);
				expectPixelNear(actual, expected);
				checked++;
			}
		}
		expect(checked).toBeGreaterThan(10);
	});

	it("downscaled identity quad preserves colors at reduced resolution", () => {
		useRealCanvas();
		const source = quadrantSource();
		const quad: PerspectiveQuad = [
			{ x: 0, y: 0 },
			{ x: 100, y: 0 },
			{ x: 100, y: 100 },
			{ x: 0, y: 100 },
		];
		const out = warp(source, quad, 50, 50);
		expect(out.width).toBe(50);
		expect(out.height).toBe(50);
		expectPixelNear(pixelAt(out, 12, 12), RED);
		expectPixelNear(pixelAt(out, 38, 12), GREEN);
		expectPixelNear(pixelAt(out, 12, 38), YELLOW);
		expectPixelNear(pixelAt(out, 38, 38), BLUE);
	});
});

describe("warpPerspectiveWholeImage pixels (node-canvas)", () => {
	/** Recompute the whole-image output-space position of a source point. */
	function wholeImageMap(
		source: Canvas,
		quad: PerspectiveQuad,
		point: { x: number; y: number },
	): { x: number; y: number } {
		const { width, height } = outputSizeFor(quad);
		const forward = homographyFromPoints(quad, [
			{ x: 0, y: 0 },
			{ x: width, y: 0 },
			{ x: width, y: height },
			{ x: 0, y: height },
		])!;
		const corners = [
			{ x: 0, y: 0 },
			{ x: source.width, y: 0 },
			{ x: source.width, y: source.height },
			{ x: 0, y: source.height },
		].map(corner => applyH(forward, corner));
		const minX = Math.min(...corners.map(corner => corner.x));
		const minY = Math.min(...corners.map(corner => corner.y));
		const shifted = mat3Multiply(mat3Translate(-minX, -minY), forward);
		return applyH(shifted, point);
	}

	it("identity quad reproduces the whole source", () => {
		useRealCanvas();
		const source = quadrantSource();
		const quad: PerspectiveQuad = [
			{ x: 0, y: 0 },
			{ x: 100, y: 0 },
			{ x: 100, y: 100 },
			{ x: 0, y: 100 },
		];
		const out = warpPerspectiveWholeImage(
			source as unknown as HTMLCanvasElement,
			quad,
		) as unknown as Canvas;
		expect(Math.abs(out.width - 100)).toBeLessThanOrEqual(1);
		expect(Math.abs(out.height - 100)).toBeLessThanOrEqual(1);
		expectPixelNear(pixelAt(out, 25, 25), RED);
		expectPixelNear(pixelAt(out, 75, 25), GREEN);
		expectPixelNear(pixelAt(out, 25, 75), YELLOW);
		expectPixelNear(pixelAt(out, 75, 75), BLUE);
	});

	it("keeps pixels outside the quad, at their transformed positions", () => {
		useRealCanvas();
		const source = quadrantSource();
		const quad: PerspectiveQuad = [
			{ x: 25, y: 20 },
			{ x: 75, y: 20 },
			{ x: 90, y: 80 },
			{ x: 10, y: 80 },
		];
		const out = warpPerspectiveWholeImage(
			source as unknown as HTMLCanvasElement,
			quad,
		) as unknown as Canvas;

		// Output is the transformed image's bounding box — wider than
		// the quad's own rect because content outside the quad survives.
		const { width: quadW } = outputSizeFor(quad);
		expect(out.width).toBeGreaterThan(quadW);

		// Source corners (outside the quad) land inside the output and
		// keep their quadrant colours.
		const tl = wholeImageMap(source, quad, { x: 4, y: 4 });
		expectPixelNear(pixelAt(out, Math.round(tl.x), Math.round(tl.y)), RED);
		const br = wholeImageMap(source, quad, { x: 95, y: 95 });
		expectPixelNear(pixelAt(out, Math.round(br.x), Math.round(br.y)), BLUE);
	});

	it("mapped source points keep their colour at the mapped output position", () => {
		useRealCanvas();
		const source = quadrantSource();
		const quad: PerspectiveQuad = [
			{ x: 30, y: 15 },
			{ x: 80, y: 25 },
			{ x: 90, y: 85 },
			{ x: 15, y: 70 },
		];
		const out = warpPerspectiveWholeImage(
			source as unknown as HTMLCanvasElement,
			quad,
		) as unknown as Canvas;

		// Points inside the quad and ≥10px from the quadrant borders.
		const samples: Array<{ x: number; y: number; expected: Rgba }> = [
			{ x: 35, y: 30, expected: RED },
			{ x: 60, y: 30, expected: GREEN },
			{ x: 35, y: 60, expected: YELLOW },
			{ x: 60, y: 60, expected: BLUE },
		];
		for (const { x, y, expected } of samples) {
			const mapped = wholeImageMap(source, quad, { x, y });
			expectPixelNear(
				pixelAt(out, Math.round(mapped.x), Math.round(mapped.y)),
				expected,
			);
		}
	});
});
