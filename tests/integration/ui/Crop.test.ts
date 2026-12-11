/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unnecessary-type-assertion, @typescript-eslint/no-floating-promises, @typescript-eslint/no-deprecated, prefer-destructuring */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Notice } from 'obsidian';
import { Crop, CropOptions } from '../../../src/Crop';
import { applyH as applyHForTest } from '../../../src/utils/perspectiveTransform';
import { fakeApp, fakeTFile, fakeVault } from '../../factories/obsidian';
import { buildJpeg, buildJpegWithTables, buildWebpLossless, buildWebpLossy, countApp1ExifSegments, libjpegTables } from '../../factories/containers';
import { exifBlockFrom } from '../../factories/exif';

function setRect(el: Element, rect: Partial<DOMRect>) {
  (el as any).getBoundingClientRect = () => ({
    x: rect.left ?? 0,
    y: rect.top ?? 0,
    left: rect.left ?? 0,
    top: rect.top ?? 0,
    right: (rect.left ?? 0) + (rect.width ?? 0),
    bottom: (rect.top ?? 0) + (rect.height ?? 0),
    width: rect.width ?? 0,
    height: rect.height ?? 0,
    toJSON: () => {}
  } as DOMRect);
}

// happy-dom does no layout or transforms: the image's box as laid out, which the dialog measures with
// its transform taken off, and as shown, turned, flipped or zoomed
function setImageBoxes(originalImg: HTMLImageElement, layout: Partial<DOMRect>, shown: Partial<DOMRect>) {
  setRect(originalImg, layout);
  const laidOut = originalImg.getBoundingClientRect;
  setRect(originalImg, shown);
  const onScreen = originalImg.getBoundingClientRect;
  (originalImg as any).getBoundingClientRect = () => (originalImg.classList.contains('is-measured') ? laidOut() : onScreen());
}

function openCropWithImage(bytesLen = 32, { name = 'pic.jpg', options, bytes = new ArrayBuffer(bytesLen) }: { name?: string; options?: CropOptions; bytes?: ArrayBuffer } = {}) {
  const files = [fakeTFile({ path: `imgs/${name}`, name, extension: name.split('.').pop() })];
  const vault = fakeVault({ files, binaryContents: new Map([[files[0].path, bytes]]) });
  const app = fakeApp({ vault });
  const crop = new Crop(app as any, files[0], 'keep-all', options);
  return { crop, app };
}

// Escape as Obsidian's keymap gives it: to the scope on top of its stack, before any DOM listener.
// The modal's own scope, under it, closes the modal on Escape, as Obsidian's does
function pressEscape(app: any) {
  app.keymap.activeScope.handle(new KeyboardEvent('keydown', { key: 'Escape' }));
}

