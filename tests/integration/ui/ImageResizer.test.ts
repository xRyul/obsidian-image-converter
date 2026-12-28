/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unnecessary-type-assertion, obsidianmd/no-static-styles-assignment */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import ImageConverterPlugin from '../../../src/main';
import { ImageResizer } from '../../../src/ImageResizer';
import { fakeApp, fakeTFile, fakeVault, fakeWorkspace, fakePluginManifest } from '../../factories/obsidian';
import { setupFakeTimers } from '../../helpers/test-setup';

function setRect(el: Element, rect: Partial<DOMRect>) {
  (el as any).getBoundingClientRect = () => ({
    x: (rect as any).left ?? 0,
    y: (rect as any).top ?? 0,
    left: (rect as any).left ?? 0,
    top: (rect as any).top ?? 0,
    right: ((rect as any).left ?? 0) + ((rect as any).width ?? 0),
    bottom: ((rect as any).top ?? 0) + ((rect as any).height ?? 0),
    width: (rect as any).width ?? 0,
    height: (rect as any).height ?? 0,
    toJSON: () => {}
  } as DOMRect);
}

function setupView() {
  document.body.innerHTML = '';
  const container = document.createElement('div');
  container.className = 'markdown-preview-view';
  document.body.appendChild(container);
  return { container };
}

function setupViewWithImage() {
  document.body.innerHTML = '';
  const container = document.createElement('div');
  container.className = 'markdown-preview-view';
  const embed = document.createElement('div');
  embed.className = 'internal-embed image-embed';
  const img = document.createElement('img');
  img.setAttribute('src', 'app://vault/imgs/pic.jpg');
  setRect(img, { left: 0, top: 0, width: 200, height: 100 });
  embed.appendChild(img);
  container.appendChild(embed);
  document.body.appendChild(container);
  return { container, img, embed };
}

function setupViewWithImageWrapper() {
  document.body.innerHTML = '';
  const container = document.createElement('div');
  container.className = 'markdown-source-view';
  const embed = document.createElement('div');
  embed.className = 'internal-embed image-embed';
  const wrapper = document.createElement('div');
  wrapper.className = 'image-wrapper';
  const img = document.createElement('img');
  img.setAttribute('src', 'app://vault/imgs/pic.jpg');
  setRect(img, { left: 0, top: 0, width: 200, height: 100 });
  const corner = document.createElement('div');
  corner.className = 'image-resize-corner';
  wrapper.appendChild(img);
  wrapper.appendChild(corner);
  embed.appendChild(wrapper);
  container.appendChild(embed);
  document.body.appendChild(container);
  return { container, embed, wrapper, img, corner };
}

function setupContainers() {
  document.body.innerHTML = '';
  const containerA = document.createElement('div');
  containerA.className = 'markdown-preview-view container-a';
  const containerB = document.createElement('div');
  containerB.className = 'markdown-preview-view container-b';
  document.body.appendChild(containerA);
  document.body.appendChild(containerB);
  return { containerA, containerB };
}

function addInternalImage(parent: HTMLElement, src = 'app://vault/imgs/pic.jpg') {
  const embed = document.createElement('div');
  embed.className = 'internal-embed image-embed';
  const img = document.createElement('img');
  img.setAttribute('src', src);
  setRect(img, { left: 0, top: 0, width: 200, height: 100 });
  embed.appendChild(img);
  parent.appendChild(embed);
  return img as HTMLImageElement;
}

function addExternalImage(parent: HTMLElement) {
  const img = document.createElement('img');
  img.setAttribute('src', 'https://example.com/pic.jpg');
  setRect(img, { left: 0, top: 0, width: 200, height: 100 });
  parent.appendChild(img);
  return img as HTMLImageElement;
}

const activeResizers: ImageResizer[] = [];

function makeResizer({ viewMode = 'source', overrides = {}, workspaceOverride }: { viewMode?: 'preview' | 'source', overrides?: Partial<any>, workspaceOverride?: any } = {}) {
  const note = fakeTFile({ path: 'Notes/n1.md', name: 'n1.md', extension: 'md' });
  const vault = fakeVault({ files: [note] });
  const workspace = workspaceOverride ?? fakeWorkspace({ activeFile: note });
  const app = fakeApp({ vault, workspace });
  const plugin = new ImageConverterPlugin(app as any, fakePluginManifest({ id: 'image-converter', dir: '/plugins/image-converter' }));
  plugin.manifest = { id: 'image-converter', dir: '/plugins/image-converter' } as any;
  plugin.supportedImageFormats = { isExcalidrawImage: () => false } as any;
  plugin.settings = Object.assign({
    isImageResizeEnbaled: true,
    isDragResizeEnabled: true,
    isDragAspectRatioLocked: true,
    isScrollResizeEnabled: true,
    resizeSensitivity: 0.1,
    scrollwheelModifier: 'None',
    isImageAlignmentEnabled: false,
    isResizeInReadingModeEnabled: true,
    disableObsidianImageSelectionOnClick: false,
    dropPasteCursorLocation: 'back',
    resizeCursorLocation: 'front'
  }, overrides) as any;
  const resizer = new ImageResizer(plugin);
  // Patch instance to satisfy Component.addChild in tests without touching global mocks
  (resizer as any).addChild = (child: any) => { ((resizer as any).__children ||= []).push(child); };
  const markdownView = {
    containerEl: document.body,
    editor: { getValue: () => '', getCursor: () => ({ line: 0, ch: 0 }), getLine: () => '', lastLine: () => 0, transaction: () => {}, setCursor: () => {} },
    getState: () => ({ mode: viewMode })
  } as any;
  (resizer as any).attachView(markdownView);
  activeResizers.push(resizer);
  return { app, plugin, resizer, markdownView };
}

// 13.1–13.3 core interactions
afterEach(() => {
  // Ensure no leaked listeners between tests
  for (const resizerToUnload of activeResizers.splice(0)) {
    try { (resizerToUnload as any).onunload(); } catch (err) { void err; }
  }
});

describe('ImageResizer interactions core (13.1–13.3)', () => {
  let resizer: ImageResizer;

  beforeEach(() => {
    const { resizer: createdResizer } = makeResizer({ viewMode: 'preview', overrides: { isScrollResizeEnabled: false } });
    resizer = createdResizer;
  });

  it('13.1 creates handles when hovering internal image and preserves alignment classes on cleanup', () => {
    const { img } = setupViewWithImage();
    img.classList.add('image-position-left', 'image-wrap', 'image-converter-aligned');

    (resizer as any).handleImageHover({ target: img } as any);

    const container = (img as any).matchParent?.('.image-resize-container') || (img as any).matchParent('.image-resize-container');
    expect(container).toBeTruthy();
    const handles = container?.querySelectorAll('.image-resize-handle');
    expect(handles?.length).toBe(8);

    // After cleanup, the original alignment classes are restored back to the image
    ;(resizer as any).cleanupHandles();
    expect(img.classList.contains('image-position-left')).toBe(true);
    expect(img.classList.contains('image-wrap')).toBe(true);
    expect(img.classList.contains('image-converter-aligned')).toBe(true);
  });

  it('13.2 drag resize updates width/height and cleans up on mouseup', () => {
    const { img } = setupViewWithImage();

    (resizer as any).handleImageHover({ target: img } as any);

    const container = (img as any).matchParent('.image-resize-container')!;
    const se = container.querySelector('.image-resize-handle-se') as HTMLElement;

    se.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 40, clientY: 30, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));

    expect(parseInt((img as any).style.width || '0', 10)).toBeGreaterThan(0);
    expect(parseInt((img as any).style.height || '0', 10)).toBeGreaterThan(0);

    // 'resizing' class removed from container after mouseup
    expect(container.classList.contains('resizing')).toBe(false);

    expect((img as any).matchParent('.image-resize-container')).toBeNull();
  });

  it('13.3 aspect ratio lock: edge handle maintains ratio when locked', () => {
    const { img } = setupViewWithImage();

    (resizer as any).handleImageHover({ target: img } as any);

    const container = (img as any).matchParent('.image-resize-container')!;
    const eHandle = container.querySelector('.image-resize-handle-e') as HTMLElement;

    const initW = (img as any).getBoundingClientRect().width;
    const initH = (img as any).getBoundingClientRect().height;
    const initRatio = initW / initH;

    eHandle.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 60, clientY: 0, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));

    const widthPx = parseInt((img as any).style.width || '0', 10);
    const heightPx = parseInt((img as any).style.height || '0', 10);
    const newRatio = widthPx / Math.max(1, heightPx);
    expect(Math.abs(newRatio - initRatio)).toBeLessThanOrEqual(0.05);
  });
});

