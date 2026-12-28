/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unnecessary-type-assertion */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import ImageConverterPlugin from '../../../src/main';
import { ImageAlignment } from '../../../src/ImageAlignment';
import { ConfirmDialog } from '../../../src/settings/modals/ConfirmDialog';
import { fakeApp, fakeTFile, fakeVault, fakePluginManifest, makeObsidianAppResourcePath } from '../../factories/obsidian';
import { Component, FileSystemAdapter, Menu, Platform } from 'obsidian';
import { makePngBytes, makeWebpBytes } from '../../factories/image';
import { failNextImageLoad, setMockImageSize } from '../../helpers/test-setup';
import { DEFAULT_SETTINGS } from '../../../src/settings/defaults';

// Record Notice messages so tests can assert on user-facing feedback
const noticeMessages = vi.hoisted(() => [] as string[]);
vi.mock('obsidian', async (importOriginal) => {
  const actual = await importOriginal<typeof import('obsidian')>();
  class RecordingNotice extends (actual as any).Notice {
    constructor(message: string, timeout?: number) {
      super(message, timeout);
      noticeMessages.push(message);
    }
  }
  return { ...actual, Notice: RecordingNotice };
});

// Mock modules that are constructed by ContextMenu actions. Each is given its implementation when it
// is made, which mockReset keeps: one set with mockImplementation would be gone after the first test.
vi.mock('../../../src/window/ConvertWindow', () => ({
  ConvertWindow: vi.fn(function windowMock() { return { open: vi.fn() }; })
}));
vi.mock('../../../src/ImageAnnotation', () => ({
  ImageAnnotationModal: vi.fn(function windowMock() { return { open: vi.fn() }; })
}));
// The menu asks the real cropSaveFormat which images Crop/rotate/flip can save
vi.mock('../../../src/Crop', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/Crop')>()),
  Crop: vi.fn(function windowMock() { return { open: vi.fn() }; })
}));

let contextMenuCls: any;

function setupImg(wrapClass = 'markdown-preview-view') {
  document.body.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.className = wrapClass;
  const img = document.createElement('img');
  img.src = 'imgs/pic.jpg';
  wrap.appendChild(img);
  document.body.appendChild(wrap);
  return img;
}

function setupLivePreviewImage() {
  document.body.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.className = 'markdown-source-view';
  const embed = document.createElement('div');
  embed.className = 'internal-embed image-embed';
  embed.tabIndex = -1;
  const imageWrapper = document.createElement('div');
  imageWrapper.className = 'image-wrapper';
  const img = document.createElement('img');
  img.src = 'imgs/pic.jpg';
  const corner = document.createElement('div');
  corner.className = 'image-resize-corner';
  imageWrapper.appendChild(img);
  imageWrapper.appendChild(corner);
  embed.appendChild(imageWrapper);
  wrap.appendChild(embed);
  document.body.appendChild(wrap);
  return { wrap, embed, imageWrapper, img, corner };
}