// happy-dom's ResizeObserver never calls back: this one calls back when a test resizes the window
function fakeResizeObserver() {
  const view = document.defaultView as any;
  const real = view.ResizeObserver;
  const callbacks: Array<() => void> = [];
  view.ResizeObserver = class {
    constructor(callback: () => void) { callbacks.push(callback); }
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  return {
    resized: () => callbacks.forEach((callback) => callback()),
    restore: () => { view.ResizeObserver = real; },
  };
}

describe('Crop integration behaviors (21.1–21.14)', () => {
  beforeEach(() => { document.body.innerHTML = ''; });

  it('21.1 Selection drawing: drag creates a selection rect with expected bounds', async () => {
    // Arrange
    const { crop } = openCropWithImage(16);

    // Act
    // Do not await onOpen; allow image load microtask to resolve
    crop.onOpen();
    await new Promise((resolve) => setTimeout(resolve, 0));

    const root = (crop as any).contentEl as HTMLElement;
    const cropContainer = root.querySelector('.crop-container') as HTMLDivElement;
    const originalImg = root.querySelector('.crop-original-image') as HTMLImageElement;
    const selection = root.querySelector('.selection-area') as HTMLDivElement;

    // Provide sizes for bounding client rects
    setRect(cropContainer, { left: 0, top: 0, width: 600, height: 400 });
    setRect(originalImg, { left: 0, top: 0, width: 600, height: 400 });

    // Start draw on original image
    originalImg.dispatchEvent(new MouseEvent('mousedown', { clientX: 100, clientY: 100, bubbles: true }));
    cropContainer.dispatchEvent(new MouseEvent('mousemove', { clientX: 220, clientY: 160, bubbles: true }));
    cropContainer.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));

    // Assert
    expect(cropContainer).toBeTruthy();
    expect(originalImg).toBeTruthy();
    expect(originalImg.draggable).toBe(false);
    expect(selection).toBeTruthy();
    expect(selection.style.display).not.toBe('none'); // shown (Crop checks display !== 'none')
    expect(parseInt(selection.style.left || '0', 10)).toBe(100);
    expect(parseInt(selection.style.top || '0', 10)).toBe(100);
    expect(parseInt(selection.style.width || '0', 10)).toBe(120);
    expect(parseInt(selection.style.height || '0', 10)).toBe(60);
  });

  it('21.2 Moves the selection within bounds and stops moving on release', async () => {
    const { crop } = openCropWithImage();
    // Do not await onOpen; allow image load microtask to resolve
    crop.onOpen();
    await new Promise((resolve) => setTimeout(resolve, 0));

    const root = (crop as any).contentEl as HTMLElement;
    const container = root.querySelector('.crop-container') as HTMLDivElement;
    const originalImg = root.querySelector('.crop-original-image') as HTMLImageElement;

    setRect(container, { left: 0, top: 0, width: 600, height: 400 });
    setRect(originalImg, { left: 0, top: 0, width: 600, height: 400 });

    // draw
    originalImg.dispatchEvent(new MouseEvent('mousedown', { clientX: 100, clientY: 100, bubbles: true }));
    container.dispatchEvent(new MouseEvent('mousemove', { clientX: 300, clientY: 200, bubbles: true }));
    container.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));

    const selection = root.querySelector('.selection-area') as HTMLDivElement;
    setRect(selection, { width: 200, height: 100 });
    selection.dispatchEvent(new MouseEvent('mousedown', { clientX: 150, clientY: 150, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 1000, clientY: 1000, buttons: 1, bubbles: true }));
    expect(selection.style.left).toBe('400px');
    expect(selection.style.top).toBe('300px');

    // A move without the primary button also ends the drag if mouseup was missed.
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 150, clientY: 150, bubbles: true }));
    expect(selection.style.left).toBe('400px');
    expect(selection.style.top).toBe('300px');
  }, 20000);

  it('21.3 Resize handles with aspect ratio preserved and orthogonal adjustment', async () => {
    const { crop } = openCropWithImage();
    crop.onOpen();
    await new Promise((resolve) => setTimeout(resolve, 0));

    const root = (crop as any).contentEl as HTMLElement;
    const container = root.querySelector('.crop-container') as HTMLDivElement;
    const originalImg = root.querySelector('.crop-original-image') as HTMLImageElement;

    setRect(container, { left: 0, top: 0, width: 600, height: 400 });
    setRect(originalImg, { left: 0, top: 0, width: 600, height: 400 });

    // draw
    originalImg.dispatchEvent(new MouseEvent('mousedown', { clientX: 100, clientY: 100, bubbles: true }));
    container.dispatchEvent(new MouseEvent('mousemove', { clientX: 200, clientY: 200, bubbles: true }));
    container.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));

    // set 1:1 aspect
    const button = root.querySelector('.aspect-ratio-button:nth-child(2)') as HTMLButtonElement; // free, 1:1, 16:9, 4:3
    button.click();

    const selection = root.querySelector('.selection-area') as HTMLDivElement;
    const seHandle = selection.querySelector('.se-resize') as HTMLDivElement;
    seHandle.dispatchEvent(new MouseEvent('mousedown', { clientX: 200, clientY: 200, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 250, clientY: 260, buttons: 1, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));

    const selWidth = parseInt(selection.style.width || '0', 10);
    const selHeight = parseInt(selection.style.height || '0', 10);
    expect(Math.abs(selWidth - selHeight) <= 2).toBe(true);
  }, 20000);

  it('21.4/21.5 Aspect ratio presets and custom ratio adjust existing selection', async () => {
    const { crop } = openCropWithImage();
    crop.onOpen();
    await new Promise((resolve) => setTimeout(resolve, 0));

    const root = (crop as any).contentEl as HTMLElement;
    const container = root.querySelector('.crop-container') as HTMLDivElement;
    const originalImg = root.querySelector('.crop-original-image') as HTMLImageElement;

    setRect(container, { left: 0, top: 0, width: 600, height: 400 });
    setRect(originalImg, { left: 0, top: 0, width: 600, height: 400 });

    // draw
    originalImg.dispatchEvent(new MouseEvent('mousedown', { clientX: 100, clientY: 100, bubbles: true }));
    container.dispatchEvent(new MouseEvent('mousemove', { clientX: 240, clientY: 200, bubbles: true }));
    container.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));

    // preset 16:9
    const buttons = root.querySelectorAll('.aspect-ratio-button');
    (buttons[2] as HTMLButtonElement).click();
    const selection = root.querySelector('.selection-area') as HTMLDivElement;
    const w1 = parseInt(selection.style.width || '0', 10);
    const h1 = parseInt(selection.style.height || '0', 10);
    expect(Math.abs(w1 / Math.max(h1,1) - 16/9) < 0.2).toBe(true);

    // custom 4:3 via inputs
    const inputs = root.querySelectorAll('.custom-ratio-input');
    (inputs[0] as HTMLInputElement).value = '4';
    (inputs[1] as HTMLInputElement).value = '3';
    (inputs[0] as HTMLInputElement).dispatchEvent(new Event('input', { bubbles: true }));
    (inputs[1] as HTMLInputElement).dispatchEvent(new Event('input', { bubbles: true }));

    const w2 = parseInt(selection.style.width || '0', 10);
    const h2 = parseInt(selection.style.height || '0', 10);
    expect(Math.abs(w2 / Math.max(h2,1) - 4/3) < 0.2).toBe(true);
  }, 20000);

  it('Free, like the other presets, clears the custom ratio\'s W and H boxes, and leaves the selection free', async () => {
    const { crop } = openCropWithImage();
    crop.onOpen();
    await new Promise((resolve) => setTimeout(resolve, 0));

    const root = (crop as any).contentEl as HTMLElement;
    const presets = [...root.querySelectorAll('.aspect-ratio-button')] as HTMLButtonElement[];
    const [width, height] = [...root.querySelectorAll('.custom-ratio-input')] as HTMLInputElement[];
    const typeRatio = (w: string, h: string) => {
      width.value = w;
      height.value = h;
      width.dispatchEvent(new Event('input', { bubbles: true }));
      height.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const shown = () => ({
      boxes: [width.value, height.value],
      active: presets.filter((button) => button.classList.contains('active')).map((button) => button.textContent),
      ratio: (crop as any).currentAspectRatio,
    });

    typeRatio('3', '2');
    expect(shown()).toEqual({ boxes: ['3', '2'], active: [], ratio: 1.5 });

    presets.find((button) => button.textContent === 'Free')!.click();
    expect(shown()).toEqual({ boxes: ['', ''], active: ['Free'], ratio: null });

    typeRatio('5', '4');
    presets.find((button) => button.textContent === '1:1')!.click();
    expect(shown()).toEqual({ boxes: ['', ''], active: ['1:1'], ratio: 1 });
  });

  it('21.6 Rotate: a selection on an image turned a quarter saves what it covers as shown', async () => {
    // Arrange
    const { crop, app } = openCropWithImage();
    crop.onOpen();
    await new Promise((resolve) => setTimeout(resolve, 0));

    const root = (crop as any).contentEl as HTMLElement;
    const container = root.querySelector('.crop-container') as HTMLDivElement;
    const originalImg = root.querySelector('.crop-original-image') as HTMLImageElement;

    // A 1000 x 500 image laid out at 1:1 in the middle of a 1000 x 1000 crop area, then turned
    // clockwise: it shows 500 x 1000, its left end at the top. happy-dom does no layout or transforms.
    Object.defineProperty(originalImg, 'naturalWidth', { value: 1000, configurable: true });
    Object.defineProperty(originalImg, 'naturalHeight', { value: 500, configurable: true });
    Object.defineProperty(originalImg, 'offsetLeft', { value: 0, configurable: true });
    Object.defineProperty(originalImg, 'offsetTop', { value: 250, configurable: true });
    Object.defineProperty(originalImg, 'offsetWidth', { value: 1000, configurable: true });
    Object.defineProperty(originalImg, 'offsetHeight', { value: 500, configurable: true });
    setRect(container, { left: 0, top: 0, width: 1000, height: 1000 });
    setRect(originalImg, { left: 250, top: 0, width: 500, height: 1000 });
    (root.querySelector('button[title="90° clockwise"]') as HTMLButtonElement).click();
    expect(originalImg.classList.contains('is-quarter-turned')).toBe(true);

    // A selection across the top tenth of the image as shown: 500 x 100
    originalImg.dispatchEvent(new MouseEvent('mousedown', { clientX: 250, clientY: 0, bubbles: true }));
    container.dispatchEvent(new MouseEvent('mousemove', { clientX: 750, clientY: 100, bubbles: true }));
    container.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));

    const selection = root.querySelector('.selection-area') as HTMLDivElement;
    expect(selection.style.width).toBe('500px');
    expect(selection.style.height).toBe('100px');
    setRect(selection, { left: 250, top: 0, width: 500, height: 100 });
    Object.defineProperty(selection, 'offsetWidth', { value: 500, configurable: true });

    // Track canvases created during save (original, rotated, final)
    const createdCanvases: HTMLCanvasElement[] = [];
    const realCreateElement = document.createElement.bind(document);
    const createSpy = vi.spyOn(document, 'createElement').mockImplementation((tagName: any) => {
      const el = realCreateElement(tagName);
      if (String(tagName).toLowerCase() === 'canvas') {
        createdCanvases.push(el as HTMLCanvasElement);
      }
      return el;
    });

    const ctxByCanvas = new WeakMap<HTMLCanvasElement, any>();
    // Each canvas's size when it was drawn from or encoded: Save lets go of its pixels after
    const sizes = new Map<HTMLCanvasElement, number[]>();

    // Stub toBlob + getContext for deterministic save
    const realToBlob = (HTMLCanvasElement.prototype as any).toBlob;
    const realGetContext = (HTMLCanvasElement.prototype as any).getContext;

    (HTMLCanvasElement.prototype as any).toBlob = function (this: HTMLCanvasElement, cb: any, type?: string) {
      sizes.set(this, [this.width, this.height]);
      const mime = typeof type === 'string' ? type : 'image/png';
      cb(new Blob([new Uint8Array([1, 2, 3, 4])], { type: mime }));
    };

    (HTMLCanvasElement.prototype as any).getContext = function (_type: string) {
      const ctx = {
        drawImage: vi.fn((source: unknown) => {
          if (source instanceof HTMLCanvasElement) sizes.set(source, [source.width, source.height]);
        }),
        translate: vi.fn(),
        rotate: vi.fn(),
        scale: vi.fn(),
        clearRect: vi.fn(),
        fillRect: vi.fn(),
      };
      ctxByCanvas.set(this as HTMLCanvasElement, ctx);
      return ctx as any;
    };

    try {
      // Act
      await (crop as any).saveImage();

      // Assert
      expect((app.vault as any).modifyBinary).toHaveBeenCalled();
      expect(createdCanvases.length).toBeGreaterThanOrEqual(3);

      // The turned canvas is 500 x 1000, and the saved part is its top 500 x 100, as shown
      const [, turnedCanvas, finalCanvas] = createdCanvases;
      expect(sizes.get(turnedCanvas)).toEqual([500, 1000]);
      expect(sizes.get(finalCanvas)).toEqual([500, 100]);
      // Each canvas has let go of its pixels
      expect(createdCanvases.map((canvas) => [canvas.width, canvas.height])).toEqual(createdCanvases.map(() => [0, 0]));

      const finalCtx = ctxByCanvas.get(finalCanvas);
      const [source, x, y] = finalCtx.drawImage.mock.calls[0];
      expect(source).toBe(turnedCanvas);
      expect(x).toBeCloseTo(0);
      expect(y).toBeCloseTo(0);
      expect(finalCtx.fillRect).not.toHaveBeenCalled();
    } finally {
      // Restore stubs
      (HTMLCanvasElement.prototype as any).toBlob = realToBlob;
      (HTMLCanvasElement.prototype as any).getContext = realGetContext;
      createSpy.mockRestore();
    }
  }, 20000);

  it('21.7 Zoom: Given wheel zoom, When zooming, Then UI updates and image transform includes scale, and Save writes nothing, a zoom changing only the view', async () => {
    // Arrange
    const { crop, app } = openCropWithImage();
    crop.onOpen();
    await new Promise((resolve) => setTimeout(resolve, 0));

    const root = (crop as any).contentEl as HTMLElement;
    const container = root.querySelector('.crop-container') as HTMLDivElement;
    const originalImg = root.querySelector('.crop-original-image') as HTMLImageElement;

    Object.defineProperty(originalImg, 'naturalWidth', { value: 1000, configurable: true });
    Object.defineProperty(originalImg, 'naturalHeight', { value: 500, configurable: true });

    setRect(container, { left: 0, top: 0, width: 1000, height: 500 });
    setRect(originalImg, { left: 0, top: 0, width: 1000, height: 500 });

    // Act — zoom in one step via wheel
    container.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true }));

    // Assert — UI and transform updated
    const zoomValue = root.querySelector('.zoom-value') as HTMLElement;
    expect(zoomValue?.textContent).toBe('110%');
    expect(originalImg.style.transform).toContain('scale(1.1)');

    // And Save still works (no crop selection)
    const realToBlob = (HTMLCanvasElement.prototype as any).toBlob;
    const realGetContext = (HTMLCanvasElement.prototype as any).getContext;

    (HTMLCanvasElement.prototype as any).toBlob = function (cb: any, type?: string) {
      const mime = typeof type === 'string' ? type : 'image/png';
      cb(new Blob([new Uint8Array([9, 8, 7, 6])], { type: mime }));
    };

    (HTMLCanvasElement.prototype as any).getContext = function (_type: string) {
      return {
        drawImage: () => {},
        translate: () => {},
        rotate: () => {},
        scale: () => {},
        clearRect: () => {}
      } as any;
    };

    try {
      await (crop as any).saveImage();
      expect((app.vault as any).modifyBinary).not.toHaveBeenCalled();
    } finally {
      (HTMLCanvasElement.prototype as any).toBlob = realToBlob;
      (HTMLCanvasElement.prototype as any).getContext = realGetContext;
    }
  }, 20000);

  it('21.8 Apply crop: modifyBinary is called when selection present', async () => {
    const { crop, app } = openCropWithImage();
    // Do not await; simulate image load manually
    crop.onOpen();
    await new Promise((resolve) => setTimeout(resolve, 0));

    const root = (crop as any).contentEl as HTMLElement;
    const container = root.querySelector('.crop-container') as HTMLDivElement;
    const originalImg = root.querySelector('.crop-original-image') as HTMLImageElement;

    setRect(container, { left: 0, top: 0, width: 600, height: 400 });
    setRect(originalImg, { left: 0, top: 0, width: 600, height: 400 });
    // 600 x 400 pixels, laid out at 1:1
    for (const [property, value] of [['naturalWidth', 600], ['naturalHeight', 400], ['offsetWidth', 600], ['offsetHeight', 400]] as const) {
      Object.defineProperty(originalImg, property, { value, configurable: true });
    }

    // Simulate underlying image load to let onOpen() register listeners
    originalImg.dispatchEvent(new Event('load'));
    await new Promise((resolve) => setTimeout(resolve, 0));

    // draw
    originalImg.dispatchEvent(new MouseEvent('mousedown', { clientX: 100, clientY: 100, bubbles: true }));
    container.dispatchEvent(new MouseEvent('mousemove', { clientX: 200, clientY: 200, bubbles: true }));
    container.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    // happy-dom does no layout: the drawn selection's box on screen
    const selection = root.querySelector('.selection-area') as HTMLDivElement;
    setRect(selection, { left: 100, top: 100, width: 100, height: 100 });
    Object.defineProperty(selection, 'offsetWidth', { value: 100, configurable: true });

    const spy = (app.vault as any).modifyBinary as any;

    // Stub toBlob to complete synchronously for deterministic tests
    const realToBlob = (HTMLCanvasElement.prototype as any).toBlob;
    (HTMLCanvasElement.prototype as any).toBlob = function(cb: any, type?: string) {
      const mime = typeof type === 'string' ? type : 'image/png';
      const blob = new Blob([new Uint8Array([1,2,3,4])], { type: mime });
      cb(blob);
    };

    // Stub getContext to provide a minimal 2D context
    const realGetContext = (HTMLCanvasElement.prototype as any).getContext;
    (HTMLCanvasElement.prototype as any).getContext = function(_type: string) {
      return {
        drawImage: () => {},
        translate: () => {},
        rotate: () => {},
        scale: () => {},
        clearRect: () => {}
      } as any;
    };

    // Directly invoke save to avoid UI wiring races
    await (crop as any).saveImage();

    // Restore stubs
    (HTMLCanvasElement.prototype as any).toBlob = realToBlob;
    (HTMLCanvasElement.prototype as any).getContext = realGetContext;

    expect(spy).toHaveBeenCalled();
  }, 20000);

  it('21.9 Nothing changed: Given the selection untouched and the image not turned or flipped, When Save is clicked, Then nothing is written and the dialog closes', async () => {
    const { crop, app } = openCropWithImage();
    crop.onOpen();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const root = (crop as any).contentEl as HTMLElement;
    const spy = (app.vault as any).modifyBinary as any;

    // Simulate load
    const container = root.querySelector('.crop-container') as HTMLDivElement;
    const originalImg = root.querySelector('.crop-original-image') as HTMLImageElement;
    setRect(container, { left: 0, top: 0, width: 600, height: 400 });
    setRect(originalImg, { left: 0, top: 0, width: 600, height: 400 });
    originalImg.dispatchEvent(new Event('load'));
    await new Promise((resolve) => setTimeout(resolve, 0));

    // Stub toBlob to complete synchronously for deterministic tests
    const realToBlob = (HTMLCanvasElement.prototype as any).toBlob;
    (HTMLCanvasElement.prototype as any).toBlob = function(cb: any, type?: string) {
      const mime = typeof type === 'string' ? type : 'image/png';
      const blob = new Blob([new Uint8Array([9,8,7,6])], { type: mime });
      cb(blob);
    };

    // Stub getContext to provide a minimal 2D context
    const realGetContext = (HTMLCanvasElement.prototype as any).getContext;
    (HTMLCanvasElement.prototype as any).getContext = function(_type: string) {
      return {
        drawImage: () => {},
        translate: () => {},
        rotate: () => {},
        scale: () => {},
        clearRect: () => {}
      } as any;
    };

    const closeSpy = vi.spyOn(crop, 'close');
    const noticesBefore = Notice.instances.length;

    // Directly invoke save to avoid UI wiring races
    await (crop as any).saveImage();

    // Restore stubs
    (HTMLCanvasElement.prototype as any).toBlob = realToBlob;
    (HTMLCanvasElement.prototype as any).getContext = realGetContext;

    expect(spy).not.toHaveBeenCalled();
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(Notice.instances.slice(noticesBefore).map((notice) => notice.message)).toEqual(['Nothing to save: the image is unchanged']);
  });

  it('21.10 Cancel: Given modal open, When Cancel is clicked, Then it closes without writing', async () => {
    // Arrange
    const { crop, app } = openCropWithImage();
    const openPromise = crop.onOpen();
    await new Promise((resolve) => setTimeout(resolve, 0));

    const root = (crop as any).contentEl as HTMLElement;
    const originalImg = root.querySelector('.crop-original-image') as HTMLImageElement;

    // Ensure loadImage() can resolve so onOpen registers button listeners
    Object.defineProperty(originalImg, 'naturalWidth', { value: 10, configurable: true });
    Object.defineProperty(originalImg, 'naturalHeight', { value: 10, configurable: true });
    Object.defineProperty(originalImg, 'clientWidth', { value: 10, configurable: true });
    Object.defineProperty(originalImg, 'clientHeight', { value: 10, configurable: true });

    // Resolve the internal promise
    (originalImg as any).onload?.();
    await openPromise;

    const cancelBtn = root.querySelector('.crop-modal-buttons button:nth-child(2)') as HTMLButtonElement;
    const writeSpy = vi.spyOn(app.vault as any, 'modifyBinary');
    const closeSpy = vi.spyOn(crop as any, 'close');

    // Act
    cancelBtn.click();

    // Assert
    expect(closeSpy).toHaveBeenCalled();
    expect(writeSpy).not.toHaveBeenCalled();
  });

  it('21.10 Reset/escape: Given selection exists, When Escape is pressed, Then the whole image is selected again and modal remains open', async () => {
    const { crop, app } = openCropWithImage();
    const close = vi.spyOn(crop, 'close');
    // Do not await onOpen; allow image load microtask to resolve
    crop.onOpen();
    await new Promise((resolve) => setTimeout(resolve, 0));

    const root = (crop as any).contentEl as HTMLElement;
    const cropContainer = root.querySelector('.crop-container') as HTMLDivElement;
    const originalImg = root.querySelector('.crop-original-image') as HTMLImageElement;

    setRect(cropContainer, { left: 0, top: 0, width: 600, height: 400 });
    setRect(originalImg, { left: 0, top: 0, width: 600, height: 400 });
    Object.defineProperty(originalImg, 'naturalWidth', { value: 600, configurable: true });

    // draw a selection
    originalImg.dispatchEvent(new MouseEvent('mousedown', { clientX: 100, clientY: 100, bubbles: true }));
    cropContainer.dispatchEvent(new MouseEvent('mousemove', { clientX: 220, clientY: 160, bubbles: true }));
    cropContainer.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));

    const selection = root.querySelector('.selection-area') as HTMLDivElement;
    expect(selection.style.display).not.toBe('none'); // shown (Crop checks display !== 'none')
    expect(selection.style.width).toBe('120px');

    pressEscape(app);

    // the whole image selected again, and the dialog still open
    expect(selection.style.display).not.toBe('none');
    expect([selection.style.left, selection.style.top, selection.style.width, selection.style.height]).toEqual(['0px', '0px', '600px', '400px']);
    expect(selection.classList.contains('is-whole-image')).toBe(true);
    expect(close).not.toHaveBeenCalled();

    // With nothing left to undo, Escape closes the dialog, as Cancel
    pressEscape(app);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('Escape before the image has loaded closes the dialog', async () => {
    const { crop, app } = openCropWithImage();
    const close = vi.spyOn(crop, 'close');
    crop.onOpen();
    pressEscape(app);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('Closing the dialog takes its Escape scope off the keymap', async () => {
    const { crop, app } = openCropWithImage();
    crop.onOpen();
    expect((app as any).keymap.stack).toHaveLength(1);
    crop.onClose();
    expect((app as any).keymap.stack).toHaveLength(0);
  });

  it('21.11 MMB panning: Given image loaded, When middle mouse button pressed and dragged, Then image pans via translate transform', async () => {
    // Arrange
    const { crop } = openCropWithImage();
    crop.onOpen();
    await new Promise((resolve) => setTimeout(resolve, 0));

    const root = (crop as any).contentEl as HTMLElement;
    const cropContainer = root.querySelector('.crop-container') as HTMLDivElement;
    const originalImg = root.querySelector('.crop-original-image') as HTMLImageElement;

    setRect(cropContainer, { left: 0, top: 0, width: 600, height: 400 });
    setRect(originalImg, { left: 0, top: 0, width: 600, height: 400 });

    // Act - press MMB (button=1) and drag
    originalImg.dispatchEvent(new MouseEvent('mousedown', { button: 1, clientX: 200, clientY: 200, bubbles: true }));
    cropContainer.dispatchEvent(new MouseEvent('mousemove', { clientX: 250, clientY: 220, bubbles: true }));
    cropContainer.dispatchEvent(new MouseEvent('mouseup', { button: 1, bubbles: true }));

    // Assert - image transform includes translate
    expect(originalImg.style.transform).toContain('translate(50px, 20px)');
    expect((crop as any).currentPanX).toBe(50);
    expect((crop as any).currentPanY).toBe(20);
  });

  it('21.12 LMB draws selection (not pan): Given image loaded, When left mouse button pressed and dragged, Then selection area drawn without panning', async () => {
    // Arrange
    const { crop } = openCropWithImage();
    crop.onOpen();
    await new Promise((resolve) => setTimeout(resolve, 0));

    const root = (crop as any).contentEl as HTMLElement;
    const cropContainer = root.querySelector('.crop-container') as HTMLDivElement;
    const originalImg = root.querySelector('.crop-original-image') as HTMLImageElement;
    const selection = root.querySelector('.selection-area') as HTMLDivElement;

    setRect(cropContainer, { left: 0, top: 0, width: 600, height: 400 });
    setRect(originalImg, { left: 0, top: 0, width: 600, height: 400 });

    // Act - press LMB (button=0) and drag
    originalImg.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: 100, clientY: 100, bubbles: true }));
    cropContainer.dispatchEvent(new MouseEvent('mousemove', { clientX: 200, clientY: 150, bubbles: true }));
    cropContainer.dispatchEvent(new MouseEvent('mouseup', { button: 0, bubbles: true }));

    // Assert - selection drawn, no panning
    expect(selection.style.display).not.toBe('none'); // shown (Crop checks display !== 'none')
    expect(parseInt(selection.style.width || '0', 10)).toBe(100);
    expect(parseInt(selection.style.height || '0', 10)).toBe(50);
    expect((crop as any).currentPanX).toBe(0);
    expect((crop as any).currentPanY).toBe(0);
    expect(originalImg.style.transform).not.toContain('translate');
  });

  it('21.13 Pan reset on ESC/Reset: Given pan applied and selection exists, When Escape pressed, Then pan resets to 0,0', async () => {
    // Arrange
    const { crop, app } = openCropWithImage();
    const close = vi.spyOn(crop, 'close');
    crop.onOpen();
    await new Promise((resolve) => setTimeout(resolve, 0));

    const root = (crop as any).contentEl as HTMLElement;
    const cropContainer = root.querySelector('.crop-container') as HTMLDivElement;
    const originalImg = root.querySelector('.crop-original-image') as HTMLImageElement;

    setRect(cropContainer, { left: 0, top: 0, width: 600, height: 400 });
    setRect(originalImg, { left: 0, top: 0, width: 600, height: 400 });
    Object.defineProperty(originalImg, 'naturalWidth', { value: 600, configurable: true });

    // Pan via MMB
    originalImg.dispatchEvent(new MouseEvent('mousedown', { button: 1, clientX: 200, clientY: 200, bubbles: true }));
    cropContainer.dispatchEvent(new MouseEvent('mousemove', { clientX: 300, clientY: 250, bubbles: true }));
    cropContainer.dispatchEvent(new MouseEvent('mouseup', { button: 1, bubbles: true }));

    expect((crop as any).currentPanX).toBe(100);
    expect((crop as any).currentPanY).toBe(50);

    // Draw selection then reset via Escape
    originalImg.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: 100, clientY: 100, bubbles: true }));
    cropContainer.dispatchEvent(new MouseEvent('mousemove', { clientX: 150, clientY: 150, bubbles: true }));
    cropContainer.dispatchEvent(new MouseEvent('mouseup', { button: 0, bubbles: true }));

    // Act - press Escape
    pressEscape(app);

    // Assert - pan reset, and the dialog still open
    expect((crop as any).currentPanX).toBe(0);
    expect((crop as any).currentPanY).toBe(0);
    expect(originalImg.style.transform).not.toContain('translate');
    expect(close).not.toHaveBeenCalled();
  });

  it('21.14 Panning stops on mouseleave: Given panning in progress, When mouse leaves container, Then panning stops', async () => {
    // Arrange
    const { crop } = openCropWithImage();
    crop.onOpen();
    await new Promise((resolve) => setTimeout(resolve, 0));

    const root = (crop as any).contentEl as HTMLElement;
    const cropContainer = root.querySelector('.crop-container') as HTMLDivElement;
    const originalImg = root.querySelector('.crop-original-image') as HTMLImageElement;

    setRect(cropContainer, { left: 0, top: 0, width: 600, height: 400 });
    setRect(originalImg, { left: 0, top: 0, width: 600, height: 400 });

    // Start panning
    originalImg.dispatchEvent(new MouseEvent('mousedown', { button: 1, clientX: 200, clientY: 200, bubbles: true }));
    cropContainer.dispatchEvent(new MouseEvent('mousemove', { clientX: 250, clientY: 220, bubbles: true }));

    expect((crop as any).isPanning).toBe(true);

    // Act - mouse leaves container
    cropContainer.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }));

    // Assert - panning stopped
    expect((crop as any).isPanning).toBe(false);

    // Further mouse moves should not pan
    const panXBefore = (crop as any).currentPanX;
    cropContainer.dispatchEvent(new MouseEvent('mousemove', { clientX: 300, clientY: 300, bubbles: true }));
    expect((crop as any).currentPanX).toBe(panXBefore);
  });
});