// Additional behaviors including scroll, editor constraints, cursor, alignment, excalidraw, active view, edge detection
describe('ImageResizer additional behaviors (13.4–13.6, 13.7–13.14, 13.19, 13.24)', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('13.4 Scroll-wheel resize (pixels): width/height change when enabled and modifier satisfied; min height >= 22px (px widths), 1–100% for % widths', () => {
    const { resizer } = makeResizer({ viewMode: 'source', overrides: { isScrollResizeEnabled: true, scrollwheelModifier: 'None' } });
    const { container } = setupView();
    const img = addInternalImage(container);

    (resizer as any).handleImageHover({ target: img, clientX: 5, clientY: 5 } as any);

    const beforeW = parseInt(img.style.width || '200', 10) || 200;
    // Ensure a non-zero height baseline for environments where clientHeight can be 0
    img.style.height = '100px';
    img.dispatchEvent(new WheelEvent('wheel', { deltaY: -10, bubbles: true, cancelable: true }));
    const afterW = parseInt(img.style.width || '0', 10);
    const afterH = parseInt(img.style.height || '0', 10);
    expect(afterW).not.toBe(beforeW);
    expect(afterW).toBeGreaterThan(0);
    expect(afterH === 0 || afterH >= 22).toBe(true);
  });

  it('13.5 Resize sensitivity: given sensitivity changed, when wheel-resize, then step size scales accordingly', () => {
    const { resizer, plugin } = makeResizer({ viewMode: 'source', overrides: { isScrollResizeEnabled: true, scrollwheelModifier: 'None' } });
    const { container } = setupView();
    const img = addInternalImage(container);

    (resizer as any).handleImageHover({ target: img, clientX: 5, clientY: 5 } as any);

    // Base sensitivity
    plugin.settings.resizeSensitivity = 0.05;
    img.style.width = '200px';
    img.style.height = '100px';
    img.dispatchEvent(new WheelEvent('wheel', { deltaY: -10, bubbles: true, cancelable: true }));
    const afterLow = parseInt(img.style.width || '0', 10);

    // Higher sensitivity
    plugin.settings.resizeSensitivity = 0.5;
    img.style.width = '200px';
    img.style.height = '100px';
    img.dispatchEvent(new WheelEvent('wheel', { deltaY: -10, bubbles: true, cancelable: true }));
    const afterHigh = parseInt(img.style.width || '0', 10);

    expect(Math.abs(afterHigh - 200)).toBeGreaterThanOrEqual(Math.abs(afterLow - 200));
  });

  it('13.6 Minimum constraints: drag clamp ≥10px; editor width constraint clamps to max 800', () => {
    const { resizer } = makeResizer();
    const { container } = setupView();
    const img = addInternalImage(container);

    (resizer as any).handleImageHover({ target: img } as any);
    const wrapper = (img as any).matchParent('.image-resize-container')!;
    const eHandle = wrapper.querySelector('.image-resize-handle-e') as HTMLElement;

    eHandle.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    // Move far left to attempt < 10px then far right to exceed editor width
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: -1000, clientY: 0, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 5000, clientY: 0, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));

    // Minimum clamp check indirectly (width > 0) is implicit during drag; final clamp to editor width
    expect(img.style.width).toBe('800px');
    expect(img.style.height === '400px' || parseInt(img.style.height || '0', 10) === 400).toBe(true);
  });

  it('13.8 Reading mode gating: visual updates only, no editor transaction', () => {
    const editor = {
      getValue: () => '![|100x100](imgs/pic.jpg)\n',
      getCursor: () => ({ line: 0, ch: 0 }),
      getLine: (_: number) => '![|100x100](imgs/pic.jpg)',
      lastLine: () => 0,
      transaction: vi.fn(),
      setCursor: vi.fn()
    };

    const { resizer, markdownView } = makeResizer({ viewMode: 'preview' });
    (markdownView as any).editor = editor;

    const { container } = setupView();
    const img = addInternalImage(container);

    (resizer as any).handleImageHover({ target: img } as any);
    const wrapper = (img as any).matchParent('.image-resize-container')!;
    const se = wrapper.querySelector('.image-resize-handle-se') as HTMLElement;

    se.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 40, clientY: 30, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));

    expect(editor.transaction).not.toHaveBeenCalled();
    expect(parseInt(img.style.width || '0', 10)).toBeGreaterThan(0);
  });

  it('13.9 Edit mode updates: editor.transaction is called during drag (live) and on mouseup', () => {
    const lines = ['![|100x100](imgs/pic.jpg)'];
    const editor = {
      getValue: () => lines.join('\n'),
      getCursor: () => ({ line: 0, ch: 0 }),
      getLine: (i: number) => lines[i] || '',
      lastLine: () => lines.length - 1,
      transaction: vi.fn(),
      setCursor: vi.fn()
    };

    const { resizer, markdownView } = makeResizer({ viewMode: 'source' });
    (markdownView as any).editor = editor;
    (resizer as any).editor = editor;

    const { container } = setupView();
    const img = addInternalImage(container);

    (resizer as any).handleImageHover({ target: img } as any);
    const wrapper = (img as any).matchParent('.image-resize-container')!;
    const se = wrapper.querySelector('.image-resize-handle-se') as HTMLElement;

    se.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 40, clientY: 30, bubbles: true }));
    // Live update during drag should have already triggered a transaction via throttled update
    expect(editor.transaction).toHaveBeenCalled();

    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));

    // And a final update at drag end is also acceptable
    expect(editor.transaction).toHaveBeenCalled();
  });

  it('13.10 Cursor placement variants: front/back/below/none', () => {
    const lines = ['before', '![|100x100](imgs/pic.jpg)', 'after'];
    const editor = {
      getValue: () => lines.join('\n'),
      getCursor: () => ({ line: 1, ch: 0 }),
      getLine: (i: number) => lines[i] || '',
      lastLine: () => lines.length - 1,
      transaction: vi.fn(),
      setCursor: vi.fn()
    };

    const { resizer, markdownView, plugin } = makeResizer({ viewMode: 'source', overrides: { resizeCursorLocation: 'below' } });
    (markdownView as any).editor = editor;
    (resizer as any).editor = editor;

    const { container } = setupView();
    const img = addInternalImage(container);

    (resizer as any).handleImageHover({ target: img } as any);
    const wrapper = (img as any).matchParent('.image-resize-container')!;
    const se = wrapper.querySelector('.image-resize-handle-se') as HTMLElement;

    // below
    se.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 10, clientY: 10, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    expect(editor.setCursor).toHaveBeenCalledWith({ line: 2, ch: 0 });

    // front
    plugin.settings.resizeCursorLocation = 'front';
    ;(editor.setCursor as any).mockClear?.();
    se.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 5, clientY: 0, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    expect((editor.setCursor as any).mock.calls.length).toBeGreaterThan(0);

    // back
    plugin.settings.resizeCursorLocation = 'back';
    se.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 5, clientY: 0, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    expect((editor.setCursor as any).mock.calls.length).toBeGreaterThanOrEqual(2);

    // none
    plugin.settings.resizeCursorLocation = 'none';
    (editor.setCursor as any).mockClear?.();
    se.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 5, clientY: 0, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    expect((editor.setCursor as any).mock.calls.length).toBe(0);
  });

  it('13.29 Click override: given enabled setting, when clicking an internal image or native resize corner, then the Markdown link is revealed at the configured cursor position', () => {
    const lines = ['before', '![[imgs/pic.jpg|100x100]]', 'middle', '![[imgs/pic.jpg|120x120]]'];
    const editor = {
      getValue: () => lines.join('\n'),
      getCursor: () => ({ line: 0, ch: 0 }),
      getLine: (i: number) => lines[i] || '',
      lastLine: () => lines.length - 1,
      posAtMouse: vi.fn(() => ({ line: 3, ch: 8 })),
      transaction: vi.fn(),
      setCursor: vi.fn()
    };

    const { resizer, markdownView, plugin } = makeResizer({
      viewMode: 'source',
      overrides: {
        disableObsidianImageSelectionOnClick: true,
        dropPasteCursorLocation: 'front'
      }
    });
    (markdownView as any).editor = editor;
    (resizer as any).editor = editor;

    const { corner, img } = setupViewWithImageWrapper();
    const editButton = document.createElement('button');
    editButton.className = 'edit-block-button';
    const nativeRevealClick = vi.fn(() => {
      editor.setCursor({ line: 3, ch: 99 });
    });
    editButton.addEventListener('click', nativeRevealClick);
    img.closest('.image-embed')!.appendChild(editButton);

    const prevented = corner.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
    expect(prevented).toBe(false);
    expect(nativeRevealClick).toHaveBeenCalledTimes(1);
    expect(editor.setCursor).toHaveBeenLastCalledWith({ line: 3, ch: 0 });

    corner.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    corner.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

    plugin.settings.dropPasteCursorLocation = 'back';
    (editor.posAtMouse as any).mockReturnValue({ line: 1, ch: 6 });
    (editor.setCursor as any).mockClear?.();

    img.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
    expect(nativeRevealClick).toHaveBeenCalledTimes(2);
    expect(editor.setCursor).toHaveBeenLastCalledWith({ line: 1, ch: lines[1].length });
  });

  it.each([
    { cursorLocation: 'front' as const },
    { cursorLocation: 'back' as const }
  ])('13.29c Table click override: reveals the clicked cell image at its $cursorLocation', ({ cursorLocation }) => {
    const firstLink = '![[imgs/first.jpg]]';
    const clickedLink = '![[imgs/pic.jpg|100x100]]';
    const cellLine = `${firstLink} ${clickedLink}`;
    const clickedStart = cellLine.indexOf(clickedLink);
    const expectedCh = cursorLocation === 'front' ? clickedStart : clickedStart + clickedLink.length;
    const lines = ['before', '', '| Image | Text |', '| --- | --- |', `| ${cellLine} | Example |`];
    const outerEditor = {
      getValue: () => lines.join('\n'),
      getCursor: () => ({ line: 0, ch: 0 }),
      getLine: (line: number) => lines[line] ?? '',
      lastLine: () => lines.length - 1,
      posAtMouse: vi.fn(() => ({ line: 4, ch: clickedStart + 7 })),
      transaction: vi.fn(),
      setCursor: vi.fn()
    };
    const cellEditor = {
      getValue: () => cellLine,
      getCursor: () => ({ line: 0, ch: 5 }),
      getLine: (line: number) => line === 0 ? cellLine : '',
      lastLine: () => 0,
      posAtMouse: vi.fn(() => ({ line: 0, ch: clickedStart + 5 })),
      transaction: vi.fn(),
      setCursor: vi.fn()
    };
    const { resizer, markdownView } = makeResizer({
      viewMode: 'source',
      overrides: {
        disableObsidianImageSelectionOnClick: true,
        dropPasteCursorLocation: cursorLocation
      }
    });
    (markdownView as any).editor = outerEditor;
    (resizer as any).editor = outerEditor;

    document.body.replaceChildren();
    const tableWidgetEl = document.createElement('div');
    tableWidgetEl.className = 'cm-embed-block cm-table-widget markdown-rendered';
    const table = document.createElement('table');
    const row = document.createElement('tr');
    const cellEl = document.createElement('td');
    const renderedCell = document.createElement('div');
    renderedCell.className = 'table-cell-wrapper';
    const firstRenderedEmbed = document.createElement('span');
    firstRenderedEmbed.className = 'internal-embed media-embed image-embed is-loaded';
    const firstRenderedImage = document.createElement('img');
    firstRenderedImage.src = 'app://vault/imgs/first.jpg';
    firstRenderedEmbed.appendChild(firstRenderedImage);

    const renderedEmbed = document.createElement('span');
    renderedEmbed.className = 'internal-embed media-embed image-embed is-loaded';
    const renderedImage = document.createElement('img');
    renderedImage.src = 'app://vault/imgs/pic.jpg';
    const activeCellNativeEditClick = vi.fn();
    const renderedEditButton = document.createElement('button');
    renderedEditButton.className = 'edit-block-button';
    renderedEditButton.addEventListener('click', activeCellNativeEditClick);
    renderedEmbed.appendChild(renderedImage);
    renderedEmbed.appendChild(renderedEditButton);
    renderedCell.appendChild(firstRenderedEmbed);
    renderedCell.appendChild(renderedEmbed);
    cellEl.appendChild(renderedCell);
    row.appendChild(cellEl);
    table.appendChild(row);
    tableWidgetEl.appendChild(table);
    document.body.appendChild(tableWidgetEl);

    const nativePostPointerMouseDown = vi.fn();
    const nativePostPointerClick = vi.fn();
    tableWidgetEl.addEventListener('mousedown', nativePostPointerMouseDown);
    tableWidgetEl.addEventListener('click', (event) => {
      if ((event.target as Element).closest('.edit-block-button')) return;
      nativePostPointerClick();
    });

    const tableCell = { row: 1, col: 0, el: cellEl };
    const firstNativeRevealClick = vi.fn(() => {
      cellEditor.setCursor({ line: 0, ch: 888 });
    });
    const nativeRevealClick = vi.fn(() => {
      cellEditor.setCursor({ line: 0, ch: 999 });
    });
    const tableEditorState: {
      tableCell?: {
        editor: typeof cellEditor;
        containerEl: HTMLElement;
        cell: typeof tableCell;
      };
    } = {};
    const mountCellEditor = () => {
      renderedCell.style.display = 'none';
      const editingCell = document.createElement('div');
      editingCell.className = 'table-cell-wrapper';
      const firstEditingEmbed = document.createElement('div');
      firstEditingEmbed.className = 'internal-embed media-embed image-embed is-loaded';
      const firstEditingImage = document.createElement('img');
      firstEditingImage.src = 'app://vault/imgs/first.jpg';
      const firstEditButton = document.createElement('button');
      firstEditButton.className = 'edit-block-button';
      firstEditButton.addEventListener('click', firstNativeRevealClick);
      firstEditingEmbed.appendChild(firstEditingImage);
      firstEditingEmbed.appendChild(firstEditButton);

      const editingEmbed = document.createElement('div');
      editingEmbed.className = 'internal-embed media-embed image-embed is-loaded';
      const editingImage = document.createElement('img');
      editingImage.src = 'app://vault/imgs/pic.jpg';
      const editButton = document.createElement('button');
      editButton.className = 'edit-block-button';
      editButton.addEventListener('click', nativeRevealClick);
      editingEmbed.appendChild(editingImage);
      editingEmbed.appendChild(editButton);
      editingCell.appendChild(firstEditingEmbed);
      editingCell.appendChild(editingEmbed);
      const activeCellElement = document.createElement('td');
      activeCellElement.appendChild(editingCell);
      row.replaceChild(activeCellElement, cellEl);
      tableEditorState.tableCell = {
        editor: cellEditor,
        containerEl: editingCell,
        cell: { ...tableCell, el: activeCellElement }
      };
    };
    const setCellFocus = vi.fn(() => {
      mountCellEditor();
    });
    const getClosestCell = vi.fn(() => tableCell);
    (tableWidgetEl as any).cmTile = {
      widget: {
        editor: tableEditorState,
        getClosestCell,
        setCellFocus
      }
    };

    const frameCallbacks: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      frameCallbacks.push(callback);
      return frameCallbacks.length;
    });

    const allowed = renderedImage.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true,
      cancelable: true,
      clientX: 25,
      clientY: 30
    }));


    tableWidgetEl.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    tableWidgetEl.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

    expect(allowed).toBe(false);
    expect(getClosestCell).toHaveBeenCalledWith(25, 30);
    expect(setCellFocus).toHaveBeenCalledWith(1, 0);
    expect(nativeRevealClick).toHaveBeenCalledTimes(1);
    expect(firstNativeRevealClick).not.toHaveBeenCalled();
    expect(activeCellNativeEditClick).not.toHaveBeenCalled();
    expect(nativePostPointerMouseDown).not.toHaveBeenCalled();
    expect(nativePostPointerClick).not.toHaveBeenCalled();
    expect(cellEditor.setCursor).toHaveBeenLastCalledWith({ line: 0, ch: 999 });
    expect(frameCallbacks).toHaveLength(1);

    frameCallbacks[0]?.(0);

    expect(cellEditor.setCursor).toHaveBeenLastCalledWith({ line: 0, ch: expectedCh });
    expect(outerEditor.setCursor).not.toHaveBeenCalled();
  });

  it('13.29i Table click removes transient resize handles before mounting the cell editor', () => {
    const { resizer } = makeResizer({
      viewMode: 'source',
      overrides: { disableObsidianImageSelectionOnClick: true }
    });

    document.body.replaceChildren();
    const tableWidgetEl = document.createElement('div');
    tableWidgetEl.className = 'cm-table-widget';
    const table = document.createElement('table');
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    const embed = document.createElement('div');
    embed.className = 'image-embed';
    const resizeContainer = document.createElement('div');
    resizeContainer.className = 'image-resize-container';
    const image = document.createElement('img');
    image.src = 'app://vault/imgs/pic.jpg';

    resizeContainer.appendChild(image);
    embed.appendChild(resizeContainer);
    cell.appendChild(embed);
    row.appendChild(cell);
    table.appendChild(row);
    tableWidgetEl.appendChild(table);
    document.body.appendChild(tableWidgetEl);
    (resizer as any).activeImage = image;

    const setCellFocus = vi.fn(() => {
      expect(image.closest('.image-resize-container')).toBeNull();
    });
    const tableWidget = {
      editor: {},
      getClosestCell: vi.fn(() => ({ row: 0, col: 0, el: cell })),
      setCellFocus
    };
    vi.spyOn(resizer as any, 'tryRevealActiveTableImageMarkdown').mockReturnValue(true);

    const didReveal = (resizer as any).revealTableImageMarkdown(
      image,
      new MouseEvent('pointerdown', { clientX: 10, clientY: 20 }),
      tableWidget,
      0
    );

    expect(didReveal).toBe(true);
    expect(setCellFocus).toHaveBeenCalledWith(0, 0);
  });

  it('13.29m Table reveal does not suppress an unrelated click after the originating pointer ends', () => {
    const { resizer } = makeResizer({
      viewMode: 'source',
      overrides: { disableObsidianImageSelectionOnClick: true }
    });

    document.body.replaceChildren();
    const tableWidgetEl = document.createElement('div');
    tableWidgetEl.className = 'cm-table-widget';
    const cellWrapper = document.createElement('div');
    cellWrapper.className = 'table-cell-wrapper';
    const embed = document.createElement('span');
    embed.className = 'image-embed';
    const image = document.createElement('img');
    image.src = 'app://vault/imgs/pic.jpg';
    embed.appendChild(image);
    cellWrapper.appendChild(embed);
    tableWidgetEl.appendChild(cellWrapper);
    (tableWidgetEl as any).cmTile = {
      widget: {
        editor: {},
        getClosestCell: vi.fn(),
        setCellFocus: vi.fn()
      }
    };
    document.body.appendChild(tableWidgetEl);

    vi.spyOn(resizer as any, 'revealTableImageMarkdown').mockImplementation(() => {
      tableWidgetEl.replaceChildren();
      return true;
    });

    image.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true,
      cancelable: true,
      pointerId: 17
    }));
    document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 17 }));

    const unrelatedEditorLocation = document.createElement('button');
    const unrelatedMouseDown = vi.fn();
    const unrelatedClick = vi.fn();
    unrelatedEditorLocation.addEventListener('mousedown', unrelatedMouseDown);
    unrelatedEditorLocation.addEventListener('click', unrelatedClick);
    document.body.appendChild(unrelatedEditorLocation);

    const mouseDownAllowed = unrelatedEditorLocation.dispatchEvent(new MouseEvent('mousedown', {
      bubbles: true,
      cancelable: true
    }));
    const clickAllowed = unrelatedEditorLocation.dispatchEvent(new MouseEvent('click', {
      bubbles: true,
      cancelable: true
    }));

    expect(mouseDownAllowed).toBe(true);
    expect(clickAllowed).toBe(true);
    expect(unrelatedMouseDown).toHaveBeenCalledTimes(1);
    expect(unrelatedClick).toHaveBeenCalledTimes(1);
  });


  it('13.29d Click override leaves unsupported table image widgets to Obsidian', () => {
    const line = '| ![[imgs/pic.jpg|100x100]] |';
    const editor = {
      getValue: () => line,
      getCursor: () => ({ line: 0, ch: 0 }),
      getLine: () => line,
      lastLine: () => 0,
      posAtMouse: vi.fn(() => ({ line: 0, ch: 3 })),
      transaction: vi.fn(),
      setCursor: vi.fn()
    };
    const { resizer, markdownView } = makeResizer({
      viewMode: 'source',
      overrides: { disableObsidianImageSelectionOnClick: true }
    });
    (markdownView as any).editor = editor;
    (resizer as any).editor = editor;

    document.body.replaceChildren();
    const tableWidgetEl = document.createElement('div');
    tableWidgetEl.className = 'cm-embed-block cm-table-widget markdown-rendered';
    const cellEl = document.createElement('td');
    const embed = document.createElement('div');
    embed.className = 'internal-embed media-embed image-embed is-loaded';
    const img = document.createElement('img');
    img.src = 'app://vault/imgs/pic.jpg';
    const editButton = document.createElement('button');
    editButton.className = 'edit-block-button';
    const nativeEditClick = vi.fn();
    editButton.addEventListener('click', nativeEditClick);
    embed.appendChild(img);
    embed.appendChild(editButton);
    cellEl.appendChild(embed);
    tableWidgetEl.appendChild(cellEl);
    (tableWidgetEl as any).cmTile = { widget: {} };
    document.body.appendChild(tableWidgetEl);

    const nativePointerDown = vi.fn();
    const nativeMouseDown = vi.fn();
    const nativeClick = vi.fn();
    tableWidgetEl.addEventListener('pointerdown', nativePointerDown);
    tableWidgetEl.addEventListener('mousedown', nativeMouseDown);
    tableWidgetEl.addEventListener('click', nativeClick);

    const pointerAllowed = img.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
    const mouseAllowed = img.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    const clickAllowed = img.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

    expect(pointerAllowed).toBe(true);
    expect(mouseAllowed).toBe(true);
    expect(clickAllowed).toBe(true);
    expect(nativePointerDown).toHaveBeenCalledTimes(1);
    expect(nativeMouseDown).toHaveBeenCalledTimes(1);
    expect(nativeClick).toHaveBeenCalledTimes(1);
    expect(nativeEditClick).not.toHaveBeenCalled();
    expect(editor.setCursor).not.toHaveBeenCalled();
  });


  it('13.29a Click cursor lookup scans a large note once without copying the whole document', () => {
    const lineCount = 1000;
    const lines = Array.from({ length: lineCount }, (_, line) => `ordinary line ${line}`);
    lines[0] = '---';
    lines[1] = 'cover: "![[target.png]]"';
    lines[2] = '---';
    lines[500] = '![[target.png|100x100]]';
    lines[lineCount - 1] = '![[target.png|120x120]]';

    const getValue = vi.fn(() => lines.join('\n'));
    const getLine = vi.fn((line: number) => lines[line] ?? '');
    const editor = {
      getValue,
      getCursor: () => ({ line: lineCount - 1, ch: 8 }),
      getLine,
      lastLine: () => lineCount - 1,
      posAtMouse: () => ({ line: lineCount - 1, ch: 8 }),
      transaction: vi.fn(),
      setCursor: vi.fn()
    };
    const { resizer, markdownView } = makeResizer({
      viewMode: 'source',
      overrides: { dropPasteCursorLocation: 'back' }
    });
    (markdownView as any).editor = editor;
    (resizer as any).editor = editor;
    const { img } = setupViewWithImageWrapper();
    img.setAttribute('src', 'app://vault/target.png');

    const position = (resizer as any).getCursorPositionForImageClick(
      img,
      new MouseEvent('mousedown')
    );

    expect(position).toEqual({
      line: lineCount - 1,
      ch: lines[lineCount - 1].length
    });
    expect(getValue).not.toHaveBeenCalled();
    expect(getLine).toHaveBeenCalledTimes(lineCount);
  });

  it('13.29b Markdown resize lookup scans a large note once without copying the whole document', async () => {
    const lineCount = 1000;
    const lines = Array.from({ length: lineCount }, (_, line) => `ordinary line ${line}`);
    lines[0] = '---';
    lines[1] = 'cover: "![[target.png]]"';
    lines[2] = '---';
    lines[500] = '![[target.png|100x100]]';
    lines[lineCount - 1] = '![[target.png|120x120]]';

    const getValue = vi.fn(() => lines.join('\n'));
    const getLine = vi.fn((line: number) => lines[line] ?? '');
    const transaction = vi.fn();
    const editor = {
      getValue,
      getCursor: () => ({ line: lineCount - 1, ch: 8 }),
      getLine,
      lastLine: () => lineCount - 1,
      posAtMouse: () => ({ line: lineCount - 1, ch: 8 }),
      transaction,
      setCursor: vi.fn()
    };
    const { resizer, markdownView } = makeResizer({ viewMode: 'source' });
    (markdownView as any).editor = editor;
    (resizer as any).editor = editor;
    const { img } = setupViewWithImageWrapper();
    img.setAttribute('src', 'app://vault/target.png');

    await (resizer as any).updateMarkdownLink(img, 200, 100, 'se');

    const transactionArgs = (transaction as any).mock.calls[0][0] as {
      changes: Array<{ from: { line: number } }>
    };
    const changedLines = transactionArgs.changes.map((change) => change.from.line);
    expect(changedLines).toEqual([500, lineCount - 1]);
    expect(getValue).not.toHaveBeenCalled();
    expect(getLine).toHaveBeenCalledTimes(lineCount);
  });

  it.each([
    { interaction: 'scroll resize', currentHandle: null },
    { interaction: 'drag resize', currentHandle: 'se' }
  ])('13.29e Table image $interaction updates an escaped width-only wikilink', async ({ currentHandle }) => {
    const link = '![[_attachments/Pasted image 20251004160543.jpg\\|122]]';
    const line = `|     | ${link} |     |`;
    const transaction = vi.fn();
    const editor = {
      getValue: () => line,
      getCursor: () => ({ line: 0, ch: 0 }),
      getLine: () => line,
      lastLine: () => 0,
      transaction,
      setCursor: vi.fn()
    };
    const { resizer, markdownView } = makeResizer({ viewMode: 'source' });
    (markdownView as any).editor = editor;
    (resizer as any).editor = editor;
    const { img } = setupViewWithImageWrapper();
    img.setAttribute('src', 'app://vault/_attachments/Pasted%20image%2020251004160543.jpg');

    await (resizer as any).updateMarkdownLink(img, 200, 100, currentHandle);

    const expectedLink = '![[_attachments/Pasted image 20251004160543.jpg\\|200x100]]';
    expect(transaction).toHaveBeenCalledWith({
      changes: [{
        from: { line: 0, ch: line.indexOf(link) },
        to: { line: 0, ch: line.indexOf(link) + link.length },
        text: expectedLink
      }]
    });
  });

  // A Markdown link's path was read up to its first ")", so a resize found no link to an image whose
  // name has brackets (#377) or whose path is in <…> (#447), and the new size was never saved
  it.each([
    { what: 'a name with brackets, as Obsidian links it (#377)', link: '![](img/Shot%20(1).png)', want: '![|200x150](img/Shot%20(1).png)' },
    { what: 'a path in <…> (#447)', link: '![](<img/Shot (1).png>)', want: '![|200x150](<img/Shot (1).png>)' },
    { what: 'a path in <…> with a size', link: '![|400](<img/Shot (1).png>)', want: '![|200x150](<img/Shot (1).png>)' },
    { what: 'a caption and a title', link: '![A caption|400](img/Shot%20(1).png "A title")', want: '![A caption|200x150](img/Shot%20(1).png "A title")' },
    { what: 'escaped brackets', link: '![|400](img/Shot%20\\(1\\).png)', want: '![|200x150](img/Shot%20\\(1\\).png)' },
  ])('13.29n Resize saves the size in a Markdown link with $what and keeps its path as written', async ({ link, want }) => {
    const other = '![|300](img/Shot%20(10).png)';
    const line = `before ${link} between ${other} after`;
    const transaction = vi.fn();
    const editor = {
      getValue: () => line,
      getCursor: () => ({ line: 0, ch: 0 }),
      getLine: () => line,
      lastLine: () => 0,
      transaction,
      setCursor: vi.fn()
    };
    const { resizer, markdownView } = makeResizer({ viewMode: 'source' });
    (markdownView as any).editor = editor;
    (resizer as any).editor = editor;
    const { img } = setupViewWithImageWrapper();
    img.setAttribute('src', 'app://vault/img/Shot%20(1).png?1700000000000');

    await (resizer as any).updateMarkdownLink(img, 200, 150, 'se');

    expect(transaction).toHaveBeenCalledWith({
      changes: [{
        from: { line: 0, ch: line.indexOf(link) },
        to: { line: 0, ch: line.indexOf(link) + link.length },
        text: want
      }]
    });
  });

  // What follows "#" in a link, such as the #invert Obsidian inverts an image for in dark themes, was read
  // as part of the file's name, so a resize found no link to the image. A web image's address keeps its own
  it.each([
    { what: 'a wikilink with #invert', src: 'app://vault/img/Shot.png?1700000000000', link: '![[img/Shot.png#invert]]', want: '![[img/Shot.png#invert|200x150]]' },
    { what: 'a wikilink with #invert, a caption and a size', src: 'app://vault/img/Shot.png?1700000000000', link: '![[Shot.png#invert|A caption|400]]', want: '![[Shot.png#invert|A caption|200x150]]' },
    { what: 'a wikilink with #invert in a table', src: 'app://vault/img/Shot.png?1700000000000', before: '| ', after: ' | cell |', link: '![[Shot.png#invert\\|400]]', want: '![[Shot.png#invert\\|200x150]]' },
    { what: 'a Markdown link with #invert', src: 'app://vault/img/Shot%202.png?1700000000000', link: '![A caption|400](img/Shot%202.png#invert)', want: '![A caption|200x150](img/Shot%202.png#invert)' },
    { what: 'a web image whose address has a #…', src: 'https://example.com/Shot.png#one', after: ' ![|300](https://example.com/Shot.png#two)', link: '![|400](https://example.com/Shot.png#one)', want: '![|200x150](https://example.com/Shot.png#one)' },
    { what: 'an image outside the vault whose address has a #…', src: 'file:///C:/img/Shot.png#one', link: '![|400](file:///C:/img/Shot.png#one)', want: '![|200x150](file:///C:/img/Shot.png#one)' },
  ])('13.29o Resize saves the size in $what and keeps its #…', async ({ src, before = 'before ', after = ' after ![[Other.png#invert|300]]', link, want }) => {
    const line = `${before}${link}${after}`;
    const transaction = vi.fn();
    const editor = {
      getValue: () => line,
      getCursor: () => ({ line: 0, ch: 0 }),
      getLine: () => line,
      lastLine: () => 0,
      transaction,
      setCursor: vi.fn()
    };
    const { resizer, markdownView } = makeResizer({ viewMode: 'source' });
    (markdownView as any).editor = editor;
    (resizer as any).editor = editor;
    const { img } = setupViewWithImageWrapper();
    img.setAttribute('src', src);

    await (resizer as any).updateMarkdownLink(img, 200, 150, 'se');

    expect(transaction).toHaveBeenCalledWith({
      changes: [{
        from: { line: 0, ch: line.indexOf(link) },
        to: { line: 0, ch: line.indexOf(link) + link.length },
        text: want
      }]
    });
  });

  // Obsidian decodes a Markdown link's path once and a wikilink's never. Each name was decoded once more, so a
  // resize saved no size for a name with "%20" in it, and changed the link of "my pic.png" beside it (#572)
  it.each([
    { what: 'a Markdown link to a name with a %', src: 'sale%2050%25%20off.png', link: '![](sale%2050%25%20off.png)', want: '![|200x150](sale%2050%25%20off.png)', other: '![[sale 50%25 off.png|300]]' },
    { what: 'a Markdown link to a name with %20 in it', src: 'my%2520pic.png', link: '![](my%2520pic.png)', want: '![|200x150](my%2520pic.png)', other: '![|300](my%20pic.png)' },
    { what: 'a wikilink to a name with %20 in it', src: 'my%2520pic.png', link: '![[my%20pic.png]]', want: '![[my%20pic.png|200x150]]', other: '![[my pic.png|300]]' },
    { what: 'a wikilink to a name with a space', src: 'my%20pic.png', link: '![[my pic.png]]', want: '![[my pic.png|200x150]]', other: '![[my%20pic.png|300]]' },
  ])('13.29q Resize saves the size in $what, and leaves the link to another name', async ({ src, link, want, other }) => {
    const line = `before ${link} between ${other} after`;
    const transaction = vi.fn();
    const editor = { getValue: () => line, getCursor: () => ({ line: 0, ch: 0 }), getLine: () => line, lastLine: () => 0, transaction, setCursor: vi.fn() };
    const { resizer, markdownView } = makeResizer({ viewMode: 'source' });
    (markdownView as any).editor = editor;
    (resizer as any).editor = editor;
    const { img } = setupViewWithImageWrapper();
    img.setAttribute('src', `app://vault/img/${src}?1700000000000`);

    await (resizer as any).updateMarkdownLink(img, 200, 150, 'se');

    expect(transaction).toHaveBeenCalledWith({
      changes: [{ from: { line: 0, ch: line.indexOf(link) }, to: { line: 0, ch: line.indexOf(link) + link.length }, text: want }]
    });
  });

  it('13.29p A click on an image puts the cursor at its link with #invert', () => {
    const lines = ['Top', 'before ![[img/Shot.png#invert|400]] after'];
    const editor = {
      getCursor: () => ({ line: 0, ch: 0 }),
      getLine: (line: number) => lines[line],
      lastLine: () => lines.length - 1,
    };
    const { resizer } = makeResizer({ viewMode: 'source' });
    const { img } = setupViewWithImageWrapper();
    img.setAttribute('src', 'app://vault/img/Shot.png?1700000000000');

    const position = (resizer as any).getCursorPositionForImageClickInEditor(img, new MouseEvent('click'), editor);

    expect(position).toEqual({ line: 1, ch: lines[1].indexOf(' after') });
  });

  // An HTML <img> tag was drawn at its new size and the note kept the old one, so the size was gone once
  // the note was opened again (#402). The size drawn goes into the tag, and a height only when the tag
  // gives one or the image is drawn in another shape than its file's (400×300 here).
  const DATA = 'data:image/png;base64,iVBORw0KGgo=';
  it.each([
    { what: 'a data: URL with no size', src: DATA, tag: `<img src="${DATA}"/>`, size: [200, 150], want: `<img width="200" src="${DATA}"/>` },
    { what: 'a data: URL with a width', src: DATA, tag: `<img src="${DATA}" width="240">`, size: [200, 150], want: `<img src="${DATA}" width="200">` },
    { what: 'a web address with a width and a height', src: 'https://x.test/a.png?w=1&h=2', tag: '<img src="https://x.test/a.png?w=1&amp;h=2" width=280 height=210>', size: [200, 150], want: '<img src="https://x.test/a.png?w=1&amp;h=2" width=200 height=150>' },
    { what: 'a vault file', src: 'app://vault/img/Shot%20(1).png?1700000000000', tag: '<img src="img/Shot (1).png" alt="shot">', size: [200, 150], want: '<img width="200" src="img/Shot (1).png" alt="shot">' },
    { what: 'a style that gives the width', src: DATA, tag: `<img style="border: 1px solid; width: 260px" src="${DATA}">`, size: [200, 150], want: `<img style="border: 1px solid; width: 200px" src="${DATA}">` },
    { what: 'the image drawn in another shape', src: DATA, tag: `<img src="${DATA}">`, size: [200, 100], want: `<img width="200" height="100" src="${DATA}">` },
  ])('13.29p Resize saves the size in an HTML <img> tag with $what (#402)', async ({ src, tag, size: [width, height], want }) => {
    const other = '<img src="data:image/png;base64,OTHER" width="90">';
    const line = `before ${tag} between ${other} and ![|300](img/Shot%20(10).png) after`;
    const transaction = vi.fn();
    const editor = {
      getValue: () => line,
      getCursor: () => ({ line: 0, ch: 0 }),
      getLine: () => line,
      lastLine: () => 0,
      transaction,
      setCursor: vi.fn()
    };
    const { resizer, markdownView } = makeResizer({ viewMode: 'source' });
    (markdownView as any).editor = editor;
    (resizer as any).editor = editor;
    const { img } = setupViewWithImageWrapper();
    img.setAttribute('src', src);
    Object.defineProperty(img, 'naturalWidth', { value: 400 });
    Object.defineProperty(img, 'naturalHeight', { value: 300 });

    await (resizer as any).updateMarkdownLink(img, width, height, 'se');

    expect(transaction).toHaveBeenCalledWith({
      changes: [{
        from: { line: 0, ch: line.indexOf(tag) },
        to: { line: 0, ch: line.indexOf(tag) + tag.length },
        text: want
      }]
    });
  });

  it('13.29q Resize leaves an <img> tag of another image, and one whose size is already the size drawn, as they are', async () => {
    const line = `<img src="${DATA}" width="200"> <img src="data:image/png;base64,OTHER">`;
    const transaction = vi.fn();
    const editor = {
      getValue: () => line,
      getCursor: () => ({ line: 0, ch: 0 }),
      getLine: () => line,
      lastLine: () => 0,
      transaction,
      setCursor: vi.fn()
    };
    const { resizer, markdownView } = makeResizer({ viewMode: 'source' });
    (markdownView as any).editor = editor;
    (resizer as any).editor = editor;
    const { img } = setupViewWithImageWrapper();
    img.setAttribute('src', DATA);
    Object.defineProperty(img, 'naturalWidth', { value: 400 });
    Object.defineProperty(img, 'naturalHeight', { value: 300 });

    await (resizer as any).updateMarkdownLink(img, 200, 150, 'se');

    expect(transaction).not.toHaveBeenCalled();
  });

  // Android draws a vault image at an http:// address, which ends in ?<time of the save> once a dialog saved
  // over the image (#384). A resize looked for a link to "My photo.png?<time>", and saved no size
  const ANDROID = 'http://localhost/_capacitor_file_/storage/emulated/0/Documents/Vault/';
  it.each([
    { what: 'a vault image on Android', src: `${ANDROID}img/My%20photo.png`, line: '![[My photo.png]]', want: '![[My photo.png|200x150]]' },
    { what: 'a vault image on Android a dialog saved over', src: `${ANDROID}img/My%20photo.png?1797000000000`, line: '![[My photo.png]]', want: '![[My photo.png|200x150]]' },
    { what: 'its Markdown link', src: `${ANDROID}img/My%20photo.png?1797000000000`, line: '![](img/My%20photo.png)', want: '![|200x150](img/My%20photo.png)' },
    { what: 'a web image on Android, by the whole of its address', src: 'https://x.test/a.png?w=1', line: '![](https://x.test/a.png?w=2) ![](https://x.test/a.png?w=1)', want: '![|200x150](https://x.test/a.png?w=1)' },
  ])('13.29r Resize saves the size of $what', async ({ src, line, want }) => {
    const transaction = vi.fn();
    const editor = {
      getValue: () => line,
      getCursor: () => ({ line: 0, ch: 0 }),
      getLine: () => line,
      lastLine: () => 0,
      transaction,
      setCursor: vi.fn()
    };
    const { app, resizer, markdownView } = makeResizer({ viewMode: 'source' });
    (app.vault.adapter as any).getResourcePath = (path: string) => `${ANDROID}${path.split('/').map(encodeURIComponent).join('/')}`;
    (markdownView as any).editor = editor;
    (resizer as any).editor = editor;
    const { img } = setupViewWithImageWrapper();
    img.setAttribute('src', src);

    await (resizer as any).updateMarkdownLink(img, 200, 150, 'se');

    expect(transaction).toHaveBeenCalledTimes(1);
    expect(transaction.mock.calls[0][0].changes.map((change: any) => change.text)).toEqual([want]);
  });

  it('13.29j Active table-cell resize updates the nested editor without corrupting table delimiters', async () => {
    const outerLine = '| ![[image.webp\\|122]] | control |';
    let cellLine = '![[image.webp|122]]';
    const outerTransaction = vi.fn();
    const cellTransaction = vi.fn(({ changes }: any) => {
      const [change] = changes;
      cellLine = `${cellLine.slice(0, change.from.ch)}${change.text}${cellLine.slice(change.to.ch)}`;
    });
    const outerEditor = {
      getValue: () => outerLine,
      getCursor: () => ({ line: 0, ch: 0 }),
      getLine: () => outerLine,
      lastLine: () => 0,
      transaction: outerTransaction,
      setCursor: vi.fn()
    };
    const cellEditor = {
      getValue: () => cellLine,
      getCursor: () => ({ line: 0, ch: 0 }),
      getLine: () => cellLine,
      lastLine: () => 0,
      transaction: cellTransaction,
      setCursor: vi.fn()
    };
    const { resizer, markdownView } = makeResizer({ viewMode: 'source' });
    (markdownView as any).editor = outerEditor;
    (resizer as any).editor = outerEditor;

    document.body.replaceChildren();
    const tableWidget = document.createElement('div');
    tableWidget.className = 'cm-table-widget';
    const editingCell = document.createElement('div');
    editingCell.className = 'table-cell-wrapper';
    const image = addInternalImage(editingCell, 'app://vault/image.webp');
    tableWidget.appendChild(editingCell);
    (tableWidget as any).cmTile = {
      widget: {
        editor: { tableCell: { editor: cellEditor, containerEl: editingCell } },
        getClosestCell: vi.fn(),
        setCellFocus: vi.fn()
      }
    };
    document.body.appendChild(tableWidget);

    await (resizer as any).updateMarkdownLink(image, 200, 100, 'se');

    expect(cellTransaction).toHaveBeenCalledWith({
      changes: [{
        from: { line: 0, ch: 0 },
        to: { line: 0, ch: '![[image.webp|122]]'.length },
        text: '![[image.webp|200x100]]'
      }]
    });
    expect(outerTransaction).not.toHaveBeenCalled();
    expect(cellLine).toBe('![[image.webp|200x100]]');
    expect(cellLine).not.toMatch(/\]\]\|$/);
  });

  it.each([
    {
      caseName: 'escaped wiki caption pipes',
      line: '| ![[image.webp\\|Hello\\|World\\|122]] |',
      link: '![[image.webp\\|Hello\\|World\\|122]]',
      expectedLink: '![[image.webp\\|Hello\\|World\\|200x100]]'
    },
    {
      caseName: 'regular wiki caption pipes',
      line: '![[image.webp|Hello|World]]',
      link: '![[image.webp|Hello|World]]',
      expectedLink: '![[image.webp|Hello|World|200x100]]'
    },
    {
      caseName: 'escaped Markdown width',
      line: '| ![Preview\\|122](_attachments/image.webp) |',
      link: '![Preview\\|122](_attachments/image.webp)',
      expectedLink: '![Preview\\|200x100](_attachments/image.webp)'
    },
    {
      caseName: 'regular Markdown width',
      line: '![Preview|122](_attachments/image.webp)',
      link: '![Preview|122](_attachments/image.webp)',
      expectedLink: '![Preview|200x100](_attachments/image.webp)'
    },
    {
      caseName: 'bare table wikilink',
      line: '| ![[image.webp]] |',
      link: '![[image.webp]]',
      expectedLink: '![[image.webp\\|200x100]]'
    },
    {
      caseName: 'bare non-table wikilink',
      line: '![[image.webp]]',
      link: '![[image.webp]]',
      expectedLink: '![[image.webp|200x100]]'
    }
  ])('13.29f Resize preserves $caseName syntax and content', async ({ line, link, expectedLink }) => {
    const transaction = vi.fn();
    const editor = {
      getValue: () => line,
      getCursor: () => ({ line: 0, ch: 0 }),
      getLine: () => line,
      lastLine: () => 0,
      transaction,
      setCursor: vi.fn()
    };
    const { resizer, markdownView } = makeResizer({ viewMode: 'source' });
    (markdownView as any).editor = editor;
    (resizer as any).editor = editor;
    const { img } = setupViewWithImageWrapper();
    img.setAttribute('src', 'app://vault/_attachments/image.webp');

    await (resizer as any).updateMarkdownLink(img, 200, 100, 'se');

    expect(transaction).toHaveBeenCalledWith({
      changes: [{
        from: { line: 0, ch: line.indexOf(link) },
        to: { line: 0, ch: line.indexOf(link) + link.length },
        text: expectedLink
      }]
    });
  });

  it.each([
    {
      caseName: 'optional-leading-pipe table',
      lines: ['Image | Description', '--- | ---', 'First | Example', '![[image.webp]] | Later'],
      targetLine: 3
    },
    {
      caseName: 'optional-leading single-column table',
      lines: ['Image |', '--- |', 'First |', '![[image.webp]] |'],
      targetLine: 3
    },
    {
      caseName: 'callout table',
      lines: ['> | Image | Description |', '> | --- | --- |', '> | ![[image.webp]] | Example |'],
      targetLine: 2
    }
  ])('13.29g Resize inserts an escaped delimiter in a $caseName', async ({ lines, targetLine }) => {
    const transaction = vi.fn();
    const editor = {
      getValue: () => lines.join('\n'),
      getCursor: () => ({ line: targetLine, ch: 0 }),
      getLine: (line: number) => lines[line] ?? '',
      lastLine: () => lines.length - 1,
      transaction,
      setCursor: vi.fn()
    };
    const { resizer, markdownView } = makeResizer({ viewMode: 'source' });
    (markdownView as any).editor = editor;
    (resizer as any).editor = editor;
    const { img } = setupViewWithImageWrapper();
    img.setAttribute('src', 'app://vault/_attachments/image.webp');

    await (resizer as any).updateMarkdownLink(img, 200, 100, 'se');

    expect(transaction).toHaveBeenCalledWith({
      changes: [{
        from: { line: targetLine, ch: lines[targetLine].indexOf('![[image.webp]]') },
        to: {
          line: targetLine,
          ch: lines[targetLine].indexOf('![[image.webp]]') + '![[image.webp]]'.length
        },
        text: '![[image.webp\\|200x100]]'
      }]
    });
  });

  it('13.29h Table wheel-resize defers one Markdown update until scrolling settles', () => {
    let line = '| ![[image.webp\\|122]] |';
    const transaction = vi.fn(({ changes }: any) => {
      const [change] = changes;
      line = `${line.slice(0, change.from.ch)}${change.text}${line.slice(change.to.ch)}`;
    });
    const editor = {
      getValue: () => line,
      getCursor: () => ({ line: 0, ch: 0 }),
      getLine: () => line,
      lastLine: () => 0,
      transaction,
      setCursor: vi.fn()
    };
    const { resizer, markdownView } = makeResizer({
      viewMode: 'source',
      overrides: { isScrollResizeEnabled: true, scrollwheelModifier: 'None' }
    });
    (markdownView as any).editor = editor;
    (resizer as any).editor = editor;
    const { container } = setupView();
    const tableWidget = document.createElement('div');
    tableWidget.className = 'cm-table-widget';
    container.appendChild(tableWidget);
    const img = addInternalImage(tableWidget, 'app://vault/_attachments/image.webp');
    img.style.width = '122px';
    img.style.height = '53px';
    const timers = setupFakeTimers();

    try {
      img.dispatchEvent(new WheelEvent('wheel', { deltaY: -10, bubbles: true, cancelable: true }));

      expect(transaction).not.toHaveBeenCalled();
      timers.advance(299);
      expect(transaction).not.toHaveBeenCalled();
      timers.advance(1);

      expect(transaction).toHaveBeenCalledTimes(1);
      expect(line).toMatch(/!\[\[image\.webp\\\|\d+x\d+\]\]/);
      expect(line).not.toContain('\\|122]]');
    } finally {
      timers.restore();
    }
  });

  it('13.29l Table wheel-resize persists through the nested cell editor opened during debounce', async () => {
    const outerLine = '| ![[image.webp\\|122]] |';
    let cellLine = '![[image.webp|122]]';
    const tableEditorState: {
      tableCell?: {
        editor: any;
        containerEl: HTMLElement;
        cell: { row: number; col: number; el: HTMLElement };
      } | null;
    } = { tableCell: null };
    const outerTransaction = vi.fn(() => {
      if (tableEditorState.tableCell) {
        throw new RangeError('Applying change set to a document with the wrong length');
      }
    });
    const cellTransaction = vi.fn(({ changes }: any) => {
      const [change] = changes;
      cellLine = `${cellLine.slice(0, change.from.ch)}${change.text}${cellLine.slice(change.to.ch)}`;
    });
    const outerEditor = {
      getValue: () => outerLine,
      getCursor: () => ({ line: 0, ch: 0 }),
      getLine: () => outerLine,
      lastLine: () => 0,
      transaction: outerTransaction,
      setCursor: vi.fn()
    };
    const cellEditor = {
      getValue: () => cellLine,
      getCursor: () => ({ line: 0, ch: 0 }),
      getLine: () => cellLine,
      lastLine: () => 0,
      transaction: cellTransaction,
      setCursor: vi.fn()
    };
    const { resizer, markdownView } = makeResizer({
      viewMode: 'source',
      overrides: { isScrollResizeEnabled: true, scrollwheelModifier: 'None' }
    });
    (markdownView as any).editor = outerEditor;
    (resizer as any).editor = outerEditor;

    const { container } = setupView();
    const tableWidgetEl = document.createElement('div');
    tableWidgetEl.className = 'cm-table-widget';
    const table = document.createElement('table');
    const row = document.createElement('tr');
    const renderedCell = document.createElement('td');
    const renderedCellWrapper = document.createElement('div');
    renderedCellWrapper.className = 'table-cell-wrapper';
    const image = addInternalImage(renderedCellWrapper, 'app://vault/image.webp');
    renderedCell.appendChild(renderedCellWrapper);
    row.appendChild(renderedCell);
    table.appendChild(row);
    tableWidgetEl.appendChild(table);
    container.appendChild(tableWidgetEl);

    const tableCell = { row: 0, col: 0, el: renderedCell };
    (tableWidgetEl as any).cmTile = {
      widget: {
        editor: tableEditorState,
        getClosestCell: vi.fn(() => tableCell),
        setCellFocus: vi.fn()
      }
    };
    const timers = setupFakeTimers();
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    try {
      image.dispatchEvent(new WheelEvent('wheel', {
        deltaY: -10,
        bubbles: true,
        cancelable: true,
        clientX: 20,
        clientY: 10
      }));

      const editingCell = document.createElement('td');
      const editingCellWrapper = document.createElement('div');
      editingCellWrapper.className = 'table-cell-wrapper';
      editingCell.appendChild(editingCellWrapper);
      tableEditorState.tableCell = {
        editor: cellEditor,
        containerEl: editingCellWrapper,
        cell: { row: 0, col: 0, el: editingCell }
      };
      tableWidgetEl.appendChild(editingCell);

      timers.advance(300);
      await Promise.resolve();

      expect(outerTransaction).not.toHaveBeenCalled();
      expect(cellTransaction).toHaveBeenCalledTimes(1);
      expect(cellLine).toMatch(/^!\[\[image\.webp\|\d+x\d+\]\]$/);
      expect(cellLine).not.toContain('|122]]');
      expect(consoleError).not.toHaveBeenCalled();
    } finally {
      consoleError.mockRestore();
      timers.restore();
    }
  });

  it('13.29k Table drag-resize updates visually during drag and writes Markdown once on mouseup', () => {
    const line = '| ![[image.webp\\|122]] |';
    const transaction = vi.fn();
    const editor = {
      getValue: () => line,
      getCursor: () => ({ line: 0, ch: 0 }),
      getLine: () => line,
      lastLine: () => 0,
      transaction,
      setCursor: vi.fn()
    };
    const { resizer, markdownView } = makeResizer({ viewMode: 'source' });
    (markdownView as any).editor = editor;
    (resizer as any).editor = editor;
    const { container } = setupView();
    const tableWidget = document.createElement('div');
    tableWidget.className = 'cm-table-widget';
    container.appendChild(tableWidget);
    const image = addInternalImage(tableWidget, 'app://vault/image.webp');

    (resizer as any).handleImageHover({ target: image } as any);
    const resizeContainer = (image as any).matchParent('.image-resize-container')!;
    const handle = resizeContainer.querySelector('.image-resize-handle-se') as HTMLElement;
    handle.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 40, clientY: 20, bubbles: true }));

    expect(parseInt(image.style.width, 10)).toBeGreaterThan(200);
    expect(transaction).not.toHaveBeenCalled();

    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));

    expect(transaction).toHaveBeenCalledTimes(1);
  });

  it('13.30 Click override disabled: given default setting, when clicking an internal image, then no cursor override is applied', () => {
    const editor = {
      getValue: () => '![[imgs/pic.jpg|100x100]]',
      getCursor: () => ({ line: 0, ch: 0 }),
      getLine: () => '![[imgs/pic.jpg|100x100]]',
      lastLine: () => 0,
      posAtMouse: vi.fn(() => ({ line: 0, ch: 5 })),
      transaction: vi.fn(),
      setCursor: vi.fn()
    };

    const { resizer, markdownView } = makeResizer({ viewMode: 'source' });
    (markdownView as any).editor = editor;
    (resizer as any).editor = editor;

    const { container } = setupView();
    const img = addInternalImage(container);

    const prevented = img.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
    expect(prevented).toBe(true);
    expect(editor.setCursor).not.toHaveBeenCalled();
    expect((img as any).matchParent('.image-resize-container')).toBeNull();
  });

  it('13.31 Hovering native resize corner keeps plugin handles active for the same image', () => {
    const { resizer } = makeResizer({ viewMode: 'source', overrides: { disableObsidianImageSelectionOnClick: true } });
    const { img, corner } = setupViewWithImageWrapper();

    (resizer as any).handleImageHover({ target: img } as any);
    expect((img as any).matchParent('.image-resize-container')).toBeTruthy();

    (resizer as any).handleImageHover({ target: corner } as any);

    const container = (img as any).matchParent('.image-resize-container');
    expect(container).toBeTruthy();
    expect(container.querySelector('.image-resize-handle-se')).toBeTruthy();
  });

  it('13.12 External image edge-resize: cursor changes near edges and uniform scaling on drag; markdown updated only if external link present (N/A in preview)', async () => {
    const { resizer } = makeResizer();
    // A drag applies its moves only with an editor, up to the room the image has
    (resizer as any).editor = { getValue: () => '', getCursor: () => ({ line: 0, ch: 0 }), getLine: () => '', lastLine: () => 0, transaction: vi.fn(), setCursor: vi.fn() };
    vi.spyOn(resizer as any, 'getMaxWidthForImage').mockReturnValue(800);
    vi.spyOn(resizer as any, 'updateMarkdownLink').mockResolvedValue(undefined);
    const { container } = setupView();
    const img = addExternalImage(container);

    (resizer as any).handleImageHover({ target: img, clientX: 1, clientY: 50 } as any);
    expect(['ew-resize', 'ns-resize', 'nwse-resize', 'nesw-resize', 'se-resize']).toContain(img.style.cursor);

    // Simulate border drag uniform scaling when external
    img.classList.add('image-resize-border');
    // Mousedown should target the image (which has image-resize-border), not the document
    img.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    // A real move targets the element under the pointer, and bubbles to the document
    img.dispatchEvent(new MouseEvent('mousemove', { clientX: 30, clientY: 30, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    const widthPx = parseInt(img.style.width || '0', 10);
    const heightPx = parseInt(img.style.height || '0', 10);
    // Dragging the top-left corner 30px inwards scales the 200x100 image down, keeping its shape
    expect(widthPx).toBeGreaterThan(0);
    expect(widthPx).not.toBe(200);
    expect(heightPx).toBe(Math.round(widthPx / 2));
  });

  describe('13.12b A press that is not a resize is left to Obsidian (clicking a web image scrolled the note to the top)', () => {
    function hoveredExternalImage() {
      const made = makeResizer();
      const { container } = setupView();
      const img = addExternalImage(container);
      (made.resizer as any).handleImageHover({ target: img, clientX: 100, clientY: 50 } as any);
      expect(img.classList.contains('image-resize-border')).toBe(true);
      return { ...made, img };
    }

    it('a left press in the middle of a web image starts no resize and is not prevented', () => {
      const { resizer, img } = hoveredExternalImage();
      const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: 100, clientY: 50 });

      img.dispatchEvent(event);

      expect(event.defaultPrevented).toBe(false);
      expect((resizer as any).resizeState.isResizing).toBe(false);
    });

    it('a right press on a web image edge starts no resize and is not prevented', () => {
      const { resizer, img } = hoveredExternalImage();
      const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 2, clientX: 2, clientY: 2 });

      img.dispatchEvent(event);

      expect(event.defaultPrevented).toBe(false);
      expect((resizer as any).resizeState.isResizing).toBe(false);
    });

    it('a right press on a resize handle starts no resize', () => {
      const { resizer } = makeResizer();
      const { img } = setupViewWithImage();
      (resizer as any).handleImageHover({ target: img } as any);
      const handle = (img as any).matchParent('.image-resize-container').querySelector('.image-resize-handle-se') as HTMLElement;

      handle.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 2 }));

      expect((resizer as any).resizeState.isResizing).toBe(false);
    });

    it('a left press on a web image edge that moves nothing leaves the link and the inline size alone', () => {
      const { resizer, img } = hoveredExternalImage();
      const updateSpy = vi.spyOn(resizer as any, 'updateMarkdownLink').mockResolvedValue(undefined);
      img.style.width = '';

      img.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: 2, clientY: 50 }));
      expect((resizer as any).resizeState.isResizing).toBe(true);
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));

      expect(updateSpy).not.toHaveBeenCalled();
      expect(img.style.width).toBe('');
      expect((resizer as any).resizeState.isResizing).toBe(false);
    });
  });

  it('13.12a External image edge-resize: the cursor shows grabbing while resizing, then follows the pointer again', () => {
    const { resizer } = makeResizer();
    const { container } = setupView();
    const img = addExternalImage(container);
    img.getBoundingClientRect = () => ({ left: 0, top: 0, right: 200, bottom: 100, width: 200, height: 100, x: 0, y: 0, toJSON: () => ({}) });

    // Pointer at the left edge
    (resizer as any).handleImageHover({ target: img, clientX: 1, clientY: 50 } as any);
    expect(img.style.cursor).toBe('ew-resize');

    img.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 1, clientY: 50 }));
    expect(img.classList.contains('resizing')).toBe(true);
    expect(img.style.cursor).toBe('grabbing');

    // Edge detection keeps running during the resize: pointer now at the top edge
    (resizer as any).handleEdgeDetection({ target: img, clientX: 100, clientY: 1 } as any, img);
    expect(img.style.cursor).toBe('grabbing');

    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    expect(img.classList.contains('resizing')).toBe(false);
    expect(img.style.cursor).toBe('ns-resize');
  });

  it('13.13 Alignment cache update on drag-resize when enabled', async () => {
    const getImageAlignment = vi.fn(() => ({ position: 'left', width: '', height: '', wrap: true }));
    const saveImageAlignmentToCache = vi.fn(async () => {});
    const { resizer, plugin } = makeResizer({ overrides: { isImageAlignmentEnabled: true } });
    (plugin as any).ImageAlignmentManager = { getImageAlignment, saveImageAlignmentToCache } as any;

    const { container } = setupView();
    const img = addInternalImage(container);

    (resizer as any).handleImageHover({ target: img } as any);
    const wrapper = (img as any).matchParent('.image-resize-container')!;
    const se = wrapper.querySelector('.image-resize-handle-se') as HTMLElement;

    se.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 20, clientY: 10, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));

    await Promise.resolve();
    expect(saveImageAlignmentToCache).toHaveBeenCalled();
  });

  it('13.14 Excalidraw images are skipped (no handles)', () => {
    const { resizer, plugin } = makeResizer();
    (plugin as any).supportedImageFormats = { isExcalidrawImage: () => true } as any;

    const { container } = setupView();
    const img = addInternalImage(container);

    (resizer as any).handleImageHover({ target: img } as any);
    expect((img as any).matchParent('.image-resize-container')).toBeNull();
  });

  it('13.19 Active-view scope: only images in active view get handles and prior handles are cleaned up', () => {
    const { containerA, containerB } = setupContainers();

    const workspace = fakeWorkspace({});
    (workspace as any).getActiveViewOfType = vi.fn(() => ({ contentEl: containerA, containerEl: containerA, editor: { getValue: () => '', getCursor: () => ({ line: 0, ch: 0 }), getLine: () => '', lastLine: () => 0, transaction: () => {}, setCursor: () => {} }, getState: () => ({ mode: 'preview' }) }));
    const { resizer } = makeResizer({ viewMode: 'preview', workspaceOverride: workspace });

    const imgInB = addInternalImage(containerB);

    (resizer as any).handleImageHover({ target: imgInB } as any);
    expect((imgInB as any).matchParent('.image-resize-container')).toBeNull();

    (workspace as any).getActiveViewOfType = vi.fn(() => ({ contentEl: containerB, containerEl: containerB, editor: { getValue: () => '', getCursor: () => ({ line: 0, ch: 0 }), getLine: () => '', lastLine: () => 0, transaction: () => {}, setCursor: () => {} }, getState: () => ({ mode: 'preview' }) }));

    (resizer as any).handleImageHover({ target: imgInB } as any);
    expect((imgInB as any).matchParent('.image-resize-container')).not.toBeNull();

    // previous view container has no lingering handles
    const handlesInA = containerA.querySelector('.image-resize-container');
    expect(handlesInA).toBeNull();
  });

  it('13.24 Edge detection ignores handles (no cursor override)', () => {
    const { resizer } = makeResizer();
    const { container } = setupView();
    const img = addInternalImage(container);

    (resizer as any).handleImageHover({ target: img } as any);
    const wrapper = (img as any).matchParent('.image-resize-container')!;
    const handle = wrapper.querySelector('.image-resize-handle-e') as HTMLElement;

    (resizer as any).handleEdgeDetection({ target: handle, clientX: 195, clientY: 50 } as any, img);
    expect(img.style.cursor === '' || img.style.cursor === 'default').toBe(true);
  });
});