describe('ContextMenu integration (14.1–14.6)', () => {
  let app: any;
  let plugin: any;

beforeEach(async () => {
    const note = fakeTFile({ path: 'n1.md', name: 'n1.md', extension: 'md' });
    // Load ContextMenu after mocks are registered
    contextMenuCls = (await import('../../../src/ContextMenu')).ContextMenu;
    const vault = fakeVault({ files: [note] });
    app = fakeApp({ vault });

    // Use plugin manifest factory when available
    const manifest = fakePluginManifest
      ? fakePluginManifest({ id: 'image-converter', name: 'Image Converter' })
      : ({ id: 'image-converter', dir: '/plugins/image-converter' } as any);

    plugin = new ImageConverterPlugin(app as any, manifest as any);
    plugin.manifest = manifest as any;
    plugin.settings = {
      enableContextMenu: true,
      isImageAlignmentEnabled: true,
      disableObsidianImageSelectionOnClick: false
    } as any;
    plugin.supportedImageFormats = { isExcalidrawImage: () => false } as any; // default: not Excalidraw
  });

  describe('14.1 Document listener registration', () => {
    it('registers document listeners on construction', () => {
      const spy = vi.spyOn(document, 'addEventListener');
      const ctx = new contextMenuCls(app as any, plugin, {} as any, {} as any);
      expect(spy).toHaveBeenCalledWith('pointerdown', expect.any(Function), true);
      expect(spy).toHaveBeenCalledWith('mousedown', expect.any(Function), true);
      expect(spy).toHaveBeenCalledWith('contextmenu', expect.any(Function), true);
      (ctx as any).onunload?.();
    });

    it('registers context menu listeners for popout documents when a workspace window opens', () => {
      let onWindowOpen: ((workspaceWindow: unknown, win: { document: Document }) => void) | undefined;
      (app.workspace.on as any) = vi.fn((eventName: string, callback: any) => {
        if (eventName === 'window-open') onWindowOpen = callback;
        return { eventName, callback };
      });

      const ctx = new contextMenuCls(app as any, plugin, {} as any, {} as any);
      const popoutDocument = document.implementation.createHTMLDocument('popout');
      const addSpy = vi.spyOn(popoutDocument, 'addEventListener');

      onWindowOpen?.({} as any, { document: popoutDocument });

      expect(addSpy).toHaveBeenCalledWith('pointerdown', expect.any(Function), true);
      expect(addSpy).toHaveBeenCalledWith('mousedown', expect.any(Function), true);
      expect(addSpy).toHaveBeenCalledWith('contextmenu', expect.any(Function), true);
      expect(addSpy).toHaveBeenCalledWith('click', expect.any(Function), undefined);
      (ctx as any).onunload?.();
    });
  });

  describe('14.2 Visibility and scope', () => {
    it('shows menu on images in markdown views only', () => {
      const showSpy = vi.spyOn((Menu as any).prototype, 'showAtMouseEvent');
      const img = setupImg('markdown-preview-view');
      (app.workspace.getActiveViewOfType as any) = vi.fn(() => ({ getViewType: () => 'markdown' }));
const ctx = new contextMenuCls(app as any, plugin, { getImagePath: () => null } as any, {} as any);

      img.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      expect(showSpy).toHaveBeenCalled();

      showSpy.mockClear();

      const outsideImg = setupImg('not-a-markdown-view');
      (app.workspace.getActiveViewOfType as any) = vi.fn(() => ({ getViewType: () => 'other' }));
      outsideImg.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      expect(showSpy).not.toHaveBeenCalled();
      (ctx as any).onunload?.();
    });

    it('hides the previous image context menu before opening a replacement', () => {
      const showSpy = vi
        .spyOn((Menu as any).prototype, 'showAtMouseEvent')
        .mockImplementation(function (this: any) { return this; });
      const hideSpy = vi.spyOn((Menu as any).prototype, 'hide');
      const img = setupImg('markdown-preview-view');
      (app.workspace.getActiveViewOfType as any) = vi.fn(() => ({ getViewType: () => 'markdown' }));
      (app.workspace.getActiveFile as any) = vi.fn(() => fakeTFile({ path: 'n1.md', name: 'n1.md', extension: 'md' }));
      const ctx = new contextMenuCls(app as any, plugin, { getImagePath: () => null } as any, {} as any);

      try {
        img.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
        img.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));

        expect(showSpy).toHaveBeenCalledTimes(2);
        expect(hideSpy).toHaveBeenCalledTimes(1);
      } finally {
        (ctx as any).onunload?.();
        showSpy.mockRestore();
        hideSpy.mockRestore();
      }
    });

    it('suppresses native image focus on right mouse down and clears image embed focus before opening the custom context menu when click override is enabled', () => {
      const showSpy = vi.spyOn((Menu as any).prototype, 'showAtMouseEvent');
      plugin.settings.disableObsidianImageSelectionOnClick = true;
      (app.workspace.getActiveViewOfType as any) = vi.fn(() => ({ getViewType: () => 'markdown' }));
      const { corner, embed } = setupLivePreviewImage();
      const blurSpy = vi.spyOn(embed, 'blur');

      const ctx = new contextMenuCls(app as any, plugin, {} as any, {} as any);
      const prevented = corner.dispatchEvent(new MouseEvent('mousedown', { button: 2, bubbles: true, cancelable: true }));
      corner.dispatchEvent(new MouseEvent('contextmenu', { button: 2, bubbles: true, cancelable: true }));

      expect(prevented).toBe(false);
      expect(showSpy).toHaveBeenCalled();
      expect(blurSpy).toHaveBeenCalled();
      (ctx as any).onunload?.();
    });

    it('negative cases: does not show for Excalidraw images', () => {
      const showSpy = vi.spyOn((Menu as any).prototype, 'showAtMouseEvent');
      (app.workspace.getActiveViewOfType as any) = vi.fn(() => ({ getViewType: () => 'markdown' }));
      plugin.supportedImageFormats = { isExcalidrawImage: () => true } as any; // force excalidraw detection
      const img = setupImg('markdown-preview-view');

      const ctx = new contextMenuCls(app as any, plugin, {} as any, {} as any);
      img.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      expect(showSpy).not.toHaveBeenCalled();
      (ctx as any).onunload?.();
    });

    it('negative cases: does not show in Canvas view', () => {
      const showSpy = vi.spyOn((Menu as any).prototype, 'showAtMouseEvent');
      (app.workspace.getActiveViewOfType as any) = vi.fn(() => ({ getViewType: () => 'canvas' }));
      plugin.supportedImageFormats = { isExcalidrawImage: () => false } as any;
      const img = setupImg('markdown-preview-view');

      new contextMenuCls(app as any, plugin, {} as any, {} as any);
      img.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      expect(showSpy).not.toHaveBeenCalled();
    });

    it('negative cases: does not show for non-image targets', () => {
      const showSpy = vi.spyOn((Menu as any).prototype, 'showAtMouseEvent');
      (app.workspace.getActiveViewOfType as any) = vi.fn(() => ({ getViewType: () => 'markdown' }));
      const ctx = new contextMenuCls(app as any, plugin, {} as any, {} as any);
      const div = document.createElement('div');
      document.body.appendChild(div);
      div.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      expect(showSpy).not.toHaveBeenCalled();
      (ctx as any).onunload?.();
    });

    it('negative cases: leaves a highlight\'s colour dot, an <img> in a Live Preview widget, to Obsidian (#446)', () => {
      const showSpy = vi.spyOn((Menu as any).prototype, 'showAtMouseEvent');
      showSpy.mockClear();
      plugin.settings.disableObsidianImageSelectionOnClick = true;
      (app.workspace.getActiveViewOfType as any) = vi.fn(() => ({ getViewType: () => 'markdown' }));
      document.body.innerHTML = '';
      const view = document.createElement('div');
      view.className = 'markdown-source-view';
      const content = view.createDiv({ cls: 'cm-content' });
      const line = content.createDiv({ cls: 'cm-line' });
      const widget = line.createSpan({ cls: 'cm-highlight-color-widget' });
      const dot = document.createElement('img');
      dot.className = 'highlight-swatch';
      dot.src = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>';
      widget.appendChild(dot);
      document.body.appendChild(view);

      const ctx = new contextMenuCls(app as any, plugin, {} as any, {} as any);
      try {
        const pressed = dot.dispatchEvent(new MouseEvent('mousedown', { button: 2, bubbles: true, cancelable: true }));
        const opened = dot.dispatchEvent(new MouseEvent('contextmenu', { button: 2, bubbles: true, cancelable: true }));

        // Neither event is taken: Obsidian opens its own editor menu
        expect(pressed).toBe(true);
        expect(opened).toBe(true);
        expect(showSpy).not.toHaveBeenCalled();
      } finally {
        (ctx as any).onunload?.();
      }
    });

    it('shows for an HTML <img> tag, which Live Preview draws in a span.cm-html-embed (#402)', () => {
      const showSpy = vi.spyOn((Menu as any).prototype, 'showAtMouseEvent');
      showSpy.mockClear();
      (app.workspace.getActiveViewOfType as any) = vi.fn(() => ({ getViewType: () => 'markdown' }));
      plugin.supportedImageFormats = { isExcalidrawImage: () => false } as any;
      document.body.innerHTML = '';
      const view = document.createElement('div');
      view.className = 'markdown-source-view';
      const content = view.createDiv({ cls: 'cm-content' });
      const line = content.createDiv({ cls: 'cm-line' });
      const html = line.createSpan({ cls: 'cm-html-embed' });
      const tag = document.createElement('img');
      tag.src = 'data:image/png;base64,iVBORw0KGgo=';
      html.appendChild(tag);
      document.body.appendChild(view);

      const ctx = new contextMenuCls(app as any, plugin, {} as any, {} as any);
      try {
        const opened = tag.dispatchEvent(new MouseEvent('contextmenu', { button: 2, bubbles: true, cancelable: true }));

        // The plugin takes the right-click and opens its image menu, not Obsidian's editor menu
        expect(opened).toBe(false);
        expect(showSpy).toHaveBeenCalledTimes(1);
      } finally {
        (ctx as any).onunload?.();
        showSpy.mockRestore();
      }
    });
  });

  describe('14.3/14.4 Actions', () => {
    it('Convert/compress opens the convert window for the file the image shows', () => {
      const img = setupImg();
      (app.workspace.getActiveViewOfType as any) = vi.fn(() => ({
        getViewType: () => 'markdown',
        file: fakeTFile({ path: 'n1.md', name: 'n1.md', extension: 'md' }),
        containerEl: document.body,
      }));
      const file = fakeTFile({ path: 'imgs/pic.jpg', name: 'pic.jpg', extension: 'jpg' });
      ((app.vault as any).getFiles as any).mockReturnValue([file]);
      (app.vault as any).getResourcePath = vi.fn((f: any) => makeObsidianAppResourcePath(f.path));
      img.src = makeObsidianAppResourcePath('imgs/pic.jpg');

      const openSpy = vi.spyOn(plugin, 'openConvertWindow');
      const ctx = new contextMenuCls(app as any, plugin, {} as any, {} as any);
      const evt = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
      img.dispatchEvent(evt);

      expect(openSpy).toHaveBeenCalledWith({ type: 'image', file });
      (ctx as any).onunload?.();
    });

    it('Annotate opens ImageAnnotationModal for the file the image shows', async () => {
      const img = setupImg();
      (app.workspace.getActiveViewOfType as any) = vi.fn(() => ({
        getViewType: () => 'markdown',
        file: fakeTFile({ path: 'n1.md', name: 'n1.md', extension: 'md' }),
        containerEl: document.body,
      }));
      const file = fakeTFile({ path: 'imgs/pic.jpg', name: 'pic.jpg', extension: 'jpg' });
      ((app.vault as any).getFiles as any).mockReturnValue([file]);
      (app.vault as any).getResourcePath = vi.fn((f: any) => makeObsidianAppResourcePath(f.path));
      img.src = makeObsidianAppResourcePath('imgs/pic.jpg');

      const mod = await import('../../../src/ImageAnnotation');
      const modalSpy = vi.spyOn(mod as any, 'ImageAnnotationModal');
      const ctx = new contextMenuCls(app as any, plugin, {} as any, {} as any);
      img.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));

expect(modalSpy).toHaveBeenCalled();
      const [[, , thirdArg]] = modalSpy.mock.calls as unknown[][];
      expect((thirdArg as any).path).toBe('imgs/pic.jpg');
      (ctx as any).onunload?.();
    });
  });

  // The three items found the image's file by its name alone, preferring one whose path started with
  // the note's folder: they opened, and could save over, another image of that name.
  describe('The windows open the image that was right-clicked', () => {
    const WINDOWS = [
      { title: 'Convert/compress', module: '../../../src/window/ConvertWindow', exportName: 'ConvertWindow' },
      { title: 'Crop/rotate/flip', module: '../../../src/Crop', exportName: 'Crop' },
      { title: 'Annotate image', module: '../../../src/ImageAnnotation', exportName: 'ImageAnnotationModal' },
    ];

    /** Right-clicks an image with this address in notes/n1.md, with these files in the vault. */
    async function rightClick(window: typeof WINDOWS[number], address: string, paths: string[]) {
      const img = setupImg();
      img.src = address;
      const note = fakeTFile({ path: 'notes/n1.md', name: 'n1.md', extension: 'md' });
      (app.workspace.getActiveViewOfType as any) = vi.fn(() => ({ getViewType: () => 'markdown', file: note, containerEl: document.body }));
      const files = paths.map((path) => fakeTFile({ path, name: path.split('/').pop(), extension: 'png' }));
      ((app.vault as any).getFiles as any).mockReturnValue(files);
      (app.vault as any).getResourcePath = vi.fn((f: any) => makeObsidianAppResourcePath(f.path));
      const mod = await import(window.module);
      const opened = vi.spyOn(mod as any, window.exportName);
      opened.mockClear();
      noticeMessages.length = 0;
      // the other items find nothing for a web address either
      const ctx = new contextMenuCls(app as any, plugin, { getImagePath: () => null } as any, {} as any);
      img.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      (ctx as any).onunload?.();
      return (opened.mock.calls as unknown[][]).map((args) => (args[1] as any)?.path ?? (args[2] as any)?.path ?? (args[2] as any)?.file?.path);
    }

    it.each(WINDOWS)('Given an image in assets/ and one of the same name beside the note, When $title is chosen, Then it opens the one in assets/', async (window) => {
      const opened = await rightClick(window, makeObsidianAppResourcePath('assets/pic.png'), ['notes/pic.png', 'assets/pic.png']);

      expect(opened).toEqual(['assets/pic.png']);
    });

    it.each(WINDOWS)('Given a web image and a vault image of its name, When $title is chosen, Then no window opens and a notice says why', async (window) => {
      const opened = await rightClick(window, 'https://example.com/photos/pic.png', ['imgs/pic.png']);

      expect(opened).toEqual([]);
      expect(noticeMessages).toContain('Unable to find "pic.png" in the vault');
    });
  });

  // Save wrote PNG under the image's own name for a format a canvas cannot write: an SVG no
  // longer opened, a GIF lost its animation, and an AVIF became a much larger PNG.
  describe('Crop/rotate/flip is offered only for images it can save in their own format', () => {
    const wasMobile = Platform.isMobile;
    afterEach(() => { Platform.isMobile = wasMobile; });

    /** Right-clicks the vault image at this path, picks every item, and tells what Crop/rotate/flip did. */
    async function rightClick(path: string, settings: Record<string, unknown> = {}) {
      const img = setupImg();
      img.src = makeObsidianAppResourcePath(path);
      const note = fakeTFile({ path: 'notes/n1.md', name: 'n1.md', extension: 'md' });
      (app.workspace.getActiveViewOfType as any) = vi.fn(() => ({ getViewType: () => 'markdown', file: note, containerEl: document.body }));
      const name = path.split('/').pop()!;
      ((app.vault as any).getFiles as any).mockReturnValue([fakeTFile({ path, name, extension: name.split('.').pop() })]);
      (app.vault as any).getResourcePath = vi.fn((f: any) => makeObsidianAppResourcePath(f.path));
      Object.assign(plugin.settings, settings);
      const mod = await import('../../../src/Crop');
      const opened = vi.spyOn(mod as any, 'Crop');
      opened.mockClear();
      noticeMessages.length = 0;
      const shown = vi.spyOn(Menu.prototype, 'showAtMouseEvent');
      const ctx = new contextMenuCls(app as any, plugin, { getImagePath: () => null } as any, {} as any);
      img.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      (ctx as any).onunload?.();
      const menu = shown.mock.contexts[0] as unknown as Menu;
      shown.mockRestore();
      return {
        offered: (menu as any).items.some((item: any) => item.title === 'Crop/rotate/flip'),
        opened: opened.mock.calls as unknown[][],
        notices: [...noticeMessages],
      };
    }

    it.each(['pic.svg', 'pic.gif', 'pic.bmp', 'pic.tiff'])('Given %s, When right-clicked, Then the menu has no Crop/rotate/flip', async (name) => {
      const { offered, opened } = await rightClick(`imgs/${name}`);

      expect(offered).toBe(false);
      expect(opened).toEqual([]);
    });

    it.each(['pic.png', 'pic.jpg', 'pic.JPEG', 'pic.webp'])('Given %s, When Crop/rotate/flip is chosen, Then it opens', async (name) => {
      const { offered, opened } = await rightClick(`imgs/${name}`);

      expect(offered).toBe(true);
      expect(opened.map((args) => (args[1] as any).path)).toEqual([`imgs/${name}`]);
    });

    it('Given an AVIF image and no FFmpeg path, When Crop/rotate/flip is chosen, Then it does not open, and a notice says to set FFmpeg first', async () => {
      const { offered, opened, notices } = await rightClick('imgs/pic.avif', { ffmpegExecutablePath: '' });

      expect(offered).toBe(true);
      expect(opened).toEqual([]);
      expect(notices.some((notice) => notice.includes('saves AVIF images with FFmpeg'))).toBe(true);
    });

    it('Given an AVIF image and FFmpeg set in Convert/compress, When the dialog saves it, Then it is encoded with that FFmpeg and its AVIF settings', async () => {
      const processImage = vi.fn(async () => new ArrayBuffer(4));
      plugin.imageProcessor = { processImage };

      const { opened } = await rightClick('imgs/pic.avif', {
        ffmpegExecutablePath: '',
        ffmpegCrf: 23,
        singleImageModalSettings: { ffmpegExecutablePath: '/usr/bin/ffmpeg', ffmpegCrf: 30, ffmpegPreset: 'slow' },
      });
      expect(opened).toHaveLength(1);
      const png = new Blob([new Uint8Array([1])], { type: 'image/png' });
      await (opened[0][3] as any).encodeAvif(png);

      const [file, format, , , resizeMode, , , , , , preset] = (processImage.mock.calls[0] as unknown[]);
      expect((file as File).type).toBe('image/png');
      expect(format).toBe('AVIF');
      expect(resizeMode).toBe('None');
      expect(preset).toMatchObject({ outputFormat: 'AVIF', ffmpegExecutablePath: '/usr/bin/ffmpeg', ffmpegCrf: 30, ffmpegPreset: 'slow' });
    });

    it("encodes with the preset's FFmpeg when it goes with the preset's encoder", async () => {
      const processImage = vi.fn(async () => new ArrayBuffer(4));
      plugin.imageProcessor = { processImage };
      const own = { ffmpegExecutablePath: '/own/ffmpeg', detectedEncoder: 'av1_nvenc' };
      const { opened } = await rightClick('imgs/pic.avif', {
        ...DEFAULT_SETTINGS,
        conversionPresets: [{ ...DEFAULT_SETTINGS.conversionPresets[0], name: 'AVIF', outputFormat: 'AVIF', ...own }],
        ffmpegExecutablePath: '/usr/bin/ffmpeg',
        detectedEncoder: 'libsvtav1',
        lastUsedConversions: { image: { preset: 'conversion:AVIF', edited: false, options: DEFAULT_SETTINGS.conversionPresets[0], patterns: '' } },
      });
      await (opened[0][3] as any).encodeAvif(new Blob([new Uint8Array([1])], { type: 'image/png' }));

      expect((processImage.mock.calls[0] as unknown[])[10]).toMatchObject(own);
    });

    it('uses current preset values for an unedited Last used image conversion', async () => {
      const processImage = vi.fn(async () => new ArrayBuffer(4));
      plugin.imageProcessor = { processImage };
      const avif = DEFAULT_SETTINGS.conversionPresets.find((preset) => preset.outputFormat === 'AVIF')!;
      const conversionPreset = { ...avif, name: 'AVIF', ffmpegExecutablePath: '/usr/bin/ffmpeg', ffmpegCrf: 30, ffmpegPreset: 'slow', detectedEncoder: undefined };
      const { opened } = await rightClick('imgs/pic.avif', {
        ...DEFAULT_SETTINGS,
        globalPresets: [],
        selectedGlobalPreset: '',
        selectedConversionPreset: 'AVIF',
        conversionPresets: [conversionPreset],
        ffmpegExecutablePath: '',
        lastUsedConversions: {
          image: {
            preset: 'conversion:AVIF', edited: false,
            options: { ...conversionPreset, ffmpegCrf: 10, ffmpegPreset: 'fast' }, patterns: '',
          },
        },
      });

      expect(opened).toHaveLength(1);
      await (opened[0][3] as any).encodeAvif(new Blob([new Uint8Array([1])], { type: 'image/png' }));
      const preset = (processImage.mock.calls[0] as unknown[])[10];
      expect(preset).toMatchObject({ ffmpegCrf: 30, ffmpegPreset: 'slow' });
    });

    it('Given an AVIF image on mobile, which has no FFmpeg, When right-clicked, Then the menu has no Crop/rotate/flip', async () => {
      Platform.isMobile = true;

      const { offered } = await rightClick('imgs/pic.avif', { ffmpegExecutablePath: '/usr/bin/ffmpeg' });

      expect(offered).toBe(false);
    });
  });

  describe('14.5 Alignment options gating', () => {
    it('calls alignment options when enabled; not when disabled', () => {
      const alignmentSpy = vi.fn();
      plugin.ImageAlignmentManager = { addAlignmentOptionsToContextMenu: alignmentSpy } as any;

      const img = setupImg('markdown-preview-view');
      (app.workspace.getActiveViewOfType as any) = vi.fn(() => ({ getViewType: () => 'markdown' }));
      (app.workspace.getActiveFile as any) = vi.fn(() => fakeTFile({ path: 'n1.md', name: 'n1.md', extension: 'md' }));
      const ctx = new contextMenuCls(app as any, plugin, {} as any, {} as any);

      // enabled => called
      img.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      expect(alignmentSpy).toHaveBeenCalled();

      // disable and try again
      alignmentSpy.mockClear();
      plugin.settings.isImageAlignmentEnabled = false;
      img.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      expect(alignmentSpy).not.toHaveBeenCalled();
      (ctx as any).onunload?.();
    });
  });

  // A native menu shows only its items' titles, so the panel's fields were a blank row in one (#215)
  describe('Native menus', () => {
    let ctx: any;

    afterEach(() => {
      (Menu as any).useNativeMenu = false;
      ctx?.unload();
    });

    it.each([
      ['on', true],
      ['never changed, which Obsidian takes as on on macOS', null],
    ])('Given "Native menus" is %s, When an image is right-clicked, Then its menu and submenu are Obsidian\'s own, with the fields', (_name, stored) => {
      (Menu as any).useNativeMenu = true;
      app.vault.getConfig = vi.fn((key: string) => (key === 'nativeMenus' ? stored : ''));
      const showSpy = vi.spyOn((Menu as any).prototype, 'showAtMouseEvent').mockReturnThis();
      const alignment = new ImageAlignment(app as any, plugin, { getImageAlignment: () => null } as any);
      plugin.ImageAlignmentManager = alignment as any;
      (app.workspace.getActiveViewOfType as any) = vi.fn(() => ({ getViewType: () => 'markdown' }));
      (app.workspace.getActiveFile as any) = vi.fn(() => fakeTFile({ path: 'n1.md', name: 'n1.md', extension: 'md' }));
      ctx = new contextMenuCls(app as any, plugin, { getImagePath: () => 'imgs/pic.jpg' } as any, {} as any);

      setupImg().dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));

      expect(showSpy).toHaveBeenCalledTimes(1);
      const menu = showSpy.mock.contexts[0] as any;
      const align = menu.items.find((item: any) => item.title === 'Align image');
      expect(menu.useNativeMenu).toBe(false);
      expect(align.submenu.items.map((item: any) => item.title)).toContain('Center');
      expect(align.submenu.useNativeMenu).toBe(false);
      // The mock's items have no element to draw the fields in, so the panel is its title alone
      expect(menu.items[0].title).toBe('Image tools');
    });
  });

  describe('Caption input gating', () => {
    it('removes the caption input from the image tools panel when captions are disabled', () => {
      plugin.settings.enableImageCaptions = false;

      const ctx = new contextMenuCls(app as any, plugin, { getImagePath: () => 'imgs/pic.jpg' } as any, {} as any);
      const menuItems: Array<{ dom: HTMLElement; setTitle: any }> = [];
      const menu = {
        addItem(cb: (item: any) => void) {
          const item = { dom: document.createElement('div'), setTitle: vi.fn() };
          cb(item);
          menuItems.push(item);
          return this;
        },
        registerDomEvent(el: HTMLElement, event: string, handler: EventListener) {
          el.addEventListener(event, handler);
        },
        register: vi.fn()
      } as any;

      ctx.addRenameAndMoveInputs(menu, document.createElement('img'), fakeTFile({ path: 'n1.md', name: 'n1.md', extension: 'md' }) as any);

      expect(menuItems).toHaveLength(1);
      expect(menuItems[0].dom.querySelector('#image-converter-caption-input')).toBeNull();
      expect(menuItems[0].dom.querySelector('#image-converter-width-input')).not.toBeNull();
      (ctx as any).onunload?.();
    });

    it('shows the caption input in the image tools panel when captions are enabled', () => {
      plugin.settings.enableImageCaptions = true;

      const ctx = new contextMenuCls(app as any, plugin, { getImagePath: () => 'imgs/pic.jpg' } as any, {} as any);
      const menuItems: Array<{ dom: HTMLElement; setTitle: any }> = [];
      const menu = {
        addItem(cb: (item: any) => void) {
          const item = { dom: document.createElement('div'), setTitle: vi.fn() };
          cb(item);
          menuItems.push(item);
          return this;
        },
        registerDomEvent(el: HTMLElement, event: string, handler: EventListener) {
          el.addEventListener(event, handler);
        },
        register: vi.fn()
      } as any;

      ctx.addRenameAndMoveInputs(menu, document.createElement('img'), fakeTFile({ path: 'n1.md', name: 'n1.md', extension: 'md' }) as any);

      expect(menuItems).toHaveLength(1);
      expect(menuItems[0].dom.querySelector('#image-converter-caption-input')).not.toBeNull();
      (ctx as any).onunload?.();
    });
  });

  describe('Open with default app', () => {
    const imageFile = () => fakeTFile({ path: 'imgs/pic.jpg', name: 'pic.jpg', extension: 'jpg' });

    function setupDesktopApp(files: any[]) {
      app.vault = fakeVault({ files });
      app.vault.adapter = new FileSystemAdapter('/vault');
      app.openWithDefaultApp = vi.fn(async () => {});
    }

    beforeEach(() => {
      noticeMessages.length = 0;
    });

    it('opens a vault image through app.openWithDefaultApp, skipping the unknown file prompt', async () => {
      setupDesktopApp([imageFile()]);
      const ctx = new contextMenuCls(app as any, plugin, { getImagePath: () => 'imgs/pic.jpg' } as any, {} as any);

      await ctx.openImageWithDefaultApp(document.createElement('img'));

      expect(app.openWithDefaultApp).toHaveBeenCalledWith('imgs/pic.jpg', true);
      expect(noticeMessages).toEqual([]);
      (ctx as any).onunload?.();
    });

    it('shows a notice and does not open anything when the image path cannot be resolved', async () => {
      setupDesktopApp([imageFile()]);
      const ctx = new contextMenuCls(app as any, plugin, { getImagePath: () => null } as any, {} as any);

      await ctx.openImageWithDefaultApp(document.createElement('img'));

      expect(app.openWithDefaultApp).not.toHaveBeenCalled();
      expect(noticeMessages).toEqual(['Cannot open with default app: image is not a file in this vault']);
      (ctx as any).onunload?.();
    });

    it('shows a notice for images embedded from outside the vault instead of opening a vault-prefixed path', async () => {
      setupDesktopApp([imageFile()]);
      // getImagePath returns the OS path for app:// images outside the vault
      const ctx = new contextMenuCls(app as any, plugin, { getImagePath: () => 'C:/pics/outside.png' } as any, {} as any);

      await ctx.openImageWithDefaultApp(document.createElement('img'));

      expect(app.openWithDefaultApp).not.toHaveBeenCalled();
      expect(noticeMessages).toEqual(['Cannot open with default app: image is not a file in this vault']);
      (ctx as any).onunload?.();
    });

    it('shows a notice when the vault is not on a local file system', async () => {
      setupDesktopApp([imageFile()]);
      app.vault.adapter = {};
      const ctx = new contextMenuCls(app as any, plugin, { getImagePath: () => 'imgs/pic.jpg' } as any, {} as any);

      await ctx.openImageWithDefaultApp(document.createElement('img'));

      expect(app.openWithDefaultApp).not.toHaveBeenCalled();
      expect(noticeMessages).toEqual(['Open with default app is not available in this version of Obsidian']);
      (ctx as any).onunload?.();
    });

    it('shows a notice when app.openWithDefaultApp is missing', async () => {
      setupDesktopApp([imageFile()]);
      delete app.openWithDefaultApp;
      const ctx = new contextMenuCls(app as any, plugin, { getImagePath: () => 'imgs/pic.jpg' } as any, {} as any);

      await ctx.openImageWithDefaultApp(document.createElement('img'));

      expect(noticeMessages).toEqual(['Open with default app is not available in this version of Obsidian']);
      (ctx as any).onunload?.();
    });

    it('shows a failure notice when opening throws', async () => {
      setupDesktopApp([imageFile()]);
      app.openWithDefaultApp = vi.fn(async () => { throw new Error('boom'); });
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const ctx = new contextMenuCls(app as any, plugin, { getImagePath: () => 'imgs/pic.jpg' } as any, {} as any);

      await ctx.openImageWithDefaultApp(document.createElement('img'));

      expect(noticeMessages).toEqual(['Failed to open with default app']);
      expect(errorSpy).toHaveBeenCalled();
      (ctx as any).onunload?.();
    });
  });

  describe('Mobile gating (Phase 9: 25.4/25.5)', () => {
    it('does not add desktop-only items when Platform.isMobile=true', async () => {
      // Arrange
      Platform.isMobile = true;
      const ctx = new contextMenuCls(app as any, plugin, {} as any, {} as any);

      const openInNewWindowSpy = vi.spyOn(ctx as any, 'addOpenInNewWindowMenuItem');
      const cutImageSpy = vi.spyOn(ctx as any, 'addCutImageMenuItem');
      const openWithDefaultAppSpy = vi.spyOn(ctx as any, 'addOpenWithDefaultAppMenuItem');

      const img = document.createElement('img');
      img.setAttribute('src', '/images/a.png');
      const active = fakeTFile({ path: 'notes/n.md' });

      // Act
      (ctx as any).createContextMenuItems({ addSeparator: () => {}, addItem: () => {} } as any, img, active as any, new MouseEvent('contextmenu'));

      // Assert
      expect(openInNewWindowSpy).not.toHaveBeenCalled();
      expect(openWithDefaultAppSpy).not.toHaveBeenCalled();
      expect(cutImageSpy).not.toHaveBeenCalled();

      // Cleanup
      Platform.isMobile = false;
      (ctx as any).onunload?.();
    });
  });

  describe('14.6 Unregistration/cleanup', () => {
    it('removes document listener on unload', () => {
      const addSpy = vi.spyOn(document, 'addEventListener');
      const removeSpy = vi.spyOn(document, 'removeEventListener');

      const ctx = new contextMenuCls(app as any, plugin, {} as any, {} as any);
      expect(addSpy).toHaveBeenCalledWith('contextmenu', expect.any(Function), true);

      // Simulate cleanup via component onunload
      (ctx as any).onunload?.();

      // We cannot easily assert the specific handler function, but removeEventListener should be called
      expect(removeSpy).toHaveBeenCalled();
    });
  });
});

