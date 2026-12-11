/**
 * Unit tests for what a resize handle, or the image laid out again, does to the crop dialog's selection.
 *
 * The crop area is 1000 x 500, as a wide crop area in the dialog. The handles used to move the
 * side across from the one dragged, once dragged past it, and with an aspect ratio to break the
 * ratio and take the selection past the crop area. When the window resized, or the image zoomed,
 * panned, turned a quarter or flipped, a selection drawn on the image used to stay where it was on
 * screen, over another part of the image.
 */

import { describe, it, expect } from 'vitest';

import { ResizeHandle, SelectionBox, boxThrough, followLayout, layoutScale, resizeSelection } from '../../../src/utils/cropSelection';
import { Mat3, mat3Multiply, mat3Rotate, mat3Scale, mat3Translate } from '../../../src/utils/perspectiveTransform';

const AREA = { left: 0, top: 0, right: 1000, bottom: 500 };
const MIN = 20;

function resize(start: SelectionBox, handle: ResizeHandle, to: { x?: number; y?: number }, ratio: number | null = null) {
	return resizeSelection(start, handle, { to: { x: to.x ?? 0, y: to.y ?? 0 }, ratio, area: AREA, minSize: MIN });
}

const right = (box: SelectionBox) => box.left + box.width;
const bottom = (box: SelectionBox) => box.top + box.height;

describe('resizeSelection, any shape', () => {
	const BOX = { left: 300, top: 100, width: 400, height: 200 };

	it('moves only the sides of the handle dragged', () => {
		expect(resize(BOX, 'e', { x: 800 })).toEqual({ left: 300, top: 100, width: 500, height: 200 });
		expect(resize(BOX, 'w', { x: 100 })).toEqual({ left: 100, top: 100, width: 600, height: 200 });
		expect(resize(BOX, 'n', { y: 50 })).toEqual({ left: 300, top: 50, width: 400, height: 250 });
		expect(resize(BOX, 's', { y: 450 })).toEqual({ left: 300, top: 100, width: 400, height: 350 });
		expect(resize(BOX, 'nw', { x: 200, y: 50 })).toEqual({ left: 200, top: 50, width: 500, height: 250 });
		expect(resize(BOX, 'se', { x: 900, y: 400 })).toEqual({ left: 300, top: 100, width: 600, height: 300 });
	});

	it('stops a side short of the side across from it, which stays, when dragged past it', () => {
		// The left side dragged past the right side at 700: the right side stays
		expect(resize(BOX, 'w', { x: 900 })).toEqual({ left: 680, top: 100, width: MIN, height: 200 });
		expect(resize(BOX, 'e', { x: 100 })).toEqual({ left: 300, top: 100, width: MIN, height: 200 });
		// The top dragged past the bottom at 300: the bottom stays
		expect(resize(BOX, 'n', { y: 450 })).toEqual({ left: 300, top: 280, width: 400, height: MIN });
		expect(resize(BOX, 's', { y: 0 })).toEqual({ left: 300, top: 100, width: 400, height: MIN });
		// A corner past the one across from it: that corner stays
		expect(resize(BOX, 'nw', { x: 950, y: 480 })).toEqual({ left: 680, top: 280, width: MIN, height: MIN });
		expect(resize(BOX, 'ne', { x: 0, y: 480 })).toEqual({ left: 300, top: 280, width: MIN, height: MIN });
		expect(resize(BOX, 'sw', { x: 950, y: 0 })).toEqual({ left: 680, top: 100, width: MIN, height: MIN });
	});

	it('stops a side at the crop area', () => {
		expect(resize(BOX, 'se', { x: 1500, y: 900 })).toEqual({ left: 300, top: 100, width: 700, height: 400 });
		expect(resize(BOX, 'nw', { x: -50, y: -50 })).toEqual({ left: 0, top: 0, width: 700, height: 300 });
	});

	it('brings a selection past the crop area back inside it, as the whole image zoomed in', () => {
		const zoomed = { left: -200, top: -100, width: 1400, height: 700 };
		expect(resize(zoomed, 'e', { x: 800 })).toEqual({ left: 0, top: 0, width: 800, height: 500 });
	});

	it('keeps the selection in the crop area where the area has no room for the smallest size', () => {
		const atEdge = { left: 990, top: 100, width: 10, height: 100 };
		const box = resize(atEdge, 'e', { x: 900 });
		expect(box.left).toBe(990);
		expect(right(box)).toBe(1000);
	});
});

