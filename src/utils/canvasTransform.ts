// Canvas helpers that rotate and flip a full image. The TIFF decoder uses
// them to apply the EXIF orientation, and the crop modal uses them to save
// a rotated or flipped image.

/** A rotation and flip that `transformCanvas` can apply. */
export interface CanvasTransform {
    /** Clockwise rotation in degrees. */
    degrees: number;
    flipX: boolean;
    flipY: boolean;
}

/**
 * The transform that makes the pixels upright for each EXIF Orientation
 * value. `transformCanvas` flips first and rotates second, so each entry is
 * "mirror horizontally, then rotate clockwise".
 */
const ORIENTATION_TRANSFORMS: ReadonlyMap<number, CanvasTransform> = new Map([
    [2, { degrees: 0, flipX: true, flipY: false }],
    [3, { degrees: 180, flipX: false, flipY: false }],
    [4, { degrees: 180, flipX: true, flipY: false }],
    [5, { degrees: 270, flipX: true, flipY: false }],
    [6, { degrees: 90, flipX: false, flipY: false }],
    [7, { degrees: 90, flipX: true, flipY: false }],
    [8, { degrees: 270, flipX: false, flipY: false }],
]);

/**
 * Gives the transform that makes an image with this EXIF Orientation upright.
 * @returns The transform, or null if the pixels are already upright or the
 *          value is not valid.
 */
export function transformForOrientation(orientation: number): CanvasTransform | null {
    return ORIENTATION_TRANSFORMS.get(orientation) ?? null;
}

/**
 * The size of the smallest canvas that holds an image turned by `degrees`
 * about its centre: the same for a half turn, the width and the height
 * exchanged for a quarter turn, and larger at the angles between, so that no
 * corner of the image is cut off. Those sizes are rounded up.
 */
export function turnedSize(width: number, height: number, degrees: number): { width: number; height: number } {
    const turn = ((degrees % 360) + 360) % 360;
    if (turn % 180 === 0) {
        return { width, height };
    }
    if (turn % 90 === 0) {
        return { width: height, height: width };
    }
    const radians = (turn * Math.PI) / 180;
    const cos = Math.abs(Math.cos(radians));
    const sin = Math.abs(Math.sin(radians));
    // Less a hair, so that a size a rounding error past a whole pixel is not one pixel more
    const roundUp = (size: number) => Math.ceil(size - 1e-9);
    return { width: roundUp(width * cos + height * sin), height: roundUp(width * sin + height * cos) };
}

/**
 * Lets go of canvases' pixels now, not when the canvases are collected: a
 * canvas the size of a large photo holds a hundred megabytes or more.
 * A canvas given more than once, or none, is fine.
 */
export function releaseCanvases(...canvases: (HTMLCanvasElement | null | undefined)[]): void {
    for (const canvas of canvases) {
        if (canvas) {
            canvas.width = 0;
            canvas.height = 0;
        }
    }
}

/**
 * Draws a source onto a new canvas, flipped and then rotated about its centre.
 *
 * The new canvas holds the whole rotated image (see `turnedSize`): for 90 or
 * 270 degrees it has the width and the height exchanged, and at the angles
 * between quarter turns it is larger than the source, transparent where the
 * image does not reach.
 *
 * @throws If the browser gives no 2D context.
 */
export function transformCanvas(
    source: HTMLCanvasElement,
    transform: CanvasTransform
): HTMLCanvasElement {
    const { degrees, flipX, flipY } = transform;

    const canvas = createEl('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) {
        throw new Error('Could not get canvas context for rotation');
    }

    const size = turnedSize(source.width, source.height, degrees);
    canvas.width = size.width;
    canvas.height = size.height;

    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((degrees * Math.PI) / 180);
    ctx.scale(flipX ? -1 : 1, flipY ? -1 : 1);
    ctx.drawImage(source, -source.width / 2, -source.height / 2);

    return canvas;
}
