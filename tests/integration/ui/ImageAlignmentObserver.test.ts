/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call */
// Images are aligned as Obsidian draws them, not only when a note opens (#333, #235, #295)
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import ImageConverterPlugin from '../../../src/main';
import { ImageAlignmentManager } from '../../../src/ImageAlignmentManager';
import { SupportedImageFormats } from '../../../src/SupportedImageFormats';
import { fakeApp, fakeTFile, fakeVault } from '../../factories/obsidian';

// MutationObserver callbacks run as microtasks
const mutationsDelivered = () => new Promise((resolve) => setTimeout(resolve, 0));

function makeEmbed(src: string) {
  const embed = document.createElement('div');
  embed.className = 'internal-embed image-embed';
  embed.setAttribute('src', src);
  const img = document.createElement('img');
  img.setAttribute('src', src);
  embed.appendChild(img);
  return { embed, img };
}

const classesOf = (img: HTMLImageElement) => {
  const embed = img.closest('.image-embed');
  return [...new Set([...img.classList, ...(embed ? [...embed.classList] : [])])]
    .filter((name) => /^image-(position|wrap|no-wrap|converter-aligned)/.test(name))
    .sort();
};

describe('ImageAlignmentManager — aligns images as they are drawn', () => {
  let app: any;
  let plugin: any;
  let manager: ImageAlignmentManager;
  let root: HTMLElement;
  let leaves: any[];

  /** A leaf showing a note, with Live Preview's .cm-content or Reading view's .markdown-preview-sizer */
  function addLeaf(notePath: string, content: 'lp' | 'reading' = 'lp') {
    const viewEl = document.createElement('div');
    viewEl.className = 'workspace-leaf-content';
    const contentEl = document.createElement('div');
    contentEl.className = content === 'lp' ? 'cm-content' : 'markdown-preview-sizer';
    const markdownEl = document.createElement('div');
    markdownEl.className = content === 'lp' ? 'markdown-source-view' : 'markdown-preview-view';
    markdownEl.appendChild(contentEl);
    viewEl.appendChild(markdownEl);
    root.appendChild(viewEl);
    const leaf = { view: { containerEl: viewEl, file: fakeTFile({ path: notePath }) } };
    leaves.push(leaf);
    return { leaf, viewEl, contentEl };
  }

  beforeEach(async () => {
    document.body.innerHTML = '';
    root = document.createElement('div');
    root.className = 'workspace';
    document.body.appendChild(root);
    leaves = [];
    app = fakeApp({ vault: fakeVault({ files: [] }) });
    Object.assign(app.workspace, { containerEl: root, iterateAllLeaves: (cb: any) => leaves.forEach(cb) });
    plugin = new ImageConverterPlugin(app, { id: 'image-converter', dir: '/plugins/image-converter' } as any);
    plugin.manifest = { id: 'image-converter', dir: '/plugins/image-converter' } as any;
    plugin.settings = {
      isImageAlignmentEnabled: true,
      imageAlignmentDefaultAlignment: 'none',
      imageAlignmentCacheLocation: 'plugin',
      imageAlignmentCacheCleanupInterval: 0,
    } as any;
    manager = new ImageAlignmentManager(app, plugin, new SupportedImageFormats(app));
  });

  afterEach(() => {
    manager.onunload();
  });

  // A canvas's card is edited in an iframe, a document of its own
  describe('in a canvas\'s card being edited', () => {
    const board = 'Board.canvas';
    const src = 'imgs/card.png';

    // As Obsidian does: it adds the iframe empty, then draws the editor in it
    function editCard() {
      const { viewEl } = addLeaf(board);
      const card = document.createElement('div');
      card.className = 'canvas-node';
      viewEl.appendChild(card);
      const iframe = document.createElement('iframe');
      card.appendChild(iframe);
      Object.defineProperty(iframe.contentWindow!, 'frameElement', { value: iframe });
      return { iframe, body: iframe.contentDocument!.body };
    }
    function drawEditor(body: HTMLElement) {
      body.innerHTML = `<div class="markdown-source-view mod-cm6 mod-inside-iframe"><div class="cm-content"><div class="internal-embed image-embed" src="${src}"><img src="${src}"></div></div></div>`;
      return body.querySelector('img')!;
    }
    const right = ['image-converter-aligned', 'image-position-right', 'image-wrap'];

    beforeEach(async () => {
      await manager.saveImageAlignmentToCache(board, src, 'right', '', '', true);
    });

    it('aligns an image as the card\'s editor is drawn, and again when its alignment changes', async () => {
      await manager.initialize();
      manager.cache = { [board]: { [manager.getImageHash(board, src)]: { position: 'right', wrap: true } } };
      const { body } = editCard();
      await mutationsDelivered();
      const img = drawEditor(body);
      await mutationsDelivered();
      expect(classesOf(img)).toEqual(right);

      await manager.saveImageAlignmentToCache(board, src, 'center', '', '', false);
      await manager.applyAlignmentsToNote(board);
      expect(classesOf(img)).toEqual(['image-converter-aligned', 'image-no-wrap', 'image-position-center']);
    });

    it('aligns an image in a card already being edited when it starts', async () => {
      const { body } = editCard();
      const img = drawEditor(body);
      const { cache } = manager;
      manager.loadCache = async () => { manager.cache = cache; };
      await manager.initialize();

      expect(classesOf(img)).toEqual(right);
    });

    it('stops watching the card once it is no longer edited', async () => {
      await manager.initialize();
      const { iframe, body } = editCard();
      await mutationsDelivered();
      const stopped = vi.spyOn(manager.alignmentObserver!, 'unobserve');

      iframe.contentWindow!.dispatchEvent(new Event('pagehide'));

      expect(stopped).toHaveBeenCalledWith(body);
    });
  });

  it('aligns the images already drawn when it starts', async () => {
    const { contentEl } = addLeaf('Notes/a.md');
    const { embed, img } = makeEmbed('imgs/top.png');
    contentEl.appendChild(embed);
    await manager.saveImageAlignmentToCache('Notes/a.md', 'imgs/top.png', 'right', '', '', true);

    await manager.initialize();

    expect(classesOf(img)).toEqual(['image-converter-aligned', 'image-position-right', 'image-wrap']);
  });

  it('aligns an image drawn later, as when scrolling down a long note', async () => {
    const { contentEl } = addLeaf('Notes/a.md');
    await manager.initialize();
    await manager.saveImageAlignmentToCache('Notes/a.md', 'imgs/far-down.png', 'center', '', '', false);

    // CodeMirror draws a line with the embed, then the embed loads its image
    const line = document.createElement('div');
    line.className = 'cm-line';
    const { embed, img } = makeEmbed('imgs/far-down.png');
    embed.removeChild(img);
    line.appendChild(embed);
    contentEl.appendChild(line);
    await mutationsDelivered();
    embed.appendChild(img);
    await mutationsDelivered();

    expect(classesOf(img)).toEqual(['image-converter-aligned', 'image-no-wrap', 'image-position-center']);
  });

  it('aligns images drawn in Reading view', async () => {
    const { contentEl } = addLeaf('Notes/a.md', 'reading');
    await manager.initialize();
    await manager.saveImageAlignmentToCache('Notes/a.md', 'imgs/section.png', 'left', '', '', true);

    const section = document.createElement('div');
    const { embed, img } = makeEmbed('imgs/section.png');
    section.appendChild(embed);
    contentEl.appendChild(section);
    await mutationsDelivered();

    expect(classesOf(img)).toEqual(['image-converter-aligned', 'image-position-left', 'image-wrap']);
  });

  it("uses the alignment saved for the note shown in the image's own tab", async () => {
    const a = addLeaf('Notes/a.md');
    const b = addLeaf('Notes/b.md');
    await manager.initialize();
    await manager.saveImageAlignmentToCache('Notes/a.md', 'imgs/shared.png', 'left', '', '', false);
    await manager.saveImageAlignmentToCache('Notes/b.md', 'imgs/shared.png', 'right', '', '', false);

    const inA = makeEmbed('imgs/shared.png');
    const inB = makeEmbed('imgs/shared.png');
    a.contentEl.appendChild(inA.embed);
    b.contentEl.appendChild(inB.embed);
    await mutationsDelivered();

    expect(classesOf(inA.img)).toContain('image-position-left');
    expect(classesOf(inB.img)).toContain('image-position-right');
  });

  it('follows the note a tab switches to', async () => {
    const { leaf, contentEl } = addLeaf('Notes/a.md');
    await manager.initialize();
    await manager.saveImageAlignmentToCache('Notes/b.md', 'imgs/pic.png', 'right', '', '', false);

    leaf.view.file = fakeTFile({ path: 'Notes/b.md' });
    const { embed, img } = makeEmbed('imgs/pic.png');
    contentEl.appendChild(embed);
    await mutationsDelivered();

    expect(classesOf(img)).toContain('image-position-right');
  });

  it("realigns an image whose src changes", async () => {
    const { contentEl } = addLeaf('Notes/a.md');
    const { embed, img } = makeEmbed('imgs/one.png');
    contentEl.appendChild(embed);
    await manager.saveImageAlignmentToCache('Notes/a.md', 'imgs/one.png', 'left', '', '', false);
    await manager.saveImageAlignmentToCache('Notes/a.md', 'imgs/two.png', 'right', '', '', false);
    await manager.initialize();
    expect(classesOf(img)).toContain('image-position-left');

    img.setAttribute('src', 'imgs/two.png');
    await mutationsDelivered();

    expect(classesOf(img)).toContain('image-position-right');
    expect(classesOf(img)).not.toContain('image-position-left');
  });

  it('removes alignment classes left on an element when its image has no saved alignment', async () => {
    const { contentEl } = addLeaf('Notes/a.md');
    await manager.initialize();
    const { embed, img } = makeEmbed('imgs/unaligned.png');
    img.classList.add('image-converter-aligned', 'image-position-left', 'image-wrap');
    embed.classList.add('image-position-left', 'image-wrap');

    contentEl.appendChild(embed);
    await mutationsDelivered();

    expect(classesOf(img)).toEqual([]);
  });

  it('gives a new image the default alignment and saves it', async () => {
    plugin.settings.imageAlignmentDefaultAlignment = 'center';
    const { contentEl } = addLeaf('Notes/a.md');
    await manager.initialize();

    const { embed, img } = makeEmbed('imgs/new.png');
    contentEl.appendChild(embed);
    await mutationsDelivered();

    expect(classesOf(img)).toEqual(['image-converter-aligned', 'image-no-wrap', 'image-position-center']);
    await mutationsDelivered();
    expect(manager.getImageAlignment('Notes/a.md', 'imgs/new.png')?.position).toBe('center');
  });

  it("leaves images outside a note's content alone", async () => {
    const { viewEl } = addLeaf('Notes/a.md');
    await manager.initialize();
    await manager.saveImageAlignmentToCache('Notes/a.md', 'imgs/pic.png', 'left', '', '', false);

    const outside = makeEmbed('imgs/pic.png');
    viewEl.appendChild(outside.embed);
    const elsewhere = makeEmbed('imgs/pic.png');
    root.appendChild(elsewhere.embed);
    await mutationsDelivered();

    expect(classesOf(outside.img)).toEqual([]);
    expect(classesOf(elsewhere.img)).toEqual([]);
  });

  it('stops when the plugin unloads', async () => {
    const { contentEl } = addLeaf('Notes/a.md');
    await manager.initialize();
    await manager.saveImageAlignmentToCache('Notes/a.md', 'imgs/pic.png', 'left', '', '', false);
    manager.cleanupObserver();

    const { embed, img } = makeEmbed('imgs/pic.png');
    contentEl.appendChild(embed);
    await mutationsDelivered();

    expect(classesOf(img)).toEqual([]);
  });

  it('watches a pop-out window opened later, and stops when it closes', async () => {
    const onMock = app.workspace.on;
    await manager.initialize();
    const windowOpen = onMock.mock.calls.find((call: any[]) => call[0] === 'window-open')[1];
    const windowClose = onMock.mock.calls.find((call: any[]) => call[0] === 'window-close')[1];
    const popoutBody = document.createElement('div');
    document.body.appendChild(popoutBody);
    const popout = { doc: { body: popoutBody } };
    await manager.saveImageAlignmentToCache('Notes/p.md', 'imgs/pic.png', 'right', '', '', false);

    windowOpen(popout);
    const viewEl = document.createElement('div');
    viewEl.className = 'workspace-leaf-content';
    const contentEl = viewEl.appendChild(document.createElement('div'));
    contentEl.className = 'cm-content';
    leaves.push({ view: { containerEl: viewEl, file: fakeTFile({ path: 'Notes/p.md' }) } });
    popoutBody.appendChild(viewEl);
    const first = makeEmbed('imgs/pic.png');
    contentEl.appendChild(first.embed);
    await mutationsDelivered();
    expect(classesOf(first.img)).toContain('image-position-right');

    windowClose(popout);
    const second = makeEmbed('imgs/pic.png');
    contentEl.appendChild(second.embed);
    await mutationsDelivered();
    expect(classesOf(second.img)).toEqual([]);
  });
});