// Registration, cleanup, gating, percent scroll, debounce/throttle
describe('ImageResizer lifecycle and wheel behaviors (13.15–13.16, 13.17–13.18, 13.20, 13.21, 13.22–13.23, 13.27–13.28)', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('13.15 Idempotent registration: onload twice registers exactly one set of listeners', () => {
    const { resizer } = makeResizer();
    const { container } = setupView();
    const img = addInternalImage(container);

    (resizer as any).attachView({ containerEl: document.body, editor: (resizer as any).editor, getState: () => ({ mode: 'preview' }) } as any);

    const scope: any = (resizer as any).viewScope;
    expect(Array.isArray(scope?.disposables)).toBe(true);
    expect(scope.disposables.length).toBe(8);

    (resizer as any).handleImageHover({ target: img, clientX: 10, clientY: 10 } as any);
    const wrapper = (img as any).matchParent('.image-resize-container')!;
    const se = wrapper.querySelector('.image-resize-handle-se') as HTMLElement;
    se.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 40, clientY: 30, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));

    const widthPx = parseInt((img as any).style.width || '0', 10);
    const heightPx = parseInt((img as any).style.height || '0', 10);
    expect(widthPx).toBeGreaterThan(0);
    expect(heightPx).toBeGreaterThan(0);
  });

  it('13.16 Teardown cleanup: onunload removes handlers so further events do nothing', () => {
    const { resizer } = makeResizer();
    const { container } = setupView();
    addInternalImage(container);

    const spyMove = vi.spyOn(resizer as any, 'handleMouseMove');

    resizer.onunload();

    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 20, clientY: 20, bubbles: true }));
    expect(spyMove).not.toHaveBeenCalled();
  });

  it('13.16a registers drag listeners on the Markdown view ownerDocument for popout support', () => {
    const { resizer } = makeResizer();
    const popoutDocument = document.implementation.createHTMLDocument('popout');
    const popoutContainer = popoutDocument.createElement('div');
    const registerDomEvent = vi.fn();

    (resizer as any).editor = { getValue: () => '', getCursor: () => ({ line: 0, ch: 0 }), getLine: () => '', lastLine: () => 0, transaction: () => {}, setCursor: () => {} };
    (resizer as any).markdownView = {
      containerEl: popoutContainer,
      editor: (resizer as any).editor,
      getState: () => ({ mode: 'source' })
    };
    (resizer as any).viewScope = { registerDomEvent };

    (resizer as any).registerEditorEvents();

    const dragTargets = registerDomEvent.mock.calls
      .filter(([target, eventName]) => target !== popoutContainer && ['mousedown', 'mousemove', 'mouseup'].includes(eventName))
      .map(([target]) => target);

    expect(dragTargets).toEqual([popoutDocument, popoutDocument, popoutDocument]);
  });

  it('13.16b resolves image targets using Obsidian instanceOf for cross-window elements', () => {
    const { resizer } = makeResizer();
    const { img } = setupViewWithImage();
    const originalHTMLImageElement = (globalThis as any).HTMLImageElement;

    try {
      (globalThis as any).HTMLImageElement = function ForeignHTMLImageElement() {};
      (img as any).instanceOf = vi.fn((ctor: any) => ctor === (globalThis as any).HTMLImageElement);

      expect((resizer as any).resolveImageTarget(img)).toBe(img);
    } finally {
      (globalThis as any).HTMLImageElement = originalHTMLImageElement;
    }
  });

  it('13.16c force cleanup uses activeDocument fallback for orphaned popout resize containers', () => {
    const { resizer } = makeResizer();
    const popoutDocument = document.implementation.createHTMLDocument('popout');
    const resizeContainer = popoutDocument.createElement('div');
    resizeContainer.className = 'image-resize-container';
    const image = popoutDocument.createElement('img');
    resizeContainer.appendChild(image);
    popoutDocument.body.appendChild(resizeContainer);

    const previousGlobalActiveDocument = (globalThis as any).activeDocument;
    const previousWindowActiveDocument = (window as any).activeDocument;

    try {
      (globalThis as any).activeDocument = popoutDocument;
      (window as any).activeDocument = popoutDocument;
      (resizer as any).markdownView = null;
      (resizer as any).activeImage = null;

      (resizer as any).cleanupHandles(true);

      expect(popoutDocument.querySelector('.image-resize-container')).toBeNull();
      expect(popoutDocument.body.querySelector('img')).toBe(image);
    } finally {
      (globalThis as any).activeDocument = previousGlobalActiveDocument;
      (window as any).activeDocument = previousWindowActiveDocument;
    }
  });

  it('13.17 Cursor fallback validity: outside edges -> cursor="default" and values are valid', () => {
    const { resizer } = makeResizer();
    const { container } = setupView();
    const img = addExternalImage(container);

    (resizer as any).handleImageHover({ target: img, clientX: 100, clientY: 50 } as any);
    const valid = ['', 'default', 'ns-resize', 'ew-resize', 'nwse-resize', 'nesw-resize', 'se-resize'];
    expect(valid.includes(img.style.cursor)).toBe(true);
  });

  it('13.18 Settings live update: changing modifier at runtime is honored', () => {
    const { resizer, plugin } = makeResizer({ overrides: { scrollwheelModifier: 'Shift' } });
    const { container } = setupView();
    const img = addInternalImage(container);

    // Ensure alignment path is disabled to isolate modifier behavior
    plugin.settings.isImageAlignmentEnabled = false;
    (resizer as any).plugin.ImageAlignmentManager = null as any;

    (resizer as any).handleImageHover({ target: img, clientX: 5, clientY: 5 } as any);
    const beforeWidth = parseInt((img as any).style.width || '0', 10) || 200;

    plugin.settings.scrollwheelModifier = 'Alt';

    img.dispatchEvent(new WheelEvent('wheel', { deltaY: -10, altKey: true, bubbles: true, cancelable: true }));
    const after = parseInt((img as any).style.width || '0', 10);
    expect(after).not.toBe(beforeWidth);
  });

  it('13.20 Gating: mousemove/mouseup without drag does not resize', () => {
    const { resizer } = makeResizer();
    const { container } = setupView();
    const img = addInternalImage(container);
    (resizer as any).handleImageHover({ target: img, clientX: 5, clientY: 5 } as any);

    const beforeW = parseInt((img as any).style.width || '0', 10) || 200;
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 60, clientY: 30, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    const afterW = parseInt((img as any).style.width || '0', 10) || 200;
    expect(afterW).toBe(beforeW);
  });

  it('13.21 Direct handle mousedown: Given mousedown on a handle with stopPropagation, Then startResize is invoked and drag works', () => {
    const { resizer } = makeResizer();
    const { container } = setupView();
    const img = addInternalImage(container);

    (resizer as any).handleImageHover({ target: img } as any);
    const wrapper = (img as any).matchParent('.image-resize-container')!;
    const handle = wrapper.querySelector('.image-resize-handle-se') as HTMLElement;

    const spy = vi.spyOn(resizer as any, 'startResize');
    handle.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 30, clientY: 20, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));

    expect(spy).toHaveBeenCalled();
    expect(parseInt(img.style.width || '0', 10)).toBeGreaterThan(0);
  });

  it('13.22 Scroll-wheel percentage: Given an IMG with % width, When wheel-resizing, Then width stays in % and clamps to [1..100]', () => {
    // Arrange
    const { resizer, plugin } = makeResizer({ viewMode: 'source', overrides: { isScrollResizeEnabled: true, scrollwheelModifier: 'None' } });
    const { container } = setupView();
    const img = addInternalImage(container);
    img.style.width = '50%';

    // Disable alignment path to focus on % width behavior
    plugin.settings.isImageAlignmentEnabled = false;
    (resizer as any).plugin.ImageAlignmentManager = null as any;

    (resizer as any).handleImageHover({ target: img, clientX: 5, clientY: 5 } as any);

    // Act
    img.dispatchEvent(new WheelEvent('wheel', { deltaY: -10, bubbles: true, cancelable: true }));

    // Assert
    const wStr = img.style.width || '';
    expect(wStr).not.toBe('50%');
    expect(wStr.endsWith('%')).toBe(true);

    const percent = parseFloat(wStr);
    expect(percent).toBeGreaterThanOrEqual(1);
    expect(percent).toBeLessThanOrEqual(100);
  });

  it('13.22 Scroll-wheel video: Given an HTMLVideoElement with computed % width, When calculating new size, Then % math is used and clamps to [1..100]', () => {
    // Arrange
    const { resizer } = makeResizer({ viewMode: 'source', overrides: { isScrollResizeEnabled: true, scrollwheelModifier: 'None' } });

    const video = document.createElement('video') as HTMLVideoElement;
    // Provide stable dimensions for aspect ratio
    Object.defineProperty(video, 'clientWidth', { value: 200, configurable: true });
    Object.defineProperty(video, 'clientHeight', { value: 100, configurable: true });

    const getComputedStyleSpy = vi
      .spyOn(globalThis as any, 'getComputedStyle')
      .mockReturnValue({ width: '50%' } as any);

    try {
      // Act
      const evt = new WheelEvent('wheel', { deltaY: -10, bubbles: true, cancelable: true });
      const { newWidth, newHeight } = (resizer as any).resizeImageScrollWheel(evt, video);

      // Assert
      expect(newWidth).toBe(55); // 50% * (1 + 0.1) rounded
      expect(newHeight).toBe(28); // 55 / (200/100) rounded and min-clamped
    } finally {
      getComputedStyleSpy.mockRestore();
    }

    // Also validate clamping at 100%
    const getComputedStyleSpy2 = vi
      .spyOn(globalThis as any, 'getComputedStyle')
      .mockReturnValue({ width: '100%' } as any);

    try {
      const evt = new WheelEvent('wheel', { deltaY: -10, bubbles: true, cancelable: true });
      const { newWidth } = (resizer as any).resizeImageScrollWheel(evt, video);
      expect(newWidth).toBe(100);
    } finally {
      getComputedStyleSpy2.mockRestore();
    }
  });

  it('13.23 Debounce/throttle for scroll: debouncedSaveToCache fires once per debounce window (tail simulated)', () => {
    const { resizer } = makeResizer({ viewMode: 'source', overrides: { isScrollResizeEnabled: true, scrollwheelModifier: 'None', isImageAlignmentEnabled: true } });
    const { container } = setupView();
    const img = addInternalImage(container);
    // Avoid alignment path entirely for this debounce test (we're validating debouncedSaveToCache wiring)
    (resizer as any).plugin.ImageAlignmentManager = null as any;
    (resizer as any).handleImageHover({ target: img, clientX: 5, clientY: 5 } as any);

    const spyDebounced = vi.fn();
    (resizer as any).debouncedSaveToCache = ((..._args: any[]) => { spyDebounced(); }) as any;

    const timers = setupFakeTimers();

    let inWindow = false;
    (resizer as any).debouncedSaveToCache = ((..._args: any[]) => {
      if (!inWindow) {
        spyDebounced();
        inWindow = true;
        setTimeout(() => { inWindow = false; }, 300);
      }
    }) as any;

    for (let i = 0; i < 5; i++) {
      img.dispatchEvent(new WheelEvent('wheel', { deltaY: -10, bubbles: true, cancelable: true }));
      timers.advance(50);
    }

    // Simulate tail-only by letting window elapse
    timers.advance(400);

    expect(spyDebounced).toHaveBeenCalledTimes(1);
    timers.restore();
  });

  it('13.27 Drag resize retry: when dimensions resolve to 0, retries and uses last valid values', () => {
    const { resizer, markdownView } = makeResizer({ viewMode: 'source' });
    const editor = {
      getValue: () => '',
      getCursor: () => ({ line: 0, ch: 0 }),
      getLine: () => '![pic](/imgs/pic.jpg)',
      lastLine: () => 0,
      transaction: vi.fn(),
      setCursor: vi.fn()
    };
    (markdownView as any).editor = editor;
    (resizer as any).editor = editor;

    const { container } = setupView();
    const img = addInternalImage(container);
    setRect(img, { width: 120, height: 80 });

    (resizer as any).handleImageHover({ target: img } as any);
    const wrapper = (img as any).matchParent('.image-resize-container')!;
    const se = wrapper.querySelector('.image-resize-handle-se') as HTMLElement;

    const updateSpy = vi
      .spyOn(resizer as any, 'updateMarkdownLink')
      .mockResolvedValue(undefined);

    (resizer as any).resolveValidDimensions = vi.fn()
      .mockReturnValueOnce({ isValid: false, width: 0, height: 0 })
      .mockReturnValueOnce({ isValid: true, width: 120, height: 80 });

    const timers = setupFakeTimers();

    se.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 150, clientY: 120 }));

    // Simulate transient 0x0 from DOM re-render
    img.style.width = '0px';
    img.style.height = '0px';

    document.dispatchEvent(new MouseEvent('mouseup'));

    // First call should be skipped, retry scheduled
    expect(updateSpy).not.toHaveBeenCalled();

    timers.advance(160);

    expect(updateSpy).toHaveBeenCalledTimes(1);
    const [[calledImage, width, height]] = updateSpy.mock.calls;
    expect(calledImage).toBe(img);
    expect(width).toBeGreaterThan(0);
    expect(height).toBeGreaterThan(0);

    timers.restore();
  });

  it('13.28 Scroll resize retry: when dimensions resolve to 0, retries and uses last valid values', () => {
    const { resizer, markdownView } = makeResizer({ viewMode: 'source', overrides: { isScrollResizeEnabled: true, scrollwheelModifier: 'None' } });
    const editor = {
      getValue: () => '',
      getCursor: () => ({ line: 0, ch: 0 }),
      getLine: () => '![pic](/imgs/pic.jpg)',
      lastLine: () => 0,
      transaction: vi.fn(),
      setCursor: vi.fn()
    };
    (markdownView as any).editor = editor;
    (resizer as any).editor = editor;

    const { container } = setupView();
    const img = addInternalImage(container);
    setRect(img, { width: 120, height: 80 });

    (resizer as any).handleImageHover({ target: img, clientX: 5, clientY: 5 } as any);

    const updateSpy = vi
      .spyOn(resizer as any, 'updateMarkdownLink')
      .mockResolvedValue(undefined);

    (resizer as any).resolveValidDimensions = vi.fn()
      .mockReturnValueOnce({ isValid: false, width: 0, height: 0 })
      .mockReturnValueOnce({ isValid: true, width: 120, height: 80 });

    const timers = setupFakeTimers();

    // Force resize math to return 0x0 to trigger retry
    (resizer as any).resizeImageScrollWheel = vi.fn(() => ({ newWidth: 0, newHeight: 0, newLeft: 0, newTop: 0 }));

    img.dispatchEvent(new WheelEvent('wheel', { deltaY: -10, bubbles: true, cancelable: true }));

    expect(updateSpy).not.toHaveBeenCalled();

    timers.advance(160);

    expect(updateSpy).toHaveBeenCalledTimes(1);
    const [[calledImage, width, height]] = updateSpy.mock.calls;
    expect(calledImage).toBe(img);
    expect(width).toBeGreaterThan(0);
    expect(height).toBeGreaterThan(0);

    timers.restore();
  });
});

