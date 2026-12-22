import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Canvas, FabricImage, Rect, StaticCanvas } from 'fabric';
import type { App, TFile } from 'obsidian';
import { ImageExporter, exportRegion, type ImagePlacement } from '../../../src/ImageAnnotation/export/ImageExporter';
import { MosaicImage } from '../../../src/ImageAnnotation/tools/MosaicTool';
import { fakeApp, fakeTFile, fakeVault } from '../../factories/obsidian';

/** An image where the annotation window puts it: 80% of the canvas, centred. */
function placed(width: number, height: number, canvasWidth: number, canvasHeight: number): ImagePlacement {
  const scale = Math.min(canvasWidth / width, canvasHeight / height) * 0.8;
  return {
    left: (canvasWidth - width * scale) / 2,
    top: (canvasHeight - height * scale) / 2,
    width,
    height,
    scaleX: scale,
    scaleY: scale,
  };
}

/** The canvas size of the annotation window in an Obsidian window of this size. */
const canvasIn = (width: number, height: number): [number, number] => [width * 0.9 - 80, height * 0.9 - 140];

describe('exportRegion', () => {
  const images: [number, number][] = [[755, 346], [755, 347], [121, 83], [2999, 401], [3001, 2003], [1080, 20001]];
  const windows: [number, number][] = [[1280, 1394], [1284, 864], [1536, 816], [1920, 1080], [2560, 1440], [1707, 960]];

  it.each(images)('Given a %i × %i image and no annotation past its edges, Then the region is the image, pixel for pixel, in every window', (width, height) => {
    for (const [windowWidth, windowHeight] of windows) {
      const image = placed(width, height, ...canvasIn(windowWidth, windowHeight));
      const inside = { left: image.left + 5, top: image.top + 5, width: 10, height: 10 };

      const region = exportRegion(image, [inside]);

      expect(region).toMatchObject({ width, height, left: image.left, top: image.top });
      expect((region?.multiplier ?? 0) * image.scaleX).toBeCloseTo(1, 12);
    }
  });

  it('Given annotations past each edge, Then the region grows by whole pixels and the image stays on them', () => {
    const image = placed(755, 347, ...canvasIn(1284, 864));
    const { left, top, width, height, scaleX, scaleY } = image;
    const past = [
      { left: left - 7.3, top: top - 2.1, width: 20, height: 20 },
      { left: left + width * scaleX - 5, top: top + height * scaleY - 5, width: 30.7, height: 11.9 },
    ];

    const region = exportRegion(image, past);

    if (!region) throw new Error('no region');
    const x = (left - region.left) * region.multiplier;
    const y = (top - region.top) * region.multiplier;
    expect(x).toBeCloseTo(Math.ceil(7.3 / scaleX), 9);
    expect(y).toBeCloseTo(Math.ceil(2.1 / scaleY), 9);
    expect(region.width).toBe(Math.round(x) + width + Math.ceil(25.7 / scaleX));
    expect(region.height).toBe(Math.round(y) + height + Math.ceil(6.9 / scaleY));
  });

  it('Given an annotation that ends on the edge but for a rounding error, Then the image gets no row or column more', () => {
    const image = placed(755, 347, ...canvasIn(1284, 864));
    const { left, top, width, height, scaleX, scaleY } = image;
    const box = { left: left - 1e-10, top: top - 1e-10, width: width * scaleX + 1e-9, height: height * scaleY + 1e-9 };

    expect(exportRegion(image, [box])).toMatchObject({ left, top, width, height });
  });

  it('Given an annotation with no usable box, Then it is left out', () => {
    const image = placed(755, 347, ...canvasIn(1284, 864));

    expect(exportRegion(image, [{ left: NaN, top: 0, width: 10, height: 10 }])).toMatchObject({ width: 755, height: 347 });
  });

  it('Given an image with no size, Then there is no region', () => {
    expect(exportRegion({ left: 0, top: 0, width: 0, height: 0, scaleX: 1, scaleY: 1 }, [])).toBeNull();
  });
});