describe('14.7–14.10 ContextMenu caption edit in tables (pipe escaping)', () => {
  let app: any;
  let plugin: any;
  let contextMenuCls: any;

  beforeEach(async () => {
    const note = fakeTFile({ path: 'n1.md', name: 'n1.md', extension: 'md' });
    contextMenuCls = (await import('../../../src/ContextMenu')).ContextMenu;
    const vault = fakeVault({ files: [note] });
    app = fakeApp({ vault });

    const manifest = fakePluginManifest
      ? fakePluginManifest({ id: 'image-converter', name: 'Image Converter' })
      : ({ id: 'image-converter', dir: '/plugins/image-converter' } as any);

    plugin = new ImageConverterPlugin(app as any, manifest as any);
    plugin.manifest = manifest as any;
    plugin.settings = { enableContextMenu: true, isImageAlignmentEnabled: true } as any;
    plugin.supportedImageFormats = { isExcalidrawImage: () => false } as any;
  });

  const countUnescapedPipes = (str: string) => {
    let count = 0;
    for (let i = 0; i < str.length; i++) {
      if (str[i] === '|' && (i === 0 || str[i - 1] !== '\\')) count++;
    }
    return count;
  };

  describe('14.7 [I] Wiki-style link in table: delimiter pipes ESCAPED to prevent column split', () => {
    it('escapes wiki-link delimiter pipes in tables because table parser runs before wikilink parser', async () => {
      // Arrange
      const ctx = new contextMenuCls(app as any, plugin, {} as any, {} as any);
      const mockEditor = {
        lineCount: () => 1,
        // Input: table row with wikilink
        getLine: (_n: number) => '| ![[image.webp|caption|100x100]] |',
        setLine: vi.fn(),
      };
      const match = {
        lineNumber: 0,
        line: '| ![[image.webp|caption|100x100]] |',
        fullMatch: '![[image.webp|caption|100x100]]',
        index: 2,
      };

      // Act
      const result = await (ctx as any).updateImageLinkWithDimensions(
        mockEditor,
        match,
        'Hello',
        '282',
        '212'
      );

      // Assert
      // Wikilink delimiter pipes MUST be escaped in tables to prevent table column split
      // ImageCaptionManager will strip the trailing backslash from rendered caption
      expect(result).toContain('![[image.webp\\|Hello\\|282x212]]');
      // Table has only 2 unescaped pipes (table delimiters), wikilink pipes are escaped
      expect(countUnescapedPipes(result)).toBe(2);

      (ctx as any).onunload?.();
    });
  });

  describe('14.8 [I] Markdown-style link in table: delimiter pipe escaped (table-safe)', () => {
    it('escapes markdown image delimiter pipe so the table does not gain extra columns', async () => {
      // Arrange
      const ctx = new contextMenuCls(app as any, plugin, {} as any, {} as any);
      const mockEditor = {
        lineCount: () => 1,
        // already table-safe input form
        getLine: (_n: number) => '| ![caption\\|100x100](image.webp) |',
        setLine: vi.fn(),
      };
      const match = {
        lineNumber: 0,
        line: '| ![caption\\|100x100](image.webp) |',
        fullMatch: '![caption\\|100x100](image.webp)',
        index: 2,
      };

      // Act
      const result = await (ctx as any).updateImageLinkWithDimensions(
        mockEditor,
        match,
        'Hello',
        '300',
        '200'
      );

      // Assert
      expect(result).toContain('![Hello\\|300x200](image.webp)');
      expect(countUnescapedPipes(result)).toBe(2);

      (ctx as any).onunload?.();
    });
  });

  describe('14.9 [I] Non-table context: do not escape delimiter pipes', () => {
    it('keeps standard (unescaped) delimiters outside tables', async () => {
      // Arrange
      const ctx = new contextMenuCls(app as any, plugin, {} as any, {} as any);
      const mockEditor = {
        lineCount: () => 1,
        getLine: (_n: number) => '![[image.webp|caption|100x100]]',
        setLine: vi.fn(),
      };
      const match = {
        lineNumber: 0,
        line: '![[image.webp|caption|100x100]]',
        fullMatch: '![[image.webp|caption|100x100]]',
        index: 0,
      };

      // Act
      const result = await (ctx as any).updateImageLinkWithDimensions(
        mockEditor,
        match,
        'Hello',
        '282',
        '212'
      );

      // Assert
      expect(result).toContain('![[image.webp|Hello|282x212]]');
      expect(result).not.toContain('\\|');

      (ctx as any).onunload?.();
    });
  });

  describe('14.10 [I] Caption loading: escaped pipes within caption unescaped for display', () => {
    it('loads caption containing escaped pipe character and unescapes \\| for display', async () => {
      // Arrange
      const note = fakeTFile({ path: 'n1.md', name: 'n1.md', extension: 'md' });
      (app.workspace.getActiveFile as any) = vi.fn(() => note);

      const mockEditor = {
        lineCount: () => 1,
        // Wikilink in table: delimiter pipes are NOT escaped (wikilinks are self-contained)
        // Only the pipe INSIDE the caption "Hello|World" is escaped as \|
        getLine: (_n: number) => '| ![[image.webp|Hello\\|World|282x212]] |',
      };

      (app.workspace.getActiveViewOfType as any) = vi.fn(() => ({ editor: mockEditor }));

      const img = document.createElement('img');
      const folderAndFilenameManagement = { getImagePath: () => 'image.webp' } as any;
      const ctx = new contextMenuCls(app as any, plugin, folderAndFilenameManagement, {} as any);

      // Act
      const caption = await (ctx as any).loadCurrentCaption(img, note);
      const dims = await (ctx as any).loadCurrentDimensions(img, note);

      // Assert
      // Caption should have the escaped pipe unescaped for display
      expect(caption).toBe('Hello|World');
      expect(dims).toEqual({ width: '282', height: '212' });

      (ctx as any).onunload?.();
    });
  });

  describe('14.11 [I] Caption loading: width-only dimension not returned as caption', () => {
    it('given wiki-style link with width-only dimension (e.g., |450), when loading caption, then returns empty string', async () => {
      // Arrange
      const note = fakeTFile({ path: 'n1.md', name: 'n1.md', extension: 'md' });
      (app.workspace.getActiveFile as any) = vi.fn(() => note);

      const mockEditor = {
        lineCount: () => 1,
        // Width-only dimension: ![[path|450]] (no caption, no height)
        getLine: (_n: number) => '![[_attachments/Pasted image 20251004160543.webp|450]]',
      };

      (app.workspace.getActiveViewOfType as any) = vi.fn(() => ({ editor: mockEditor }));

      const img = document.createElement('img');
      const folderAndFilenameManagement = { getImagePath: () => '_attachments/Pasted image 20251004160543.webp' } as any;
      const ctx = new contextMenuCls(app as any, plugin, folderAndFilenameManagement, {} as any);

      // Act
      const caption = await (ctx as any).loadCurrentCaption(img, note);
      const dims = await (ctx as any).loadCurrentDimensions(img, note);

      // Assert
      // Bug: caption incorrectly returns "450" because isDimensions check uses /\d+x\d+/ (requires both width and height)
      // Expected: caption should be empty, dimensions should have width=450 and height=""
      expect(caption).toBe('');
      expect(dims).toEqual({ width: '450', height: '' });

      (ctx as any).onunload?.();
    });
  });

  describe('14.12 [I] Caption loading: numeric caption with dimensions', () => {
    it('given wiki-style link with numeric caption and dimensions (e.g., |100|450), when loading, then caption returns "100" and dimensions returns width=450', async () => {
      // Arrange
      const note = fakeTFile({ path: 'n1.md', name: 'n1.md', extension: 'md' });
      (app.workspace.getActiveFile as any) = vi.fn(() => note);

      const mockEditor = {
        lineCount: () => 1,
        // Numeric caption with dimension: ![[path|100|450]] where 100 is caption, 450 is width
        getLine: (_n: number) => '![[_attachments/Pasted image 20251004160543.webp|100|450]]',
      };

      (app.workspace.getActiveViewOfType as any) = vi.fn(() => ({ editor: mockEditor }));

      const img = document.createElement('img');
      const folderAndFilenameManagement = { getImagePath: () => '_attachments/Pasted image 20251004160543.webp' } as any;
      const ctx = new contextMenuCls(app as any, plugin, folderAndFilenameManagement, {} as any);

      // Act
      const caption = await (ctx as any).loadCurrentCaption(img, note);
      const dims = await (ctx as any).loadCurrentDimensions(img, note);

      // Assert
      // Bug: caption returns "" because isDimensions("100") is true, so it's mistakenly treated as dimension
      // Expected: when third part exists and is dimension, second part is ALWAYS caption regardless of format
      expect(caption).toBe('100');
      expect(dims).toEqual({ width: '450', height: '' });

      (ctx as any).onunload?.();
    });
  });

  describe('14.13 [I] Caption loading: width-only dimension in table not returned as caption', () => {
    it('given wiki-style link in table with width-only dimension (e.g., |450), when loading caption, then returns empty string', async () => {
      // Arrange
      const note = fakeTFile({ path: 'n1.md', name: 'n1.md', extension: 'md' });
      (app.workspace.getActiveFile as any) = vi.fn(() => note);

      const mockEditor = {
        lineCount: () => 1,
        // Table row with wiki-style link and width-only dimension (delimiter NOT escaped for wikilinks)
        getLine: (_n: number) => '| ![[_attachments/Pasted image 20251002174642.webp|450]] |',
      };

      (app.workspace.getActiveViewOfType as any) = vi.fn(() => ({ editor: mockEditor }));

      const img = document.createElement('img');
      const folderAndFilenameManagement = { getImagePath: () => '_attachments/Pasted image 20251002174642.webp' } as any;
      const ctx = new contextMenuCls(app as any, plugin, folderAndFilenameManagement, {} as any);

      // Act
      const caption = await (ctx as any).loadCurrentCaption(img, note);
      const dims = await (ctx as any).loadCurrentDimensions(img, note);

      // Assert
      // Caption should be empty (450 is a dimension, not a caption)
      // Dimensions should have width=450
      expect(caption).toBe('');
      expect(dims).toEqual({ width: '450', height: '' });

      (ctx as any).onunload?.();
    });
  });

  describe('14.14 [I] Caption loading: Obsidian-escaped wikilink format in tables', () => {
    it('given wikilink with Obsidian-escaped delimiters (\\|), when loading caption, then correctly parses caption and dimensions', async () => {
      // Arrange
      // This tests the case where Obsidian has auto-escaped the pipes in a table
      // The file contains: ![[path\|caption\|450]] (escaped format)
      const note = fakeTFile({ path: 'n1.md', name: 'n1.md', extension: 'md' });
      (app.workspace.getActiveFile as any) = vi.fn(() => note);

      const mockEditor = {
        lineCount: () => 1,
        // Obsidian-escaped format in table (all delimiters escaped)
        getLine: (_n: number) => '| ![[image.webp\\|sample\\|450]] |',
      };

      (app.workspace.getActiveViewOfType as any) = vi.fn(() => ({ editor: mockEditor }));

      const img = document.createElement('img');
      const folderAndFilenameManagement = { getImagePath: () => 'image.webp' } as any;
      const ctx = new contextMenuCls(app as any, plugin, folderAndFilenameManagement, {} as any);

      // Act
      const caption = await (ctx as any).loadCurrentCaption(img, note);
      const dims = await (ctx as any).loadCurrentDimensions(img, note);

      // Assert
      // Should correctly parse the escaped format
      expect(caption).toBe('sample');
      expect(dims).toEqual({ width: '450', height: '' });

      (ctx as any).onunload?.();
    });
  });

  describe('14.15 [I] Caption update in table with pipe in caption content', () => {
    it('given wiki-style link in table with caption containing pipe, when caption updated, then ALL pipes are escaped', async () => {
      // Arrange
      const ctx = new contextMenuCls(app as any, plugin, {} as any, {} as any);
      const mockEditor = {
        lineCount: () => 1,
        getLine: (_n: number) => '| ![[image.webp]] |',
        setLine: vi.fn(),
      };
      const match = {
        lineNumber: 0,
        line: '| ![[image.webp]] |',
        fullMatch: '![[image.webp]]',
        index: 2,
      };

      // Act - update caption to "Hello|World" (caption contains a pipe)
      const result = await (ctx as any).updateImageLinkWithDimensions(
        mockEditor,
        match,
        'Hello|World',
        '300',
        '200'
      );

      // Assert
      // Both delimiter pipes AND the caption content pipe are escaped
      expect(result).toContain('![[image.webp\\|Hello\\|World\\|300x200]]');
      // Only 2 unescaped pipes (table delimiters)
      expect(countUnescapedPipes(result)).toBe(2);

      (ctx as any).onunload?.();
    });
  });

  describe('14.16 [I] Add dimensions to bare wikilink in table (no extra columns)', () => {
    it('given bare wikilink in table, when only dimensions added (no caption), then table structure preserved via escaped pipe', async () => {
      // Arrange
      // BUG: Adding width to a bare link in table caused extra column:
      // Input:  | ![[path.webp]] | became | ![[path.webp | 450]] | (broken)
      // FIX: Escape the pipe to prevent table column split
      const ctx = new contextMenuCls(app as any, plugin, {} as any, {} as any);
      const mockEditor = {
        lineCount: () => 1,
        // Bare link in table - no caption, no dimensions
        getLine: (_n: number) => '| ![[_attachments/Pasted image 20251004160543.webp]] |',
        setLine: vi.fn(),
      };
      const match = {
        lineNumber: 0,
        line: '| ![[_attachments/Pasted image 20251004160543.webp]] |',
        fullMatch: '![[_attachments/Pasted image 20251004160543.webp]]',
        index: 2,
      };

      // Act - add only dimensions (450), no caption
      const result = await (ctx as any).updateImageLinkWithDimensions(
        mockEditor,
        match,
        '', // empty caption
        '450',
        ''
      );

      // Assert
      // Pipe must be escaped to prevent table column split
      expect(result).toContain('![[_attachments/Pasted image 20251004160543.webp\\|450]]');
      // Should NOT have unescaped pipe in wikilink (that would break table)
      expect(result).not.toContain('webp|450');
      // Table should have only 2 unescaped pipes (table delimiters)
      expect(countUnescapedPipes(result)).toBe(2);

      (ctx as any).onunload?.();
    });
  });
});