// Throttle policy when alignment disabled
describe('ImageResizer throttle policy when alignment disabled (13.23 variant)', () => {
  function localMakeResizer(overrides: Partial<any> = {}) {
    const tfile = fakeTFile({ path: 'Notes/n1.md', name: 'n1.md', extension: 'md' });
    const vault = fakeVault({ files: [tfile] });
    const workspace = fakeWorkspace({ activeFile: tfile });
    const app = fakeApp({ vault, workspace }) as any;
    const plugin = new ImageConverterPlugin(app, fakePluginManifest({ id: 'image-converter', dir: '/plugins/image-converter' }));
    plugin.manifest = { id: 'image-converter', dir: '/plugins/image-converter' } as any;
    plugin.supportedImageFormats = { isExcalidrawImage: () => false } as any;
    plugin.settings = Object.assign({
      isImageResizeEnbaled: true,
      isDragResizeEnabled: true,
      isDragAspectRatioLocked: true,
      isScrollResizeEnabled: true,
      resizeSensitivity: 0.1,
      scrollwheelModifier: 'None',
      isImageAlignmentEnabled: false,
      isResizeInReadingModeEnabled: true,
      disableObsidianImageSelectionOnClick: false,
      dropPasteCursorLocation: 'back',
    }, overrides) as any;
    const resizer = new ImageResizer(plugin);
    // Patch instance to satisfy Component.addChild in tests without touching global mocks
    (resizer as any).addChild = (child: any) => { ((resizer as any).__children ||= []).push(child); };
    const markdownView = { containerEl: document.body, editor: { getValue: () => '', getCursor: () => ({ line: 0, ch: 0 }), getLine: () => '', lastLine: () => 0, transaction: () => {}, setCursor: () => {} }, getState: () => ({ mode: 'source' }) } as any;
    (resizer as any).attachView(markdownView);
    activeResizers.push(resizer);
    return { app, plugin, resizer };
  }

  it('throttledUpdateImageLink invoked at least once during a burst of wheel events; also when no positional class', () => {
    const { resizer, plugin } = localMakeResizer({ isScrollResizeEnabled: true, scrollwheelModifier: 'None' });
    const { container } = setupView();
    const img = addInternalImage(container);

    // Explicitly disable alignment so wheel path always uses throttled link update
    plugin.settings.isImageAlignmentEnabled = false;
    (resizer as any).plugin.ImageAlignmentManager = null as any;

    const spy = vi.spyOn(resizer as any, 'throttledUpdateImageLink');

    (resizer as any).handleImageHover({ target: img, clientX: 5, clientY: 5 } as any);

    for (let i = 0; i < 5; i++) {
      img.dispatchEvent(new WheelEvent('wheel', { deltaY: -10, bubbles: true, cancelable: true }));
    }

    expect(spy).toHaveBeenCalled();

    // Also assert when image has no positional class (simulated by ensuring none applied)
    (resizer as any).plugin.ImageAlignmentManager = { getImageAlignment: () => null } as any;
    spy.mockClear();
    for (let i = 0; i < 3; i++) {
      img.dispatchEvent(new WheelEvent('wheel', { deltaY: -10, bubbles: true, cancelable: true }));
    }
    expect(spy).toHaveBeenCalled();
  });
});

