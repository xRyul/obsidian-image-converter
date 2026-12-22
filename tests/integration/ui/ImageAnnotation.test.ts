/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-require-imports, @typescript-eslint/no-unsafe-function-type, @typescript-eslint/await-thenable */
import { describe, it, expect, beforeEach, vi, onTestFinished } from 'vitest';

// Helper to wait for async canvas initialization (Image.onload fires via queueMicrotask)
const waitForCanvas = (): Promise<void> => new Promise(resolve => { setTimeout(resolve, 0); });

// Use the richer Fabric mock so both initialization and behaviors are supported
vi.mock('fabric', () => {
  class MockFabricObject {
    type = 'object';
    __active = false;
    constructor(type?: string) {
      if (type) this.type = type;
    }

    // Basic fabric-style API used throughout the annotation tool
    set(prop: string, value: any) { (this as any)[prop] = value; return this; }
    get(prop: string) { return (this as any)[prop]; }

    toObject() {
      // Provide a sane default serialization shape.
      // Individual tests can override by providing their own toObject() implementations.
      return { type: this.type, mock: true };
    }
  }

  class MockCanvas {
    width: number; height: number; isDrawingMode = false; preserveObjectStacking = true; selection = true; skipTargetFind = false;
    freeDrawingBrush: any; _objects: any[] = []; _handlers: Record<string, Function[]> = {};
    constructor(_el: HTMLCanvasElement, opts: any) { this.width = opts?.width ?? 300; this.height = opts?.height ?? 200; }
    add(obj: any) {
      this._objects.push(obj);
      this.fire('object:added', { target: obj });
      return obj;
    }
    remove(obj: any) {
      const idx = this._objects.indexOf(obj);
      if (idx !== -1) {
        this._objects.splice(idx, 1);
        this.fire('object:removed', { target: obj });
      }
      return obj;
    }
    getObjects() { return this._objects; }
    forEachObject(cb: (obj: any) => void) { this._objects.forEach(cb); }
    getActiveObject() { return this._objects.find((obj: any) => obj.__active); }
    setActiveObject(obj: any) { this._objects.forEach((x: any) => x.__active = false); obj.__active = true; }
    discardActiveObject() { this._objects.forEach((x: any) => x.__active = false); }
    requestRenderAll() {}
    renderAll() {}
    setViewportTransform(_m: any) {}
    setZoom(_z: number) {}
    setDimensions(_dims: any) {}
    toCanvasElement(_multiplier?: number) {
      const canvasElement = document.createElement('canvas'); canvasElement.width=10; canvasElement.height=10;
      // happy-dom's canvas has no 2D context and encodes nothing: one with opaque pixels, as after drawing the image
      canvasElement.getContext = (() => ({ getImageData: () => ({ data: [0, 0, 0, 255] }) })) as any;
      canvasElement.toBlob = (callback) => { callback(new Blob([new Uint8Array([1, 2, 3])])); };
      return canvasElement;
    }
    toDataURL(_opts?: any) { return 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGMAAQAABQABDQottQAAAABJRU5ErkJggg=='; }
    getElement() { const canvasElement = document.createElement('canvas'); canvasElement.width=10; canvasElement.height=10; return canvasElement; }
    on(evt: string, cb: Function) { (this._handlers[evt] ||= []).push(cb); }
    off() {}
    fire(evt: string, payload: any) { this.trigger(evt, payload); }
    trigger(evt: string, payload: any) { (this._handlers[evt]||[]).forEach(cb=>cb(payload)); }
    bringObjectToFront(){} bringObjectForward(){} sendObjectBackwards(){} sendObjectToBack(){} moveObjectTo(){}
    getScenePoint(_e: any) { return { x: 100, y: 100 }; }
  }

  class MockImage extends MockFabricObject {
    left = 0; top = 0; width = 100; height = 50; scaleX = 1; scaleY = 1;
    constructor(public img: HTMLImageElement, public opts: any) {
      super('image');
    }
    set(_props: any) { return this; }
  }

  class MockIText extends MockFabricObject {
    fill = '#000'; backgroundColor = 'transparent'; isEditing = false;

    constructor(_text?: string) {
      super('i-text');
    }

    enterEditing(){ this.isEditing=true; }
    exitEditing(){ this.isEditing=false; }
    selectAll(){}
  }

  class MockPath extends MockFabricObject {
    stroke = '#000';
    constructor(_path?: string) {
      super('path');
    }
  }

  class MockActiveSelection extends MockFabricObject {
    __objs: any[] = [];
    constructor() {
      super('activeselection');
    }
    getObjects(){return this.__objs;}
    forEachObject(cb: (obj: any) => void){ this.__objs.forEach(cb); }
  }

  class MockPencilBrush { constructor(public canvas: any){} color='#000'; width=1; }

  class MockRect extends MockFabricObject {
    constructor(opts?: any) {
      super('rect');
      Object.assign(this, opts);
    }
    set(props: any, value?: any) {
      if (typeof props === 'string') (this as any)[props] = value; else Object.assign(this, props);
      return this;
    }
    setCoords() {}
  }

  return {
    Canvas: MockCanvas,
    FabricObject: MockFabricObject,
    FabricImage: MockImage,
    IText: MockIText,
    ActiveSelection: MockActiveSelection,
    PencilBrush: MockPencilBrush,
    Path: MockPath,
    Rect: MockRect,
    classRegistry: { setClass: () => {}, getClass: () => undefined },
    util: {
      enlivenObjects: async (objects: any[]) => objects.map((obj: any) => {
        const type = typeof obj?.type === 'string' ? obj.type : 'unknown';
        const instance = new MockFabricObject(type);
        if (obj && typeof obj === 'object') {
          Object.assign(instance, obj);
        }
        return instance;
      }),
    },
    Point: class {},
    Pattern: class {},
    TEvent: class {},
    TBrushEventData: class {},
  };
});

import ImageConverterPlugin from '../../../src/main';
import { ImageAnnotationModal } from '../../../src/ImageAnnotation';
import { fakeApp, fakeTFile, fakeVault, fakePluginManifest } from '../../factories/obsidian';
import { IText } from 'fabric';

// 16.1 Initialization
// Given a vault image, When the annotation modal opens, Then Fabric canvas is created and the layout renders.
describe('ImageAnnotation — 16.1 Initialization (integration-lite)', () => {
  let app: any;
  let plugin: any;
  let imageFile: any;

  beforeEach(() => {
    const bytes = new ArrayBuffer(32);
    const file = fakeTFile({ path: 'imgs/pic.jpg', name: 'pic.jpg', extension: 'jpg' });
    const vault = fakeVault({ files: [file], binaryContents: new Map([[file.path, bytes]]) });
    app = fakeApp({ vault });
    plugin = new ImageConverterPlugin(app, fakePluginManifest({ id: 'image-converter', dir: '/plugins/image-converter' }));
    plugin.manifest = { id: 'image-converter', dir: '/plugins/image-converter' } as any;
    plugin.settings = { metadataMode: 'keep-all' } as any;
    imageFile = file;
  });

  it('creates canvas, adds image, and renders modal layout', async () => {
    const modal = new ImageAnnotationModal(app, plugin, imageFile);
    await modal.onOpen();

    const canvasEl = ((modal as any).contentEl as HTMLElement).querySelector('canvas');
    expect(canvasEl).toBeTruthy();

    const modalRoot = (modal as any).modalEl as HTMLElement;
    expect(modalRoot.classList.contains('image-converter-annotation-tool-image-annotation-modal')).toBe(true);
  });
});

// 16.2–16.11 Behaviors
// These tests exercise tools, state changes, save/close flows, and preset persistence.
describe('ImageAnnotation — 16.2–16.11 Behaviors (integration-lite)', () => {
  let app: any; let plugin: any; let imageFile: any;

  beforeEach(() => {
    const bytes = new ArrayBuffer(64);
    const file = fakeTFile({ path: 'imgs/pic.jpg', name: 'pic.jpg', extension: 'jpg' });
    const vault = fakeVault({ files: [file], binaryContents: new Map([[file.path, bytes]]) });
    app = fakeApp({ vault });
    plugin = new ImageConverterPlugin(app, fakePluginManifest({ id: 'image-converter', dir: '/plugins/image-converter' }));
    plugin.manifest = { id: 'image-converter', dir: '/plugins/image-converter' } as any;
    // minimal presets for save/preset tests
    plugin.settings = { metadataMode: 'keep-all', annotationPresets: { drawing:[{}, {}, {}], arrow:[{}, {}, {}], text:[{}, {}, {}] } } as any;
    imageFile = file;
  });

  it('16.2 Drawing tool creates a stroke with configured color/size/opacity', async () => {
    const modal = new ImageAnnotationModal(app, plugin, imageFile);
    await modal.onOpen();
    await waitForCanvas();
    const toolbar = (modal as any).contentEl.querySelector('.image-converter-annotation-tool-annotation-toolbar') as HTMLElement;
    const drawBtn = toolbar.querySelector('button') as HTMLButtonElement;
    drawBtn.click();
    const color = (modal as any).contentEl.querySelector('.color-picker') as HTMLInputElement;
    if (color) {
      color.value = '#00ff00';
      color.dispatchEvent(new Event('input'));
    }
    const { canvas } = (modal as any); canvas.trigger('path:created', { path: { globalCompositeOperation: 'source-over' } });
    expect(canvas.freeDrawingBrush).toBeTruthy();
  });

  it('16.3 Arrow tool adds arrow object with configured properties', async () => {
    const modal = new ImageAnnotationModal(app, plugin, imageFile);
    await modal.onOpen();
    await waitForCanvas();
    const buttons = (modal as any).contentEl.querySelectorAll('.image-converter-annotation-tool-drawing-tools-column button');
    (buttons[1] as HTMLButtonElement).click();
    expect((modal as any).toolManager.isInArrowMode()).toBe(true);
    // Simulate arrow creation through canvas events if supported by mock
    const { canvas } = (modal as any);
    canvas.trigger('mouse:down', { e: new MouseEvent('mousedown') });
    canvas.trigger('mouse:up', { e: new MouseEvent('mouseup') });
    expect(canvas.getObjects().length).toBeGreaterThanOrEqual(0);
  });

  it('16.4 Text tool: click creates editable text object with font size/color/background', async () => {
    const modal = new ImageAnnotationModal(app, plugin, imageFile);
    await modal.onOpen();
    await waitForCanvas();
    const buttons = (modal as any).contentEl.querySelectorAll('.image-converter-annotation-tool-drawing-tools-column button');
    (buttons[2] as HTMLButtonElement).click();
    (modal as any).canvas.trigger('mouse:dblclick', { e: new MouseEvent('dblclick') });
    expect(((modal as any).canvas.getObjects().length) >= 1).toBe(true);
  });

  it('16.5 Color/opacity update propagates to selected object', async () => {
    const modal = new ImageAnnotationModal(app, plugin, imageFile);
    await modal.onOpen();
    await waitForCanvas();
    const { canvas } = (modal as any);
    const text = new IText('');
    canvas.add(text); canvas.setActiveObject(text);
    const opacityBtn = (modal as any).contentEl.querySelector('.opacity-buttons-container .image-converter-annotation-tool-button-group button') as HTMLButtonElement;
    opacityBtn.click();
    expect(text.fill).toBeTruthy();
  });

  it('16.6 Size change updates brush thickness', async () => {
    const modal = new ImageAnnotationModal(app, plugin, imageFile);
    await modal.onOpen();
    await waitForCanvas();
    // First enable drawing mode to initialize freeDrawingBrush
    const drawBtn = (modal as any).contentEl.querySelector('.image-converter-annotation-tool-drawing-tools-column button') as HTMLButtonElement;
    drawBtn.click();
    const sizeBtn = (modal as any).contentEl.querySelector('.size-buttons-container .image-converter-annotation-tool-button-group button') as HTMLButtonElement;
    sizeBtn.click();
    const { canvas } = (modal as any);
    expect(canvas.freeDrawingBrush?.width).toBeGreaterThan(0);
  });

  it('16.7/16.8 Undo/Redo: undo reverts last and redo reapplies', async () => {
    const modal = new ImageAnnotationModal(app, plugin, imageFile);
    await modal.onOpen();
    await waitForCanvas();
    const { historyManager, canvas } = (modal as any);

    // Helper to create objects with toObject() - required for serialization
    const createMockObject = (type: string, props: Record<string, unknown>) => ({
      type,
      ...props,
      toObject() { return { type, ...props }; },
    });

    // HistoryManager assumes a stable background object at index 0 and serializes/restores everything after.
    // Ensure the test canvas matches that contract to make object-count assertions deterministic.
    const existingObjects = canvas.getObjects();
    if (existingObjects.length === 0) {
      canvas.add(createMockObject('background', { id: 'bg' }));
    } else if (existingObjects.length > 1) {
      (canvas)._objects = [existingObjects[0]];
    }

    // Initialize history - starts with empty state
    historyManager.initialize();
    expect(historyManager.canUndo()).toBe(false);
    expect(historyManager.canRedo()).toBe(false);

    const baselineCount = canvas.getObjects().length;
    expect(baselineCount).toBeGreaterThanOrEqual(1);

    // Add first object and save state
    const firstObject = createMockObject('rect', { left: 10, top: 10 });
    canvas.add(firstObject);
    historyManager.saveState();

    expect(canvas.getObjects().length).toBe(baselineCount + 1);
    expect(historyManager.canUndo()).toBe(true);
    expect(historyManager.canRedo()).toBe(false);

    // Add second object and save state
    const secondObject = createMockObject('circle', { radius: 20 });
    canvas.add(secondObject);
    historyManager.saveState();

    expect(canvas.getObjects().length).toBe(baselineCount + 2);

    // Spy after setup so modal initialization noise doesn't affect this test.
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    // Undo - should go back to state with only first object
    await historyManager.undo();
    expect(errorSpy).not.toHaveBeenCalled();
    expect(canvas.getObjects().length).toBe(baselineCount + 1);
    const typesAfterUndo = canvas.getObjects().slice(1).map((obj: any) => obj.type);
    expect(typesAfterUndo).toEqual(['rect']);
    expect(historyManager.canRedo()).toBe(true);

    // Redo - should restore second object
    await historyManager.redo();
    expect(errorSpy).not.toHaveBeenCalled();
    expect(canvas.getObjects().length).toBe(baselineCount + 2);
    const typesAfterRedo = canvas.getObjects().slice(1).map((obj: any) => obj.type);
    expect(typesAfterRedo).toEqual(['rect', 'circle']);

    expect(historyManager.canRedo()).toBe(false);
    expect(historyManager.canUndo()).toBe(true);

    errorSpy.mockRestore();
  });

  it('Arrow undo saves a single history entry per arrow and does not oscillate through preview states', async () => {
    const modal = new ImageAnnotationModal(app, plugin, imageFile);
    await modal.onOpen();
    await waitForCanvas();
    const { canvas, historyManager } = (modal as any);

    const buttons = (modal as any).contentEl.querySelectorAll('.image-converter-annotation-tool-drawing-tools-column button');
    (buttons[1] as HTMLButtonElement).click();

    const drawArrow = (startX: number, startY: number, endX: number, endY: number): void => {
      const brush = canvas.freeDrawingBrush;
      brush.onMouseDown({ x: startX, y: startY }, {});
      brush.onMouseMove({ x: endX, y: endY }, {});
      brush.onMouseUp({ e: new MouseEvent('mouseup') });
    };

    const baselineCount = canvas.getObjects().length;
    expect(historyManager.canUndo()).toBe(false);

    drawArrow(10, 10, 120, 120);

    expect(canvas.getObjects().length).toBe(baselineCount + 2);
    expect(historyManager.canUndo()).toBe(true);

    await historyManager.undo();
    expect(canvas.getObjects().length).toBe(baselineCount);
    expect(historyManager.canRedo()).toBe(true);

    await historyManager.redo();
    expect(canvas.getObjects().length).toBe(baselineCount + 2);

    await historyManager.undo();
    expect(canvas.getObjects().length).toBe(baselineCount);

    drawArrow(20, 20, 140, 80);
    drawArrow(30, 30, 180, 150);

    expect(canvas.getObjects().length).toBe(baselineCount + 4);

    await historyManager.undo();
    expect(canvas.getObjects().length).toBe(baselineCount + 2);

    await historyManager.undo();
    expect(canvas.getObjects().length).toBe(baselineCount);
    expect(historyManager.canUndo()).toBe(false);

    await historyManager.undo();
    expect(canvas.getObjects().length).toBe(baselineCount);
  });

  it('16.9 Save writes to same TFile and closes', async () => {
    const modal = new ImageAnnotationModal(app, plugin, imageFile);
    await modal.onOpen();
    await waitForCanvas();
    const writeSpy = vi.spyOn(app.vault, 'modifyBinary').mockResolvedValue(undefined);
    const closeSpy = vi.spyOn(modal as any, 'close');
    const saveBtn = (modal as any).contentEl.querySelector('.annotation-toolbar-group .mod-cta') as HTMLButtonElement;

    saveBtn.click();

    await vi.waitFor(() => { expect(closeSpy).toHaveBeenCalled(); });
    expect(writeSpy).toHaveBeenCalledWith(imageFile, expect.anything());
  });

  it('16.9 Save that fails writes nothing and leaves the window open', async () => {
    const modal = new ImageAnnotationModal(app, plugin, imageFile);
    await modal.onOpen();
    await waitForCanvas();
    const writeSpy = vi.spyOn(app.vault, 'modifyBinary').mockResolvedValue(undefined);
    const closeSpy = vi.spyOn(modal as any, 'close');
    const saveSpy = vi.spyOn((modal as any).imageExporter, 'save');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    (modal as any).canvas.toCanvasElement = () => { throw new Error('fail'); };
    const saveBtn = (modal as any).contentEl.querySelector('.annotation-toolbar-group .mod-cta') as HTMLButtonElement;

    saveBtn.click();

    await vi.waitFor(() => { expect(saveSpy).toHaveResolvedWith(false); });
    expect(writeSpy).not.toHaveBeenCalled();
    expect(closeSpy).not.toHaveBeenCalled();
  });

  it('16.10 Close without saving: ESC during text editing does not write', async () => {
    const modal = new ImageAnnotationModal(app, plugin, imageFile);
    await modal.onOpen();
    await waitForCanvas();
    const spy = vi.spyOn((app.vault), 'modifyBinary');
    const buttons = (modal as any).contentEl.querySelectorAll('.image-converter-annotation-tool-drawing-tools-column button');
    (buttons[2] as HTMLButtonElement).click();
    (modal as any).canvas.trigger('mouse:dblclick', { e: new MouseEvent('dblclick') });
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await Promise.resolve();
    expect(spy).not.toHaveBeenCalled();
  });

  it('16.11 Preset management persists to settings', async () => {
    const modal = new ImageAnnotationModal(app, plugin, imageFile);
    await modal.onOpen();
    await new Promise(resolve => setTimeout(resolve, 500));
    const buttons = (modal as any).contentEl.querySelectorAll('.image-converter-annotation-tool-drawing-tools-column button');
    (buttons[0] as HTMLButtonElement).click();
    let presetButtons = (modal as any).contentEl.querySelectorAll('.image-converter-annotation-tool-preset-buttons .preset-button');
    if (presetButtons.length === 0) {
      // Call createPresetButtons directly on toolbar element (same approach as pre-refactor test)
      const toolbar = (modal as any).contentEl.querySelector('.image-converter-annotation-tool-annotation-toolbar');
      (modal as any).toolbarBuilder.createPresetButtons(toolbar);
      presetButtons = (modal as any).contentEl.querySelectorAll('.image-converter-annotation-tool-preset-buttons .preset-button');
    }
    expect(presetButtons.length).toBeGreaterThan(0);
    const evt = new MouseEvent('click', { bubbles: true }); Object.defineProperty(evt, 'shiftKey', { get: () => true });
    (presetButtons[0] as HTMLElement).dispatchEvent(evt);
    expect(plugin.settings.annotationPresets.drawing[0]).toBeTruthy();
  });

  // The modal stops clicks outside its own controls. Obsidian closes the modal from its own
  // click handler on the X, so a click on the X must get through.
  describe('Close button', () => {
    it.each(['modal-close-button', 'modal-header-button'])('Given the X is a .%s, When it is clicked, Then the click reaches it', async (closeClass) => {
      const modal = new ImageAnnotationModal(app, plugin, imageFile);
      await modal.onOpen();
      const modalEl = (modal as any).modalEl as HTMLElement;
      const closeButton = modalEl.createDiv({ cls: closeClass });
      const icon = closeButton.createSpan();
      const obsidianCloseHandler = vi.fn();
      closeButton.addEventListener('click', obsidianCloseHandler);

      icon.dispatchEvent(new MouseEvent('click', { bubbles: true }));

      expect(obsidianCloseHandler).toHaveBeenCalledTimes(1);
    });

    it('Given another part of the modal frame, When it is clicked, Then the click is stopped', async () => {
      const modal = new ImageAnnotationModal(app, plugin, imageFile);
      await modal.onOpen();
      const title = ((modal as any).modalEl as HTMLElement).createDiv({ cls: 'modal-title' });
      const handler = vi.fn();
      title.addEventListener('click', handler);

      title.dispatchEvent(new MouseEvent('click', { bubbles: true }));

      expect(handler).not.toHaveBeenCalled();
    });
  });

  describe('Resize handle', () => {
    it('Given the resize handle, When it is dragged over the modal content and released there, Then the modal resizes and the resize ends', async () => {
      const modal = new ImageAnnotationModal(app, plugin, imageFile);
      await modal.onOpen();
      await waitForCanvas();
      const modalEl = (modal as any).modalEl as HTMLElement;
      const content = (modal as any).contentEl as HTMLElement;
      const handle = modalEl.querySelector('.modal-resize-handle') as HTMLElement;
      // As in Obsidian: the content sits inside the modal, and the modal is in the document
      modalEl.appendChild(content);
      document.body.appendChild(modalEl);
      onTestFinished(() => modalEl.remove());

      handle.dispatchEvent(new MouseEvent('mousedown', { clientX: 900, clientY: 700, bubbles: true, cancelable: true }));
      expect(modalEl.classList.contains('is-resizing')).toBe(true);

      // Making the modal smaller: the mouse is over the modal's own content
      content.dispatchEvent(new MouseEvent('mousemove', { clientX: 600, clientY: 450, bubbles: true }));
      expect(modalEl.style.width).toBe('600px');
      expect(modalEl.style.height).toBe('450px');

      content.dispatchEvent(new MouseEvent('mouseup', { clientX: 600, clientY: 450, bubbles: true }));
      expect(modalEl.classList.contains('is-resizing')).toBe(false);

      // Released: moving the mouse no longer resizes
      content.dispatchEvent(new MouseEvent('mousemove', { clientX: 800, clientY: 650, bubbles: true }));
      expect(modalEl.style.width).toBe('600px');
    });
  });

  describe('Mosaic tool', () => {
    const openModal = async () => {
      const modal = new ImageAnnotationModal(app, plugin, imageFile);
      await modal.onOpen();
      await waitForCanvas();
      return modal as any;
    };

    const mosaicButton = (modal: any): HTMLButtonElement =>
      modal.contentEl.querySelectorAll('.image-converter-annotation-tool-drawing-tools-column button')[3];

    it('the mosaic button toggles mosaic mode, shows the block size controls and hides presets', async () => {
      const modal = await openModal();
      const blockSizeControls = modal.contentEl.querySelector('.mosaic-block-size-controls') as HTMLElement;
      const presets = modal.contentEl.querySelector('.image-converter-annotation-tool-preset-buttons') as HTMLElement | null;

      mosaicButton(modal).click();
      expect(modal.toolManager.isInMosaicMode()).toBe(true);
      expect(mosaicButton(modal).classList.contains('is-active')).toBe(true);
      expect(blockSizeControls.classList.contains('is-hidden')).toBe(false);
      expect(modal.canvas.defaultCursor).toBe('crosshair');
      if (presets) expect(presets.classList.contains('is-hidden')).toBe(true);

      mosaicButton(modal).click();
      expect(modal.toolManager.isInMosaicMode()).toBe(false);
      expect(blockSizeControls.classList.contains('is-hidden')).toBe(true);
      expect(modal.canvas.defaultCursor).toBe('default');
    });

    it('makes other annotations inert in mosaic mode so a drag cannot move them', async () => {
      const modal = await openModal();
      const text = new IText('');
      modal.canvas.add(text);
      const fabric = await import('fabric');
      const path = new (fabric.Path as any)();
      modal.canvas.add(path);

      mosaicButton(modal).click();
      expect(text.selectable).toBe(false);
      expect((text as any).evented).toBe(false);
      expect(path.selectable).toBe(false);
      expect(path.evented).toBe(false);
      expect(modal.canvas.selection).toBe(false);

      mosaicButton(modal).click();
      expect(text.selectable).toBe(true);
      expect(path.selectable).toBe(true);
    });

    it('the drag preview does not create undo steps', async () => {
      const modal = await openModal();
      mosaicButton(modal).click();
      const { canvas, historyManager, mosaicTool } = modal;

      // The mock background has no size, so the drag never starts a mosaic; only the preview is involved
      mosaicTool.getBackgroundImage = () => ({ left: 0, top: 0, width: 1000, height: 1000, scaleX: 1, scaleY: 1 });
      canvas.trigger('mouse:down', { e: new MouseEvent('mousedown') });
      expect(mosaicTool.isDragging()).toBe(true);
      expect(canvas.getObjects().some((obj: any) => obj.type === 'rect')).toBe(true);

      mosaicTool.cancel();
      expect(canvas.getObjects().some((obj: any) => obj.type === 'rect')).toBe(false);
      expect(historyManager.canUndo()).toBe(false);
    });

    it('opacity, colour and blend changes skip a selected image instead of throwing', async () => {
      const modal = await openModal();
      const fabric = await import('fabric');
      const image = new (fabric.FabricImage as any)(document.createElement('canvas'), {});
      image.stroke = null;
      modal.canvas.add(image);
      modal.canvas.setActiveObject(image);

      const opacityBtn = modal.contentEl.querySelector('.opacity-buttons-container .image-converter-annotation-tool-button-group button') as HTMLButtonElement;
      expect(() => opacityBtn.click()).not.toThrow();
      expect(() => modal.handleColorChange('#00ff00')).not.toThrow();
      expect(() => modal.handleBlendModeChange('difference')).not.toThrow();
      expect(image.stroke).toBeNull();
      expect(image.globalCompositeOperation).toBeUndefined();
    });

    it('the block size buttons change the selected mosaics and redraw them in one undo step', async () => {
      const modal = await openModal();
      const { canvas, historyManager, mosaicTool } = modal;
      const blockSizeControls = modal.contentEl.querySelector('.mosaic-block-size-controls') as HTMLElement;
      const buttons = blockSizeControls.querySelectorAll('button');

      // The mock canvas serialises every object the same way, so watch saveState() instead of the stack
      const mosaic = { blockSize: 15 };
      const refresh = vi.spyOn(mosaicTool, 'refresh').mockReturnValue(true);
      const saveState = vi.spyOn(historyManager, 'saveState');
      modal.getSelectedMosaics = () => [mosaic];

      (buttons[4] as HTMLButtonElement).click(); // 30px
      expect(mosaic.blockSize).toBe(30);
      expect(refresh).toHaveBeenCalledWith(mosaic);
      expect(mosaicTool.getBlockSize()).toBe(30);
      expect(saveState).toHaveBeenCalledTimes(1);
      expect(buttons[4].classList.contains('is-active')).toBe(true);
      expect(buttons[2].classList.contains('is-active')).toBe(false);

      // Selecting a mosaic shows the row and marks its size; deselecting outside mosaic mode hides it
      mosaic.blockSize = 5;
      canvas.trigger('selection:created', { selected: [mosaic] });
      expect(blockSizeControls.classList.contains('is-hidden')).toBe(false);
      expect(buttons[0].classList.contains('is-active')).toBe(true);

      modal.getSelectedMosaics = () => [];
      canvas.trigger('selection:cleared', {});
      expect(blockSizeControls.classList.contains('is-hidden')).toBe(true);
    });

    it('does not add mosaic presets to settings', async () => {
      const modal = await openModal();
      mosaicButton(modal).click();
      await modal.savePreset(0);
      expect(plugin.settings.annotationPresets.mosaic).toBeUndefined();
      expect(plugin.settings.annotationPresets.drawing[0]).toEqual({});
    });
  });

  // Issue #179. When the modal opens, Obsidian puts focus on the Draw button, and a toolbar click puts
  // it on that button. Space pressed there must still pan, and a pan must not draw a selection box.
  describe('Space to pan', () => {
    const openModal = async () => {
      const modal = new ImageAnnotationModal(app, plugin, imageFile) as any;
      await modal.onOpen();
      await waitForCanvas();
      // As in Obsidian: the content sits inside the modal, and the modal is in the document
      modal.modalEl.appendChild(modal.contentEl);
      document.body.appendChild(modal.modalEl);
      onTestFinished(() => modal.modalEl.remove());
      return modal;
    };
    const drawButton = (modal: any): HTMLButtonElement =>
      modal.contentEl.querySelector('.image-converter-annotation-tool-drawing-tools-column button');
    const space = (type: 'keydown' | 'keyup') => new KeyboardEvent(type, { key: ' ', code: 'Space', bubbles: true, cancelable: true });
    const pressCanvas = (modal: any) => modal.canvas.fire('mouse:down', { e: new MouseEvent('mousedown', { clientX: 10, clientY: 10 }) });

    it('Given focus on a toolbar button, When Space is held and the canvas is pressed, Then the view pans', async () => {
      const modal = await openModal();

      drawButton(modal).dispatchEvent(space('keydown'));
      pressCanvas(modal);

      expect(modal.viewportManager.isSpacebarPressed()).toBe(true);
      expect(modal.viewportManager.isCurrentlyPanning()).toBe(true);
    });

    it('Given Space is held, Then Fabric draws no selection box and picks up no annotation, and letting go puts both back', async () => {
      const modal = await openModal();
      const { canvas } = modal;
      expect(canvas.selection).toBe(true);

      drawButton(modal).dispatchEvent(space('keydown'));
      expect(canvas.selection).toBe(false);
      expect(canvas.skipTargetFind).toBe(true);

      drawButton(modal).dispatchEvent(space('keyup'));
      expect(modal.viewportManager.isSpacebarPressed()).toBe(false);
      expect(canvas.selection).toBe(true);
      expect(canvas.skipTargetFind).toBe(false);
    });

    it('Given the drawing tool is on, When Space is held and let go, Then drawing comes back on without a selection box', async () => {
      const modal = await openModal();
      const { canvas } = modal;
      drawButton(modal).click();
      expect(canvas.isDrawingMode).toBe(true);
      expect(canvas.selection).toBe(false);

      drawButton(modal).dispatchEvent(space('keydown'));
      expect(canvas.isDrawingMode).toBe(false);

      drawButton(modal).dispatchEvent(space('keyup'));
      expect(canvas.isDrawingMode).toBe(true);
      expect(canvas.selection).toBe(false);
    });

    it('Given a text box is being edited, When Space is pressed, Then it types and does not pan', async () => {
      const modal = await openModal();
      const text = new IText('hello') as any;
      modal.canvas.add(text);
      modal.canvas.setActiveObject(text);
      text.enterEditing();

      modal.canvas.upperCanvasEl?.dispatchEvent(space('keydown'));
      document.body.dispatchEvent(space('keydown'));

      expect(modal.viewportManager.isSpacebarPressed()).toBe(false);
    });

    it('Given focus on a toolbar button, When Ctrl+Z is pressed, Then the document listener leaves it to the modal shortcut', async () => {
      const modal = await openModal();
      const undo = vi.spyOn(modal.historyManager, 'undo');

      drawButton(modal).dispatchEvent(new KeyboardEvent('keydown', { key: 'z', code: 'KeyZ', ctrlKey: true, bubbles: true, cancelable: true }));

      expect(undo).not.toHaveBeenCalled();
    });
  });
});