/**
 * An editor with a CodeMirror view. Obsidian's setLine() and replaceRange() scroll the text cursor into
 * view, so with the cursor at the top of the note, the note jumped there from the image.
 */
function makeEditor(text: string) {
  let doc = text;
  const lines = () => doc.split('\n');
  const dispatch = vi.fn((spec: any) => {
    const changes = [].concat(spec.changes).sort((a: any, b: any) => b.from - a.from);
    for (const change of changes as any[]) doc = `${doc.slice(0, change.from)}${change.insert}${doc.slice(change.to)}`;
  });
  return {
    lineCount: () => lines().length,
    getLine: (n: number) => lines()[n],
    getValue: () => doc,
    posToOffset: ({ line, ch }: { line: number; ch: number }) =>
      line >= lines().length ? doc.length : lines().slice(0, line).reduce((sum, l) => sum + l.length + 1, 0) + ch,
    setLine: vi.fn(),
    replaceRange: vi.fn(),
    cm: { dispatch },
    text: () => doc,
  };
}

describe('14.17 ContextMenu changes the note without scrolling it', () => {
  let app: any;
  let plugin: any;
  let contextMenuCls: any;
  const note = fakeTFile({ path: 'n1.md', name: 'n1.md', extension: 'md' });

  beforeEach(async () => {
    contextMenuCls = (await import('../../../src/ContextMenu')).ContextMenu;
    const vault = fakeVault({ files: [note] });
    app = fakeApp({ vault });
    const manifest = fakePluginManifest({ id: 'image-converter', name: 'Image Converter' });
    plugin = new ImageConverterPlugin(app as any, manifest as any);
    plugin.manifest = manifest as any;
    plugin.settings = { enableContextMenu: true, isImageAlignmentEnabled: false } as any;
    plugin.supportedImageFormats = { isExcalidrawImage: () => false } as any;
  });

  it('14.17.1 Cut and Delete remove the link without scrolling', async () => {
    const ctx = new contextMenuCls(app as any, plugin, {} as any, {} as any);
    const editor = makeEditor('The cursor is here.\nsee ![[pic.jpg|400]] here\n![[pic.jpg]]');

    await (ctx as any).removeImageLinkFromEditor(editor, 1, editor.getLine(1), '![[pic.jpg|400]]', false);
    await (ctx as any).removeImageLinkFromEditor(editor, 2, editor.getLine(2), '![[pic.jpg]]', false);

    expect(editor.text()).toBe('The cursor is here.\nsee here\n');
    for (const [spec] of editor.cm.dispatch.mock.calls) expect(spec.scrollIntoView).toBeUndefined();
    expect(editor.replaceRange).not.toHaveBeenCalled();
    (ctx as any).onunload?.();
  });

  it('14.17.2 The size field writes the new width without scrolling', async () => {
    const folderAndFilenameManagement = { getImagePath: () => 'pic.jpg' };
    const ctx = new contextMenuCls(app as any, plugin, folderAndFilenameManagement as any, {} as any);
    const editor = makeEditor('The cursor is here.\n\n![[pic.jpg|400]]\n');
    app.workspace.getActiveViewOfType = () => ({ editor, getMode: () => 'source' });
    app.workspace.getActiveFile = () => note;
    const input = (value: string) => Object.assign(document.createElement('input'), { value });
    const img = document.createElement('img');

    await (ctx as any).handleDimensionsAndCaptionUpdate({ hide: vi.fn() }, null, input('300'), input(''), img, note, true);

    expect(editor.text()).toBe('The cursor is here.\n\n![[pic.jpg|300]]\n');
    expect(editor.cm.dispatch).toHaveBeenCalled();
    for (const [spec] of editor.cm.dispatch.mock.calls) expect(spec.scrollIntoView).toBeUndefined();
    expect(editor.setLine).not.toHaveBeenCalled();
    (ctx as any).onunload?.();
  });
});