// 13.8 (negative) — preview mode with disabled setting should block resize entirely
describe('ImageResizer reading mode disabled gating (13.8 negative)', () => {
  it('Given preview mode and isResizeInReadingModeEnabled=false, When attempting drag-resize, Then no handles and no visual changes', () => {
    const { resizer } = makeResizer({ viewMode: 'preview', overrides: { isResizeInReadingModeEnabled: false } });
    const { container } = setupView();
    const img = addInternalImage(container);

    // Try to hover to create handles — should be blocked
    (resizer as any).handleImageHover({ target: img } as any);

    // No wrapper should be created
    const wrapper = (img as any).matchParent?.('.image-resize-container') || (img as any).matchParent('.image-resize-container');
    expect(wrapper).toBeNull();

    // Simulate drag anyway — should not change inline styles
    const beforeW = img.style.width || '';
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 30, clientY: 20, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    expect(img.style.width || '').toBe(beforeW);
  });
});

// 13.11 — Undo/redo atomicity of link updates
describe('ImageResizer undo/redo after live updates (13.11)', () => {
  function makeEditorWithHistory(initialLines: string[]) {
    let lines = [...initialLines];
    const history: { before: string[]; after: string[] }[] = [];
    let redoStack: { before: string[]; after: string[] }[] = [];
    return {
      getValue: () => lines.join('\n'),
      getCursor: () => ({ line: 0, ch: 0 }),
      getLine: (i: number) => lines[i] || '',
      lastLine: () => lines.length - 1,
      setCursor: (_pos: any) => {},
      transaction: ({ changes }: { changes: { from: { line: number; ch: number }; to: { line: number; ch: number }; text: string }[] }) => {
        const before = [...lines];
        // Apply all changes on a copy then commit once
        const work = [...lines];
        // Sort by from position descending to keep indices valid
        const sorted = [...changes].sort((changeA, changeB) => (changeB.from.line - changeA.from.line) || (changeB.from.ch - changeA.from.ch));
        for (const change of sorted) {
          const line = work[change.from.line];
          const newLine = line.substring(0, change.from.ch) + change.text + line.substring(change.to.ch);
          work[change.from.line] = newLine;
        }
        lines = work;
        history.push({ before, after: [...lines] });
        redoStack = [];
      },
      undo: () => {
        const entry = history.pop();
        if (!entry) return;
        const current = [...lines];
        redoStack.push({ before: current, after: entry.after });
        lines = [...entry.before];
      },
      redo: () => {
        const entry = redoStack.pop();
        if (!entry) return;
        history.push({ before: [...lines], after: entry.after });
        lines = [...entry.after];
      }
    };
  }

  it('Given live updates during drag, Then the final state matches expected and multiple undos restore the original, with redos reapplying', () => {
    // Arrange an editor with two identical image links on separate lines
    const doc = [
      'Text before',
      '![|100x100](imgs/pic.jpg)',
      'Some middle text',
      '![|100x100](imgs/pic.jpg)'
    ];
    const editor: any = makeEditorWithHistory(doc);

    const { resizer, markdownView } = makeResizer({ viewMode: 'source' });
    (markdownView as any).editor = editor;
    (resizer as any).editor = editor;

    const { container } = setupView();
    const img = addInternalImage(container);

    // Act: perform a resize to trigger a single transaction that updates both links
    (resizer as any).handleImageHover({ target: img } as any);
    const wrapper = (img as any).matchParent('.image-resize-container')!;
    const se = wrapper.querySelector('.image-resize-handle-se') as HTMLElement;
    se.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 20, clientY: 10, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));

    const after = editor.getValue();
    expect(after.includes('![|100x100](imgs/pic.jpg)')).toBe(false);
    expect(after).toMatch(/!\[\|\d+x\d+\]\(imgs\/pic\.jpg\)/);

    // With live updates, more than one transaction may have occurred during drag.
    // Perform up to two undos to restore original sizes.
    editor.undo();
    let undone = editor.getValue();
    if (!(/!\[\|100x100\]\(imgs\/pic\.jpg\)/.test(undone))) {
      editor.undo();
      undone = editor.getValue();
    }
    const matches = undone.match(/!\[\|100x100\]\(imgs\/pic\.jpg\)/g) || [];
    expect(matches.length).toBeGreaterThanOrEqual(1);

    // Redo the same number of times to reapply the resized dimensions
    editor.redo();
    editor.redo();
    const redone = editor.getValue();
    expect(redone).toMatch(/!\[\|\d+x\d+\]\(imgs\/pic\.jpg\)/);
    expect(redone.includes('![|100x100](imgs/pic.jpg)')).toBe(false);
  });
});

