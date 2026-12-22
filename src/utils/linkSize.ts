/**
 * The size a resize writes in an image's link: "|500", its width alone, or "|500x375", both.
 *
 * With a width alone Obsidian draws the image in its file's shape. That is what Obsidian's own resize handle
 * saves, and other Markdown apps read it. A height is needed only to keep an image stretched.
 */
export type LinkSize = "width" | "width-and-height";

/** What a drag, a scroll or a resize preset writes until another choice is made, and for one saved before there was a choice */
export const DEFAULT_LINK_SIZE: LinkSize = "width";

/** The choices as a settings dropdown shows them */
export const LINK_SIZE_OPTIONS: Record<LinkSize, string> = {
    "width": "Width only (|500)",
    "width-and-height": "Width and height (|500x375)",
};

// A size this close to the file's shape is taken for it. The resizer used to work each size out from the one
// before, rounded, and drifted, so links hold sizes a few pixels off that nobody stretched.
const SHAPE_TOLERANCE = 0.01;

/**
 * Whether a size is in the shape of the image's file: as far off as rounding both numbers to whole pixels
 * can make it, or 1%.
 *
 * @param fileRatio - The file's width / height, or 0 when it is not known: no size is in its shape then.
 */
export function hasFileShape(width: number, height: number, fileRatio: number): boolean {
    if (!(width > 0 && height > 0 && fileRatio > 0)) return false;
    const expected = width / fileRatio;
    const rounding = 0.5 + 0.5 / fileRatio;
    return Math.abs(height - expected) <= Math.max(rounding, expected * SHAPE_TOLERANCE);
}

/**
 * The size as the link writes it, without its "|". With "width", an image that is not in its file's shape
 * still gets its height, as its width alone would undo the stretch, and so does one whose file's shape is
 * not known.
 */
export function formatLinkSize(width: number, height: number, fileRatio: number, linkSize: LinkSize): string {
    const roundedWidth = `${Math.round(width)}`;
    return linkSize === "width" && hasFileShape(width, height, fileRatio)
        ? roundedWidth
        : `${roundedWidth}x${Math.round(height)}`;
}