describe('Crop in a dialog of one size for every image', () => {
  beforeEach(() => { document.body.innerHTML = ''; });

  // A tall image in a wide crop area: 200 x 500 pixels shown in the middle of 1000 x 500,
  // with empty crop area on either side of it.
  async function openTallImage(open: { name?: string } = {}) {
    const { crop, app } = openCropWithImage(32, open);
    crop.onOpen();
    await new Promise((resolve) => setTimeout(resolve, 0));

    const root = (crop as any).contentEl as HTMLElement;
    const container = root.querySelector('.crop-container') as HTMLDivElement;
    const originalImg = root.querySelector('.crop-original-image') as HTMLImageElement;
    const selection = root.querySelector('.selection-area') as HTMLDivElement;
    setRect(container, { left: 0, top: 0, width: 1000, height: 500 });
    setRect(originalImg, { left: 400, top: 0, width: 200, height: 500 });
    // Its layout box, for Save's mapping: 200 x 500 pixels shown at 1:1
    Object.defineProperty(originalImg, 'naturalWidth', { value: 200, configurable: true });
    Object.defineProperty(originalImg, 'naturalHeight', { value: 500, configurable: true });
    Object.defineProperty(originalImg, 'offsetLeft', { value: 400, configurable: true });
    Object.defineProperty(originalImg, 'offsetTop', { value: 0, configurable: true });
    Object.defineProperty(originalImg, 'offsetWidth', { value: 200, configurable: true });
    Object.defineProperty(originalImg, 'offsetHeight', { value: 500, configurable: true });
    return { crop, app, root, container, originalImg, selection };
  }

  // Saves with a canvas that records what is drawn on the saved image
  async function saveRecording(crop: Crop, selection: HTMLDivElement, rect: Partial<DOMRect>) {
    setRect(selection, rect);
    Object.defineProperty(selection, 'offsetWidth', { value: rect.width, configurable: true });
    const canvases: HTMLCanvasElement[] = [];
    const contexts = new WeakMap<HTMLCanvasElement, any>();
    const realCreateElement = document.createElement.bind(document);
    const createSpy = vi.spyOn(document, 'createElement').mockImplementation((tagName: any) => {
      const el = realCreateElement(tagName);
      if (String(tagName).toLowerCase() === 'canvas') canvases.push(el as HTMLCanvasElement);
      return el;
    });
    const realToBlob = (HTMLCanvasElement.prototype as any).toBlob;
    const realGetContext = (HTMLCanvasElement.prototype as any).getContext;
    // The canvas encoded, and its size then: Save lets go of its pixels after
    let encoded: { canvas: HTMLCanvasElement; width: number; height: number } | null = null;
    (HTMLCanvasElement.prototype as any).toBlob = function (this: HTMLCanvasElement, cb: any, type?: string) {
      encoded = { canvas: this, width: this.width, height: this.height };
      cb(new Blob([new Uint8Array([1, 2, 3, 4])], { type: type ?? 'image/png' }));
    };
    (HTMLCanvasElement.prototype as any).getContext = function () {
      const ctx = { drawImage: vi.fn(), translate: vi.fn(), rotate: vi.fn(), scale: vi.fn(), clearRect: vi.fn(), fillRect: vi.fn(), fillStyle: '' };
      contexts.set(this as HTMLCanvasElement, ctx);
      return ctx;
    };
    try {
      await (crop as any).saveImage();
    } finally {
      (HTMLCanvasElement.prototype as any).toBlob = realToBlob;
      (HTMLCanvasElement.prototype as any).getContext = realGetContext;
      createSpy.mockRestore();
    }
    const saved = encoded as { canvas: HTMLCanvasElement; width: number; height: number } | null;
    expect(saved?.canvas).toBe(canvases[2]);
    const ctx = contexts.get(saved!.canvas);
    const [, x, y] = ctx.drawImage.mock.calls[0];
    return { width: saved!.width, height: saved!.height, x: x + 0, y: y + 0, fills: ctx.fillRect.mock.calls.length, fillStyle: ctx.fillStyle };
  }

  // happy-dom does no layout: the resize handles read the selection's box from these.
  function giveOffsets(selection: HTMLDivElement) {
    const px = (name: string) => () => parseFloat((selection.style as any)[name] || '0');
    Object.defineProperty(selection, 'offsetLeft', { get: px('left'), configurable: true });
    Object.defineProperty(selection, 'offsetTop', { get: px('top'), configurable: true });
    Object.defineProperty(selection, 'offsetWidth', { get: px('width'), configurable: true });
    Object.defineProperty(selection, 'offsetHeight', { get: px('height'), configurable: true });
  }

  // keys: held during the drag, such as { ctrlKey: true }
  function drawSelection(container: HTMLDivElement, start: HTMLElement, from: [number, number], to: [number, number], keys: MouseEventInit = {}) {
    start.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: from[0], clientY: from[1], bubbles: true, ...keys }));
    container.dispatchEvent(new MouseEvent('mousemove', { clientX: to[0], clientY: to[1], bubbles: true, ...keys }));
    container.dispatchEvent(new MouseEvent('mouseup', { button: 0, bubbles: true }));
  }

  const boxOf = (selection: HTMLDivElement) => ({
    left: parseFloat(selection.style.left),
    top: parseFloat(selection.style.top),
    width: parseFloat(selection.style.width),
    height: parseFloat(selection.style.height),
  });

  // The selection's box, to a fraction of a pixel, for boxes turned with the image
  function expectBox(selection: HTMLDivElement, box: { left: number; top: number; width: number; height: number }) {
    const got = boxOf(selection);
    for (const side of ['left', 'top', 'width', 'height'] as const) {
      expect(got[side], `${side} of ${JSON.stringify(got)}`).toBeCloseTo(box[side], 6);
    }
  }

  // The tall image's box in the crop area
  const WHOLE_TALL = { left: 400, top: 0, width: 200, height: 500 };

  // happy-dom loads no image: run what its load does, and let onOpen go on to add the buttons' listeners
  async function loaded(originalImg: HTMLImageElement) {
    (originalImg as any).onload();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  describe('When the window resizes', () => {
    let observer: ReturnType<typeof fakeResizeObserver>;
    beforeEach(() => { observer = fakeResizeObserver(); });
    afterEach(() => { observer.restore(); });

    // The window narrower: the crop area 600 x 300, the tall image laid out 120 x 300 in its middle,
    // six tenths of its size
    function narrower(container: HTMLDivElement, originalImg: HTMLImageElement) {
      setRect(container, { left: 0, top: 0, width: 600, height: 300 });
      setRect(originalImg, { left: 240, top: 0, width: 120, height: 300 });
      Object.defineProperty(originalImg, 'offsetLeft', { value: 240, configurable: true });
      Object.defineProperty(originalImg, 'offsetWidth', { value: 120, configurable: true });
      Object.defineProperty(originalImg, 'offsetHeight', { value: 300, configurable: true });
      observer.resized();
    }

    it('a selection drawn on the image follows it, and Save keeps the part it covered', async () => {
      const { crop, container, originalImg, selection } = await openTallImage();
      await loaded(originalImg);
      drawSelection(container, originalImg, [450, 100], [550, 250]);
      expect(boxOf(selection)).toEqual({ left: 450, top: 100, width: 100, height: 150 });

      // Called back with nothing changed, as when it starts observing: the selection stays
      observer.resized();
      expect(boxOf(selection)).toEqual({ left: 450, top: 100, width: 100, height: 150 });

      narrower(container, originalImg);
      // It used to stay where it was on screen, over the crop area past the image
      expect(boxOf(selection)).toEqual({ left: 270, top: 60, width: 60, height: 90 });

      // The image's pixels from 50, 100, 100 x 150: what it covered before the window resized
      const saved = await saveRecording(crop, selection, { left: 270, top: 60, width: 60, height: 90 });
      expect(saved).toMatchObject({ width: 100, height: 150, x: -50, y: -100 });
    });

    it('the pan scales with the image, and the selection around the whole image is drawn around it again', async () => {
      const { root, container, originalImg, selection } = await openTallImage();
      await loaded(originalImg);
      originalImg.dispatchEvent(new MouseEvent('mousedown', { button: 1, clientX: 500, clientY: 250, bubbles: true }));
      container.dispatchEvent(new MouseEvent('mousemove', { clientX: 540, clientY: 270, bubbles: true }));
      container.dispatchEvent(new MouseEvent('mouseup', { button: 1, bubbles: true }));
      expect(originalImg.style.transform).toContain('translate(40px, 20px)');

      narrower(container, originalImg);
      expect(originalImg.style.transform).toContain('translate(24px, 12px)');
      expect(boxOf(selection)).toEqual({ left: 240, top: 0, width: 120, height: 300 });
      expect(selection.classList.contains('is-whole-image')).toBe(true);
      expect(root.querySelector('.crop-original-image.is-measured')).toBeNull();
    });

    it('after a quarter turn lays the image out anew, a selection follows it from there', async () => {
      const { root, container, originalImg, selection } = await openTallImage();
      // 400 x 1000 pixels: 200 x 500 in the 1000 x 500 crop area, and turned a quarter, styles.css
      // lets it be 500 wide and 1000 high before the turn, so its box is 400 x 1000, shown 1000 x 400
      Object.defineProperty(originalImg, 'naturalWidth', { value: 400, configurable: true });
      Object.defineProperty(originalImg, 'naturalHeight', { value: 1000, configurable: true });
      await loaded(originalImg);
      setRect(originalImg, { left: 300, top: -250, width: 400, height: 1000 });
      (root.querySelector('button[title="90° clockwise"]') as HTMLButtonElement).click();
      drawSelection(container, originalImg, [100, 100], [300, 200], { ctrlKey: true });
      expect(boxOf(selection)).toEqual({ left: 100, top: 100, width: 200, height: 100 });

      // In a 600 x 300 crop area, the turned image's box is 240 x 600, six tenths of its size. From
      // the box before the turn, 200 x 500, the selection would grow by a fifth, over another part
      setRect(container, { left: 0, top: 0, width: 600, height: 300 });
      setRect(originalImg, { left: 180, top: -150, width: 240, height: 600 });
      observer.resized();
      expect(boxOf(selection)).toEqual({ left: 60, top: 60, width: 120, height: 60 });
    });
  });

  it('A quarter turn marks the image, so styles.css fits it to the crop area turned', async () => {
    const { root, originalImg } = await openTallImage();
    const turnRight = root.querySelector('button[title="90° clockwise"]') as HTMLButtonElement;
    const turnLeft = root.querySelector('button[title="90° counter clockwise"]') as HTMLButtonElement;

    turnRight.click();
    expect(originalImg.classList.contains('is-quarter-turned')).toBe(true);
    turnRight.click();
    expect(originalImg.classList.contains('is-quarter-turned')).toBe(false);
    turnLeft.click();
    turnLeft.click();
    turnLeft.click();
    // 270 degrees: a quarter turn back
    expect(originalImg.classList.contains('is-quarter-turned')).toBe(true);

    const slider = root.querySelector('.rotation-slider') as HTMLInputElement;
    slider.value = '45';
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    expect(originalImg.classList.contains('is-quarter-turned')).toBe(false);
    slider.value = '270';
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    expect(originalImg.classList.contains('is-quarter-turned')).toBe(true);
  });

  it('The rotation slider and its value show a turn by the buttons, and the slider goes on from there', async () => {
    const { root, originalImg } = await openTallImage();
    const turnRight = root.querySelector('button[title="90° clockwise"]') as HTMLButtonElement;
    const turnLeft = root.querySelector('button[title="90° counter clockwise"]') as HTMLButtonElement;
    const slider = root.querySelector('.rotation-slider') as HTMLInputElement;
    const value = root.querySelector('.rotation-value') as HTMLElement;
    const shown = () => ({ slider: slider.value, value: value.textContent, image: originalImg.style.transform });

    turnRight.click();
    expect(shown()).toEqual({ slider: '90', value: '90°', image: 'rotate(90deg)' });
    // A quarter turn back from 0 is 270, which the slider, from 0 to 360, can show
    turnLeft.click();
    turnLeft.click();
    expect(shown()).toEqual({ slider: '270', value: '270°', image: 'rotate(270deg)' });

    // The slider goes on from the turn shown, and the buttons from the slider's
    slider.value = '280';
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    expect(shown()).toEqual({ slider: '280', value: '280°', image: 'rotate(280deg)' });
    turnRight.click();
    expect(shown()).toEqual({ slider: '10', value: '10°', image: 'rotate(10deg)' });
  });

  it('The zoom slider and its value show a zoom by the wheel, and the slider goes on from there', async () => {
    const { root, container, originalImg } = await openTallImage();
    const slider = root.querySelector('.zoom-slider') as HTMLInputElement;
    const value = root.querySelector('.zoom-value') as HTMLElement;
    const wheel = (deltaY: number) => container.dispatchEvent(new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true }));

    wheel(-100);
    wheel(-100);
    expect([slider.value, value.textContent]).toEqual(['120', '120%']);
    expect(originalImg.style.transform).toContain('scale(1.2');

    slider.value = '50';
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    expect([slider.value, value.textContent]).toEqual(['50', '50%']);
    wheel(-100);
    expect([slider.value, value.textContent]).toEqual(['60', '60%']);
    expect(originalImg.style.transform).toContain('scale(0.6');
  });

  it('A selection drawn just past the image snaps to its sides; further, it goes past them, in the crop area', async () => {
    const { container, originalImg, selection } = await openTallImage();

    // 5 pixels past the right side and 5 short of the bottom: on them
    drawSelection(container, originalImg, [450, 100], [605, 495]);
    expect(boxOf(selection)).toEqual({ left: 450, top: 100, width: 150, height: 400 });

    // Into the crop area right of the image, and below the crop area: past the image, stopped by the area
    drawSelection(container, originalImg, [450, 100], [900, 700]);
    expect(boxOf(selection)).toEqual({ left: 450, top: 100, width: 450, height: 400 });

    // 5 pixels left of the image's left side: on it
    drawSelection(container, originalImg, [500, 300], [395, 200]);
    expect(boxOf(selection)).toEqual({ left: 400, top: 200, width: 100, height: 100 });

    // With Ctrl held nothing snaps, and with Cmd held neither
    drawSelection(container, originalImg, [450, 100], [605, 495], { ctrlKey: true });
    expect(boxOf(selection)).toEqual({ left: 450, top: 100, width: 155, height: 395 });
    drawSelection(container, originalImg, [450, 100], [605, 495], { metaKey: true });
    expect(boxOf(selection)).toEqual({ left: 450, top: 100, width: 155, height: 395 });
  });

  it('A selection moved near a side of the image snaps to it; further, it goes past it, in the crop area', async () => {
    const { container, originalImg, selection } = await openTallImage();
    drawSelection(container, originalImg, [450, 100], [500, 200]);
    setRect(selection, { width: 50, height: 100 });
    const moveTo = (x: number, keys: MouseEventInit = {}) =>
      document.dispatchEvent(new MouseEvent('mousemove', { clientX: x, clientY: 150, buttons: 1, bubbles: true, ...keys }));

    selection.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: 470, clientY: 150, bubbles: true }));
    // Its right side 5 pixels past the image's: on it
    moveTo(575);
    expect(selection.style.left).toBe('550px');
    // Its left side 6 pixels right of the image's: on it
    moveTo(426);
    expect(selection.style.left).toBe('400px');
    // Further right: past the image
    moveTo(800);
    expect(selection.style.left).toBe('780px');
    // Past the crop area's left: stopped by it
    moveTo(0);
    expect(selection.style.left).toBe('0px');
    // With Ctrl held, nothing snaps
    moveTo(575, { ctrlKey: true });
    expect(selection.style.left).toBe('555px');
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  });

  it('A resize handle dragged near a side of the image snaps to it; further, it goes past it, and the other sides stay', async () => {
    const { container, originalImg, selection } = await openTallImage();
    drawSelection(container, originalImg, [450, 100], [550, 200]);
    giveOffsets(selection);

    const drag = (handle: string, to: [number, number], from: [number, number], keys: MouseEventInit = {}) => {
      const el = selection.querySelector(`.${handle}-resize`) as HTMLDivElement;
      el.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: from[0], clientY: from[1], bubbles: true }));
      document.dispatchEvent(new MouseEvent('mousemove', { clientX: to[0], clientY: to[1], buttons: 1, bubbles: true, ...keys }));
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    };

    // The right side 3 pixels past the image's: on it
    drag('e', [603, 150], [550, 150]);
    expect(boxOf(selection)).toEqual({ left: 450, top: 100, width: 150, height: 100 });

    // Further, into the crop area right of the image: past it
    drag('e', [900, 150], [600, 150]);
    expect(boxOf(selection)).toEqual({ left: 450, top: 100, width: 450, height: 100 });

    // The left side to the crop area left of the image: the right side stays at 900
    drag('w', [100, 150], [450, 150]);
    expect(boxOf(selection)).toEqual({ left: 100, top: 100, width: 800, height: 100 });

    // The top-left corner past the crop area's top: stopped by it, and the bottom stays at 200
    drag('nw', [300, -80], [100, 100]);
    expect(boxOf(selection)).toEqual({ left: 300, top: 0, width: 600, height: 200 });

    // The right side 4 pixels past the image's with Ctrl held: it does not snap
    drag('e', [604, 150], [900, 150], { ctrlKey: true });
    expect(boxOf(selection)).toEqual({ left: 300, top: 0, width: 304, height: 200 });
  });

  // The handles moved the side across from the one dragged once dragged past it, and with an
  // aspect ratio broke the ratio and took the selection past the crop area
  const dragHandle = (selection: HTMLDivElement, handle: string, from: [number, number], to: [number, number]) => {
    const el = selection.querySelector(`.${handle}-resize`) as HTMLDivElement;
    el.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: from[0], clientY: from[1], bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: to[0], clientY: to[1], buttons: 1, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  };

  it('A handle dragged past the side across from it stops 20 pixels short of it, and that side stays', async () => {
    const { container, originalImg, selection } = await openTallImage();
    drawSelection(container, originalImg, [450, 100], [550, 200]);
    giveOffsets(selection);

    // The left side past the right side at 550: the right side stays
    dragHandle(selection, 'w', [450, 150], [700, 150]);
    expect(boxOf(selection)).toEqual({ left: 530, top: 100, width: 20, height: 100 });

    // The top past the bottom at 200: the bottom stays
    dragHandle(selection, 'n', [540, 100], [540, 450]);
    expect(boxOf(selection)).toEqual({ left: 530, top: 180, width: 20, height: 20 });
  });

  it('With 1:1, a handle dragged out keeps the selection square and in the crop area', async () => {
    const { root, originalImg, selection } = await openTallImage();
    await loaded(originalImg);
    giveOffsets(selection);
    (root.querySelector('.aspect-ratio-button:nth-child(2)') as HTMLButtonElement).click();
    expect(boxOf(selection)).toEqual({ left: 400, top: 150, width: 200, height: 200 });

    // The right side to the crop area's right: as high as the crop area, it stops there
    dragHandle(selection, 'e', [600, 250], [1000, 250]);
    expect(boxOf(selection)).toEqual({ left: 400, top: 0, width: 500, height: 500 });

    // Reset gives the square again; its bottom-right corner dragged out stops at the crop area's bottom
    const reset = [...root.querySelectorAll('.crop-modal-buttons button')].find((b) => b.textContent === 'Reset') as HTMLButtonElement;
    reset.click();
    expect(boxOf(selection)).toEqual({ left: 400, top: 150, width: 200, height: 200 });
    dragHandle(selection, 'se', [600, 350], [1000, 600]);
    expect(boxOf(selection)).toEqual({ left: 400, top: 150, width: 350, height: 350 });
  });

  it('A selection started in the crop area near the image starts on its side, and further away where it is pressed', async () => {
    const { container, selection } = await openTallImage();
    drawSelection(container, container, [393, 100], [500, 300]);
    expect(boxOf(selection)).toEqual({ left: 400, top: 100, width: 100, height: 200 });

    drawSelection(container, container, [100, 100], [500, 300]);
    expect(boxOf(selection)).toEqual({ left: 100, top: 100, width: 400, height: 200 });
  });

  it('A selection dragged out of the crop area keeps following the mouse, and ends where it is let go', async () => {
    const { originalImg, selection } = await openTallImage();
    originalImg.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: 450, clientY: 100, bubbles: true }));
    // Outside the crop area, the document has the mouse: stopped by the crop area's bottom
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 900, clientY: 700, buttons: 1, bubbles: true }));
    expect(boxOf(selection)).toEqual({ left: 450, top: 100, width: 450, height: 400 });
    document.dispatchEvent(new MouseEvent('mouseup', { button: 0, bubbles: true }));
    expect(selection.querySelectorAll('.resize-handle').length).toBe(8);

    // It no longer follows the mouse
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 500, clientY: 200, buttons: 1, bubbles: true }));
    expect(boxOf(selection)).toEqual({ left: 450, top: 100, width: 450, height: 400 });
  });

  it('A selection whose mouse button was let go outside the window ends on the next move', async () => {
    const { originalImg, selection } = await openTallImage();
    originalImg.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: 450, clientY: 100, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 550, clientY: 300, buttons: 1, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 580, clientY: 400, buttons: 0, bubbles: true }));
    expect(boxOf(selection)).toEqual({ left: 450, top: 100, width: 100, height: 200 });
    expect(selection.querySelectorAll('.resize-handle').length).toBe(8);
  });

  it('A click without a drag selects the whole image again, and a second selection adds no second set of handles', async () => {
    const { container, originalImg, selection } = await openTallImage();
    drawSelection(container, originalImg, [450, 100], [550, 200]);
    expect(selection.style.display).not.toBe('none');

    container.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: 800, clientY: 300, bubbles: true }));
    container.dispatchEvent(new MouseEvent('mouseup', { button: 0, bubbles: true }));
    expect(selection.style.display).not.toBe('none');
    expect(boxOf(selection)).toEqual(WHOLE_TALL);
    expect(selection.classList.contains('is-whole-image')).toBe(true);

    drawSelection(container, originalImg, [420, 50], [500, 150]);
    expect(selection.style.display).not.toBe('none');
    expect(selection.querySelectorAll('.resize-handle').length).toBe(8);
  });

  it('The selection starts around the whole image, with its handles, and Save with it untouched writes nothing', async () => {
    const { crop, app, originalImg, selection } = await openTallImage();
    expect(selection.style.display).toBe('none');
    await loaded(originalImg);

    expect(selection.style.display).not.toBe('none');
    expect(boxOf(selection)).toEqual(WHOLE_TALL);
    expect(selection.querySelectorAll('.resize-handle').length).toBe(8);
    expect(selection.classList.contains('is-whole-image')).toBe(true);

    expect(await savesNothing(crop, app)).toBe(true);
  });

  // Saves, and gives whether Save wrote nothing and closed the dialog, saying so
  async function savesNothing(crop: Crop, app: any) {
    const closeSpy = vi.spyOn(crop, 'close');
    const noticesBefore = Notice.instances.length;
    await (crop as any).saveImage();
    const notices = Notice.instances.slice(noticesBefore).map((notice) => notice.message);
    return !app.vault.modifyBinary.mock.calls.length && closeSpy.mock.calls.length === 1
      && notices.length === 1 && notices[0] === 'Nothing to save: the image is unchanged';
  }

  const click = (root: HTMLElement, title: string) => (root.querySelector(`button[title="${title}"]`) as HTMLButtonElement).click();

  it('Turned and back, flipped twice, zoomed and panned, Save writes nothing: the image is as stored', async () => {
    const { crop, app, root, container, originalImg } = await openTallImage();
    await loaded(originalImg);

    click(root, '90° clockwise');
    click(root, '90° counter clockwise');
    click(root, 'Flip horizontally');
    click(root, 'Flip horizontally');
    container.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true }));
    originalImg.dispatchEvent(new MouseEvent('mousedown', { button: 1, clientX: 200, clientY: 200, bubbles: true }));
    container.dispatchEvent(new MouseEvent('mousemove', { clientX: 240, clientY: 220, bubbles: true }));
    container.dispatchEvent(new MouseEvent('mouseup', { button: 1, bubbles: true }));
    expect(originalImg.style.transform).toContain('translate(40px, 20px)');

    expect(await savesNothing(crop, app)).toBe(true);
  });

  it('Turned 180° and flipped both ways, which shows the image as stored, Save writes nothing', async () => {
    const { crop, app, root, originalImg } = await openTallImage();
    await loaded(originalImg);

    click(root, '90° clockwise');
    click(root, '90° clockwise');
    click(root, 'Flip horizontally');
    click(root, 'Flip vertically');

    expect(await savesNothing(crop, app)).toBe(true);
  });

  it('A selection drawn around exactly the whole image, Save writes nothing', async () => {
    const { crop, app, container, originalImg, selection } = await openTallImage();
    await loaded(originalImg);

    // Started and ended near its corners, it snaps to them
    selection.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: 403, clientY: 3, bubbles: true }));
    container.dispatchEvent(new MouseEvent('mousemove', { clientX: 597, clientY: 497, bubbles: true }));
    container.dispatchEvent(new MouseEvent('mouseup', { button: 0, bubbles: true }));
    expect(boxOf(selection)).toEqual(WHOLE_TALL);
    expect(selection.classList.contains('is-whole-image')).toBe(false);
    setRect(selection, WHOLE_TALL);
    Object.defineProperty(selection, 'offsetWidth', { value: WHOLE_TALL.width, configurable: true });

    expect(await savesNothing(crop, app)).toBe(true);
  });

  it('Flipped, with the selection untouched, Save writes the whole image', async () => {
    const { crop, app, root, originalImg, selection } = await openTallImage();
    await loaded(originalImg);

    click(root, 'Flip horizontally');
    const saved = await saveRecording(crop, selection, WHOLE_TALL);

    expect(saved).toMatchObject({ width: 200, height: 500, x: 0, y: 0, fills: 0 });
    expect((app.vault as any).modifyBinary).toHaveBeenCalledTimes(1);
  });

  it('A drag inside the selection around the whole image draws a new one, which then moves', async () => {
    const { originalImg, selection, container } = await openTallImage();
    await loaded(originalImg);

    selection.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: 450, clientY: 100, bubbles: true }));
    container.dispatchEvent(new MouseEvent('mousemove', { clientX: 550, clientY: 200, bubbles: true }));
    container.dispatchEvent(new MouseEvent('mouseup', { button: 0, bubbles: true }));
    expect(boxOf(selection)).toEqual({ left: 450, top: 100, width: 100, height: 100 });
    expect(selection.classList.contains('is-whole-image')).toBe(false);

    // Now changed, a drag inside it moves it
    setRect(selection, { width: 100, height: 100 });
    selection.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: 500, clientY: 150, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 480, clientY: 200, buttons: 1, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    expect(boxOf(selection)).toEqual({ left: 430, top: 150, width: 100, height: 100 });
  });

  it('A handle of the selection around the whole image dragged in crops the image', async () => {
    const { crop, originalImg, selection } = await openTallImage();
    await loaded(originalImg);
    giveOffsets(selection);

    const right = selection.querySelector('.e-resize') as HTMLDivElement;
    right.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: 600, clientY: 250, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 500, clientY: 250, buttons: 1, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    expect(boxOf(selection)).toEqual({ left: 400, top: 0, width: 100, height: 500 });
    expect(selection.classList.contains('is-whole-image')).toBe(false);

    const saved = await saveRecording(crop, selection, { left: 400, top: 0, width: 100, height: 500 });
    expect(saved).toMatchObject({ width: 100, height: 500, x: 0, y: 0 });
  });

  it('Untouched, the selection follows the image as it turns, and Reset brings it back; a drawn one turns with it', async () => {
    const { root, originalImg, selection, container } = await openTallImage();
    await loaded(originalImg);
    const turnRight = root.querySelector('button[title="90° clockwise"]') as HTMLButtonElement;

    // Turned, the image shows 500 x 200 in the middle of the crop area; laid out, it is still 200 x 500
    setImageBoxes(originalImg, WHOLE_TALL, { left: 250, top: 150, width: 500, height: 200 });
    turnRight.click();
    expect(boxOf(selection)).toEqual({ left: 250, top: 150, width: 500, height: 200 });

    // Drawn on the turned image, it turns with it again, about the image's middle, 500, 250
    drawSelection(container, originalImg, [300, 200], [400, 300]);
    expect(boxOf(selection)).toEqual({ left: 300, top: 200, width: 100, height: 100 });
    setImageBoxes(originalImg, WHOLE_TALL, WHOLE_TALL);
    turnRight.click();
    expectBox(selection, { left: 450, top: 50, width: 100, height: 100 });

    const reset = [...root.querySelectorAll('.crop-modal-buttons button')].find((b) => b.textContent === 'Reset') as HTMLButtonElement;
    reset.click();
    expect(boxOf(selection)).toEqual(WHOLE_TALL);
    expect(selection.classList.contains('is-whole-image')).toBe(true);
  });

  describe('A selection drawn on the image stays on the part it covered', () => {
    // On the tall image's pixels 20 to 100 across and 100 to 300 down
    const DRAWN = { left: 420, top: 100, width: 80, height: 200 };
    // The tall image turned a quarter, shown 500 x 200 in the middle of the crop area
    const TURNED = { left: 250, top: 150, width: 500, height: 200 };
    async function openWithSelection() {
      const opened = await openTallImage();
      await loaded(opened.originalImg);
      drawSelection(opened.container, opened.originalImg, [420, 100], [500, 300], { ctrlKey: true });
      expect(boxOf(opened.selection)).toEqual(DRAWN);
      return opened;
    }
    const button = (root: HTMLElement, title: string) => root.querySelector(`button[title="${title}"]`) as HTMLButtonElement;

    it('as the image zooms, with the wheel or the slider, about its middle; Save keeps that part', async () => {
      const { crop, root, container, originalImg, selection } = await openWithSelection();

      // Zoomed in a tenth, about the image's middle, 500, 250. It used to stay where it was
      container.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true }));
      expectBox(selection, { left: 412, top: 85, width: 88, height: 220 });

      const slider = root.querySelector('.zoom-slider') as HTMLInputElement;
      slider.value = '50';
      slider.dispatchEvent(new Event('input', { bubbles: true }));
      expectBox(selection, { left: 460, top: 175, width: 40, height: 100 });

      setImageBoxes(originalImg, WHOLE_TALL, { left: 450, top: 125, width: 100, height: 250 });
      const saved = await saveRecording(crop, selection, { left: 460, top: 175, width: 40, height: 100 });
      expect(saved).toMatchObject({ width: 80, height: 200, x: -20, y: -100 });
    });

    it('as the image pans; the rotation slider turns the image under it, and a flip then leaves it', async () => {
      const { root, container, originalImg, selection } = await openWithSelection();

      originalImg.dispatchEvent(new MouseEvent('mousedown', { button: 1, clientX: 500, clientY: 250, bubbles: true }));
      container.dispatchEvent(new MouseEvent('mousemove', { clientX: 540, clientY: 270, bubbles: true }));
      container.dispatchEvent(new MouseEvent('mouseup', { button: 1, bubbles: true }));
      expectBox(selection, { left: 460, top: 120, width: 80, height: 200 });

      // Turned 30°, a box on the image would slant: it stays, as under a straightening tool's frame
      const slider = root.querySelector('.rotation-slider') as HTMLInputElement;
      slider.value = '30';
      slider.dispatchEvent(new Event('input', { bubbles: true }));
      expectBox(selection, { left: 460, top: 120, width: 80, height: 200 });
      button(root, 'Flip horizontally').click();
      expectBox(selection, { left: 460, top: 120, width: 80, height: 200 });
    });

    it('as the image turns a quarter and flips; Save keeps that part, turned', async () => {
      const { crop, root, originalImg, selection } = await openWithSelection();

      // Turned clockwise about its middle, 500, 250: the image's top along the right
      setImageBoxes(originalImg, WHOLE_TALL, TURNED);
      button(root, '90° clockwise').click();
      expectBox(selection, { left: 450, top: 170, width: 200, height: 80 });

      // The image's pixels 20 to 100 across and 100 to 300 down, turned: 200 to 400 across, 20 to 100 down
      const saved = await saveRecording(crop, selection, { left: 450, top: 170, width: 200, height: 80 });
      expect(saved).toMatchObject({ width: 200, height: 80, x: -200, y: -20 });
    });

    it('as the image turns back, and flips either way', async () => {
      const { root, originalImg, selection } = await openWithSelection();

      setImageBoxes(originalImg, WHOLE_TALL, TURNED);
      button(root, '90° clockwise').click();
      setImageBoxes(originalImg, WHOLE_TALL, WHOLE_TALL);
      button(root, '90° counter clockwise').click();
      expectBox(selection, DRAWN);

      // Mirrored about the image's middle: 100 to 180 across, then 200 to 400 down
      button(root, 'Flip horizontally').click();
      expectBox(selection, { left: 500, top: 100, width: 80, height: 200 });
      button(root, 'Flip vertically').click();
      expectBox(selection, { left: 500, top: 200, width: 80, height: 200 });
    });

    it('keeps its aspect ratio as the image turns a quarter: the largest box of it inside the part', async () => {
      const { root, originalImg, selection } = await openTallImage();
      await loaded(originalImg);
      (root.querySelectorAll('.aspect-ratio-button')[3] as HTMLButtonElement).click(); // 4:3
      expect(boxOf(selection)).toEqual({ left: 400, top: 175, width: 200, height: 150 });

      // Turned, the part it covered shows 150 x 200: 3:4. The largest 4:3 box in its middle
      setImageBoxes(originalImg, WHOLE_TALL, TURNED);
      button(root, '90° clockwise').click();
      expectBox(selection, { left: 425, top: 193.75, width: 150, height: 112.5 });
    });
  });

  it('An aspect ratio on the selection around the whole image gives the largest box of it, in the middle', async () => {
    const { root, originalImg, selection } = await openTallImage();
    await loaded(originalImg);

    (root.querySelectorAll('.aspect-ratio-button')[1] as HTMLButtonElement).click(); // 1:1
    expect(boxOf(selection)).toEqual({ left: 400, top: 150, width: 200, height: 200 });
    expect(selection.classList.contains('is-whole-image')).toBe(false);

    // Reset with 1:1 still chosen: the largest square again
    const reset = [...root.querySelectorAll('.crop-modal-buttons button')].find((b) => b.textContent === 'Reset') as HTMLButtonElement;
    reset.click();
    expect(boxOf(selection)).toEqual({ left: 400, top: 150, width: 200, height: 200 });
  });

  it('The middle button pans the image from inside the selection', async () => {
    const { crop, originalImg, selection, container } = await openTallImage();
    await loaded(originalImg);

    selection.dispatchEvent(new MouseEvent('mousedown', { button: 1, clientX: 500, clientY: 250, bubbles: true }));
    container.dispatchEvent(new MouseEvent('mousemove', { clientX: 530, clientY: 260, bubbles: true }));
    container.dispatchEvent(new MouseEvent('mouseup', { button: 1, bubbles: true }));
    expect((crop as any).currentPanX).toBe(30);
    expect((crop as any).currentPanY).toBe(10);
    expect(originalImg.style.transform).toContain('translate(30px, 10px)');
  });

  it('Save keeps a margin past the image: transparent in a PNG, white in a JPEG', async () => {
    // 450 to 800 across, 100 to 300 down: 200 pixels of it right of the image
    const rect = { left: 450, top: 100, width: 350, height: 200 };

    const png = await openTallImage({ name: 'pic.png' });
    drawSelection(png.container, png.originalImg, [450, 100], [800, 300]);
    expect(await saveRecording(png.crop, png.selection, rect)).toEqual({ width: 350, height: 200, x: -50, y: -100, fills: 0, fillStyle: '' });

    document.body.innerHTML = '';
    const jpeg = await openTallImage({ name: 'pic.jpg' });
    drawSelection(jpeg.container, jpeg.originalImg, [450, 100], [800, 300]);
    expect(await saveRecording(jpeg.crop, jpeg.selection, rect)).toEqual({ width: 350, height: 200, x: -50, y: -100, fills: 1, fillStyle: '#ffffff' });
  });

  it('Save keeps only the image when the selection is on it, with no fill', async () => {
    const { crop, container, originalImg, selection } = await openTallImage({ name: 'pic.jpg' });
    drawSelection(container, originalImg, [450, 100], [550, 300]);
    expect(await saveRecording(crop, selection, { left: 450, top: 100, width: 100, height: 200 })).toEqual({ width: 100, height: 200, x: -50, y: -100, fills: 0, fillStyle: '' });
  });

  it('A selection with none of the image in it is not saved', async () => {
    const { crop, app, container, selection } = await openTallImage({ name: 'pic.png' });
    drawSelection(container, container, [700, 100], [900, 300]);
    setRect(selection, { left: 700, top: 100, width: 200, height: 200 });
    Object.defineProperty(selection, 'offsetWidth', { value: 200, configurable: true });
    const realGetContext = (HTMLCanvasElement.prototype as any).getContext;
    (HTMLCanvasElement.prototype as any).getContext = () => ({ drawImage: vi.fn(), translate: vi.fn(), rotate: vi.fn(), scale: vi.fn(), clearRect: vi.fn(), fillRect: vi.fn() });
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    let logged = '';
    try {
      await (crop as any).saveImage();
      logged = String(errorSpy.mock.calls[0]?.[1]);
    } finally {
      (HTMLCanvasElement.prototype as any).getContext = realGetContext;
      errorSpy.mockRestore();
    }
    expect((app.vault as any).modifyBinary).not.toHaveBeenCalled();
    expect(logged).toContain('The selection is outside the image');
  });

  // The rotation slider turns by any angle. Save kept the image's own size then, and cut off
  // the corners the dialog showed.
  describe('Turned by the rotation slider, between quarter turns', () => {
    const ANGLE = 30;
    const radians = ANGLE * Math.PI / 180;
    // The tall image's 200 x 500 turned: its box on screen, around the same centre (500, 250)
    const turnedWidth = 200 * Math.cos(radians) + 500 * Math.sin(radians);
    const turnedHeight = 200 * Math.sin(radians) + 500 * Math.cos(radians);
    const TURNED = { left: 500 - turnedWidth / 2, top: 250 - turnedHeight / 2, width: turnedWidth, height: turnedHeight };

    async function openTurned() {
      const opened = await openTallImage();
      await loaded(opened.originalImg);
      setRect(opened.originalImg, TURNED);
      const slider = opened.root.querySelector('.rotation-slider') as HTMLInputElement;
      slider.value = String(ANGLE);
      slider.dispatchEvent(new Event('input'));
      return opened;
    }

    it('Save with the selection around the whole image keeps the whole turned image, its corners too', async () => {
      const { crop, selection } = await openTurned();
      expect(selection.classList.contains('is-whole-image')).toBe(true);

      // 423.2 x 533.0, rounded up
      expect(await saveRecording(crop, selection, TURNED)).toMatchObject({ width: 424, height: 534, x: 0, y: 0, fills: 0 });
    });

    it('A selection on a corner that the turn takes past the image\'s old box keeps that corner', async () => {
      const { crop, container, selection } = await openTurned();
      // The image's bottom-left corner turns to (288.4, 416.5), left of its old box, 400 to 600 across
      drawSelection(container, container, [289, 400], [329, 440], { ctrlKey: true });

      // On the turned canvas, 424 x 534 with its centre at (212, 267): 1 to 41 across, 417 to 457 down
      expect(await saveRecording(crop, selection, { left: 289, top: 400, width: 40, height: 40 }))
        .toEqual({ width: 40, height: 40, x: -1, y: -417, fills: 0, fillStyle: '' });
    });
  });

  it('There is no "Constrain to image" checkbox: the selection snaps instead', async () => {
    const { root } = await openTallImage();
    expect(root.querySelector('input[type="checkbox"]')).toBeNull();
  });
});