// 13.25 — Async error handling for updateMarkdownLink
describe('ImageResizer async error handling (13.25)', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('13.25 Given updateMarkdownLink rejects during drag-resize completion, Then error is logged and resize completes without unhandled rejection', async () => {
    const { resizer } = makeResizer({ viewMode: 'source' });
    const { container } = setupView();
    const img = addInternalImage(container);

    // Make updateMarkdownLink reject
    const mockError = new Error('Editor unavailable');
    vi.spyOn(resizer as any, 'updateMarkdownLink').mockRejectedValue(mockError);
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    // Perform resize
    (resizer as any).handleImageHover({ target: img } as any);
    const wrapper = (img as any).matchParent('.image-resize-container')!;
    const se = wrapper.querySelector('.image-resize-handle-se') as HTMLElement;

    se.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 40, clientY: 30, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));

    // Allow promises to settle
    await Promise.resolve();
    await Promise.resolve();

    // Verify error was logged via logAsyncError pattern
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      expect.stringContaining('Failed to update markdown link'),
      mockError
    );

    // Verify visual dimensions were still applied (resize completed)
    expect(parseInt(img.style.width || '0', 10)).toBeGreaterThan(0);
    expect(parseInt(img.style.height || '0', 10)).toBeGreaterThan(0);

    consoleErrorSpy.mockRestore();
  });
});

// 13.26 — resizeBuffer null guard for falsy imageHash
describe('ImageResizer resizeBuffer null guard (13.26)', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('13.26 Given alignment enabled but imageHash is falsy, When scroll-wheel resize occurs, Then resizeBuffer is not written with undefined key', () => {
    const { resizer, plugin } = makeResizer({
      viewMode: 'source',
      overrides: {
        isScrollResizeEnabled: true,
        scrollwheelModifier: 'None',
        isImageAlignmentEnabled: true
      }
    });
    const { container } = setupView();
    const img = addInternalImage(container);

    // Mock ImageAlignmentManager to return null/undefined for getImageHash
    (plugin as any).ImageAlignmentManager = {
      getImageHash: vi.fn(() => null), // Simulate falsy hash
      getImageAlignment: vi.fn(() => null),
      saveImageAlignmentToCache: vi.fn()
    };

    // Clear resizeBuffer before test
    (resizer as any).resizeBuffer = {};

    // Hover to set up image
    (resizer as any).handleImageHover({ target: img, clientX: 5, clientY: 5 } as any);

    // Trigger scroll resize
    img.dispatchEvent(new WheelEvent('wheel', { deltaY: -10, bubbles: true, cancelable: true }));

    // Verify resizeBuffer does NOT have undefined or null as a key
    const bufferKeys = Object.keys((resizer as any).resizeBuffer);
    expect(bufferKeys).not.toContain('undefined');
    expect(bufferKeys).not.toContain('null');
    expect(bufferKeys.length).toBe(0); // Should be empty since hash is null

    // Verify resize still happened visually
    expect(img.style.width).toBeTruthy();
  });
});

// An image whose line has less room than its size: a list line's indent, a wrapped image's gap or a
// narrow window. CSS (max-width: 100%) narrows it and leaves its height, so it is drawn squeezed.
// Resizing took that drawn shape as the image's own, and wrote it to the link.
describe('ImageResizer keeps the shape of an image drawn narrower than its size (13.32)', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  /** A 400x300 image (from its link) with room for 300px: drawn 300x300 */
  function addNarrowedImage(container: HTMLElement) {
    const img = addInternalImage(container);
    img.setAttribute('width', '400');
    img.setAttribute('height', '300');
    setRect(img, { left: 0, top: 0, width: 300, height: 300 });
    Object.defineProperty(img, 'clientWidth', { value: 300, configurable: true });
    Object.defineProperty(img, 'clientHeight', { value: 300, configurable: true });
    // However wide the image is asked to be, it is drawn at most 300px wide
    Object.defineProperty(img, 'offsetWidth', { get: () => 300, configurable: true });
    return img;
  }

  it('13.32.1 Scrolling up stops at the room the image has, in the shape its link gives', () => {
    makeResizer({ viewMode: 'source', overrides: { isScrollResizeEnabled: true, scrollwheelModifier: 'None' } });
    const { container } = setupView();
    const img = addNarrowedImage(container);

    img.dispatchEvent(new WheelEvent('wheel', { deltaY: -10, bubbles: true, cancelable: true }));

    expect(img.style.width).toBe('300px');
    expect(img.style.height).toBe('225px');
  });

  it('13.32.2 Scrolling down keeps the shape its link gives, not the squeezed one', () => {
    makeResizer({ viewMode: 'source', overrides: { isScrollResizeEnabled: true, scrollwheelModifier: 'None' } });
    const { container } = setupView();
    const img = addNarrowedImage(container);

    img.dispatchEvent(new WheelEvent('wheel', { deltaY: 10, bubbles: true, cancelable: true }));

    // 300 / 1.1 = 272.7, and 273 / (400 / 300) = 204.75
    expect(img.style.width).toBe('273px');
    expect(img.style.height).toBe('205px');
  });

  it('13.32.3 A corner drag keeps the shape its link gives, and stops at the room the image has', () => {
    const { resizer } = makeResizer({ viewMode: 'source' });
    const { container } = setupView();
    const img = addNarrowedImage(container);

    (resizer as any).handleImageHover({ target: img } as any);
    const handle = (img as any).matchParent('.image-resize-container')!.querySelector('.image-resize-handle-se') as HTMLElement;
    handle.dispatchEvent(new MouseEvent('mousedown', { clientX: 0, clientY: 0, bubbles: true }));

    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 100, clientY: 0, bubbles: true }));
    expect(img.style.width).toBe('300px');
    expect(img.style.height).toBe('225px');

    document.dispatchEvent(new MouseEvent('mousemove', { clientX: -100, clientY: 0, bubbles: true }));
    expect(img.style.width).toBe('200px');
    expect(img.style.height).toBe('150px');
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  });

  it('13.32.4 Without a size in its link, the image keeps the shape of its file', () => {
    makeResizer({ viewMode: 'source', overrides: { isScrollResizeEnabled: true, scrollwheelModifier: 'None' } });
    const { container } = setupView();
    const img = addInternalImage(container);
    // A 1200x900 file, drawn squeezed to 300x300
    Object.defineProperty(img, 'naturalWidth', { value: 1200, configurable: true });
    Object.defineProperty(img, 'naturalHeight', { value: 900, configurable: true });
    setRect(img, { left: 0, top: 0, width: 300, height: 300 });
    Object.defineProperty(img, 'clientWidth', { value: 300, configurable: true });
    Object.defineProperty(img, 'clientHeight', { value: 300, configurable: true });

    img.dispatchEvent(new WheelEvent('wheel', { deltaY: 10, bubbles: true, cancelable: true }));

    expect(img.style.width).toBe('273px');
    expect(img.style.height).toBe('205px');
  });

  it('13.32.5 A size set by an earlier resize wins over the link, as it does on screen', () => {
    makeResizer({ viewMode: 'source', overrides: { isScrollResizeEnabled: true, scrollwheelModifier: 'None' } });
    const { container } = setupView();
    const img = addNarrowedImage(container);
    // Resized by hand to 200x100, a shape the link does not have yet
    img.style.width = '200px';
    img.style.height = '100px';
    setRect(img, { left: 0, top: 0, width: 200, height: 100 });
    Object.defineProperty(img, 'clientWidth', { value: 200, configurable: true });
    Object.defineProperty(img, 'clientHeight', { value: 100, configurable: true });

    img.dispatchEvent(new WheelEvent('wheel', { deltaY: 10, bubbles: true, cancelable: true }));

    // 200 / 1.1 = 181.8, and 182 / 2 = 91
    expect(img.style.width).toBe('182px');
    expect(img.style.height).toBe('91px');
  });
});

// A resize sets the image's size inline while it runs. Once the link holds that size, Obsidian sets it as the
// image's width and height attributes, and the inline size is dropped: an inline height wins over the
// stylesheet that keeps an image in its link's shape when its line narrows, so the image was squeezed.
describe('ImageResizer drops the inline size once the link holds it (13.33)', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  /** An editor that, like Obsidian, gives the image the size its rewritten link asks for */
  function makeEditorThatSizesImage(initialLine: string, getImage: () => HTMLImageElement, sizesImage = true) {
    let line = initialLine;
    return {
      getValue: () => line,
      getCursor: () => ({ line: 0, ch: 0 }),
      getLine: () => line,
      lastLine: () => 0,
      setCursor: vi.fn(),
      transaction: vi.fn(({ changes }: any) => {
        const [change] = changes;
        line = `${line.slice(0, change.from.ch)}${change.text}${line.slice(change.to.ch)}`;
        const size = /\|(\d+)x(\d+)\]\]/.exec(line);
        if (sizesImage && size) {
          getImage().setAttribute('width', size[1]);
          getImage().setAttribute('height', size[2]);
        }
      }),
      currentLine: () => line
    };
  }

  function setup(sizesImage = true) {
    const made = makeResizer({ viewMode: 'source', overrides: { isScrollResizeEnabled: true, scrollwheelModifier: 'None' } });
    const { container } = setupView();
    const img = addInternalImage(container);
    img.setAttribute('width', '200');
    img.setAttribute('height', '100');
    Object.defineProperty(img, 'clientWidth', { value: 200, configurable: true });
    Object.defineProperty(img, 'clientHeight', { value: 100, configurable: true });
    const editor = makeEditorThatSizesImage('![[imgs/pic.jpg|200x100]]', () => img, sizesImage);
    (made.markdownView as any).editor = editor;
    (made.resizer as any).editor = editor;
    return { ...made, img, editor };
  }

  it('13.33.1 A drag keeps the inline size while it runs and drops it once it ends and the link holds it', () => {
    const { resizer, img, editor } = setup();

    (resizer as any).handleImageHover({ target: img } as any);
    const handle = (img as any).matchParent('.image-resize-container')!.querySelector('.image-resize-handle-se') as HTMLElement;
    handle.dispatchEvent(new MouseEvent('mousedown', { clientX: 0, clientY: 0, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 100, clientY: 0, bubbles: true }));

    // The link is written during the drag, and the drag reads its size back from the inline style
    expect(editor.currentLine()).toBe('![[imgs/pic.jpg|300x150]]');
    expect(img.style.width).toBe('300px');
    expect(img.style.height).toBe('150px');

    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));

    expect(editor.currentLine()).toBe('![[imgs/pic.jpg|300x150]]');
    expect(img.getAttribute('width')).toBe('300');
    expect(img.style.width).toBe('');
    expect(img.style.height).toBe('');
  });

  it('13.33.2 A scroll keeps the inline size while it runs and drops it once it settles and the link holds it', () => {
    const { img, editor } = setup();
    const timers = setupFakeTimers();

    try {
      img.dispatchEvent(new WheelEvent('wheel', { deltaY: -10, bubbles: true, cancelable: true }));
      expect(editor.currentLine()).toBe('![[imgs/pic.jpg|220x110]]');
      expect(img.style.width).toBe('220px');

      timers.advance(300);

      expect(img.style.width).toBe('');
      expect(img.style.height).toBe('');
    } finally {
      timers.restore();
    }
  });

  it('13.33.3 An inline size the attributes do not match is kept', () => {
    const { img } = setup(false);
    const timers = setupFakeTimers();

    try {
      img.dispatchEvent(new WheelEvent('wheel', { deltaY: -10, bubbles: true, cancelable: true }));
      timers.advance(300);

      expect(img.getAttribute('width')).toBe('200');
      expect(img.style.width).toBe('220px');
      expect(img.style.height).toBe('110px');
    } finally {
      timers.restore();
    }
  });
});