describe('resizeSelection, with an aspect ratio', () => {
	// The largest square in a 1000 x 500 crop area, in its middle
	const SQUARE = { left: 250, top: 0, width: 500, height: 500 };

	it('keeps the largest square as it is when a side handle is dragged out: it fills the crop area from top to bottom', () => {
		expect(resize(SQUARE, 'e', { x: 1000 }, 1)).toEqual(SQUARE);
		expect(resize(SQUARE, 'w', { x: 0 }, 1)).toEqual(SQUARE);
	});

	it('keeps the largest square when its corner is dragged out', () => {
		expect(resize(SQUARE, 'se', { x: 1000, y: 500 }, 1)).toEqual(SQUARE);
		expect(resize(SQUARE, 'nw', { x: 0, y: 0 }, 1)).toEqual(SQUARE);
	});

	it('grows a square by a side handle about the middle of the other two sides, slid into the crop area', () => {
		// Its middle is 50 from the top: grown to 300, it slides down to the top of the crop area
		expect(resize({ left: 100, top: 0, width: 100, height: 100 }, 'e', { x: 400 }, 1))
			.toEqual({ left: 100, top: 0, width: 300, height: 300 });
		// Its middle is at 250: grown to 300, it keeps it
		expect(resize({ left: 100, top: 200, width: 100, height: 100 }, 'e', { x: 400 }, 1))
			.toEqual({ left: 100, top: 100, width: 300, height: 300 });
		// The top handle: wider about its middle, the bottom staying
		expect(resize({ left: 450, top: 300, width: 100, height: 100 }, 'n', { y: 100 }, 1))
			.toEqual({ left: 350, top: 100, width: 300, height: 300 });
	});

	it('keeps the corner across from the one dragged, and grows only as far as the crop area lets it keep the ratio', () => {
		// 16:9 from the top left at (100, 100): the bottom stops it at 400 high
		const wide = resize({ left: 100, top: 100, width: 160, height: 90 }, 'se', { x: 1000, y: 500 }, 16 / 9);
		expect(wide.left).toBe(100);
		expect(wide.top).toBe(100);
		expect(wide.height).toBeCloseTo(400);
		expect(wide.width).toBeCloseTo(400 * 16 / 9);
		// From the bottom right at (900, 400): the top stops it
		const up = resize({ left: 740, top: 310, width: 160, height: 90 }, 'nw', { x: 0, y: 0 }, 16 / 9);
		expect(right(up)).toBe(900);
		expect(bottom(up)).toBeCloseTo(400);
		expect(up.height).toBeCloseTo(400);
	});

	it('stops at the smallest size when dragged past the side across', () => {
		expect(resize({ left: 300, top: 100, width: 200, height: 200 }, 'w', { x: 900 }, 1))
			.toEqual({ left: 480, top: 190, width: MIN, height: MIN });
		// 16:9: 20 high at least, so 35.6 wide
		const tiny = resize({ left: 300, top: 100, width: 160, height: 90 }, 'se', { x: 0, y: 0 }, 16 / 9);
		expect(tiny.height).toBeCloseTo(MIN);
		expect(tiny.left).toBe(300);
		expect(tiny.top).toBe(100);
	});

	it('keeps the ratio, the crop area and the sides that stay, for every handle and wherever it is dragged', () => {
		const handles: ResizeHandle[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];
		const start = { left: 400, top: 150, width: 200, height: 150 };
		const points = [-300, 0, 120, 380, 520, 760, 1000, 1600];
		for (const ratio of [1, 16 / 9, 4 / 3, 3 / 4, 0.25]) {
			for (const handle of handles) {
				for (const x of points) {
					for (const y of points) {
						const box = resize(start, handle, { x, y }, ratio);
						const where = `${handle} to (${x}, ${y}) at ${ratio}`;
						expect(box.width / box.height, where).toBeCloseTo(ratio, 6);
						expect(box.left, where).toBeGreaterThanOrEqual(AREA.left - 1e-9);
						expect(box.top, where).toBeGreaterThanOrEqual(AREA.top - 1e-9);
						expect(right(box), where).toBeLessThanOrEqual(AREA.right + 1e-9);
						expect(bottom(box), where).toBeLessThanOrEqual(AREA.bottom + 1e-9);
						if (handle.includes('e')) expect(box.left, where).toBe(start.left);
						if (handle.includes('w')) expect(right(box), where).toBeCloseTo(right(start));
						if (handle.includes('s')) expect(box.top, where).toBe(start.top);
						if (handle.includes('n')) expect(bottom(box), where).toBeCloseTo(bottom(start));
					}
				}
			}
		}
	});
});