describe('ImageExporter.save', () => {
  let app: App;
  let file: TFile;
  let write: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    file = fakeTFile({ path: 'imgs/pic.png', name: 'pic.png', extension: 'png' });
    const vault = fakeVault({ files: [file], binaryContents: new Map([[file.path, new ArrayBuffer(8)]]) });
    app = fakeApp({ vault }) as unknown as App;
    write = vi.spyOn(app.vault, 'modifyBinary').mockResolvedValue(undefined);
    // happy-dom's canvas has no 2D context, and these tests draw nothing
    vi.spyOn(StaticCanvas.prototype, 'renderAll').mockImplementation(() => {});
    vi.spyOn(StaticCanvas.prototype, 'requestRenderAll').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** The window's canvas with a 755 × 347 image, and what toCanvasElement gives. */
  function setup(options: { alpha?: number; canDraw?: boolean } = {}) {
    const { alpha = 255, canDraw = true } = options;
    const source = document.createElement('canvas');
    source.width = 755;
    source.height = 347;
    const { left, top, scaleX, scaleY } = placed(755, 347, 1075, 637);
    const canvas = new StaticCanvas(document.createElement('canvas'), { width: 1075, height: 637 });
    const image = new FabricImage(source, { left, top, scaleX, scaleY });
    canvas.add(image);

    let corner = canDraw ? alpha : 0;
    const putBack: number[] = [];
    const drawn = document.createElement('canvas');
    drawn.width = 755;
    drawn.height = 347;
    drawn.getContext = (() => ({
      getImageData: () => ({ data: [0, 0, 0, corner] }),
      putImageData: ({ data: [, , , was] }: { data: number[] }) => { corner = was; putBack.push(was); },
      fillRect: () => { if (canDraw) corner = 255; },
      save: () => {}, restore: () => {}, resetTransform: () => {},
    })) as unknown as HTMLCanvasElement['getContext'];
    drawn.toBlob = (callback) => { callback(new Blob([new Uint8Array([1, 2, 3])])); };
    const draw = vi.spyOn(canvas, 'toCanvasElement').mockReturnValue(drawn);

    return { canvas: canvas as unknown as Canvas, image, drawn, draw, putBack };
  }
  const save = (canvas: Canvas) => new ImageExporter(app, 'keep-all').save(canvas, file);

  it('draws only the image at its own size, not the canvas around it, and lets go of the drawing', async () => {
    const { canvas, image, drawn, draw } = setup();

    expect(await save(canvas)).toBe(true);

    const [[multiplier, options]] = draw.mock.calls;
    expect(options).toMatchObject({ left: image.left, top: image.top });
    // a canvas drops the fraction of its size
    expect(Math.floor((options?.width ?? 0) * (multiplier ?? 0))).toBe(755);
    expect(Math.floor((options?.height ?? 0) * (multiplier ?? 0))).toBe(347);
    expect(write).toHaveBeenCalledOnce();
    expect([drawn.width, drawn.height]).toEqual([0, 0]);
  });

  it('Given an annotation sent under the image, or a mosaic, Then the image is still the one saved', async () => {
    const { canvas, image, draw } = setup();
    const blocks = document.createElement('canvas');
    blocks.width = 4;
    blocks.height = 4;
    const mosaic = new MosaicImage(blocks, { left: image.left + 10, top: image.top + 10 });
    canvas.add(mosaic, new Rect({ left: image.left + 5, top: image.top + 5, width: 20, height: 20 }));
    canvas.sendObjectToBack(mosaic);
    canvas.sendObjectToBack(canvas.getObjects()[2]);

    expect(await save(canvas)).toBe(true);

    const [[multiplier, options]] = draw.mock.calls;
    expect(options).toMatchObject({ left: image.left, top: image.top });
    expect((multiplier ?? 0) * image.scaleX).toBeCloseTo(1, 12);
  });

  it('Given a canvas too large to draw on, which stays empty, Then the file is left as it was', async () => {
    const { canvas } = setup({ canDraw: false });

    expect(await save(canvas)).toBe(false);

    expect(write).not.toHaveBeenCalled();
  });

  it('Given an image with an empty corner, Then it is saved, with that corner as it was', async () => {
    const { canvas, putBack } = setup({ alpha: 0 });

    expect(await save(canvas)).toBe(true);

    expect(putBack).toEqual([0]);
    expect(write).toHaveBeenCalledOnce();
  });

  // Phones where toBlob failed saved no annotations before 1.2.9
  it.each<[string, HTMLCanvasElement['toBlob'] | undefined]>([
    ['gives nothing', (callback) => { callback(null); }],
    ['throws', () => { throw new Error('toBlob failed'); }],
    ['is missing', undefined],
  ])('Given toBlob %s, Then the image is saved with toDataURL', async (_what, toBlob) => {
    const { canvas, drawn } = setup();
    drawn.toBlob = toBlob as HTMLCanvasElement['toBlob'];
    drawn.toDataURL = () => `data:image/png;base64,${btoa('encoded')}`;

    expect(await save(canvas)).toBe(true);

    const [[, bytes]] = write.mock.calls as [TFile, ArrayBuffer][];
    expect(new TextDecoder().decode(bytes)).toBe('encoded');
  });

  it('Given drawing that throws, Then the file is left as it was and the view is put back', async () => {
    const { canvas, draw } = setup();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    draw.mockImplementation(() => { throw new Error('no memory'); });
    canvas.viewportTransform = [2, 0, 0, 2, -30, -40];

    expect(await save(canvas)).toBe(false);

    expect(write).not.toHaveBeenCalled();
    expect(canvas.viewportTransform).toEqual([2, 0, 0, 2, -30, -40]);
  });
});