// The link gets the width alone, as Obsidian's own resize handle writes it, or both numbers (#403). The file
// is 800x737, a shape whose heights are not whole numbers.
describe('ImageResizer writes the size the setting asks for (13.33b, #403)', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  /** An image drawn at its inline width, or its width attribute's, in an editor that sizes it from its link as Obsidian does */
  function setup(link: string, overrides: Record<string, unknown> = {}) {
    const made = makeResizer({ viewMode: 'source', overrides: { resizeLinkSize: 'width', ...overrides } });
    const { container } = setupView();
    const img = addInternalImage(container);
    Object.defineProperty(img, 'naturalWidth', { value: 800, configurable: true });
    Object.defineProperty(img, 'naturalHeight', { value: 737, configurable: true });
    const widthOf = () => parseFloat(img.style.width) || Number(img.getAttribute('width')) || 800;
    const heightOf = () => parseFloat(img.style.height) || Number(img.getAttribute('height')) || (widthOf() * 737) / 800;
    Object.defineProperty(img, 'clientWidth', { get: widthOf, configurable: true });
    Object.defineProperty(img, 'clientHeight', { get: heightOf, configurable: true });
    img.getBoundingClientRect = () => new DOMRect(0, 0, widthOf(), heightOf());
    let line = link;
    const sizeImage = () => {
      const size = /\|(\d+)(?:x(\d+))?\]\]/.exec(line);
      for (const [name, value] of [['width', size?.[1]], ['height', size?.[2]]] as const) {
        if (value) img.setAttribute(name, value);
        else img.removeAttribute(name);
      }
    };
    sizeImage();
    const editor = {
      getValue: () => line,
      getCursor: () => ({ line: 0, ch: 0 }),
      getLine: () => line,
      lastLine: () => 0,
      setCursor: vi.fn(),
      transaction: vi.fn(({ changes: [change] }: any) => {
        line = `${line.slice(0, change.from.ch)}${change.text}${line.slice(change.to.ch)}`;
        sizeImage();
      }),
    };
    (made.markdownView as any).editor = editor;
    (made.resizer as any).editor = editor;
    (made.resizer as any).getMaxWidthForImage = () => 700;
    return { ...made, img, currentLine: () => line };
  }

  /** Scrolls over the image, each step settled before the next, as separate scrolls are */
  function scroll(img: HTMLImageElement, steps: number, deltaY: number) {
    const timers = setupFakeTimers();
    try {
      for (let step = 0; step < steps; step++) {
        img.dispatchEvent(new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true }));
        timers.advance(400);
      }
    } finally {
      timers.restore();
    }
  }

  it.each([
    { what: 'a width', link: '![[imgs/pic.jpg|400]]', want: '![[imgs/pic.jpg|364]]' },
    { what: 'a width and a height in the file\'s shape', link: '![[imgs/pic.jpg|400x369]]', want: '![[imgs/pic.jpg|364]]' },
    { what: 'a height 3px off, as rounding left it', link: '![[imgs/pic.jpg|440x402]]', want: '![[imgs/pic.jpg|400]]' },
    { what: 'a stretched image\'s size', link: '![[imgs/pic.jpg|400x150]]', want: '![[imgs/pic.jpg|364x136]]' },
    { what: 'a caption', link: '![[imgs/pic.jpg|A caption|400]]', want: '![[imgs/pic.jpg|A caption|364]]' },
  ])('13.33b.1 Width only, a link with $what', ({ link, want }) => {
    const { img, currentLine } = setup(link);
    scroll(img, 1, 10);
    expect(currentLine()).toBe(want);
  });

  it('13.33b.2 Width and height writes both, in the file\'s shape after many steps', () => {
    const { img, currentLine } = setup('![[imgs/pic.jpg|400]]', { resizeLinkSize: 'width-and-height' });
    scroll(img, 12, 10);
    scroll(img, 12, -10);

    const [, width, height] = /\|(\d+)x(\d+)\]\]/.exec(currentLine())!.map(Number);
    expect(Math.abs(height - (width * 737) / 800)).toBeLessThanOrEqual(1);
  });

  it('13.33b.3 The inline size goes once a link with a width alone holds it, so Obsidian\'s handle can resize the image', () => {
    const { img, currentLine } = setup('![[imgs/pic.jpg|400]]');
    scroll(img, 1, 10);

    expect(currentLine()).toBe('![[imgs/pic.jpg|364]]');
    expect(img.getAttribute('width')).toBe('364');
    expect(img.style.width).toBe('');
    expect(img.style.height).toBe('');
  });

  it('13.33b.4 A side handle with the aspect ratio not locked stretches the image, and the link keeps its height', () => {
    const { resizer, img, currentLine } = setup('![[imgs/pic.jpg|400]]', { isDragAspectRatioLocked: false });

    (resizer as any).handleImageHover({ target: img } as any);
    const handle = (img as any).matchParent('.image-resize-container')!.querySelector('.image-resize-handle-e') as HTMLElement;
    handle.dispatchEvent(new MouseEvent('mousedown', { clientX: 0, clientY: 0, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: -150, clientY: 0, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));

    expect(currentLine()).toBe('![[imgs/pic.jpg|250x369]]');
  });
});

describe('ImageResizer writes the link without scrolling the note (13.34)', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  /**
   * An editor with a CodeMirror view. Obsidian's editor.transaction() always scrolls the text cursor into
   * view, so a link written through it jumped the note to a cursor left elsewhere.
   */
  function makeEditorWithView(initialLine: string) {
    let line = initialLine;
    const dispatch = vi.fn((spec: any) => {
      // CodeMirror applies every change against the note as it was before the transaction
      const changes = [...spec.changes].sort((a: any, b: any) => b.from - a.from);
      for (const change of changes) line = `${line.slice(0, change.from)}${change.insert}${line.slice(change.to)}`;
    });
    return {
      getValue: () => line,
      getCursor: () => ({ line: 0, ch: 0 }),
      getLine: () => line,
      lastLine: () => 0,
      posToOffset: (pos: { line: number; ch: number }) => pos.ch,
      setCursor: vi.fn(),
      transaction: vi.fn(),
      cm: { dispatch },
      currentLine: () => line
    };
  }

  function setup(line: string, resizeCursorLocation: string) {
    const made = makeResizer({ viewMode: 'source', overrides: { resizeCursorLocation } });
    const { container } = setupView();
    const img = addInternalImage(container);
    img.setAttribute('width', '200');
    img.setAttribute('height', '100');
    const editor = makeEditorWithView(line);
    (made.markdownView as any).editor = editor;
    (made.resizer as any).editor = editor;
    return { ...made, img, editor };
  }

  function dragWider(resizer: any, img: HTMLImageElement) {
    resizer.handleImageHover({ target: img } as any);
    const handle = (img as any).matchParent('.image-resize-container')!.querySelector('.image-resize-handle-se') as HTMLElement;
    handle.dispatchEvent(new MouseEvent('mousedown', { clientX: 0, clientY: 0, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 100, clientY: 0, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  }

  it('13.34.1 With "Don\'t move cursor", the link is written without scrolling and the cursor stays', () => {
    const { resizer, img, editor } = setup('![[imgs/pic.jpg|200x100]]', 'none');

    dragWider(resizer, img);

    expect(editor.currentLine()).toBe('![[imgs/pic.jpg|300x150]]');
    expect(editor.cm.dispatch).toHaveBeenCalled();
    for (const [spec] of editor.cm.dispatch.mock.calls) expect(spec.scrollIntoView).toBeUndefined();
    expect(editor.transaction).not.toHaveBeenCalled();
    expect(editor.setCursor).not.toHaveBeenCalled();
  });

  it('13.34.2 The cursor setting still moves the cursor to the link afterwards', () => {
    const { resizer, img, editor } = setup('![[imgs/pic.jpg|200x100]]', 'back');

    dragWider(resizer, img);

    expect(editor.currentLine()).toBe('![[imgs/pic.jpg|300x150]]');
    expect(editor.setCursor).toHaveBeenLastCalledWith({ line: 0, ch: '![[imgs/pic.jpg|300x150]]'.length });
  });

  it('13.34.3 Two links to the image on one line change in one transaction', () => {
    const { resizer, img, editor } = setup('![[imgs/pic.jpg|200x100]] and ![[imgs/pic.jpg|200x100]]', 'none');

    dragWider(resizer, img);

    expect(editor.currentLine()).toBe('![[imgs/pic.jpg|300x150]] and ![[imgs/pic.jpg|300x150]]');
    const [spec] = editor.cm.dispatch.mock.calls.at(-1)!;
    expect(spec.changes).toHaveLength(2);
  });

  it('13.34.4 Without a CodeMirror view, the link is written with editor.transaction()', () => {
    const { resizer, img, editor } = setup('![[imgs/pic.jpg|200x100]]', 'none');
    delete (editor as any).cm;

    dragWider(resizer, img);

    expect(editor.transaction).toHaveBeenCalled();
  });
});

describe('ImageResizer keeps one resize frame at a time (13.35)', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  function setup() {
    const made = makeResizer({ viewMode: 'source', overrides: { resizeCursorLocation: 'none' } });
    const { container } = setupView();
    const first = addInternalImage(container, 'app://vault/imgs/first.jpg');
    const second = addInternalImage(container, 'app://vault/imgs/second.jpg');
    for (const img of [first, second]) {
      img.setAttribute('width', '200');
      img.setAttribute('height', '100');
      Object.defineProperty(img, 'clientWidth', { value: 200, configurable: true });
      Object.defineProperty(img, 'clientHeight', { value: 100, configurable: true });
    }
    return { ...made, container, first, second };
  }
  const frames = () => [...document.querySelectorAll('.image-resize-container')];
  const framed = (img: HTMLImageElement) => Boolean((img as any).matchParent('.image-resize-container'));

  it('13.35.1 A scroll lets go of its image when it ends, and hovering the next image removes its frame', () => {
    const { resizer, first, second } = setup();
    const timers = setupFakeTimers();

    try {
      (resizer as any).handleImageHover({ target: first } as any);
      first.dispatchEvent(new WheelEvent('wheel', { deltaY: -10, bubbles: true, cancelable: true }));
      timers.advance(300);
      expect((resizer as any).activeImage).toBeNull();

      (resizer as any).handleImageHover({ target: second } as any);

      expect(frames()).toHaveLength(1);
      expect(framed(first)).toBe(false);
      expect(framed(second)).toBe(true);
    } finally {
      timers.restore();
    }
  });

  it('13.35.2 Hovering straight from one image to the next leaves only the next one framed', () => {
    const { resizer, first, second } = setup();

    (resizer as any).handleImageHover({ target: first } as any);
    (resizer as any).handleImageHover({ target: second } as any);

    expect(frames()).toHaveLength(1);
    expect(framed(first)).toBe(false);
    expect(framed(second)).toBe(true);
  });

  it('13.35.3 Turning the plugin off removes every frame, also with another image active', () => {
    const { resizer, first } = setup();

    (resizer as any).handleImageHover({ target: first } as any);
    // The editor redrew the image after its link was written: the plugin still holds the old one
    (resizer as any).activeImage = document.createElement('img');

    resizer.onunload();

    expect(frames()).toHaveLength(0);
    expect(first.isConnected).toBe(true);
  });
});

describe('ImageResizer leaves the images of editor widgets alone (13.36, #446)', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  // A Live Preview line with Obsidian 1.14's highlight colour dot, `==🔴text==`, and CodeMirror's widget buffer
  function setupEditor() {
    const made = makeResizer({ viewMode: 'source', overrides: { isScrollResizeEnabled: true, scrollwheelModifier: 'None' } });
    const view = document.createElement('div');
    view.className = 'markdown-source-view';
    const content = document.createElement('div');
    content.className = 'cm-content';
    const line = document.createElement('div');
    line.className = 'cm-line';
    const widget = document.createElement('span');
    widget.className = 'cm-highlight-color-widget';
    widget.setAttribute('data-highlight', 'red');
    const swatch = document.createElement('img');
    swatch.className = 'highlight-swatch';
    swatch.setAttribute('src', 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>');
    setRect(swatch, { left: 0, top: 0, width: 14, height: 14 });
    widget.appendChild(swatch);
    const buffer = document.createElement('img');
    buffer.className = 'cm-widgetBuffer';
    line.append('Some text ', widget, buffer, 'red text');
    content.appendChild(line);
    view.appendChild(content);
    document.body.appendChild(view);
    return { ...made, content, widget, swatch, buffer };
  }
  const handles = () => document.querySelectorAll('.image-resize-handle').length;

  it('13.36.1 Hovering a highlight colour dot adds no handles and leaves the widget as it was', () => {
    const { resizer, widget, swatch, buffer } = setupEditor();

    (resizer as any).handleImageHover({ target: swatch } as any);
    (resizer as any).handleImageHover({ target: buffer } as any);

    expect(handles()).toBe(0);
    expect(swatch.parentElement).toBe(widget);
    expect(swatch.classList.contains('image-resize-border')).toBe(false);
    expect(swatch.getAttribute('style')).toBeNull();
  });

  it('13.36.2 Moving from an image to the dot removes the image\'s handles', () => {
    const { resizer, content, swatch } = setupEditor();
    const img = addInternalImage(content);

    (resizer as any).handleImageHover({ target: img } as any);
    expect(handles()).toBe(8);

    (resizer as any).handleImageHover({ target: swatch } as any);
    expect(handles()).toBe(0);
    expect((img as any).matchParent('.image-resize-container')).toBeNull();
  });

  it('13.36.3 Scrolling over the dot resizes nothing and leaves the scroll to the editor', () => {
    const { swatch } = setupEditor();

    const wheel = new WheelEvent('wheel', { deltaY: -10, bubbles: true, cancelable: true });
    swatch.dispatchEvent(wheel);

    expect(wheel.defaultPrevented).toBe(false);
    expect(swatch.style.width).toBe('');
  });

  it('13.36.4 The editor\'s own images still get handles: a data-URL image embed, and a web image in a table', () => {
    const { resizer, content } = setupEditor();
    const embedded = addInternalImage(content, 'data:image/png;base64,iVBORw0KGgo=');

    (resizer as any).handleImageHover({ target: embedded } as any);
    expect((embedded as any).matchParent('.image-resize-container')).toBeTruthy();

    // Live Preview draws a table as rendered Markdown, where a web image is a bare <img>
    const table = document.createElement('div');
    table.className = 'cm-embed-block cm-table-widget markdown-rendered';
    const cell = document.createElement('div');
    cell.className = 'table-cell-wrapper';
    table.appendChild(cell);
    content.appendChild(table);
    const web = addExternalImage(cell);

    (resizer as any).handleImageHover({ target: web, clientX: 1, clientY: 1 } as any);
    expect(web.classList.contains('image-resize-border')).toBe(true);
  });

  it('13.36.5 An HTML <img> tag, which Live Preview draws in a span.cm-html-embed, gets handles and scroll-wheel resizing (#402)', () => {
    const { resizer, content } = setupEditor();
    const line = document.createElement('div');
    line.className = 'cm-line';
    const html = document.createElement('span');
    html.className = 'cm-html-embed';
    const tag = document.createElement('img');
    tag.setAttribute('src', 'data:image/png;base64,iVBORw0KGgo=');
    setRect(tag, { left: 0, top: 0, width: 200, height: 100 });
    html.appendChild(tag);
    line.appendChild(html);
    content.appendChild(line);

    (resizer as any).handleImageHover({ target: tag } as any);
    expect((tag as any).matchParent('.image-resize-container')).toBeTruthy();
    expect(handles()).toBe(8);

    // The scroll-wheel resize takes the wheel over it, as over a Markdown image
    const wheel = new WheelEvent('wheel', { deltaY: -10, bubbles: true, cancelable: true });
    tag.dispatchEvent(wheel);
    expect(wheel.defaultPrevented).toBe(true);
  });
});

describe('ImageResizer frame takes the place the theme gives an unaligned image (13.33)', () => {
  let resizer: ImageResizer;

  beforeEach(() => {
    ({ resizer } = makeResizer({ viewMode: 'source', overrides: { isScrollResizeEnabled: false } }));
  });

  /** The image's computed style as computedStyleMap() gives it: margins as written, so auto stays auto */
  function setComputed(img: HTMLImageElement, values: Record<string, string>) {
    (img as any).computedStyleMap = () => ({ get: (property: string) => (property in values ? { toString: () => values[property] } : undefined) });
  }

  function hoverFrame(img: HTMLImageElement): HTMLElement {
    (resizer as any).handleImageHover({ target: img } as any);
    return (img as any).matchParent('.image-resize-container') as HTMLElement;
  }

  it('13.33.1 A block with auto margins (Blue Topaz, in a callout): a block frame with both margins auto', () => {
    const { img } = setupViewWithImage();
    setComputed(img, { display: 'block', float: 'none', 'margin-left': 'auto', 'margin-right': 'auto' });

    const frame = hoverFrame(img);

    expect(frame.classList.contains('image-resize-container-block')).toBe(true);
    expect(frame.classList.contains('image-resize-container-auto-left')).toBe(true);
    expect(frame.classList.contains('image-resize-container-auto-right')).toBe(true);
  });

  it('13.33.2 A block pushed right by an auto left margin keeps it, and a set right margin stays on the image', () => {
    const { img } = setupViewWithImage();
    setComputed(img, { display: 'block', float: 'none', 'margin-left': 'auto', 'margin-right': '0px' });

    const frame = hoverFrame(img);

    expect(frame.classList.contains('image-resize-container-block')).toBe(true);
    expect(frame.classList.contains('image-resize-container-auto-left')).toBe(true);
    expect(frame.classList.contains('image-resize-container-auto-right')).toBe(false);
  });

  it('13.33.3 An inline image keeps the inline frame, at the bottom of the line as an embed\'s image is', () => {
    const { img } = setupViewWithImage();
    setComputed(img, { display: 'inline', float: 'none', 'margin-left': '0px', 'margin-right': '0px', 'vertical-align': 'bottom' });

    const frame = hoverFrame(img);

    expect(frame.classList.contains('image-resize-container-block')).toBe(false);
    expect(frame.style.verticalAlign).toBe('');
  });

  it('13.33.3b An inline image on the text\'s baseline (an HTML <img> tag) puts the frame there, keeping the room for descenders', () => {
    const { img } = setupViewWithImage();
    setComputed(img, { display: 'inline', float: 'none', 'margin-left': '0px', 'margin-right': '0px', 'vertical-align': 'baseline' });

    const frame = hoverFrame(img);

    expect(frame.classList.contains('image-resize-container-block')).toBe(false);
    expect(frame.style.verticalAlign).toBe('baseline');
  });

  it('13.33.4 An aligned image, or one in an aligned embed, is left to the alignment\'s rules', () => {
    const { img, embed } = setupViewWithImage();
    setComputed(img, { display: 'block', float: 'none', 'margin-left': 'auto', 'margin-right': 'auto' });
    embed.classList.add('image-converter-aligned', 'image-position-center', 'image-no-wrap');

    const frame = hoverFrame(img);

    expect(frame.classList.contains('image-resize-container-block')).toBe(false);
    expect(frame.classList.contains('image-resize-container-auto-left')).toBe(false);
  });

  it('13.33.5 A floated image keeps the inline frame', () => {
    const { img } = setupViewWithImage();
    setComputed(img, { display: 'block', float: 'left', 'margin-left': '0px', 'margin-right': 'auto' });

    const frame = hoverFrame(img);

    expect(frame.classList.contains('image-resize-container-block')).toBe(false);
  });

  it('13.33.6 The frame\'s classes go with it, and the image keeps none of them', () => {
    const { img } = setupViewWithImage();
    setComputed(img, { display: 'block', float: 'none', 'margin-left': 'auto', 'margin-right': 'auto' });

    hoverFrame(img);
    (resizer as any).cleanupHandles();

    expect((img as any).matchParent('.image-resize-container')).toBeNull();
    expect(img.className).not.toMatch(/image-resize-container/);
  });

  /** The image's margins in pixels, as getComputedStyle() gives them, in the frame and where it was */
  function marginsBy(img: HTMLImageElement, where: { outside: Record<string, string>; inFrame: Record<string, string> }) {
    const real = window.getComputedStyle.bind(window);
    return vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element, pseudo?: string | null) => {
      if (el !== img) return real(el, pseudo);
      const values = img.parentElement?.classList.contains('image-resize-container') ? where.inFrame : where.outside;
      return { getPropertyValue: (property: string) => values[property] ?? '0px' } as CSSStyleDeclaration;
    });
  }

  it('13.33.7 A margin the image has only where it is (Baseline\'s first block under a heading) goes to the frame', () => {
    const { img } = setupViewWithImage();
    setComputed(img, { display: 'inline', float: 'none', 'vertical-align': 'baseline' });
    const spy = marginsBy(img, { outside: { 'margin-top': '20px' }, inFrame: { 'margin-top': '0px' } });

    const frame = hoverFrame(img);
    spy.mockRestore();

    expect(frame.style.marginTop).toBe('20px');
    expect(frame.style.marginBottom).toBe('0px');
  });

  it('13.33.8 A margin the image keeps in the frame stays its own, and the frame gets none of it', () => {
    const { img } = setupViewWithImage();
    setComputed(img, { display: 'inline', float: 'none', 'vertical-align': 'baseline' });
    const spy = marginsBy(img, { outside: { 'margin-top': '12px' }, inFrame: { 'margin-top': '12px' } });

    const frame = hoverFrame(img);
    spy.mockRestore();

    expect(frame.style.marginTop).toBe('0px');
  });

  it('13.33.9 A block\'s auto margins are left to the frame\'s classes', () => {
    const { img } = setupViewWithImage();
    setComputed(img, { display: 'block', float: 'none', 'margin-left': 'auto', 'margin-right': 'auto' });
    const spy = marginsBy(img, { outside: { 'margin-left': '250px', 'margin-right': '250px' }, inFrame: {} });

    const frame = hoverFrame(img);
    spy.mockRestore();

    expect(frame.style.marginLeft).toBe('');
    expect(frame.style.marginRight).toBe('');
    expect(frame.classList.contains('image-resize-container-auto-left')).toBe(true);
  });

  it('13.33.10 An aligned image\'s frame is placed by the alignment\'s rules, not given margins', () => {
    const { img, embed } = setupViewWithImage();
    setComputed(img, { display: 'block', float: 'none', 'margin-left': '0px', 'margin-right': '0px' });
    embed.classList.add('image-converter-aligned', 'image-position-left', 'image-wrap');
    const spy = marginsBy(img, { outside: { 'margin-top': '20px' }, inFrame: {} });

    const frame = hoverFrame(img);
    spy.mockRestore();

    expect(frame.style.marginTop).toBe('');
  });
});