describe('followLayout, the image laid out again as the window resizes', () => {
	// A 1200 x 800 image shown 600 x 400 in the middle of a 1000 x 500 crop area, then 450 x 300 in
	// the middle of a 700 x 350 one: three quarters of its size
	const FROM = { left: 200, top: 50, width: 600, height: 400 };
	const TO = { left: 125, top: 25, width: 450, height: 300 };
	// Which of the image's pixels a box covers
	const onImage = (box: SelectionBox, image: SelectionBox) => {
		const scale = 1200 / image.width;
		return { left: (box.left - image.left) * scale, top: (box.top - image.top) * scale, width: box.width * scale, height: box.height * scale };
	};

	it('scales by the image\'s new size over its old one', () => {
		expect(layoutScale(FROM, TO)).toBeCloseTo(0.75);
		expect(layoutScale(FROM, FROM)).toBe(1);
		expect(layoutScale({ left: 0, top: 0, width: 0, height: 0 }, TO)).toBe(1);
	});

	it('keeps a selection over the same part of the image', () => {
		const box = { left: 320, top: 110, width: 200, height: 160 };
		const moved = followLayout(box, FROM, TO);
		expect(moved).toEqual({ left: 215, top: 70, width: 150, height: 120 });
		const before = onImage(box, FROM);
		const after = onImage(moved, TO);
		for (const side of ['left', 'top', 'width', 'height'] as const) {
			expect(after[side]).toBeCloseTo(before[side]);
		}
	});

	it('keeps a selection past the image, and its margin, over the same place beside it', () => {
		const box = { left: 100, top: 20, width: 200, height: 100 };
		expect(followLayout(box, FROM, TO)).toEqual({ left: 50, top: 2.5, width: 150, height: 75 });
	});

	it('moves a selection with the image alone when the image keeps its size', () => {
		const moved = { left: 260, top: 80, width: 600, height: 400 };
		expect(followLayout({ left: 320, top: 110, width: 200, height: 160 }, FROM, moved)).toEqual({ left: 380, top: 140, width: 200, height: 160 });
	});

	it('gives the box back when it goes back to the old layout', () => {
		const box = { left: 333.3, top: 123.4, width: 210.7, height: 98.1 };
		const back = followLayout(followLayout(box, FROM, TO), TO, FROM);
		for (const side of ['left', 'top', 'width', 'height'] as const) {
			expect(back[side]).toBeCloseTo(box[side], 9);
		}
	});

	it('keeps the shape of a selection of an aspect ratio', () => {
		const square = followLayout({ left: 300, top: 50, width: 400, height: 400 }, FROM, TO);
		expect(square.width).toBeCloseTo(square.height, 12);
	});
});

describe('boxThrough, the image zoomed, panned, turned or flipped under a selection', () => {
	const BOX = { left: 420, top: 100, width: 80, height: 200 };
	// About the image's middle, at 500, 250
	const aboutMiddle = (matrix: Mat3) => [mat3Translate(500, 250), matrix, mat3Translate(-500, -250)].reduce((outer, inner) => mat3Multiply(outer, inner));
	const expectBox = (got: SelectionBox | null, want: SelectionBox) => {
		expect(got).not.toBeNull();
		for (const side of ['left', 'top', 'width', 'height'] as const) {
			expect(got?.[side], side).toBeCloseTo(want[side], 9);
		}
	};

	it('zooms the box with the image', () => {
		expectBox(boxThrough(aboutMiddle(mat3Scale(0.5, 0.5)), BOX), { left: 460, top: 175, width: 40, height: 100 });
	});

	it('pans the box with the image', () => {
		expectBox(boxThrough(mat3Translate(40, -20), BOX), { left: 460, top: 80, width: 80, height: 200 });
	});

	it('turns the box a quarter with the image, either way, and half a turn', () => {
		expectBox(boxThrough(aboutMiddle(mat3Rotate(90)), BOX), { left: 450, top: 170, width: 200, height: 80 });
		expectBox(boxThrough(aboutMiddle(mat3Rotate(-90)), BOX), { left: 350, top: 250, width: 200, height: 80 });
		expectBox(boxThrough(aboutMiddle(mat3Rotate(180)), BOX), { left: 500, top: 200, width: 80, height: 200 });
	});

	it('flips the box with the image', () => {
		expectBox(boxThrough(aboutMiddle(mat3Scale(-1, 1)), BOX), { left: 500, top: 100, width: 80, height: 200 });
		expectBox(boxThrough(aboutMiddle(mat3Scale(1, -1)), BOX), { left: 420, top: 200, width: 80, height: 200 });
	});

	it('gives null where the box would slant: turned 30°, or flipped while turned so', () => {
		expect(boxThrough(aboutMiddle(mat3Rotate(30)), BOX)).toBeNull();
		const flippedTurned = [mat3Rotate(30), mat3Scale(-1, 1), mat3Rotate(-30)].reduce((outer, inner) => mat3Multiply(outer, inner));
		expect(boxThrough(aboutMiddle(flippedTurned), BOX)).toBeNull();
	});

	it('turns the box a quarter while turned 30°: a quarter turn keeps it a box', () => {
		const quarterMore = [mat3Rotate(120), mat3Rotate(-30)].reduce((outer, inner) => mat3Multiply(outer, inner));
		expectBox(boxThrough(aboutMiddle(quarterMore), BOX), { left: 450, top: 170, width: 200, height: 80 });
	});
});
