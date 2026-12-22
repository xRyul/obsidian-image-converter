import { App, Notice, TFile } from 'obsidian';
import { Canvas, FabricImage, type FabricObject, type TMat2D } from 'fabric';
import { isMosaicImage } from '../tools/MosaicTool';
import mime from '../../mime.min.js';
import { transferMetadata } from '../../metadata/transferMetadata';
import { MetadataMode } from '../../metadata/types';
import { releaseCanvases } from '../../utils/canvasTransform';
import { refreshImageInView } from '../../utils/refreshImageInView';

function dataUrlToArrayBuffer(dataUrl: string): ArrayBuffer {
    try {
        const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
        const binaryString = typeof atob === 'function' ? atob(base64) : Buffer.from(base64, 'base64').toString('binary');
        const len = binaryString.length;
        const bytes = new Uint8Array(len);
        for (let i = 0; i < len; i++) {
            bytes[i] = binaryString.charCodeAt(i);
        }
        return bytes.buffer;
    } catch (e) {
        console.error('Failed to decode data URL', e);
        return new ArrayBuffer(0);
    }
}

/** A box in the canvas's scene coordinates. */
export interface SceneBox {
    left: number;
    top: number;
    width: number;
    height: number;
}

/** Where the canvas shows the image: `width` and `height` are the image's own pixels. */
export interface ImagePlacement extends SceneBox {
    scaleX: number;
    scaleY: number;
}

/** The part of the scene to save. */
export interface ExportRegion {
    /** Scene position of the region's top left corner. */
    left: number;
    top: number;
    /** Size of the saved image, in whole pixels. */
    width: number;
    height: number;
    /** Pixels of the image per scene unit. */
    multiplier: number;
}

/** A box this much of a pixel past the image's edge is on it: a mosaic there, by a rounding error. */
const EDGE_SLACK = 1e-3;

/**
 * The whole image, and as many whole pixels past its edges as the annotations reach.
 *
 * The canvas shows the image scaled to fit and centred, so its corner is
 * seldom on a whole pixel. Counting from that corner, in the image's own
 * pixels, puts each pixel of the image on one pixel of the saved image. A
 * region that starts anywhere else blends each pixel with the ones beside it,
 * which blurs the image on every save (#436).
 */
export function exportRegion(image: ImagePlacement, annotations: SceneBox[]): ExportRegion | null {
    const { left, top, width, height, scaleX, scaleY } = image;
    if (!(width > 0 && height > 0 && scaleX > 0 && scaleY > 0)) return null;

    let x0 = 0;
    let y0 = 0;
    let x1 = width;
    let y1 = height;
    for (const box of annotations) {
        if (![box.left, box.top, box.width, box.height].every(Number.isFinite)) continue;
        x0 = Math.min(x0, Math.floor((box.left - left) / scaleX + EDGE_SLACK));
        y0 = Math.min(y0, Math.floor((box.top - top) / scaleY + EDGE_SLACK));
        x1 = Math.max(x1, Math.ceil((box.left + box.width - left) / scaleX - EDGE_SLACK));
        y1 = Math.max(y1, Math.ceil((box.top + box.height - top) / scaleY - EDGE_SLACK));
    }

    return {
        left: left + x0 * scaleX,
        top: top + y0 * scaleY,
        width: x1 - x0,
        height: y1 - y0,
        multiplier: 1 / scaleX,
    };
}

/**
 * Whether a canvas holds what was drawn on it. One larger than the browser
 * allows, or than there is memory for, stays empty and gives no error.
 */
function holdsPixels(canvas: HTMLCanvasElement): boolean {
    const ctx = canvas.getContext('2d');
    if (!ctx || canvas.width === 0 || canvas.height === 0) return false;

    try {
        const corner = ctx.getImageData(0, 0, 1, 1);
        if (corner.data[3] > 0) return true;

        // The corner is empty, as in an image with a transparent background: see if it can be drawn on
        ctx.save();
        ctx.resetTransform();
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, 1, 1);
        ctx.restore();
        const drawn = ctx.getImageData(0, 0, 1, 1).data[3] > 0;
        ctx.putImageData(corner, 0, 0);
        return drawn;
    } catch {
        return false;
    }
}

export class ImageExporter {
    constructor(private app: App, private metadataMode: MetadataMode) {}