describe('14.18 The caption and size fields change only the right-clicked image\'s link (#284)', () => {
  let app: any;
  let plugin: any;
  let contextMenuCls: any;
  const note = fakeTFile({ path: 'n1.md', name: 'n1.md', extension: 'md' });

  beforeEach(async () => {
    contextMenuCls = (await import('../../../src/ContextMenu')).ContextMenu;
    const vault = fakeVault({ files: [note] });
    app = fakeApp({ vault });
    const manifest = fakePluginManifest({ id: 'image-converter', name: 'Image Converter' });
    plugin = new ImageConverterPlugin(app as any, manifest as any);
    plugin.manifest = manifest as any;
    plugin.settings = { enableContextMenu: true, isImageAlignmentEnabled: false } as any;
    plugin.supportedImageFormats = { isExcalidrawImage: () => false } as any;
  });

  // The menu for the image at imagePath, in a note holding text
  function menuFor(imagePath: string, text: string, mode: 'source' | 'preview' = 'source') {
    const ctx = new contextMenuCls(app as any, plugin, { getImagePath: () => imagePath } as any, {} as any);
    const editor = makeEditor(text);
    app.workspace.getActiveViewOfType = () => ({ editor, getMode: () => mode, file: note });
    app.workspace.getActiveFile = () => note;
    return { ctx, editor };
  }
  const input = (value: string) => Object.assign(document.createElement('input'), { value });
  const confirm = (ctx: any, caption: string | null, width: string, height: string) =>
    ctx.handleDimensionsAndCaptionUpdate({ hide: vi.fn() }, caption === null ? null : input(caption), input(width), input(height), document.createElement('img'));

  it('14.18.1 a new caption for the second of two images on one line leaves the first one\'s', async () => {
    const { ctx, editor } = menuFor('b.webp', 'Top\n![[a.webp|Ship|250x233]] ![[b.webp|Pastafarian|250x233]]');

    await confirm(ctx, 'Flying Spaghetti', '250', '233');

    expect(editor.text()).toBe('Top\n![[a.webp|Ship|250x233]] ![[b.webp|Flying Spaghetti|250x233]]');
    (ctx as any).onunload?.();
  });

  it('14.18.2 a new size for the first of two images on one line leaves the second one\'s, with captions off', async () => {
    const { ctx, editor } = menuFor('a.webp', 'Before ![[a.webp|Ship|250x233]] middle ![[b.webp|Pastafarian|320x240]] after');

    await confirm(ctx, null, '300', '');

    expect(editor.text()).toBe('Before ![[a.webp|Ship|300]] middle ![[b.webp|Pastafarian|320x240]] after');
    (ctx as any).onunload?.();
  });

  it('14.18.3 a Markdown link beside a wiki link: only the Markdown one changes', async () => {
    const { ctx, editor } = menuFor('md.png', '![[wiki.png|Wiki caption|200]] ![Markdown caption|200](md.png)');

    await confirm(ctx, 'New caption', '200', '');

    expect(editor.text()).toBe('![[wiki.png|Wiki caption|200]] ![New caption|200](md.png)');
    (ctx as any).onunload?.();
  });

  it('14.18.4 a wiki link beside a Markdown link: only the wiki one changes', async () => {
    const { ctx, editor } = menuFor('wiki.png', '![Markdown caption|200](md.png) ![[wiki.png|Wiki caption|200]]');

    await confirm(ctx, 'New caption', '200', '');

    expect(editor.text()).toBe('![Markdown caption|200](md.png) ![[wiki.png|New caption|200]]');
    (ctx as any).onunload?.();
  });

  it('14.18.5 the same image twice on one line: both links change, each in its place', async () => {
    const { ctx, editor } = menuFor('twice.png', 'x ![[twice.png|One|200]] y ![[twice.png|Two|150]] z');
    const matches = await (ctx as any).findImageMatches(editor, 'twice.png', false);
    expect(matches).toHaveLength(2);

    await (ctx as any).applyLinkUpdates(editor, matches, 'Both', '300', '');

    expect(editor.text()).toBe('x ![[twice.png|Both|300]] y ![[twice.png|Both|300]] z');
    expect(editor.cm.dispatch).toHaveBeenCalledTimes(1);
    (ctx as any).onunload?.();
  });

  it('14.18.6 an image whose file name ends another\'s is not taken for it', async () => {
    const { ctx, editor } = menuFor('img/antipasta.png', '![[antipasta.png|Antipasta|200]]\n\n![[pasta.png|Pasta|200]]\n![Pasta](pasta.png)\n![[img/antipasta.png]]');

    const matches = await (ctx as any).findImageMatches(editor, 'img/antipasta.png', false);

    expect(matches.map((found: any) => found.fullMatch)).toEqual(['![[antipasta.png|Antipasta|200]]', '![[img/antipasta.png]]']);
    (ctx as any).onunload?.();
  });

  it('14.18.7 a ./ Markdown link is found once, so the menu does not ask about two links', async () => {
    const { ctx, editor } = menuFor('pic.png', '![Caption](./pic.png)');

    const matches = await (ctx as any).findImageMatches(editor, 'pic.png', false);

    expect(matches).toHaveLength(1);
    (ctx as any).onunload?.();
  });

  it('14.18.8 a Markdown link that gives only a width keeps its caption when its size changes', async () => {
    const { ctx, editor } = menuFor('k.png', '![Kept caption|200](k.png)');
    expect((ctx as any).getCaptionFromFullMatch('![Kept caption|200](k.png)', false)).toBe('Kept caption');

    await confirm(ctx, null, '300', '225');

    expect(editor.text()).toBe('![Kept caption|300x225](k.png)');
    (ctx as any).onunload?.();
  });

  // A Markdown link's path was read up to its first ")", so the menu found no link to an image whose
  // name has brackets (#377) or whose path is in <…> (#447): the size and caption fields, Cut and
  // Delete image and link did nothing to it
  describe.each([
    { what: 'a name with brackets, as Obsidian links it (#377)', target: 'img/Shot%20(1).png' },
    { what: 'a path in <…> (#447)', target: '<img/Shot (1).png>' },
    { what: 'a title', target: 'img/Shot%20(1).png "A title"' },
    { what: 'escaped brackets', target: 'img/Shot%20\\(1\\).png' },
  ])('14.18.10 a Markdown link with $what', ({ target }) => {
    const other = '![Other|200](img/Shot%20(10).png)';

    it('is found, whole, and the link beside it is not', async () => {
      const link = `![Caption|200](${target})`;
      const { ctx, editor } = menuFor('img/Shot (1).png', `Top\nx ${link} ${other}`);

      const matches = await (ctx as any).findImageMatches(editor, 'img/Shot (1).png', false);

      expect(matches.map((found: any) => [found.fullMatch, found.index])).toEqual([[link, 2]]);
      (ctx as any).onunload?.();
    });

    it('shows its caption and size, and a new caption and size keep its path as written', async () => {
      const { ctx, editor } = menuFor('img/Shot (1).png', `Top\nx ![Caption|200](${target}) ${other}`);
      const [match] = await (ctx as any).findImageMatches(editor, 'img/Shot (1).png', false);
      expect((ctx as any).getCaptionFromFullMatch(match.fullMatch, false)).toBe('Caption');
      const rightClicked = document.createElement('img');
      app.workspace.getActiveViewOfType = () => ({ editor, getMode: () => 'source', file: note });
      expect(await (ctx as any).loadCurrentDimensions(rightClicked, note)).toEqual({ width: '200', height: '' });

      await confirm(ctx, 'New caption', '300', '225');

      expect(editor.text()).toBe(`Top\nx ![New caption|300x225](${target}) ${other}`);
      (ctx as any).onunload?.();
    });
  });

  // What follows "#" in a link, such as the #invert Obsidian inverts an image for in dark themes, was read
  // as part of the file's name, so the menu found no link to the image
  describe.each([
    { what: 'a wikilink with #invert', link: '![[img/Shot.png#invert|Caption|200]]', want: '![[img/Shot.png#invert|New caption|300x225]]' },
    { what: 'a wikilink to the name alone with another #…', link: '![[Shot.png#part|Caption|200]]', want: '![[Shot.png#part|New caption|300x225]]' },
    { what: 'a Markdown link with #invert', link: '![Caption|200](img/Shot.png#invert)', want: '![New caption|300x225](img/Shot.png#invert)' },
    { what: 'a Markdown link from ./ with #invert', link: '![Caption|200](./img/Shot.png#invert)', want: '![New caption|300x225](./img/Shot.png#invert)' },
    { what: 'a wikilink with #invert in a table', before: '| ', after: ' | ![[Other.png#invert\\|200]] |', link: '![[Shot.png#invert\\|Caption\\|200]]', want: '![[Shot.png#invert\\|New caption\\|300x225]]' },
  ])('14.18.11 $what', ({ before = 'x ', after = ' ![[Other.png#invert|200]]', link, want }) => {
    it('is found, whole, and a new caption and size keep its #…', async () => {
      const { ctx, editor } = menuFor('img/Shot.png', `Top\n${before}${link}${after}`);

      const matches = await (ctx as any).findImageMatches(editor, 'img/Shot.png', false);
      expect(matches.map((found: any) => [found.fullMatch, found.index])).toEqual([[link, before.length]]);

      await confirm(ctx, 'New caption', '300', '225');

      expect(editor.text()).toBe(`Top\n${before}${want}${after}`);
      (ctx as any).onunload?.();
    });
  });

  it('14.18.12 a web image\'s link is found by its whole address, its #… too', async () => {
    const { ctx, editor } = menuFor('img/Shot.png', '![One](https://example.com/a.png#one) ![Two](https://example.com/a.png#two)');

    const matches = await (ctx as any).findImageMatches(editor, null, true, 'https://example.com/a.png#two');

    expect(matches.map((found: any) => found.fullMatch)).toEqual(['![Two](https://example.com/a.png#two)']);
    (ctx as any).onunload?.();
  });

  // A "%" that is not an escape, in the image's path or in any link of the note, threw "URI malformed"
  it.each([
    ['a wikilink to a name with a %', 'img/50% off.png', '![[50% off.png|200]]'],
    ['a Markdown link to a name with a %, as Obsidian writes it', 'img/50% off.png', '![](img/50%%20off.png)'],
    ['a Markdown link to a name with an encoded %', 'img/50% off.png', '![](img/50%25%20off.png)'],
    ['a link beside one to a name with a %', 'img/Shot.png', '![[Shot.png|200]]'],
  ])('14.18.13 %s is found', async (_what, imagePath, link) => {
    const { ctx, editor } = menuFor(imagePath, `![[100%.png]]\n${link}\n![](img/100%.png)`);

    const matches = await (ctx as any).findImageMatches(editor, imagePath, false);

    expect(matches.map((found: any) => found.fullMatch)).toEqual([link]);
    (ctx as any).onunload?.();
  });

  it('14.18.9 in Reading view the change goes to the note\'s file, which Reading view shows, not to its editor', async () => {
    const text = 'Top\r\n![[a.webp|Ship|250x233]] ![[b.webp|Pastafarian|250x233]]\r\n';
    const { ctx, editor } = menuFor('b.webp', 'Top\n![[a.webp|Ship|250x233]] ![[b.webp|Pastafarian|250x233]]\n', 'preview');
    let saved = text;
    app.vault.process = vi.fn(async (_file: unknown, change: (data: string) => string) => {
      saved = change(saved);
      return saved;
    });

    await confirm(ctx, 'Flying Spaghetti', '250', '233');

    expect(app.vault.process).toHaveBeenCalledWith(note, expect.any(Function));
    expect(saved).toBe('Top\r\n![[a.webp|Ship|250x233]] ![[b.webp|Flying Spaghetti|250x233]]\r\n');
    expect(editor.cm.dispatch).not.toHaveBeenCalled();
    (ctx as any).onunload?.();
  });
});

