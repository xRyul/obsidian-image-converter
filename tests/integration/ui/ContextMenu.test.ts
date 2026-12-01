/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unnecessary-type-assertion */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import ImageConverterPlugin from '../../../src/main';
import { fakeApp, fakeTFile, fakeVault, fakePluginManifest } from '../../factories/obsidian';
import { FileSystemAdapter, MarkdownView, Menu, Modal, Platform } from 'obsidian';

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

// Mock modules that are constructed by ContextMenu actions
vi.mock('../../../src/ProcessSingleImageModal.ts', () => ({
  ProcessSingleImageModal: vi.fn().mockImplementation(() => ({ open: vi.fn() } as any))
}));
vi.mock('../../../src/ImageAnnotation', () => ({
  ImageAnnotationModal: vi.fn().mockImplementation(() => ({ open: vi.fn() } as any))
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
  });

  describe('14.3/14.4 Actions', () => {
    it('Convert/compress opens ProcessSingleImageModal for resolved TFile with same-folder preference', async () => {
      const img = setupImg();
      (app.workspace.getActiveViewOfType as any) = vi.fn(() => ({
        getViewType: () => 'markdown',
        file: fakeTFile({ path: 'n1.md', name: 'n1.md', extension: 'md' }),
        containerEl: document.body,
      }));
      const file = fakeTFile({ path: 'imgs/pic.jpg', name: 'pic.jpg', extension: 'jpg' });
      ((app.vault as any).getFiles as any).mockReturnValue([file]);

      const mod = await import('../../../src/ProcessSingleImageModal.ts');
      const openSpy = vi.spyOn(mod as any, 'ProcessSingleImageModal');
const ctx = new contextMenuCls(app as any, plugin, {} as any, {} as any);
      const evt = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
      img.dispatchEvent(evt);

expect(openSpy).toHaveBeenCalled();
      const [[, , thirdArg]] = openSpy.mock.calls as unknown[][];
      expect((thirdArg as any).path).toBe('imgs/pic.jpg');
      (ctx as any).onunload?.();
    });

    it('Annotate opens ImageAnnotationModal for resolved TFile', async () => {
      const img = setupImg();
      (app.workspace.getActiveViewOfType as any) = vi.fn(() => ({
        getViewType: () => 'markdown',
        file: fakeTFile({ path: 'n1.md', name: 'n1.md', extension: 'md' }),
        containerEl: document.body,
      }));
      const file = fakeTFile({ path: 'imgs/pic.jpg', name: 'pic.jpg', extension: 'jpg' });
      ((app.vault as any).getFiles as any).mockReturnValue([file]);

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

  describe('Native menus', () => {
    it('appends once through the matching editor or rendered image menu', () => {
      const { wrap, img } = setupLivePreviewImage();
      wrap.classList.add('cm-content');
      const source = document.createElement('div');
      source.className = 'markdown-source-view';
      wrap.classList.remove('markdown-source-view');
      wrap.after(source);
      source.appendChild(wrap);
      const file = fakeTFile({ path: 'n1.md' });
      const editor = {};
      const view = Object.assign(Object.create(MarkdownView.prototype), {
        file, editor, containerEl: source
      });
      app.workspace.getLeavesOfType = () => [{ view }];
      const imageFile = fakeTFile({ path: 'imgs/pic.jpg' });
      let onEditorMenu: ((menu: Menu, editor: unknown, view: unknown) => void) | undefined;
      let onFileMenu: ((menu: Menu, file: unknown, source: string, leaf?: unknown) => void) | undefined;
      app.workspace.on = (name: string, callback: any) => {
        if (name === 'editor-menu') onEditorMenu = callback;
        if (name === 'file-menu') onFileMenu = callback;
        return {};
      };
      const ctx = new contextMenuCls(app, plugin, { getImagePath: () => imageFile.path }, {});
      const append = vi.spyOn(ctx, 'appendImageActions').mockImplementation(() => {});
      const menu = new Menu();

      try {
        const click = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
        img.dispatchEvent(click);
        expect(click.defaultPrevented).toBe(false);
        onEditorMenu?.(menu, editor, view);
        expect(append).toHaveBeenCalledExactlyOnceWith(menu, expect.objectContaining({ img, file, view }), "editor");
        onEditorMenu?.(menu, editor, view);
        expect(append).toHaveBeenCalledTimes(1);

        img.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
        wrap.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
        onEditorMenu?.(menu, editor, view);
        expect(append).toHaveBeenCalledTimes(1);

        img.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
        onEditorMenu?.(menu, {}, { file });
        onFileMenu?.(menu, imageFile, 'file-explorer-context-menu');
        onFileMenu?.(menu, imageFile, 'link-context-menu', { view: {} });
        onFileMenu?.(menu, fakeTFile({ path: 'other.jpg' }), 'link-context-menu');
        expect(append).toHaveBeenCalledTimes(1);
        onFileMenu?.(menu, imageFile, 'link-context-menu');
        expect(append).toHaveBeenLastCalledWith(menu, expect.objectContaining({ img, file, view }), "image-file");
        onEditorMenu?.(menu, editor, view);
        expect(append).toHaveBeenCalledTimes(2);
      } finally {
        ctx.onunload();
      }
    });

    it('leaves the host menu alone when image menus are disabled', () => {
      plugin.settings.enableContextMenu = false;
      const img = setupImg();
      const ctx = new contextMenuCls(app, plugin, {}, {});
      try {
        const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
        img.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(false);
      } finally {
        ctx.onunload();
      }
    });

    it('adds common tools directly without repeating the host file actions', () => {
      const img = setupImg();
      const file = fakeTFile({ path: 'note.md' });
      const ctx = new contextMenuCls(app, plugin, { getImagePath: () => 'pic.jpg' }, {});
      const titles: string[] = [];
      const item = {
        setTitle: vi.fn((title: string) => { titles.push(title); return item; }),
        setIcon: vi.fn().mockReturnThis(),
        onClick: vi.fn().mockReturnThis(),
      };
      const hostMenu = { addItem: (callback: (item: unknown) => void) => callback(item) };

      try {
        ctx.appendImageActions(hostMenu, { img, file, view: { file } }, 'image-file');
        expect(titles).toEqual(['Resize in note…', 'Crop/rotate/flip', 'Annotate image', 'Copy as Base64 encoded image']);
      } finally {
        ctx.onunload();
      }
    });

    it('uses the existing case-only rename helper when saving image details', async () => {
      const image = fakeTFile({ path: 'imgs/pic.jpg', name: 'pic.jpg', extension: 'jpg' });
      const note = fakeTFile({ path: 'n1.md' });
      app.vault = fakeVault({ files: [image, note] });
      const img = setupImg();
      const view = { file: note };
      const safeRenameFile = vi.fn().mockResolvedValue(true);
      const ctx = new contextMenuCls(app, plugin, {
        ensureFolderExists: vi.fn().mockResolvedValue(undefined),
        sanitizeFilename: (name: string) => name,
        safeRenameFile,
      }, { processTemplate: async (value: string) => value });
      const nameInput = document.createElement('input');
      nameInput.value = 'Pic';
      const pathInput = document.createElement('input');
      pathInput.value = 'imgs';

      try {
        expect(await ctx.handleRenameAndMove(nameInput, pathInput, img, image, note, view)).toBe(true);
        expect(safeRenameFile).toHaveBeenCalledExactlyOnceWith(image, 'imgs/Pic.jpg');
        expect(app.fileManager.renameFile).not.toHaveBeenCalled();
      } finally {
        ctx.onunload();
      }
    });

    it('validates and captures dialog dimensions before changing the image', async () => {
      const image = fakeTFile({ path: 'imgs/pic.jpg', name: 'pic.jpg', extension: 'jpg' });
      const note = fakeTFile({ path: 'n1.md' });
      app.vault = fakeVault({ files: [image, note] });
      app.vault.getConfig = (key: string) => key === 'nativeMenus';
      const img = setupImg();
      const view = { file: note, editor: { getDoc: () => ({ lineCount: () => 0 }) } };
      app.workspace.getActiveViewOfType = () => view;
      const ctx = new contextMenuCls(app, plugin, { getImagePath: () => image.path }, {});
      const save = vi.spyOn(ctx, 'handleRenameAndMove');
      let modal: Modal | undefined;
      const open = vi.spyOn(Modal.prototype, 'open').mockImplementation(function (this: Modal) {
        modal = this;
      });
      const item = { setTitle: vi.fn().mockReturnThis(), setIcon: vi.fn().mockReturnThis(), onClick: vi.fn() };
      const menu = { addItem: (callback: (item: unknown) => void) => callback(item) };

      try {
        ctx.addRenameAndMoveInputs(menu, img, note, view);
        expect(item.setTitle).toHaveBeenCalledWith('Edit image details…');
        item.onClick.mock.calls[0][0]();
        expect(modal?.contentEl.querySelector('#image-converter-name-input')).not.toBeNull();
        const width = modal?.contentEl.querySelector<HTMLInputElement>('#image-converter-width-input');
        expect(width).toBeDefined();
        const apply = modal!.contentEl.querySelector('button')!;
        width!.value = '0';
        apply.click();
        expect(save).not.toHaveBeenCalled();
        expect(noticeMessages).toContain('Dimensions must be positive whole numbers.');

        let finishRename = () => {};
        save.mockImplementationOnce(() => new Promise<boolean>((resolve) => {
          finishRename = () => resolve(true);
        }));
        const update = vi.spyOn(ctx, 'handleDimensionsAndCaptionUpdate').mockResolvedValue(undefined);
        width!.value = '200';
        apply.click();
        width!.value = '300';
        finishRename();
        await vi.waitFor(() => {
          expect(update).toHaveBeenCalledExactlyOnceWith(null, '200', '', image.path, note, view);
        });

        ctx.addRenameAndMoveInputs(menu, img, note, view, 'layout');
        expect(item.setTitle).toHaveBeenLastCalledWith('Resize in note…');
        item.onClick.mock.calls[1][0]();
        expect(modal?.contentEl.querySelector('#image-converter-name-input')).toBeNull();
        expect(modal?.contentEl.querySelector('#image-converter-path-input')).toBeNull();
        expect(modal?.contentEl.querySelector('#image-converter-width-input')).not.toBeNull();
      } finally {
        open.mockRestore();
        ctx.onunload();
      }
    });
  });

  it('resizes only the selected image when several embeds share a line', () => {
    const ctx = new contextMenuCls(app, plugin, {}, {});
    const match = {
      lineNumber: 0,
      line: '![[one.png|120]] and ![[two.png|100]]',
      fullMatch: '![[two.png|100]]',
    };
    try {
      expect(ctx.updateImageLinkWithDimensions(match, null, '200', ''))
        .toBe('![[one.png|120]] and ![[two.png|200]]');
    } finally {
      ctx.onunload();
    }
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
        }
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
        }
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
      (ctx as any).createContextMenuItems({ addSeparator: () => {}, addItem: () => {} } as any, img, active as any);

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
      const match = {
        lineNumber: 0,
        line: '| ![[image.webp|caption|100x100]] |',
        fullMatch: '![[image.webp|caption|100x100]]',
      };

      // Act
      const result = await (ctx as any).updateImageLinkWithDimensions(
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
      const match = {
        lineNumber: 0,
        line: '| ![caption\\|100x100](image.webp) |',
        fullMatch: '![caption\\|100x100](image.webp)',
      };

      // Act
      const result = await (ctx as any).updateImageLinkWithDimensions(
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
      const match = {
        lineNumber: 0,
        line: '![[image.webp|caption|100x100]]',
        fullMatch: '![[image.webp|caption|100x100]]',
      };

      // Act
      const result = await (ctx as any).updateImageLinkWithDimensions(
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
        getDoc: () => ({ lineCount: () => 1 }),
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
        getDoc: () => ({ lineCount: () => 1 }),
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
        getDoc: () => ({ lineCount: () => 1 }),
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
        getDoc: () => ({ lineCount: () => 1 }),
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
        getDoc: () => ({ lineCount: () => 1 }),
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
      const match = {
        lineNumber: 0,
        line: '| ![[image.webp]] |',
        fullMatch: '![[image.webp]]',
      };

      // Act - update caption to "Hello|World" (caption contains a pipe)
      const result = await (ctx as any).updateImageLinkWithDimensions(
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
      const match = {
        lineNumber: 0,
        line: '| ![[_attachments/Pasted image 20251004160543.webp]] |',
        fullMatch: '![[_attachments/Pasted image 20251004160543.webp]]',
      };

      // Act - add only dimensions (450), no caption
      const result = await (ctx as any).updateImageLinkWithDimensions(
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