    /**
     * Saves the annotated image over the original file, at full quality
     * (quality 1).
     *
     * The conversion preset's quality is not used here on purpose. Annotating
     * should only add the annotations, and each lossy save would lower the
     * quality again. To compress or convert an annotated image, use
     * "Convert/compress..." in the image's right-click menu, or copy the
     * image and paste it, so the paste and drop presets apply.
     */
    async save(canvas: Canvas, file: TFile): Promise<boolean> {
        if (!canvas) return false;

        try {
            const originalStacking = canvas.preserveObjectStacking;
            canvas.preserveObjectStacking = false;

            const detectedMime = mime.getType(file.name);
            const fallbackMime = file.extension ? `image/${file.extension}` : '';
            const mimeType = detectedMime || fallbackMime;
            if (!mimeType) {
                throw new Error(`Unable to determine MIME type for file: ${file.name}`);
            }

            const objects = canvas.getObjects();
            if (objects.length === 0) return false;

            // Mosaic regions are FabricImages too. The image is the first object, unless an annotation
            // was sent to the back, under it
            const image = objects.find((obj): obj is FabricImage => obj instanceof FabricImage && !isMosaicImage(obj));

            canvas.renderAll();
            await new Promise(resolve => window.setTimeout(resolve, 50));

            const region = image ? this.regionToSave(image, objects) : null;

            const currentVPT: TMat2D = Array.isArray(canvas.viewportTransform)
                ? [...canvas.viewportTransform]
                : [1, 0, 0, 1, 0, 0];

            canvas.setViewportTransform([1, 0, 0, 1, 0, 0] as TMat2D);
            if (typeof canvas.setZoom === 'function') {
                canvas.setZoom(1);
            }

            objects.forEach(obj => {
                if (typeof obj.setCoords === 'function') {
                    obj.setCoords();
                }
                obj.visible = true;
            });

            canvas.renderAll();
            await new Promise(resolve => window.setTimeout(resolve, 100));

            const arrayBuffer = region ? await this.exportRegionAs(canvas, region, mimeType) : null;

            canvas.setViewportTransform(currentVPT);
            canvas.renderAll();

            if (!arrayBuffer || arrayBuffer.byteLength === 0) {
                canvas.preserveObjectStacking = originalStacking;
                canvas.requestRenderAll();
                new Notice('Failed to export image');
                return false;
            }

            const original = await this.app.vault.readBinary(file);
            const withMetadata = await transferMetadata(new Blob([original]), arrayBuffer, true, this.metadataMode);
            await this.app.vault.modifyBinary(file, withMetadata);

            new Notice('Image saved successfully');

            refreshImageInView(this.app, file);

            canvas.preserveObjectStacking = originalStacking;
            canvas.requestRenderAll();

            return true;
        } catch (error) {
            console.error('Save error:', error);
            new Notice('Error saving image');
            return false;
        }
    }

    private regionToSave(image: FabricImage, objects: FabricObject[]): ExportRegion | null {
        const annotations = objects
            .filter(obj => obj !== image && obj.visible !== false && typeof obj.getBoundingRect === 'function')
            .map(obj => obj.getBoundingRect());

        return exportRegion({
            left: image.left ?? 0,
            top: image.top ?? 0,
            width: image.width ?? 0,
            height: image.height ?? 0,
            scaleX: image.scaleX ?? 1,
            scaleY: image.scaleY ?? 1,
        }, annotations);
    }

    /**
     * Draws the region at the image's own size and encodes it. Only the region
     * is drawn, not the whole canvas around it: at a long image's scale, that
     * canvas is larger than the browser allows, and the image came out empty.
     *
     * @returns null if the region can't be drawn or encoded.
     */
    private async exportRegionAs(canvas: Canvas, region: ExportRegion, mimeType: string): Promise<ArrayBuffer | null> {
        const { left, top, width, height, multiplier } = region;
        let drawn: HTMLCanvasElement | null = null;

        try {
            // A canvas drops the fraction of its size. Half a pixel more keeps the last row and column
            // when a rounding error makes the size a hair less than the whole number
            drawn = canvas.toCanvasElement(multiplier, {
                left,
                top,
                width: (width + 0.5) / multiplier,
                height: (height + 0.5) / multiplier,
            });
            return holdsPixels(drawn) ? await this.canvasElementToArrayBuffer(drawn, mimeType) : null;
        } catch (error) {
            console.error('Could not draw the annotated image:', error);
            return null;
        } finally {
            releaseCanvases(drawn);
        }
    }

    /**
     * Encodes a canvas with toBlob, or with toDataURL if toBlob gives nothing,
     * throws or isn't there. On mobile, annotations weren't saved while there
     * was only one way to do it (fixed in 1.2.9).
     */
    private async canvasElementToArrayBuffer(canvasElement: HTMLCanvasElement, mimeType: string): Promise<ArrayBuffer | null> {
        if (typeof canvasElement.toBlob === 'function') {
            try {
                const blob: Blob | null = await new Promise<Blob | null>((resolve) => {
                    canvasElement.toBlob((result: Blob | null) => resolve(result), mimeType, 1);
                });

                if (blob) {
                    return await blob.arrayBuffer();
                }
            } catch (error) {
                console.debug('toBlob failed, trying toDataURL...', error);
            }
        }

        // Avoids using fetch/requestUrl since this is a local data URL.
        const dataUrl = canvasElement.toDataURL(mimeType, 1);
        if (!dataUrl || dataUrl === 'data:,') return null;
        return dataUrlToArrayBuffer(dataUrl);
    }
}