describe('14.18b The size field changes an image\'s HTML <img> tags, and a data: URL\'s links (#402)', () => {
  let app: any;
  let plugin: any;
  let contextMenuCls: any;
  const note = fakeTFile({ path: 'n1.md', name: 'n1.md', extension: 'md' });
  const DATA = 'data:image/png;base64,iVBORw0KGgo=';

  beforeEach(async () => {
    contextMenuCls = (await import('../../../src/ContextMenu')).ContextMenu;
    const vault = fakeVault({ files: [note] });
    app = fakeApp({ vault });
    const manifest = fakePluginManifest({ id: 'image-converter', name: 'Image Converter' });
    plugin = new ImageConverterPlugin(app as any, manifest as any);
    plugin.manifest = manifest as any;
    plugin.settings = { enableContextMenu: true, isImageAlignmentEnabled: false, enableImageCaptions: true } as any;
    plugin.supportedImageFormats = { isExcalidrawImage: () => false } as any;
  });

  // The menu for an image drawn with src, which is a vault file at imagePath or none, in a note holding text
  function menuFor(src: string, imagePath: string | null, text: string, mode: 'source' | 'preview' = 'source') {
    const ctx = new contextMenuCls(app as any, plugin, { getImagePath: () => imagePath } as any, {} as any);
    const editor = makeEditor(text);
    app.workspace.getActiveViewOfType = () => ({ editor, getMode: () => mode, file: note });
    app.workspace.getActiveFile = () => note;
    const img = document.createElement('img');
    img.setAttribute('src', src);
    return { ctx, editor, img };
  }
  const input = (value: string) => Object.assign(document.createElement('input'), { value });
  const confirm = (ctx: any, img: HTMLImageElement, caption: string | null, width: string, height: string) =>
    ctx.handleDimensionsAndCaptionUpdate({ hide: vi.fn() }, caption === null ? null : input(caption), input(width), input(height), img);

  it('14.18b.1 shows the size an <img> tag gives, and no caption field: a tag takes no caption', async () => {
    const { ctx, img } = menuFor(DATA, null, `Text\n<img src="${DATA}" width=280 height="210">\n`);

    expect(await ctx.loadCurrentDimensions(img, note)).toEqual({ width: '280', height: '210' });
    expect(await ctx.loadCurrentCaption(img, note)).toBeNull();
    ctx.onunload?.();
  });

  it('14.18b.2 writes the size typed into the tag, taking off a height left empty, and leaves other tags alone', async () => {
    const other = '<img src="data:image/png;base64,OTHER" width="90">';
    const { ctx, editor, img } = menuFor(DATA, null, `Text\nBefore <img src="${DATA}" width=280 height="210" alt="x"> ${other} after\n`);

    await confirm(ctx, img, 'A caption', '300', '');

    expect(editor.text()).toBe(`Text\nBefore <img src="${DATA}" width=300 alt="x"> ${other} after\n`);
    ctx.onunload?.();
  });

  it('14.18b.3 writes into the style when the style gives the width', async () => {
    const { ctx, editor, img } = menuFor('https://x.test/a.png', null, '<img style="border: 1px solid; width: 260px" src="https://x.test/a.png">');

    await confirm(ctx, img, null, '220', '165');

    expect(editor.text()).toBe('<img height="165" style="border: 1px solid; width: 220px" src="https://x.test/a.png">');
    ctx.onunload?.();
  });

  it('14.18b.4 an image with a link and a tag: the link takes the caption and size, the tag the size', async () => {
    const { ctx, editor, img } = menuFor('app://abc/vault/pic.png?1', 'pic.png', '![[pic.png|Old|200]]\n<img src="pic.png">');

    expect(await ctx.loadCurrentCaption(img, note)).toBe('Old');
    // Two matches: the menu asks before it changes both, as for two links
    const matches = [...(await ctx.findLinksToImage(editor, img)), ...ctx.findTagsOfImage(editor, img)];
    expect(matches.map((found: any) => found.fullMatch)).toEqual(['![[pic.png|Old|200]]', '<img src="pic.png">']);
    await ctx.applyLinkUpdates(editor, matches, 'New', '250', '');

    expect(editor.text()).toBe('![[pic.png|New|250]]\n<img width="250" src="pic.png">');
    ctx.onunload?.();
  });

  it('14.18b.5 a Markdown image with a data: URL, as Zotero\'s notes have them: its caption and size are read and changed', async () => {
    const { ctx, editor, img } = menuFor(DATA, null, `![Old|200](${DATA})\n![](data:image/png;base64,OTHER)`);

    expect(await ctx.loadCurrentCaption(img, note)).toBe('Old');
    expect(await ctx.loadCurrentDimensions(img, note)).toEqual({ width: '200', height: '' });
    await confirm(ctx, img, 'Zotero figure', '260', '');

    expect(editor.text()).toBe(`![Zotero figure|260](${DATA})\n![](data:image/png;base64,OTHER)`);
    ctx.onunload?.();
  });

  it('14.18b.6 in Reading view, the tag\'s new size goes to the file', async () => {
    const { ctx, editor, img } = menuFor(DATA, null, `Top\n<img src="${DATA}">\n`, 'preview');
    let saved = '';
    app.vault.process = vi.fn(async (_file: unknown, change: (data: string) => string) => {
      saved = change(`Top\n<img src="${DATA}">\n`);
      return saved;
    });

    await confirm(ctx, img, null, '210', '');

    expect(saved).toBe(`Top\n<img width="210" src="${DATA}">\n`);
    expect(editor.cm.dispatch).not.toHaveBeenCalled();
    ctx.onunload?.();
  });
});

describe('14.19 Cut and Delete image and link take out the right links, and save them in Reading view', () => {
  let app: any;
  let plugin: any;
  let contextMenuCls: any;
  const note = fakeTFile({ path: 'n1.md', name: 'n1.md', extension: 'md' });
  const image = fakeTFile({ path: 'pic.png', name: 'pic.png', extension: 'png' });

  beforeEach(async () => {
    contextMenuCls = (await import('../../../src/ContextMenu')).ContextMenu;
    const vault = fakeVault({ files: [note, image] });
    app = fakeApp({ vault });
    app.fileManager.trashFile = vi.fn(async () => {});
    const manifest = fakePluginManifest({ id: 'image-converter', name: 'Image Converter' });
    plugin = new ImageConverterPlugin(app as any, manifest as any);
    plugin.manifest = manifest as any;
    plugin.settings = { enableContextMenu: true, isImageAlignmentEnabled: false } as any;
    plugin.supportedImageFormats = { isExcalidrawImage: () => false } as any;
  });

  // The menu for pic.png, in a note holding text, open in Live Preview (source) or Reading view (preview)
  function menuFor(text: string, mode: 'source' | 'preview' = 'source') {
    const ctx = new contextMenuCls(app as any, plugin, { getImagePath: () => 'pic.png' } as any, {} as any);
    const editor = makeEditor(text);
    app.workspace.getActiveViewOfType = () => ({ editor, getMode: () => mode, file: note });
    app.workspace.getActiveFile = () => note;
    return { ctx, editor };
  }
  const rightClicked = () => {
    const img = document.createElement('img');
    img.setAttribute('src', 'pic.png');
    return { target: img } as any;
  };
  // The note's file, for Reading view, where the change goes there
  function fileHolding(text: string) {
    const file = { text };
    app.vault.process = vi.fn(async (_file: unknown, change: (data: string) => string) => {
      file.text = change(file.text);
      return file.text;
    });
    return file;
  }

  it('14.19.1 an image linked alone on two lines: both lines go, and no other', async () => {
    const { ctx, editor } = menuFor('![[pic.png|300]]\nBetween\n![[pic.png|200]]\nAfter the second link\nLast line');
    const matches = await (ctx as any).findImageMatches(editor, 'pic.png', false);

    await (ctx as any).removeImageLinks(editor, matches);

    expect(editor.text()).toBe('Between\nAfter the second link\nLast line');
    (ctx as any).onunload?.();
  });

  it('14.19.2 an image linked twice on one line: both links go', async () => {
    const { ctx, editor } = menuFor('Two: ![[pic.png|200]] ![[pic.png|150]] end\nBelow');
    const matches = await (ctx as any).findImageMatches(editor, 'pic.png', false);
    expect(matches).toHaveLength(2);

    await (ctx as any).removeImageLinks(editor, matches);

    expect(editor.text()).toBe('Two: end\nBelow');
    (ctx as any).onunload?.();
  });

  it('14.19.3 a link alone on the last line: its text goes, and the line break before it stays', async () => {
    const { ctx, editor } = menuFor('Above\n![[pic.png]]');
    const matches = await (ctx as any).findImageMatches(editor, 'pic.png', false);

    await (ctx as any).removeImageLinks(editor, matches);

    expect(editor.text()).toBe('Above\n');
    (ctx as any).onunload?.();
  });

  it('14.19.4 Delete image and link in Reading view takes the link out of the note\'s file and trashes the image', async () => {
    const { ctx, editor } = menuFor('Above\n![[pic.png|300]]\nBelow\n', 'preview');
    const file = fileHolding('Above\r\n![[pic.png|300]]\r\nBelow\r\n');

    await (ctx as any).deleteImageAndLinkFromNote(rightClicked());

    expect(file.text).toBe('Above\r\nBelow\r\n');
    expect(editor.cm.dispatch).not.toHaveBeenCalled();
    expect(app.fileManager.trashFile).toHaveBeenCalledWith(image);
    (ctx as any).onunload?.();
  });

  it('14.19.5 Cut in Reading view takes the link out of the note\'s file and puts it on the clipboard', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const { ctx, editor } = menuFor('Before ![[pic.png|300]] after\n', 'preview');
    const file = fileHolding('Before ![[pic.png|300]] after\n');

    await (ctx as any).cutImageAndLinkFromNote(rightClicked());

    expect(file.text).toBe('Before after\n');
    expect(writeText).toHaveBeenCalledWith('![[pic.png|300]]');
    expect(editor.cm.dispatch).not.toHaveBeenCalled();
    (ctx as any).onunload?.();
  });

  // An image drawn at src, in a note that also shows a web image, with the paths the plugin itself finds
  const WEB_LINK = '![web](https://example.com/other.png)';
  async function menuForImageAt(src: string, text: string) {
    const { FolderAndFilenameManagement } = await import('../../../src/FolderAndFilenameManagement');
    const { ctx, editor } = menuFor(text);
    (ctx as any).folderAndFilenameManagement = new FolderAndFilenameManagement(app, plugin.settings, plugin.supportedImageFormats, {} as any);
    const img = document.createElement('img');
    img.setAttribute('src', src);
    return { ctx, editor, event: { target: img } as any };
  }

  // The mobile apps' addresses gave no path, so the image was taken for a web image: the note's web images
  // lost their links, a single one without asking, and the vault image and its own link stayed
  it.each([
    ['Android', 'http://localhost/_capacitor_file_/storage/emulated/0/Documents/Vault/', ''],
    ['Android, once a dialog saved over the image', 'http://localhost/_capacitor_file_/storage/emulated/0/Documents/Vault/', '?1797000000000'],
    ['iOS', 'capacitor://localhost/_capacitor_file_/private/var/mobile/Documents/Vault/', ''],
  ])('14.19.6 Delete image and link on %s takes out the vault image\'s link, not the web image\'s', async (_app, prefix, query) => {
    app.vault.adapter.getResourcePath = (path: string) => `${prefix}${encodeURIComponent(path)}${query}`;
    const { ctx, editor, event } = await menuForImageAt(`${prefix}pic.png${query}`, `Above\n![[pic.png|300]]\nBelow\n${WEB_LINK}\n`);

    await (ctx as any).deleteImageAndLinkFromNote(event);

    expect(editor.text()).toBe(`Above\nBelow\n${WEB_LINK}\n`);
    expect(app.fileManager.trashFile).toHaveBeenCalledWith(image);
    (ctx as any).onunload?.();
  });

  it('14.19.7 Delete and Cut of an image that is neither in the vault nor on the web leave the web image\'s link', async () => {
    const text = `<img src="missing.png">\n${WEB_LINK}\n`;
    const { ctx, editor, event } = await menuForImageAt('missing.png', text);

    await (ctx as any).deleteImageAndLinkFromNote(event);
    await (ctx as any).cutImageAndLinkFromNote(event);

    expect(editor.text()).toBe(text);
    expect(app.fileManager.trashFile).not.toHaveBeenCalled();
    (ctx as any).onunload?.();
  });

  it('14.19.8 Delete image and link on a web image still takes out its link', async () => {
    const { ctx, editor, event } = await menuForImageAt('https://example.com/other.png', `![[pic.png|300]]\n${WEB_LINK}\nBelow\n`);

    await (ctx as any).deleteImageAndLinkFromNote(event);

    expect(editor.text()).toBe('![[pic.png|300]]\nBelow\n');
    expect(app.fileManager.trashFile).not.toHaveBeenCalled();
    (ctx as any).onunload?.();
  });

  it('14.19.11 Delete image and link works in a note that links an image with a % in its name', async () => {
    const { ctx, editor } = menuFor('![[50% off.png]]\n![[pic.png|300]]\nBelow\n');

    await (ctx as any).deleteImageAndLinkFromNote(rightClicked());

    expect(editor.text()).toBe('![[50% off.png]]\nBelow\n');
    expect(app.fileManager.trashFile).toHaveBeenCalledWith(image);
    (ctx as any).onunload?.();
  });

  // Every web image's link in the note was taken, whatever its address: one of two could not be deleted
  it.each([
    ['another name', 'https://example.com/dog.jpg'],
    ['the same name on another site', 'https://example.org/cat.png'],
    ['the same name with another query', 'https://example.com/cat.png?w=2'],
  ])('14.19.9 Delete and Cut of a web image leave the link of a web image with %s', async (_what, other) => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const text = `![other](${other})\nAbove\n![cat|300](https://example.com/cat.png)\nBelow\n`;
    for (const action of ['deleteImageAndLinkFromNote', 'cutImageAndLinkFromNote']) {
      const { ctx, editor, event } = await menuForImageAt('https://example.com/cat.png', text);
      await (ctx as any)[action](event);
      expect(editor.text()).toBe(`![other](${other})\nAbove\nBelow\n`);
      (ctx as any).onunload?.();
    }
    expect(writeText).toHaveBeenCalledWith('![cat|300](https://example.com/cat.png)');
  });

  it.each([
    ['brackets', 'https://example.com/cat_(1).png', '![](https://example.com/cat_(1).png)'],
    ['escaped brackets', 'https://example.com/cat_(1).png', '![](https://example.com/cat_\\(1\\).png)'],
    ['<…>', 'https://example.com/cat.png', '![](<https://example.com/cat.png>)'],
    ['a title', 'https://example.com/cat.png', '![](https://example.com/cat.png "A cat")'],
    ['a name the page encodes', 'https://example.com/caf%C3%A9.png', '![](https://example.com/café.png)'],
    ['a query', 'https://example.com/cat.png?w=1&h=2', '![](https://example.com/cat.png?w=1&h=2)'],
  ])('14.19.10 Delete finds a web image\'s link with %s', async (_what, src, link) => {
    const { ctx, editor, event } = await menuForImageAt(src, `Above\n${link}\n${WEB_LINK}\n`);

    await (ctx as any).deleteImageAndLinkFromNote(event);

    expect(editor.text()).toBe(`Above\n${WEB_LINK}\n`);
    (ctx as any).onunload?.();
  });
});