// A canvas writes JPEG, PNG and WebP alone, and gives PNG for a type it cannot write. Save wrote
// that PNG under the image's own name: an SVG no longer opened, a GIF lost its animation, and an
// AVIF became a much larger PNG.
describe('Crop saves an image in its own format, or not at all', () => {
  beforeEach(() => { document.body.innerHTML = ''; });

  const ascii = (text: string) => Array.from(text, (char) => char.charCodeAt(0));
  const AVIF_BYTES = new Uint8Array([0, 0, 0, 28, ...ascii('ftypavif'), 0, 0, 0, 0]);
  const PNG_BYTES = new Uint8Array([0x89, ...ascii('PNG'), 13, 10, 26, 10]);

  /**
   * Saves the image of this name, flipped, so there is something to save. `canvasType` is the type the
   * canvas makes, whatever is asked of it. `bytes`, the file's.
   */
  async function save(name: string, { options, canvasType, bytes }: { options?: CropOptions; canvasType?: string; bytes?: Uint8Array } = {}) {
    const { crop, app } = openCropWithImage(32, { name, options, bytes: bytes?.slice().buffer });
    crop.onOpen();
    await new Promise((resolve) => setTimeout(resolve, 0));
    (crop.contentEl.querySelector('button[title="Flip horizontally"]') as HTMLButtonElement).click();

    const asked: string[] = [];
    const qualities: number[] = [];
    const realToBlob = (HTMLCanvasElement.prototype as any).toBlob;
    const realGetContext = (HTMLCanvasElement.prototype as any).getContext;
    (HTMLCanvasElement.prototype as any).toBlob = function (cb: any, type: string, quality: number) {
      asked.push(type);
      qualities.push(quality);
      const made = canvasType ?? type;
      cb(new Blob([made === 'image/png' ? PNG_BYTES : new Uint8Array([1, 2, 3, 4])], { type: made }));
    };
    (HTMLCanvasElement.prototype as any).getContext = () => ({ drawImage: vi.fn(), translate: vi.fn(), rotate: vi.fn(), scale: vi.fn(), fillRect: vi.fn() });
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await (crop as any).saveImage();
    } finally {
      (HTMLCanvasElement.prototype as any).toBlob = realToBlob;
      (HTMLCanvasElement.prototype as any).getContext = realGetContext;
    }
    const logged = String(errorSpy.mock.calls[0]?.[1] ?? '');
    errorSpy.mockRestore();
    const [call] = (app.vault as any).modifyBinary.mock.calls;
    return { written: call ? new Uint8Array(call[1]) : null, asked, qualities, logged };
  }

  it.each([
    ['pic.jpg', 'image/jpeg'],
    ['pic.JPEG', 'image/jpeg'],
    ['pic.png', 'image/png'],
    ['pic.webp', 'image/webp'],
  ])('Given %s, When saved, Then it is written as %s', async (name, type) => {
    const { written, asked } = await save(name);

    expect(asked).toEqual([type]);
    expect(written).not.toBeNull();
  });

  it.each([
    ['a JPEG saved at 60', 0.6, 'pic.jpg', buildJpegWithTables(libjpegTables(60))],
    ['a JPEG saved at 97', 0.97, 'pic.jpg', buildJpegWithTables(libjpegTables(97))],
    ['a JPEG whose bytes give no quality', 0.92, 'pic.jpg', undefined],
    ['a lossless WebP', 1, 'pic.webp', buildWebpLossless()],
    ['a lossy WebP', 0.92, 'pic.webp', buildWebpLossy()],
    ['a PNG', 1, 'pic.png', undefined],
  ])('Given %s, When saved, Then it is written at quality %s, its own', async (_what, quality, name, bytes) => {
    const { written, qualities } = await save(name, { bytes });

    expect(qualities).toEqual([quality]);
    expect(written).not.toBeNull();
  });

  it.each(['svg', 'gif', 'bmp', 'tif'])('Given a .%s image, When saved, Then nothing is written', async (extension) => {
    const { written, asked, logged } = await save(`pic.${extension}`);

    expect(written).toBeNull();
    expect(asked).toEqual([]);
    expect(logged).toContain(`cannot save .${extension} images`);
  });

  it('Given a JPEG the canvas makes PNG of, When saved, Then nothing is written', async () => {
    const { written, logged } = await save('pic.jpg', { canvasType: 'image/png' });

    expect(written).toBeNull();
    expect(logged).toContain('Could not make a JPEG image');
  });

  it('Given an AVIF image, When saved, Then the image goes to FFmpeg as a PNG and what FFmpeg makes is written', async () => {
    const encodeAvif = vi.fn(async (_png: Blob) => AVIF_BYTES.slice().buffer);

    const { written, asked } = await save('pic.avif', { options: { encodeAvif } });

    expect(asked).toEqual(['image/png']);
    expect(encodeAvif).toHaveBeenCalledTimes(1);
    expect(encodeAvif.mock.calls[0][0].type).toBe('image/png');
    expect(written).toEqual(AVIF_BYTES);
  });

  it('Given an AVIF image and FFmpeg giving back the PNG, as the image processor does when it fails, When saved, Then nothing is written', async () => {
    const encodeAvif = vi.fn(async (png: Blob) => png.arrayBuffer());

    const { written, logged } = await save('pic.avif', { options: { encodeAvif } });

    expect(written).toBeNull();
    expect(logged).toContain('FFmpeg did not make an AVIF image');
  });

  it('Given an AVIF image and no FFmpeg, When saved, Then nothing is written', async () => {
    const { written, logged } = await save('pic.avif');

    expect(written).toBeNull();
    expect(logged).toContain('needs FFmpeg');
  });
});

