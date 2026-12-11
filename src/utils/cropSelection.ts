// What a resize handle, a new layout or a new view of the image does to the crop dialog's selection,
// apart from the page: the crop modal gives it the boxes, the handle and where the mouse took the
// handle's sides, or how the image moved on screen, and sets the box it gives.

import { Mat3, applyH } from './perspectiveTransform';

/** A box in pixels inside the crop container. */
export interface SelectionBox {
	left: number;
	top: number;
	width: number;
	height: number;
}

/** The crop area, in pixels inside the crop container. */
export interface AreaBounds {
	left: number;
	top: number;
	right: number;
	bottom: number;
}

/** A resize handle, named by the sides it moves: n is the top, w the left. */
export type ResizeHandle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export interface ResizeOptions {
	/** Where the mouse took the sides the handle moves, snapped: x for its left or right side, y for its top or bottom. */
	to: { x: number; y: number };
	/** Width over height to keep, or null for any shape. */
	ratio: number | null;
	/** The selection stays inside the crop area. */
	area: AreaBounds;
	/** The smallest width and height of the selection, where the crop area has room for it. */
	minSize: number;
}

/**
 * The selection after one of its handles is dragged.
 *
 * The sides the handle does not move stay where they are. A side the handle moves stops
 * `minSize` short of the side across from it, and at the crop area's edge.
 *
 * With a ratio, a corner handle keeps the corner across from it, and its left or right side sets
 * the size. A side handle sets the size, and the box keeps the middle of the two sides it does
 * not move, slid only as far as the crop area needs. The box stops growing where it would leave
 * the crop area, so it keeps the ratio.
 *
 * A selection that was past the crop area, such as the whole image zoomed in, comes back inside it.
 */
export function resizeSelection(start: SelectionBox, handle: ResizeHandle, options: ResizeOptions): SelectionBox {
	const { to, ratio, area, minSize } = options;
	const inArea = (value: number, low: number, high: number) => Math.max(low, Math.min(value, high));
	const left = inArea(start.left, area.left, area.right);
	const top = inArea(start.top, area.top, area.bottom);
	const right = inArea(start.left + start.width, area.left, area.right);
	const bottom = inArea(start.top + start.height, area.top, area.bottom);
	const west = handle.includes('w');
	const east = handle.includes('e');
	const north = handle.includes('n');
	const south = handle.includes('s');

	if (!ratio) {
		// Where the crop area has no room for minSize, the crop area wins
		const newLeft = west ? Math.max(area.left, Math.min(to.x, right - minSize)) : left;
		const newRight = east ? Math.min(area.right, Math.max(to.x, left + minSize)) : right;
		const newTop = north ? Math.max(area.top, Math.min(to.y, bottom - minSize)) : top;
		const newBottom = south ? Math.min(area.bottom, Math.max(to.y, top + minSize)) : bottom;
		return { left: newLeft, top: newTop, width: newRight - newLeft, height: newBottom - newTop };
	}

	// The width the mouse asks for: from the left or right side, but for the top and bottom handles
	const byWidth = east || west;
	const wanted = byWidth
		? (east ? to.x - left : right - to.x)
		: (south ? to.y - top : bottom - to.y) * ratio;
	// The room from the sides that stay to the crop area's edges; across the whole crop area for
	// the two sides a side handle moves together
	let roomX = area.right - area.left;
	if (east) roomX = area.right - left;
	else if (west) roomX = right - area.left;
	let roomY = area.bottom - area.top;
	if (south) roomY = area.bottom - top;
	else if (north) roomY = bottom - area.top;
	const most = Math.min(roomX, roomY * ratio);
	const least = Math.max(minSize, minSize * ratio);
	const width = Math.max(0, Math.min(most, Math.max(least, wanted)));
	const height = width / ratio;

	let newLeft = inArea((left + right) / 2 - width / 2, area.left, area.right - width);
	if (east) newLeft = left;
	else if (west) newLeft = right - width;
	let newTop = inArea((top + bottom) / 2 - height / 2, area.top, area.bottom - height);
	if (south) newTop = top;
	else if (north) newTop = bottom - height;
	return { left: newLeft, top: newTop, width, height };
}

/**
 * How much bigger the image is shown when it is laid out again, from the box `from` to the box
 * `to`, its boxes before its CSS transform: they have the image's shape, so one scale fits both.
 */
export function layoutScale(from: SelectionBox, to: SelectionBox): number {
	const before = from.width + from.height;
	return before > 0 ? (to.width + to.height) / before : 1;
}

/**
 * A box over the image, after the image is laid out again from the box `from` to the box `to`, as when
 * the window resizes: it covers the same part of the image. The image's CSS transform turns, flips and
 * zooms it about the middle of its box, which keeps its place on the box as the box scales, and the
 * pan scales with it: so a point keeps its place from the corner of the image's box, scaled.
 */
export function followLayout(box: SelectionBox, from: SelectionBox, to: SelectionBox): SelectionBox {
	const scale = layoutScale(from, to);
	return {
		left: to.left + (box.left - from.left) * scale,
		top: to.top + (box.top - from.top) * scale,
		width: box.width * scale,
		height: box.height * scale,
	};
}

/**
 * A box over the image after the image moves on screen by `moved`, a matrix from where its pixels were
 * shown to where they are: zoomed, panned, turned or flipped. It covers the same part of the image.
 *
 * Null when the box would no longer be one, its sides slanting: the image turned other than by
 * quarter turns, or flipped while turned so.
 */
export function boxThrough(moved: Mat3, box: SelectionBox): SelectionBox | null {
	const [xx, xy, , yx, yy] = moved;
	const size = Math.max(Math.abs(xx), Math.abs(xy), Math.abs(yx), Math.abs(yy));
	const flat = (value: number) => Math.abs(value) <= size * 1e-9;
	if (!(flat(xy) && flat(yx)) && !(flat(xx) && flat(yy))) {
		return null;
	}
	const corners = [
		{ x: box.left, y: box.top },
		{ x: box.left + box.width, y: box.top + box.height },
	].map(corner => applyH(moved, corner));
	const left = Math.min(corners[0].x, corners[1].x);
	const top = Math.min(corners[0].y, corners[1].y);
	return {
		left,
		top,
		width: Math.max(corners[0].x, corners[1].x) - left,
		height: Math.max(corners[0].y, corners[1].y) - top,
	};
}