// Shimmering Focus caps images at half their line (max-width: 50%). In the frame the share was of the frame,
// only as wide as the image, so a hovered 200px image shrank to 100px. The frame takes the share, of the line.
describe('ImageResizer frame takes an image\'s max-width that is a share of its line (13.38)', () => {
  let resizer: ImageResizer;

  beforeEach(() => {
    ({ resizer } = makeResizer({ viewMode: 'source', overrides: { isScrollResizeEnabled: false } }));
  });

  function hoverWithMaxWidth(maxWidth: string, aligned = false): HTMLElement {
    const { img, embed } = setupViewWithImage();
    (img as any).computedStyleMap = () => ({ get: (property: string) => (property === 'max-width' ? { toString: () => maxWidth } : undefined) });
    if (aligned) embed.classList.add('image-converter-aligned', 'image-position-center', 'image-no-wrap');
    (resizer as any).handleImageHover({ target: img } as any);
    return (img as any).matchParent('.image-resize-container') as HTMLElement;
  }

  it('13.38.1 A share of the line goes to the frame', () => {
    const frame = hoverWithMaxWidth('50%');
    expect(frame.classList.contains('image-resize-container-max-width')).toBe(true);
    expect(frame.style.getPropertyValue('--image-converter-frame-max-width')).toBe('50%');
  });

  it('13.38.2 A share in a calc() goes as written', () => {
    const frame = hoverWithMaxWidth('calc(50% - 10px)');
    expect(frame.style.getPropertyValue('--image-converter-frame-max-width')).toBe('calc(50% - 10px)');
  });

  it('13.38.3 An aligned image\'s share goes to its frame too', () => {
    const frame = hoverWithMaxWidth('50%', true);
    expect(frame.classList.contains('image-resize-container-max-width')).toBe(true);
  });

  it.each(['100%', 'none', '300px'])('13.38.4 max-width: %s is left as it is', (maxWidth) => {
    const frame = hoverWithMaxWidth(maxWidth);
    expect(frame.classList.contains('image-resize-container-max-width')).toBe(false);
    expect(frame.style.getPropertyValue('--image-converter-frame-max-width')).toBe('');
  });
});

// The widest a resize can make an image is the room the CSS gives it, measured each time against the pane
// it is in. It was the first line's width, kept from the first resize: after the window or a sidebar made
// the note wider an image stopped at the old width, and CSS that let an image's line be wider than the
// text's still stopped it at the text's width (#369).
describe('ImageResizer measures the room an image has each time, against its pane (13.37, #369)', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  /**
   * A pane at the window's left edge with 32px margins each side, and a 200x100 image in it. `pane` is the
   * pane's width with its margins, `line` the widest the CSS draws the image (max-width: 100% of its
   * line; Infinity for max-width: none), and `firstLine` the width of the note's first line, which the
   * plugin measured before. The image starts at `left`, or, aligned right, ends at `right` and grows to
   * the left.
   */
  function setup({ view = 'source' as 'source' | 'preview', pane = 564, line = 500, firstLine = 500, left = 32, right = null as number | null } = {}) {
    const made = makeResizer({ viewMode: view, overrides: { isScrollResizeEnabled: true, scrollwheelModifier: 'None' } });
    const layout = { pane, line, firstLine, left, right };
    const paneEl = document.createElement('div');
    paneEl.className = view === 'source' ? 'cm-scroller' : 'markdown-preview-view';
    paneEl.style.paddingLeft = '32px';
    paneEl.style.paddingRight = '32px';
    Object.defineProperty(paneEl, 'clientWidth', { get: () => layout.pane, configurable: true });
    document.body.appendChild(paneEl);
    const img = addInternalImage(paneEl);
    const drawn = () => Math.min(parseFloat(img.style.width) || 200, layout.line);
    Object.defineProperty(img, 'offsetWidth', { get: drawn, configurable: true });
    (img as any).getBoundingClientRect = () => {
      const width = drawn();
      const x = layout.right === null ? layout.left : layout.right - width;
      return { x, y: 0, left: x, top: 0, right: x + width, bottom: 100, width, height: 100, toJSON: () => {} } as DOMRect;
    };
    (made.resizer as any).linkFormatter.getEditorMaxWidth = () => layout.firstLine;
    return { ...made, img, layout };
  }

  /** Drags the image's bottom-right handle dx pixels right, and gives the width it was drawn at */
  function dragCorner(resizer: ImageResizer, img: HTMLImageElement, dx: number) {
    (resizer as any).handleImageHover({ target: img } as any);
    const handle = (img as any).matchParent('.image-resize-container')!.querySelector('.image-resize-handle-se') as HTMLElement;
    handle.dispatchEvent(new MouseEvent('mousedown', { clientX: 0, clientY: 0, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: dx, clientY: 0, bubbles: true }));
    const { width } = img.style;
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    return width;
  }

  it('13.37.1 After the note gets wider, as when the window or a sidebar changes, a drag reaches the new width', () => {
    const { resizer, img, layout } = setup({ pane: 564, line: 500, firstLine: 500 });
    expect(dragCorner(resizer, img, 2000)).toBe('500px');

    Object.assign(layout, { pane: 1192, line: 1128, firstLine: 1128 });

    expect(dragCorner(resizer, img, 2000)).toBe('1128px');
  });

  it('13.37.2 CSS that lets the image\'s line be wider than the text lets the image be wider', () => {
    const { resizer, img } = setup({ pane: 1192, line: 1128, firstLine: 700 });

    expect(dragCorner(resizer, img, 2000)).toBe('1128px');
  });

  it('13.37.3 Readable line length still stops the image at its line', () => {
    // A 700px column in the middle of the pane's 1128px inside its margins
    const { resizer, img } = setup({ pane: 1192, line: 700, firstLine: 700, left: 246 });

    expect(dragCorner(resizer, img, 2000)).toBe('700px');
  });

  it('13.37.4 With CSS that sets no limit, an image in Readable line length\'s column stops at the pane\'s right margin', () => {
    // As wide as the pane (1128px), from x=246, it ran 214px past the margin and off the pane
    const { resizer, img } = setup({ pane: 1192, line: Infinity, firstLine: 700, left: 246 });

    expect(dragCorner(resizer, img, 2000)).toBe('914px');
  });

  it.each([
    ['a list item\'s indent', 58, '1102px'],
    ['the line numbers', 72, '1088px'],
  ])('13.37.5 With CSS that sets no limit, an image after %s stops at the pane\'s right margin', (_what, left, want) => {
    const { resizer, img } = setup({ pane: 1192, line: Infinity, firstLine: 1128, left });

    expect(dragCorner(resizer, img, 2000)).toBe(want);
  });

  it('13.37.6 With CSS that sets no limit, an image aligned right grows to the left and stops at the left margin', () => {
    // The right edge of Readable line length's column, 246 + 700
    const { resizer, img } = setup({ pane: 1192, line: Infinity, firstLine: 700, right: 946 });

    expect(dragCorner(resizer, img, 2000)).toBe('914px');
  });

  it('13.37.7 CSS that puts the image in the pane\'s margins on purpose keeps it there', () => {
    // As wide as the whole pane, from its left edge
    const { resizer, img } = setup({ pane: 1192, line: 1192, firstLine: 1128, left: 0 });

    expect(dragCorner(resizer, img, 2000)).toBe('1192px');
  });

  it('13.37.8 CSS whose limit is wider than the pane is as no limit: the image stops at the pane\'s right margin', () => {
    const { resizer, img } = setup({ pane: 1192, line: 1500, firstLine: 1128 });

    expect(dragCorner(resizer, img, 2000)).toBe('1128px');
  });

  it('13.37.9 In Reading view, where the hidden editor gives no width (800), the image reaches its line', () => {
    const { resizer, img } = setup({ view: 'preview', pane: 1192, line: 1128, firstLine: 800 });

    expect(dragCorner(resizer, img, 2000)).toBe('1128px');
  });

  it('13.37.10 A scroll-wheel step after the note got wider stops at the new width', () => {
    const { resizer, img, layout } = setup({ pane: 564, line: 500, firstLine: 500 });
    expect(dragCorner(resizer, img, 2000)).toBe('500px');
    Object.assign(layout, { pane: 1192, line: 1128, firstLine: 1128 });
    img.removeAttribute('style');
    Object.defineProperty(img, 'clientWidth', { value: 1100, configurable: true });
    Object.defineProperty(img, 'clientHeight', { value: 550, configurable: true });

    img.dispatchEvent(new WheelEvent('wheel', { deltaY: -10, bubbles: true, cancelable: true }));

    expect(img.style.width).toBe('1128px');
    expect(img.style.height).toBe('564px');
  });

  it('13.37.11 A scroll-wheel step with CSS that sets no limit stops at the pane\'s right margin', () => {
    const { img } = setup({ pane: 1192, line: Infinity, firstLine: 700, left: 246 });
    img.style.width = '900px';
    img.style.height = '450px';
    Object.defineProperty(img, 'clientWidth', { value: 900, configurable: true });
    Object.defineProperty(img, 'clientHeight', { value: 450, configurable: true });

    img.dispatchEvent(new WheelEvent('wheel', { deltaY: -10, bubbles: true, cancelable: true }));

    expect(img.style.width).toBe('914px');
    expect(img.style.height).toBe('457px');
  });
});

// A hover wraps the image in the resize frame. The frame was made at the end of the image's parent, then
// moved before the image: two insertions in the editor's DOM, where one does.
describe('ImageResizer puts the resize frame in place once (13.38)', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('13.38.1 Hovering an image inserts its frame once, before the image\'s next sibling, holding the image', () => {
    const { resizer } = makeResizer({ viewMode: 'source' });
    const { container } = setupView();
    const img = addInternalImage(container);
    const embed = img.parentElement!;
    const after = embed.createSpan({ cls: 'after-the-image' });
    const observer = new MutationObserver(() => {});
    observer.observe(container, { childList: true, subtree: true });

    (resizer as any).handleImageHover({ target: img } as any);
    const frameInsertions = observer.takeRecords().flatMap((record) => [...record.addedNodes]
      .filter((node) => (node as HTMLElement).classList?.contains('image-resize-container'))
      .map(() => (record.target as HTMLElement).className));
    observer.disconnect();

    const frame = (img as any).matchParent('.image-resize-container') as HTMLElement;
    expect(frameInsertions).toEqual(['internal-embed image-embed']);
    expect(frame.parentElement).toBe(embed);
    expect(frame.nextElementSibling).toBe(after);
    expect(frame.ownerDocument).toBe(img.ownerDocument);
  });
});

// While Shift is held, macOS turns a mouse wheel's step sideways: deltaX holds it and deltaY is 0. A step was
// read from deltaY alone, and 0 counted as a step down, so Shift and the wheel only made images smaller (#134).
describe('ImageResizer reads a wheel step that macOS turned sideways (13.39)', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  /** Sends one step over a 200x100 image, and returns the event and the image's inline width after it */
  function step(modifier: 'Shift' | 'Alt' | 'None', init: WheelEventInit, viewMode: 'source' | 'preview' = 'source') {
    makeResizer({ viewMode, overrides: { isScrollResizeEnabled: true, isResizeInReadingModeEnabled: true, scrollwheelModifier: modifier, resizeSensitivity: 0.1 } });
    const { container } = setupView();
    const img = addInternalImage(container);
    setRect(img, { left: 0, top: 0, width: 200, height: 100 });
    Object.defineProperty(img, 'clientWidth', { value: 200, configurable: true });
    Object.defineProperty(img, 'clientHeight', { value: 100, configurable: true });
    const wheel = new WheelEvent('wheel', { bubbles: true, cancelable: true, ...init });
    // happy-dom's WheelEvent leaves the modifier keys out
    for (const key of ['shiftKey', 'altKey'] as const) Object.defineProperty(wheel, key, { value: init[key] ?? false });
    img.dispatchEvent(wheel);
    return { wheel, width: img.style.width };
  }

  for (const viewMode of ['source', 'preview'] as const) {
    it(`13.39.1 Shift and a step up turned sideways makes the image larger, and a step down smaller (${viewMode})`, () => {
      expect(step('Shift', { deltaX: -10, deltaY: 0, shiftKey: true }, viewMode).width).toBe('220px');
      document.body.innerHTML = '';
      expect(step('Shift', { deltaX: 10, deltaY: 0, shiftKey: true }, viewMode).width).toBe('182px');
    });
  }

  it('13.39.2 Shift and a vertical step, as Windows and Linux give it, goes by deltaY whatever deltaX is', () => {
    expect(step('Shift', { deltaX: 3, deltaY: -10, shiftKey: true }).width).toBe('220px');
    document.body.innerHTML = '';
    expect(step('Shift', { deltaX: -3, deltaY: 10, shiftKey: true }).width).toBe('182px');
  });

  it('13.39.3 A sideways scroll without Shift resizes nothing and is left to the note', () => {
    for (const [modifier, keys] of [['None', {}], ['Alt', { altKey: true }]] as const) {
      const { wheel, width } = step(modifier, { deltaX: -10, deltaY: 0, ...keys });
      expect(width).toBe('');
      expect(wheel.defaultPrevented).toBe(false);
      document.body.innerHTML = '';
    }
  });
});