// A menu holding the image tools panel, as Obsidian's is: hide() unloads it, which disposes what was registered on it
class PanelMenu extends Component {
  items: Array<{ dom: HTMLElement; setTitle: any }> = [];
  hide = vi.fn(() => {
    this.unload();
    return this;
  });
  addItem(cb: (item: any) => void) {
    const item = { dom: document.createElement('div'), setTitle: vi.fn() };
    cb(item);
    this.items.push(item);
    return this;
  }
}

describe('14.20 Keys in the image tools panel (#346) and web images', () => {
  let app: any;
  let plugin: any;
  let contextMenuCls: any;
  const note = fakeTFile({ path: 'n1.md', name: 'n1.md', extension: 'md' });

  beforeEach(async () => {
    contextMenuCls = (await import('../../../src/ContextMenu')).ContextMenu;
    app = fakeApp({ vault: fakeVault({ files: [note] }) });
    const manifest = fakePluginManifest({ id: 'image-converter', name: 'Image Converter' });
    plugin = new ImageConverterPlugin(app as any, manifest as any);
    plugin.manifest = manifest as any;
    plugin.settings = { enableContextMenu: true, isImageAlignmentEnabled: false, enableImageCaptions: true } as any;
    plugin.supportedImageFormats = { isExcalidrawImage: () => false } as any;
    Platform.isMobile = false;
    noticeMessages.length = 0;
  });

  // The panel for an image whose src is `src` (and whose vault path is imagePath, or none), in a note holding text
  async function openPanel(imagePath: string | null, src: string, text: string, { sized = true } = {}) {
    const ctx = new contextMenuCls(
      app as any,
      plugin,
      { getImagePath: () => imagePath, sanitizeFilename: (name: string) => name } as any,
      { processTemplate: async (template: string) => template } as any
    );
    const editor = makeEditor(text);
    app.workspace.getActiveViewOfType = () => ({ editor, getMode: () => 'source', file: note });
    app.workspace.getActiveFile = () => note;
    const menu = new PanelMenu();
    const img = document.createElement('img');
    img.setAttribute('src', src);
    ctx.addRenameAndMoveInputs(menu, img, note);
    const panel = menu.items[0].dom;
    const field = (name: string) => panel.querySelector(`#image-converter-${name}-input`) as HTMLInputElement;
    const tick = panel.querySelector('.image-converter-contextmenu-confirm') as HTMLElement;
    // the panel fills its fields from the link a moment after it opens
    await vi.waitFor(() => expect(field('caption').placeholder).toBe('Enter a custom caption'));
    if (sized) await vi.waitFor(() => expect(field('width').value).not.toBe(''));
    return { ctx, editor, menu, field, tick };
  }
  // A key pressed while the panel is open, as Obsidian's keymap hands it to the scope on top
  const press = (key: string, init: KeyboardEventInit = {}) => app.keymap.activeScope?.handle(new KeyboardEvent('keydown', { key, ...init }));
  const focus = (field: HTMLInputElement) => field.dispatchEvent(new FocusEvent('focus'));
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  const twoImages = 'Top\n![[a.webp|Ship|250x233]] ![[b.webp|Pastafarian|250x233]]';

  it('14.20.1 Enter in the caption field applies the panel, as the tick does', async () => {
    const { editor, menu, field } = await openPanel('b.webp', 'b.webp', twoImages);
    field('caption').value = 'Flying Spaghetti';
    focus(field('caption'));

    expect(press('Enter')).toBe(true);

    await vi.waitFor(() => expect(editor.text()).toBe('Top\n![[a.webp|Ship|250x233]] ![[b.webp|Flying Spaghetti|250x233]]'));
    expect(menu.hide).toHaveBeenCalled();
    // the menu took its scope away when it hid
    expect(app.keymap.activeScope).toBeUndefined();
  });

  it('14.20.2 Enter in a size field applies the new size', async () => {
    const { editor, field } = await openPanel('b.webp', 'b.webp', twoImages);
    field('width').value = '300';
    field('height').value = '225';
    focus(field('height'));

    press('Enter');

    await vi.waitFor(() => expect(editor.text()).toBe('Top\n![[a.webp|Ship|250x233]] ![[b.webp|Pastafarian|300x225]]'));
  });

  it('14.20.3 while a field has focus only Enter and Escape are the panel\'s: every other key, the arrows too, is the field\'s', async () => {
    const { field } = await openPanel('b.webp', 'b.webp', twoImages);
    expect(app.keymap.activeScope).toBeUndefined();

    focus(field('width'));

    const scope = app.keymap.activeScope;
    expect(scope.keys.map((entry: any) => entry.key)).toEqual(['Enter', 'Escape']);
    // its parent is the app's scope, so the app's hotkeys still work, and the menu's arrow keys do not
    expect(scope.parent).toBe(app.scope);

    field('width').dispatchEvent(new FocusEvent('blur'));
    expect(app.keymap.activeScope).toBeUndefined();
  });

  it('14.20.4 Escape closes the menu and leaves the link as it was', async () => {
    const { editor, menu, field } = await openPanel('b.webp', 'b.webp', twoImages);
    field('caption').value = 'Not wanted';
    focus(field('caption'));

    press('Escape');
    await settle();

    expect(menu.hide).toHaveBeenCalled();
    expect(editor.text()).toBe(twoImages);
    expect(app.keymap.activeScope).toBeUndefined();
  });

  it('14.20.5 the Enter that ends an IME composition is the field\'s, and applies nothing', async () => {
    const { editor, menu, field } = await openPanel('b.webp', 'b.webp', twoImages);
    field('caption').value = '字幕';
    focus(field('caption'));

    press('Enter', { isComposing: true });
    await settle();

    expect(menu.hide).not.toHaveBeenCalled();
    expect(editor.text()).toBe(twoImages);
  });

  it('14.20.6 a second Enter while the first is still at work applies the panel once', async () => {
    const { ctx, editor, field } = await openPanel('b.webp', 'b.webp', twoImages);
    const update = vi.spyOn(ctx, 'handleDimensionsAndCaptionUpdate');
    field('caption').value = 'Once';
    focus(field('caption'));

    press('Enter');
    press('Enter');

    await vi.waitFor(() => expect(editor.text()).toBe('Top\n![[a.webp|Ship|250x233]] ![[b.webp|Once|250x233]]'));
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('14.20.7 the tick still applies the panel', async () => {
    const { editor, field, tick } = await openPanel('b.webp', 'b.webp', twoImages);
    field('caption').value = 'Ticked';

    tick.click();

    await vi.waitFor(() => expect(editor.text()).toBe('Top\n![[a.webp|Ship|250x233]] ![[b.webp|Ticked|250x233]]'));
  });

  const twoWebImages = '![A|200](https://example.com/a.png) ![B|300x200](https://example.com/b.png)';

  it('14.20.8 a web image\'s fields show its own link\'s caption and size, not those of the web image beside it', async () => {
    const { field } = await openPanel(null, 'https://example.com/b.png', twoWebImages);

    expect(field('caption').value).toBe('B');
    expect(field('width').value).toBe('300');
    expect(field('height').value).toBe('200');
  });

  it('14.20.9 the tick changes a web image\'s own link, without asking about the web image beside it', async () => {
    const { editor, field, tick } = await openPanel(null, 'https://example.com/b.png', twoWebImages);
    field('caption').value = 'New B';

    tick.click();

    await vi.waitFor(() => expect(editor.text()).toBe('![A|200](https://example.com/a.png) ![New B|300x200](https://example.com/b.png)'));
    expect(noticeMessages).toContain('Image caption and dimensions updated successfully.');
  });

  it('14.20.10 a web link is the image\'s when it follows the address with a title, or encodes it differently', async () => {
    const { ctx } = await openPanel(null, 'https://example.com/b.png', twoWebImages);

    expect(ctx.isSameWebAddress('https://example.com/my%20pic.png "A title"', 'https://example.com/my pic.png')).toBe(true);
    expect(ctx.isSameWebAddress('https://example.com/other.png', 'https://example.com/my pic.png')).toBe(false);
  });

  it('14.20.11 a Base64 image\'s fields change no web image\'s link', async () => {
    const text = '![Web|200](https://example.com/a.png)';
    const { editor, field, tick } = await openPanel(null, 'data:image/png;base64,iVBORw0KGgo=', text, { sized: false });
    expect(field('caption').value).toBe('');
    field('caption').value = 'Not this one';

    tick.click();

    await vi.waitFor(() => expect(noticeMessages).toContain('Failed to find image link in the current note.'));
    expect(editor.text()).toBe(text);
  });
});

describe('14.20b A new name together with a new caption or size (#407)', () => {
  let app: any;
  let plugin: any;
  let contextMenuCls: any;
  let note: any;
  let image: any;
  let steps: string[];

  beforeEach(async () => {
    contextMenuCls = (await import('../../../src/ContextMenu')).ContextMenu;
    note = fakeTFile({ path: 'n1.md', name: 'n1.md', extension: 'md' });
    image = fakeTFile({ path: 'imgs/pic.png', name: 'pic.png', basename: 'pic', extension: 'png' });
    app = fakeApp({ vault: fakeVault({ files: [note, image] }) });
    const manifest = fakePluginManifest({ id: 'image-converter', name: 'Image Converter' });
    plugin = new ImageConverterPlugin(app as any, manifest as any);
    plugin.manifest = manifest as any;
    plugin.settings = { enableContextMenu: true, isImageAlignmentEnabled: false, enableImageCaptions: true } as any;
    plugin.supportedImageFormats = { isExcalidrawImage: () => false } as any;
    Platform.isMobile = false;
    noticeMessages.length = 0;
    steps = [];
  });

  // The panel for imgs/pic.png in a note holding text. As in Obsidian, a rename changes the link in the note's
  // file, and the open editor still holds the old one when renameFile is done.
  async function openPanel(text: string, mode: 'source' | 'preview' = 'source') {
    const editor = makeEditor(text);
    const disk = { text };
    const view = {
      editor,
      getMode: () => mode,
      file: note,
      save: vi.fn(async () => {
        steps.push('save');
        disk.text = editor.text();
      }),
    };
    app.workspace.getActiveViewOfType = () => view;
    app.workspace.getActiveFile = () => note;
    app.vault.process = vi.fn(async (_file: unknown, change: (data: string) => string) => {
      steps.push('write');
      disk.text = change(disk.text);
      return disk.text;
    });
    app.fileManager.renameFile = vi.fn(async (file: any, newPath: string) => {
      steps.push('rename');
      disk.text = disk.text.replaceAll(file.name, newPath.split('/').pop() ?? '');
      file.path = newPath;
      file.name = newPath.split('/').pop();
    });
    const ctx = new contextMenuCls(
      app as any,
      plugin,
      {
        getImagePath: () => image.path,
        sanitizeFilename: (name: string) => name.replace(/^[.]+/, ''),
        ensureFolderExists: async () => undefined,
      } as any,
      { processTemplate: async (template: string) => template } as any
    );
    const menu = new PanelMenu();
    ctx.addRenameAndMoveInputs(menu, document.createElement('img'), note);
    const panel = menu.items[0].dom;
    const field = (name: string) => panel.querySelector(`#image-converter-${name}-input`) as HTMLInputElement;
    await vi.waitFor(() => expect(field('caption').placeholder).toBe('Enter a custom caption'));
    await vi.waitFor(() => expect(field('width').value).not.toBe(''));
    const tick = () => (panel.querySelector('.image-converter-contextmenu-confirm') as HTMLElement).click();
    return { editor, disk, menu, field, tick };
  }
  const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
  const NOT_FOUND = 'Failed to find image link in the current note.';

  it('14.20b.1 the link gets the new caption, is saved, and then the image is renamed', async () => {
    const { disk, menu, field, tick } = await openPanel('Top\n![[pic.png|Old|200]]');
    field('name').value = 'new';
    field('caption').value = 'New caption';

    tick();

    await vi.waitFor(() => expect(steps).toEqual(['save', 'rename']));
    await settle();
    expect(disk.text).toBe('Top\n![[new.png|New caption|200]]');
    expect(image.path).toBe('imgs/new.png');
    expect(noticeMessages).not.toContain(NOT_FOUND);
    expect(menu.hide).toHaveBeenCalled();
  });

  it('14.20b.2 in Reading view the caption goes to the note\'s file before the rename, and the editor is not saved over it', async () => {
    const { disk, field, tick } = await openPanel('Top\n![Old|200](pic.png)', 'preview');
    field('name').value = 'new';
    field('caption').value = 'New caption';

    tick();

    await vi.waitFor(() => expect(steps).toEqual(['write', 'rename']));
    await settle();
    expect(disk.text).toBe('Top\n![New caption|200](new.png)');
    expect(noticeMessages).not.toContain(NOT_FOUND);
  });

  it('14.20b.3 a new name alone leaves the link\'s caption and size alone, and no notice says it was not found', async () => {
    const { editor, disk, menu, field, tick } = await openPanel('![[pic.png|Old|200]]');
    field('name').value = 'new';

    tick();

    await vi.waitFor(() => expect(steps).toContain('rename'));
    await settle();
    expect(editor.cm.dispatch).not.toHaveBeenCalled();
    expect(disk.text).toBe('![[new.png|Old|200]]');
    expect(noticeMessages).toEqual(['Image name updated successfully']);
    expect(menu.hide).toHaveBeenCalled();
  });

  it('14.20b.4 with nothing changed the tick closes the menu and changes nothing', async () => {
    const { editor, menu, tick } = await openPanel('![[pic.png|Old|200]] ![[pic.png|Other|100]]');

    tick();

    await vi.waitFor(() => expect(menu.hide).toHaveBeenCalled());
    await settle();
    expect(editor.cm.dispatch).not.toHaveBeenCalled();
    expect(steps).toEqual([]);
    expect(noticeMessages).toEqual([]);
  });

  describe('14.20b.5 an image linked twice is asked about before it is renamed', () => {
    const text = '![[pic.png|Old|200]] ![[pic.png|Two|100]]';
    async function ask() {
      const open = vi.spyOn(ConfirmDialog.prototype, 'open').mockImplementation(() => undefined);
      const panel = await openPanel(text);
      panel.field('name').value = 'new';
      panel.field('caption').value = 'Both';
      panel.tick();
      await vi.waitFor(() => expect(open).toHaveBeenCalled());
      await settle();
      expect(steps).toEqual([]);
      const dialog = open.mock.contexts[0] as ConfirmDialog;
      open.mockRestore();
      return { ...panel, dialog };
    }

    it('Update changes both links, then the name', async () => {
      const { disk, dialog } = await ask();

      dialog.callback();

      await vi.waitFor(() => expect(steps).toEqual(['save', 'rename']));
      expect(disk.text).toBe('![[new.png|Both|200]] ![[new.png|Both|200]]');
    });

    it('Cancel changes nothing', async () => {
      const { editor, dialog } = await ask();

      dialog.onCancel?.();
      await settle();

      expect(steps).toEqual([]);
      expect(editor.text()).toBe(text);
      expect(image.path).toBe('imgs/pic.png');
    });
  });

  it.each([
    ['a size that is no whole number', { width: '1.5' }, 'Dimensions must be positive numbers'],
    ['a name of dots', { name: '...' }, 'Please enter a valid file name'],
    ['an empty name', { name: ' ' }, 'Please enter a new file name.'],
    ['an empty folder', { path: ' ' }, 'Please enter a new path.'],
  ])('14.20b.6 %s is refused, and nothing changes', async (_what, typed, notice) => {
    const { editor, menu, field, tick } = await openPanel('![[pic.png|Old|200]]');
    for (const [name, value] of Object.entries({ name: 'new', caption: 'New caption', ...typed })) field(name).value = value;

    tick();

    await vi.waitFor(() => expect(noticeMessages).toEqual([notice]));
    await settle();
    expect(steps).toEqual([]);
    expect(editor.text()).toBe('![[pic.png|Old|200]]');
    // still open, to put it right
    expect(menu.hide).not.toHaveBeenCalled();
  });

  it('14.20b.7 a caption that cannot be written leaves the image\'s name', async () => {
    const { menu, field, tick } = await openPanel('![[pic.png|Old|200]]', 'preview');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    app.vault.process = vi.fn(async () => {
      throw new Error('disk full');
    });
    field('name').value = 'new';
    field('caption').value = 'New caption';

    tick();

    await vi.waitFor(() => expect(noticeMessages).toEqual(['Failed to update. See console for details.']));
    await settle();
    expect(steps).toEqual([]);
    expect(menu.hide).toHaveBeenCalled();
  });
});

describe('14.21 Copy image and Copy as Base64 encoded image copy the image from its file (#425)', () => {
  let app: any;
  let plugin: any;
  let contextMenuCls: any;
  let write: ReturnType<typeof vi.fn>;
  let writeText: ReturnType<typeof vi.fn>;
  const webp = fakeTFile({ path: 'imgs/pic.webp', name: 'pic.webp', extension: 'webp' });
  const png = fakeTFile({ path: 'imgs/pic.png', name: 'pic.png', extension: 'png' });
  const pngBytes = makePngBytes({ width: 800, height: 600 });
  const drawnPng = new Blob([makePngBytes({ width: 720, height: 540 })], { type: 'image/png' });

  beforeEach(async () => {
    contextMenuCls = (await import('../../../src/ContextMenu')).ContextMenu;
    const vault = fakeVault({
      files: [webp, png],
      binaryContents: new Map([[webp.path, makeWebpBytes({ width: 720, height: 540 })], [png.path, pngBytes]]),
    });
    app = fakeApp({ vault });
    const manifest = fakePluginManifest({ id: 'image-converter', name: 'Image Converter' });
    plugin = new ImageConverterPlugin(app as any, manifest as any);
    plugin.manifest = manifest as any;
    plugin.settings = { enableContextMenu: true, isImageAlignmentEnabled: false } as any;
    plugin.supportedImageFormats = { isExcalidrawImage: () => false } as any;
    noticeMessages.length = 0;
    write = vi.fn(async () => {});
    writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { write, writeText }, configurable: true });
    vi.stubGlobal('ClipboardItem', class {
      constructor(public items: Record<string, Blob>) {}
    });
    setMockImageSize(720, 540);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() } as any);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback: BlobCallback) => callback(drawnPng));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // The menu, for an image whose vault path is `path`, right-clicked where Obsidian gives it an app:// address
  function rightClicked(path: string | null) {
    const ctx = new contextMenuCls(app as any, plugin, { getImagePath: () => path } as any, {} as any);
    const img = document.createElement('img');
    img.setAttribute('src', `app://86f1f89ae724/C:/Vault/${path ?? 'gone.webp'}?1796575619095`);
    return { ctx, event: { target: img } as any };
  }

  it('14.21.1 Copy image puts a PNG of a WebP on the clipboard, drawn from the file\'s bytes', async () => {
    const { ctx, event } = rightClicked(webp.path);

    await ctx.copyImageToClipboard(event);

    expect(app.vault.readBinary).toHaveBeenCalledWith(webp);
    expect(write).toHaveBeenCalledTimes(1);
    expect(write.mock.calls[0][0][0].items).toEqual({ 'image/png': drawnPng });
    expect(noticeMessages).toEqual(['Image copied to clipboard']);
    ctx.onunload?.();
  });

  it('14.21.2 Copy as Base64 copies an <img> whose data is a PNG file\'s own bytes', async () => {
    const { ctx, event } = rightClicked(png.path);

    await ctx.copyImageAsBase64(event);

    expect(writeText).toHaveBeenCalledWith(`<img src="data:image/png;base64,${Buffer.from(pngBytes).toString('base64')}"/>`);
    expect(noticeMessages).toEqual(['Image copied to clipboard as Base64']);
    ctx.onunload?.();
  });

  it('14.21.3 an image that does not load: each item says so, and copies nothing', async () => {
    const { ctx, event } = rightClicked(null);

    failNextImageLoad();
    await ctx.copyImageToClipboard(event);
    failNextImageLoad();
    await ctx.copyImageAsBase64(event);

    expect(write).not.toHaveBeenCalled();
    expect(writeText).not.toHaveBeenCalled();
    expect(noticeMessages).toEqual(['Failed to load image for clipboard', 'Failed to load image for base64 copy']);
    ctx.onunload?.();
  });

  it('14.21.4 a clipboard that refuses the image: Copy image says so', async () => {
    write.mockRejectedValue(new DOMException('Document is not focused.', 'NotAllowedError'));
    const { ctx, event } = rightClicked(webp.path);

    await ctx.copyImageToClipboard(event);

    expect(noticeMessages).toEqual(['Failed to copy image to clipboard']);
    ctx.onunload?.();
  });
});