describe('Crop perspective correction', () => {
  beforeEach(() => { document.body.innerHTML = ''; });

  async function openPerspectiveReady() {
    const { crop, app } = openCropWithImage();
    crop.onOpen();
    await new Promise((resolve) => setTimeout(resolve, 0));

    const root = (crop as any).contentEl as HTMLElement;
    const container = root.querySelector('.crop-container') as HTMLDivElement;
    const originalImg = root.querySelector('.crop-original-image') as HTMLImageElement;

    Object.defineProperty(originalImg, 'naturalWidth', { value: 600, configurable: true });
    Object.defineProperty(originalImg, 'naturalHeight', { value: 400, configurable: true });
    // happy-dom does no layout: give the image the box it would have.
    Object.defineProperty(originalImg, 'offsetWidth', { value: 600, configurable: true });
    Object.defineProperty(originalImg, 'offsetHeight', { value: 400, configurable: true });
    setRect(container, { left: 0, top: 0, width: 600, height: 400 });
    setRect(originalImg, { left: 0, top: 0, width: 600, height: 400 });

    const button = root.querySelector('.perspective-container button') as HTMLButtonElement;
    return { crop, app, root, container, originalImg, button };
  }

  function stubCanvas() {
    const realToBlob = (HTMLCanvasElement.prototype as any).toBlob;
    const realGetContext = (HTMLCanvasElement.prototype as any).getContext;
    (HTMLCanvasElement.prototype as any).toBlob = function (cb: any, type?: string) {
      const mime = typeof type === 'string' ? type : 'image/png';
      cb(new Blob([new Uint8Array([1, 2, 3, 4])], { type: mime }));
    };
    (HTMLCanvasElement.prototype as any).getContext = function (_type: string) {
      return {
        drawImage: vi.fn(), translate: vi.fn(), rotate: vi.fn(), scale: vi.fn(),
        save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), rect: vi.fn(),
        clip: vi.fn(), setTransform: vi.fn(), clearRect: vi.fn(),
        imageSmoothingEnabled: false, imageSmoothingQuality: 'low',
      } as any;
    };
    return () => {
      (HTMLCanvasElement.prototype as any).toBlob = realToBlob;
      (HTMLCanvasElement.prototype as any).getContext = realGetContext;
    };
  }

  it('Perspective button enters mode: overlay, 4 handles and toolbar appear', async () => {
    const { crop, root, button } = await openPerspectiveReady();

    button.click();

    expect((crop as any).perspectiveMode).toBe(true);
    expect(root.querySelector('.perspective-overlay')).toBeTruthy();
    expect(root.querySelectorAll('.perspective-handle')).toHaveLength(4);
    expect(root.querySelector('.perspective-toolbar')).toBeTruthy();
    expect(root.querySelector('polygon.perspective-quad')).toBeTruthy();

    // Quad defaults to a centered rect spanning 20% of the image:
    // center (300,200), half extents (60,40) → (240,160)-(360,240)
    const quad = (crop as any).perspectiveQuad;
    expect(quad[0].x).toBeCloseTo(240);
    expect(quad[0].y).toBeCloseTo(160);
    expect(quad[2].x).toBeCloseTo(360);
    expect(quad[2].y).toBeCloseTo(240);

    // The image itself stays unwarped while placing corners, so a
    // placed handle stays on the pixel it was dropped on.
    const img = root.querySelector('.crop-original-image') as HTMLImageElement;
    expect(img.style.transform).not.toContain('matrix3d');
    expect(root.querySelector('.perspective-preview-button')).toBeTruthy();
  });

  it('Preview toggle applies matrix3d to the image and restores it on toggle off', async () => {
    const { crop, root, button } = await openPerspectiveReady();
    button.click();

    const img = root.querySelector('.crop-original-image') as HTMLImageElement;
    const previewBtn = root.querySelector('.perspective-preview-button') as HTMLButtonElement;
    expect(img.style.transform).not.toContain('matrix3d');

    previewBtn.click();
    expect(img.style.transform).toContain('matrix3d');
    expect((crop as any).perspectivePreviewOn).toBe(true);

    previewBtn.click();
    expect(img.style.transform).not.toContain('matrix3d');
    expect((crop as any).perspectivePreviewOn).toBe(false);
  });

  it('The corners follow the image when the window resizes', async () => {
    const observer = fakeResizeObserver();
    try {
      const { crop, root, container, originalImg, button } = await openPerspectiveReady();
      (originalImg as any).onload();
      button.click();
      // (240,160)-(360,240) on the image at 0, 0, 600 x 400

      // The window narrower: the image laid out 300 x 200 in the middle of a 400 x 300 crop area
      setRect(container, { left: 0, top: 0, width: 400, height: 300 });
      setRect(originalImg, { left: 50, top: 50, width: 300, height: 200 });
      observer.resized();

      const quad = (crop as any).perspectiveQuad;
      expect(quad[0].x).toBeCloseTo(170);
      expect(quad[0].y).toBeCloseTo(130);
      expect(quad[2].x).toBeCloseTo(230);
      expect(quad[2].y).toBeCloseTo(170);
      const handle = root.querySelectorAll('.perspective-handle')[0] as HTMLDivElement;
      expect(handle.style.left).toBe('170px');
      expect(handle.style.top).toBe('130px');
    } finally {
      observer.restore();
    }
  });

  it('Dragging a handle updates the quad and the polygon', async () => {
    const { crop, root, button } = await openPerspectiveReady();
    button.click();

    const handle = root.querySelectorAll('.perspective-handle')[0] as HTMLDivElement;
    handle.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: 24, clientY: 16, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { buttons: 1, clientX: 40, clientY: 30, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));

    const quad = (crop as any).perspectiveQuad;
    expect(quad[0].x).toBeCloseTo(40);
    expect(quad[0].y).toBeCloseTo(30);

    const polygon = root.querySelector('polygon.perspective-quad') as SVGPolygonElement;
    expect(polygon.getAttribute('points')).toContain('40,30');
    expect(handle.style.left).toBe('40px');
    expect(handle.style.top).toBe('30px');
  });

  it('A corner whose mouse button was let go outside the window, where no mouseup comes, stops following the mouse', async () => {
    const { crop, root, button } = await openPerspectiveReady();
    button.click();

    const handle = root.querySelectorAll('.perspective-handle')[0] as HTMLDivElement;
    const corner = () => ({ ...(crop as any).perspectiveQuad[0] });
    handle.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: 24, clientY: 16, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { buttons: 1, clientX: 40, clientY: 30, bubbles: true }));
    expect(corner()).toEqual({ x: 40, y: 30 });

    // Back in the window, with the button up
    document.dispatchEvent(new MouseEvent('mousemove', { buttons: 0, clientX: 80, clientY: 60, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { buttons: 1, clientX: 100, clientY: 90, bubbles: true }));
    expect(corner()).toEqual({ x: 40, y: 30 });
    expect((crop as any).draggingHandle).toBe(-1);
  });

  it('A corner pressed with the right button is not dragged', async () => {
    const { crop, root, button } = await openPerspectiveReady();
    button.click();

    const handle = root.querySelectorAll('.perspective-handle')[0] as HTMLDivElement;
    const before = { ...(crop as any).perspectiveQuad[0] };
    handle.dispatchEvent(new MouseEvent('mousedown', { button: 2, clientX: before.x, clientY: before.y, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { buttons: 2, clientX: 100, clientY: 90, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { buttons: 1, clientX: 110, clientY: 95, bubbles: true }));

    expect((crop as any).perspectiveQuad[0]).toEqual(before);
  });

  it('Escape exits perspective mode, keeps the modal open and restores the base transform', async () => {
    const { crop, app, root, button, originalImg } = await openPerspectiveReady();
    button.click();
    expect(root.querySelector('.perspective-overlay')).toBeTruthy();

    // Obsidian routes keys to the active keymap scope before any DOM
    // listener; the modal's own scope would close it on Escape.
    const keymap = (app as any).keymap;
    const closeSpy = vi.spyOn(crop, 'close');
    expect(keymap.stack).toHaveLength(2);
    pressEscape(app);

    expect(closeSpy).not.toHaveBeenCalled();
    expect((crop as any).perspectiveMode).toBe(false);
    // The dialog's own Escape scope stays, for Escape outside perspective mode
    expect(keymap.stack).toHaveLength(1);
    expect(root.querySelector('.perspective-overlay')).toBeNull();
    expect(originalImg.style.transform).not.toContain('matrix3d');
  });

  it('Closing the modal from perspective mode removes its Escape scope', async () => {
    const { crop, app, button } = await openPerspectiveReady();
    button.click();
    expect((app as any).keymap.stack).toHaveLength(2);

    crop.onClose();

    expect((app as any).keymap.stack).toHaveLength(0);
  });

  it('Reset after Apply restores the original image, Escape does not', async () => {
    const { crop, app, button, originalImg } = await openPerspectiveReady();
    const close = vi.spyOn(crop, 'close');
    const restore = stubCanvas();
    try {
      button.click();
      const applyPromise = (crop as any).applyPerspective();
      await new Promise((resolve) => setTimeout(resolve, 0));
      originalImg.dispatchEvent(new Event('load'));
      await applyPromise;
      expect((crop as any).imageBaked).toBe(true);

      // The whole warped image is selected, so Escape has nothing to undo: it closes the dialog, as Cancel
      pressEscape(app);
      expect((crop as any).imageBaked).toBe(true);
      expect(close).toHaveBeenCalledTimes(1);

      // The Reset button's listener is attached once the image loads;
      // call its handler directly.
      (crop as any).resetAll();
      expect((crop as any).imageBaked).toBe(false);
    } finally {
      restore();
    }
  });

  it('Apply with a 15 degree rotation maps the quad through the real transform, not the bounding box', async () => {
    const { crop, button } = await openPerspectiveReady();
    (crop as any).currentRotation = 15;
    (crop as any).applyTransforms();
    button.click();
    // Handles on the displayed (rotated) image corners of a centred box.
    const toCanvas = (crop as any).containerToTransformedCanvas(600, 400);
    const angle = 15 * Math.PI / 180;
    const displayed = (x: number, y: number) => ({
      x: 300 + (x - 300) * Math.cos(angle) - (y - 200) * Math.sin(angle),
      y: 200 + (x - 300) * Math.sin(angle) + (y - 200) * Math.cos(angle),
    });
    // On a 600x400 canvas turned about its centre, a displayed point
    // lands on the same rotated pixel.
    const mapped = applyHForTest(toCanvas, displayed(150, 100));
    const expected = displayed(150, 100);
    expect(mapped.x).toBeCloseTo(expected.x, 6);
    expect(mapped.y).toBeCloseTo(expected.y, 6);
  });

  it('In perspective mode the turn, flip, rotation and zoom controls are off, and back on after it', async () => {
    const { root, button } = await openPerspectiveReady();
    const controls = [
      ...root.querySelectorAll<HTMLButtonElement>('.rotate-container button, .flip-container button'),
      root.querySelector('.rotation-slider') as HTMLInputElement,
      root.querySelector('.zoom-slider') as HTMLInputElement,
    ];
    expect(controls).toHaveLength(6);
    expect(controls.map((control) => control.disabled)).toEqual(Array(6).fill(false));

    button.click();
    expect(controls.map((control) => control.disabled)).toEqual(Array(6).fill(true));
    // The perspective button stays on, to leave the mode
    expect(button.disabled).toBe(false);

    button.click();
    expect(controls.map((control) => control.disabled)).toEqual(Array(6).fill(false));
  });

  it('Save is blocked while in perspective mode', async () => {
    const { crop, app, button } = await openPerspectiveReady();
    button.click();

    const noticesBefore = Notice.instances.length;
    await (crop as any).saveImage();

    expect((app.vault as any).modifyBinary).not.toHaveBeenCalled();
    expect(Notice.instances.length).toBe(noticesBefore + 1);
  });

  it('Apply bakes the warped image, resets transforms and exits the mode', async () => {
    const { crop, root, button, originalImg } = await openPerspectiveReady();
    (root.querySelector('button[title="90° clockwise"]') as HTMLButtonElement).click();
    const rotationSlider = root.querySelector('.rotation-slider') as HTMLInputElement;
    const rotationValue = root.querySelector('.rotation-value') as HTMLElement;
    expect([rotationSlider.value, rotationValue.textContent]).toEqual(['90', '90°']);

    const restore = stubCanvas();
    const canvases: HTMLCanvasElement[] = [];
    const realCreateElement = document.createElement.bind(document);
    const createSpy = vi.spyOn(document, 'createElement').mockImplementation((tagName: any) => {
      const el = realCreateElement(tagName);
      if (String(tagName).toLowerCase() === 'canvas') canvases.push(el as HTMLCanvasElement);
      return el;
    });
    try {
      button.click();
      expect((crop as any).perspectiveMode).toBe(true);

      const applyPromise = (crop as any).applyPerspective();
      await new Promise((resolve) => setTimeout(resolve, 0));
      originalImg.dispatchEvent(new Event('load'));
      await applyPromise;

      expect((crop as any).imageBaked).toBe(true);
      expect((crop as any).perspectiveMode).toBe(false);
      expect((crop as any).currentRotation).toBe(0);
      // The sliders show the baked image's turn and zoom, and are on again
      expect([rotationSlider.value, rotationValue.textContent, rotationSlider.disabled]).toEqual(['0', '0°', false]);
      expect((root.querySelector('.zoom-value') as HTMLElement).textContent).toBe('100%');
      expect(root.querySelector('.perspective-overlay')).toBeNull();
      // The image, the image turned and the image warped: each has let go of its pixels
      expect(canvases.length).toBe(3);
      expect(canvases.map((canvas) => [canvas.width, canvas.height])).toEqual(canvases.map(() => [0, 0]));
    } finally {
      createSpy.mockRestore();
      restore();
    }
  });
});

describe('Crop\'s Save, under way', () => {
  beforeEach(() => { document.body.innerHTML = ''; });

  /**
   * Opens the image of this name, loaded and flipped, so there is something to save, with a canvas
   * that holds each encode until `encoded()` lets it go, making `made` of it.
   */
  async function openFlipped(name: string, bytes?: Uint8Array, made: () => Uint8Array = () => new Uint8Array([1, 2, 3, 4])) {
    const { crop, app } = openCropWithImage(32, { name, bytes: bytes?.slice().buffer });
    crop.onOpen();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const root = (crop as any).contentEl as HTMLElement;
    const originalImg = root.querySelector('.crop-original-image') as HTMLImageElement;
    Object.defineProperty(originalImg, 'naturalWidth', { value: 60, configurable: true });
    Object.defineProperty(originalImg, 'naturalHeight', { value: 40, configurable: true });
    (originalImg as any).onload();
    await new Promise((resolve) => setTimeout(resolve, 0));
    (root.querySelector('button[title="Flip horizontally"]') as HTMLButtonElement).click();

    const waiting: Array<() => void> = [];
    const canvases: HTMLCanvasElement[] = [];
    const realToBlob = (HTMLCanvasElement.prototype as any).toBlob;
    const realGetContext = (HTMLCanvasElement.prototype as any).getContext;
    const realCreateElement = document.createElement.bind(document);
    const createSpy = vi.spyOn(document, 'createElement').mockImplementation((tagName: any) => {
      const el = realCreateElement(tagName);
      if (String(tagName).toLowerCase() === 'canvas') canvases.push(el as HTMLCanvasElement);
      return el;
    });
    (HTMLCanvasElement.prototype as any).toBlob = function (cb: any, type: string) {
      waiting.push(() => cb(new Blob([made()], { type })));
    };
    (HTMLCanvasElement.prototype as any).getContext = () => ({ drawImage: vi.fn(), translate: vi.fn(), rotate: vi.fn(), scale: vi.fn(), fillRect: vi.fn() });
    const restore = () => {
      (HTMLCanvasElement.prototype as any).toBlob = realToBlob;
      (HTMLCanvasElement.prototype as any).getContext = realGetContext;
      createSpy.mockRestore();
    };
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
    // Lets the encodes waiting go on, and the saves to their end
    const encoded = async () => {
      waiting.splice(0).forEach((go) => go());
      await settle();
      await settle();
    };
    const saveButton = root.querySelector('.crop-modal-buttons button') as HTMLButtonElement;
    expect(saveButton.textContent).toBe('Save');
    return { crop, app, saveButton, waiting, canvases, encoded, restore };
  }

  it('Save clicked again while a save is under way saves once, and is off until the save ends', async () => {
    const { app, saveButton, waiting, encoded, restore } = await openFlipped('pic.png');
    try {
      saveButton.click();
      expect(saveButton.disabled).toBe(true);
      saveButton.click();
      saveButton.click();
      expect(waiting).toHaveLength(1);

      await encoded();
      expect((app.vault as any).modifyBinary).toHaveBeenCalledTimes(1);
      expect(saveButton.disabled).toBe(false);
    } finally {
      restore();
    }
  });

  it('A save that fails turns Save on again, to try again, and lets go of its canvases', async () => {
    const { app, saveButton, waiting, canvases, encoded, restore } = await openFlipped('pic.png');
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    (app.vault as any).modifyBinary.mockRejectedValueOnce(new Error('disk full'));
    try {
      saveButton.click();
      await encoded();
      expect(saveButton.disabled).toBe(false);
      expect(Notice.instances.at(-1)?.message).toBe('Error saving image: disk full');
      expect(canvases.length).toBe(3);
      expect(canvases.map((canvas) => [canvas.width, canvas.height])).toEqual(canvases.map(() => [0, 0]));

      saveButton.click();
      expect(waiting).toHaveLength(1);
      await encoded();
      expect((app.vault as any).modifyBinary).toHaveBeenCalledTimes(2);
    } finally {
      errorSpy.mockRestore();
      restore();
    }
  });

  it('The dialog closed while a save is under way: the save goes on, keeping the image\'s metadata', async () => {
    const exif = exifBlockFrom({ make: 'Cam' });
    const { crop, app, saveButton, encoded, restore } = await openFlipped('pic.jpg', buildJpeg({ exif }), () => buildJpeg());
    try {
      saveButton.click();
      // Cancel, or a click outside the dialog: Obsidian closes it, and lets go of the file's bytes
      crop.onClose();
      await encoded();

      const [call] = (app.vault as any).modifyBinary.mock.calls;
      expect(call).toBeDefined();
      expect(countApp1ExifSegments(new Uint8Array(call[1]))).toBe(1);
    } finally {
      restore();
    }
  });
});
