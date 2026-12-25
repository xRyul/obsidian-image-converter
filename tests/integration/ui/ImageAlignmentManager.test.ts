/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unnecessary-type-assertion, @typescript-eslint/no-floating-promises, @typescript-eslint/naming-convention, prefer-destructuring, obsidianmd/hardcoded-config-path */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import ImageConverterPlugin from '../../../src/main';
import { ImageAlignmentManager } from '../../../src/ImageAlignmentManager';
import { ImageAlignment } from '../../../src/ImageAlignment';
import { SupportedImageFormats } from '../../../src/SupportedImageFormats';
import { FileSystemAdapter } from 'obsidian';
import { fakeApp, fakeTFile, fakeVault, makeObsidianAppResourcePath } from '../../factories/obsidian';

function setupDomWithImage(src: string) {
  document.body.innerHTML = '';
  const container = document.createElement('div');
  container.className = 'markdown-preview-view';
  const embed = document.createElement('div');
  embed.className = 'internal-embed image-embed';
  embed.setAttribute('src', src);
  const img = document.createElement('img');
  img.setAttribute('src', src);
  embed.appendChild(img);
  container.appendChild(embed);
  document.body.appendChild(container);
  return { img, embed };
}

function setupDomWithImages(srcs: string[]) {
  document.body.innerHTML = '';
  const container = document.createElement('div');
  container.className = 'markdown-preview-view';
  srcs.forEach((src) => {
    const embed = document.createElement('div');
    embed.className = 'internal-embed image-embed';
    embed.setAttribute('src', src);
    const img = document.createElement('img');
    img.setAttribute('src', src);
    embed.appendChild(img);
    container.appendChild(embed);
  });
  document.body.appendChild(container);
}

/**
 * A workspace with one leaf per note, each drawing its note's images in Live Preview's .cm-content.
 * Returns the workspace root and leaves shaped as iterateAllLeaves passes them.
 */
function setupWorkspaceDom(notes: { notePath: string; srcs: string[] }[]) {
  document.body.innerHTML = '';
  const root = document.createElement('div');
  root.className = 'workspace';
  const leaves = notes.map(({ notePath, srcs }) => {
    const viewEl = document.createElement('div');
    viewEl.className = 'workspace-leaf-content';
    viewEl.setAttribute('data-type', 'markdown');
    const content = document.createElement('div');
    content.className = 'cm-content';
    for (const src of srcs) content.appendChild(makeEmbed(src).embed);
    viewEl.appendChild(content);
    root.appendChild(viewEl);
    return { view: { containerEl: viewEl, file: fakeTFile({ path: notePath }) }, content };
  });
  document.body.appendChild(root);
  return { root, leaves };
}

function makeEmbed(src: string) {
  const embed = document.createElement('div');
  embed.className = 'internal-embed image-embed';
  embed.setAttribute('src', src);
  const img = document.createElement('img');
  img.setAttribute('src', src);
  embed.appendChild(img);
  return { embed, img };
}

describe('ImageAlignmentManager (integration-lite) — 12.x behaviors', () => {
  let app: any;
  let plugin: any;
  let supported: SupportedImageFormats;
  let manager: ImageAlignmentManager;

  beforeEach(async () => {
    const note = fakeTFile({ path: 'Notes/n1.md', name: 'n1.md', extension: 'md' });
    const vault = fakeVault({ files: [note] });
    app = fakeApp({ vault });
    plugin = new ImageConverterPlugin(app as any, { id: 'image-converter', dir: '/plugins/image-converter' } as any);
    plugin.manifest = { id: 'image-converter', dir: '/plugins/image-converter' } as any;
    plugin.settings = {
      isImageAlignmentEnabled: true,
      imageAlignmentDefaultAlignment: 'none',
      imageAlignmentCacheLocation: 'plugin',
      imageAlignmentCacheCleanupInterval: 0,
    } as any;
    supported = new SupportedImageFormats(app as any);
    manager = new ImageAlignmentManager(app as any, plugin, supported);
    await manager.loadCache();
  });

  // ========== 12.1 Context menu actions ==========
  describe('12.1 Context menu actions', () => {
    it('12.1.a updateImageAlignment toggles left/none and saves cache', async () => {
      const note = 'Notes/n1.md';
      const src = 'imgs/pic.png';
      const { img } = setupDomWithImage(src);
      (app.workspace.getActiveFile as any) = vi.fn(() => fakeTFile({ path: note }));

      const alignment = new ImageAlignment(app as any, plugin, manager);
      plugin.ImageAlignmentManager = manager;

      // First click sets left
      await alignment.updateImageAlignment(img as HTMLImageElement, { align: 'left', wrap: false });
      const hash = manager.getImageHash(note, src);
      expect(manager.getCache()[note][hash].position).toBe('left');
      expect(img.classList.contains('image-position-left')).toBe(true);

      // Second click on the same should toggle to none (saves position='none' to block default reapplication)
      // Note: Disk persistence is verified separately in test 12.4
      await alignment.updateImageAlignment(img as HTMLImageElement, { align: 'none', wrap: false });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(manager.getCache()[note][hash].position).toBe('none');
      expect(manager.getCache()[note][hash].wrap).toBe(false);
      expect(img.classList.contains('image-position-left')).toBe(false);

      // Verify position='none' blocks default reapplication
      plugin.settings.imageAlignmentDefaultAlignment = 'center';
      await manager.applyAlignmentsToNote(note);
      expect(img.classList.contains('image-position-center')).toBe(false);
      expect(img.classList.contains('image-converter-aligned')).toBe(false);
    });

    it('12.1.b selecting center/right applies classes and persists; align=none removes them', async () => {
      const note = 'Notes/n1.md';
      const src = 'imgs/pic.png';
      const { img } = setupDomWithImage(src);
      (app.workspace.getActiveFile as any) = vi.fn(() => fakeTFile({ path: note }));

      const alignment = new ImageAlignment(app as any, plugin, manager);
      plugin.ImageAlignmentManager = manager;

      // Center
      await alignment.updateImageAlignment(img as HTMLImageElement, { align: 'center', wrap: false });
      let hash = manager.getImageHash(note, src);
      expect(manager.getCache()[note][hash].position).toBe('center');
      expect(img.classList.contains('image-position-center')).toBe(true);

      // Right
      await alignment.updateImageAlignment(img as HTMLImageElement, { align: 'right', wrap: true });
      await new Promise(resolve => setTimeout(resolve, 0));
      hash = manager.getImageHash(note, src);
      expect(manager.getCache()[note][hash].position).toBe('right');
      expect(manager.getCache()[note][hash].wrap).toBe(true);
      expect(img.classList.contains('image-position-right')).toBe(true);
      expect(img.classList.contains('image-wrap')).toBe(true);

      // None -> saves position='none' (to block default reapplication) and removes CSS classes
      await alignment.updateImageAlignment(img as HTMLImageElement, { align: 'none', wrap: false });
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(manager.getCache()[note][hash].position).toBe('none');
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(img.classList.contains('image-position-right')).toBe(false);
      expect(img.classList.contains('image-wrap')).toBe(false);

      // Verify position='none' blocks default reapplication
      plugin.settings.imageAlignmentDefaultAlignment = 'left';
      await manager.applyAlignmentsToNote(note);
      expect(img.classList.contains('image-position-left')).toBe(false);
      expect(img.classList.contains('image-converter-aligned')).toBe(false);
    });
  });

  // ========== 12.2 Wrap toggle ==========
  describe('12.2 Wrap toggle', () => {
    it('12.2.a enabling adds image-wrap; disabling adds image-no-wrap', async () => {
      const note = 'Notes/n1.md';
      const src = 'imgs/pic.png';
      const { img } = setupDomWithImage(src);
      (app.workspace.getActiveFile as any) = vi.fn(() => fakeTFile({ path: note }));

      const alignment = new ImageAlignment(app as any, plugin, manager);
      plugin.ImageAlignmentManager = manager;

      await alignment.updateImageAlignment(img as HTMLImageElement, { align: 'left', wrap: true });
      expect(img.classList.contains('image-wrap')).toBe(true);
      expect(img.classList.contains('image-no-wrap')).toBe(false);

      await alignment.updateImageAlignment(img as HTMLImageElement, { align: 'left', wrap: false });
      expect(img.classList.contains('image-no-wrap')).toBe(true);
    });

    it('12.2.b defaults to left when enabling wrap from none (policy: align=left)', async () => {
      const note = 'Notes/n1.md';
      const src = 'imgs/new.png';
      const { img } = setupDomWithImage(src);
      (app.workspace.getActiveFile as any) = vi.fn(() => fakeTFile({ path: note }));

      const alignment = new ImageAlignment(app as any, plugin, manager);
      plugin.ImageAlignmentManager = manager;

      const current = alignment.getCurrentImageAlignment(img as HTMLImageElement);
      expect((current as any).align).toBe('none');

      await alignment.updateImageAlignment(img as HTMLImageElement, { align: 'left', wrap: true });

      expect(img.classList.contains('image-position-left')).toBe(true);
      expect(img.classList.contains('image-wrap')).toBe(true);

      const hash = manager.getImageHash(note, src);
      expect(manager.getCache()[note][hash].position).toBe('left');
      expect(manager.getCache()[note][hash].wrap).toBe(true);
    });
  });

  // ========== 12.3 Persistence to cache ==========
  it('12.3 cache persistence: saveImageAlignmentToCache stores by note+src hash and survives save/load', async () => {
    const note = 'Notes/n1.md';
    const src = 'imgs/pic.png';
    await manager.saveImageAlignmentToCache(note, src, 'left', '120px', '80px', true);
    const hash = manager.getImageHash(note, src);
    expect(manager.getCache()[note][hash]).toEqual({ position: 'left', width: '120px', height: '80px', wrap: true });
  });

  // ========== 12.4 Cache file location ==========
  it('12.4 Cache file location: writes under plugin dir, then under .obsidian (configDir) when setting changes to config', async () => {
    const writeSpy = vi.spyOn((app.vault as any).adapter, 'write');

    await manager.saveImageAlignmentToCache('Notes/n1.md', 'imgs/pic.png', 'left', '100px', '80px', true);
    expect(writeSpy).toHaveBeenCalledWith('/plugins/image-converter/image-converter-image-alignments.json', expect.any(String));

    // Setting value 'config' maps to app.vault.configDir (typically .obsidian)
    plugin.settings.imageAlignmentCacheLocation = 'config';
    manager.updateCacheFilePath();
    await manager.saveImageAlignmentToCache('Notes/n1.md', 'imgs/pic2.png', 'right', '120px', '60px', false);
    expect(writeSpy).toHaveBeenCalledWith('.obsidian/image-converter-image-alignments.json', expect.any(String));
  });

  // ========== 12.5 Apply on note open/layout ==========
  it('12.5 applyAlignmentsToNote: applies classes to both image and parent embed, and leaves the size to the link', async () => {
    const note = 'Notes/n1.md';
    const src = 'imgs/pic.png';
    await manager.saveImageAlignmentToCache(note, src, 'center', '200px', '100px', false);

    const { img, embed } = setupDomWithImage(src);
    (app.workspace.getActiveFile as any) = vi.fn(() => fakeTFile({ path: note }));

    await manager.applyAlignmentsToNote(note);

    expect(img.classList.contains('image-converter-aligned')).toBe(true);
    expect(img.classList.contains('image-position-center')).toBe(true);
    expect(img.classList.contains('image-no-wrap')).toBe(true);
    // a size saved with the alignment differs from the link's only when it is stale
    expect((img as any).style.width).toBe('');
    expect((img as any).style.height).toBe('');

    expect(embed.classList.contains('image-position-center')).toBe(true);
    expect(embed.classList.contains('image-no-wrap')).toBe(true);
  });

  // ========== 12.6 Reading vs edit mode ==========
  it('12.6 Reading vs edit mode: classes applied to image and parent embed regardless of mode', async () => {
    const notePath = 'Notes/n1.md';
    const src = 'imgs/pic.png';
    await manager.saveImageAlignmentToCache(notePath, src, 'right', '111px', '77px', true);

    setupDomWithImages([src]);
    await manager.applyAlignmentsToNote(notePath);

    const img = document.querySelector('img') as HTMLImageElement;
    const embed = (img as any)!.matchParent('.internal-embed.image-embed')!;

    expect(img.classList.contains('image-position-right')).toBe(true);
    expect(embed.classList.contains('image-position-right')).toBe(true);
    expect(img.classList.contains('image-wrap')).toBe(true);
    expect(embed.classList.contains('image-wrap')).toBe(true);
    expect((img as any).style.width).toBe('');
    expect((img as any).style.height).toBe('');
  });

  // ========== 12.6.a External images ==========
  it('12.6.a External image: classes go on its embed too, which Live Preview renders without internal-embed', async () => {
    const notePath = 'Notes/n1.md';
    const src = 'https://example.com/pic.png';
    document.body.innerHTML = '';
    const container = document.createElement('div');
    container.className = 'markdown-source-view mod-cm6';
    const embed = container.createDiv({ cls: 'image-embed' });
    const img = embed.createDiv({ cls: 'image-wrapper' }).createEl('img');
    img.setAttribute('src', src);
    document.body.appendChild(container);

    // Applied from the cache, as when the note opens
    await manager.saveImageAlignmentToCache(notePath, src, 'center', '', '', false);
    await manager.applyAlignmentsToNote(notePath);
    expect(embed.classList.contains('image-position-center')).toBe(true);
    expect(embed.classList.contains('image-no-wrap')).toBe(true);

    // Applied from the context menu
    (app.workspace.getActiveFile as any) = vi.fn(() => fakeTFile({ path: notePath }));
    plugin.ImageAlignmentManager = manager;
    const alignment = new ImageAlignment(app as any, plugin, manager);
    await alignment.updateImageAlignment(img, { align: 'right', wrap: true });
    expect(embed.classList.contains('image-position-right')).toBe(true);
    expect(embed.classList.contains('image-wrap')).toBe(true);
    expect(embed.classList.contains('image-position-center')).toBe(false);
  });

  // ========== 12.7 Multiple images ==========
  it('12.7 Multiple images: distinct cache entries applied per image', async () => {
    const notePath = 'Notes/n1.md';
    const srcA = 'imgs/a.png';
    const srcB = 'imgs/b.png';
    await manager.saveImageAlignmentToCache(notePath, srcA, 'left', '50px', '25px', false);
    await manager.saveImageAlignmentToCache(notePath, srcB, 'center', '60px', '30px', true);

    setupDomWithImages([srcA, srcB]);
    await manager.applyAlignmentsToNote(notePath);

    const [imgA, imgB] = Array.from(document.querySelectorAll('img')) as HTMLImageElement[];
    expect(imgA.classList.contains('image-position-left')).toBe(true);
    expect((imgA as any).style.width).toBe('');
    expect(imgB.classList.contains('image-position-center')).toBe(true);
    expect((imgB as any).style.width).toBe('');
  });

  // ========== 12.8 Rename/delete consistency ==========
  describe('12.8 Rename/delete consistency', () => {
    beforeEach(async () => {
      await manager.initialize();
    });

    it('12.8 remaps keys on image rename and removes entries on delete', async () => {
      const notePath = 'Notes/n1.md';
      const imgAPath = 'imgs/a.png';

      await manager.saveImageAlignmentToCache(notePath, imgAPath, 'left', '50px', '25px', false);
      const oldHash = manager.getImageHash(notePath, imgAPath);
      expect(manager.getCache()[notePath][oldHash]).toBeTruthy();

      const fileObj = fakeTFile({ path: imgAPath, name: 'a.png', extension: 'png' });
      ((app.vault as any).getFiles as any).mockReturnValue([fileObj]);
      const oldPath = fileObj.path;
      fileObj.path = 'imgs/a-renamed.png';
      fileObj.name = 'a-renamed.png';

      const onMock = (app.vault as any).on as any;
      const renameCall = onMock.mock.calls.find((callArgs: any[]) => callArgs[0] === 'rename');
      expect(renameCall).toBeTruthy();
      const renameHandler = renameCall[1] as (file: any, oldPath: string) => Promise<void> | void;
      await renameHandler(fileObj, oldPath);

      const newHash = manager.getImageHash(notePath, 'imgs/a-renamed.png');
      expect(manager.getCache()[notePath][newHash]).toBeTruthy();
      expect(manager.getCache()[notePath][oldHash]).toBeUndefined();

      const deleteCall = (app.vault as any).on.mock.calls.find((callArgs: any[]) => callArgs[0] === 'delete');
      expect(deleteCall).toBeTruthy();
      const deleteHandler = deleteCall[1] as (file: any) => Promise<void> | void;
      await (app.vault as any).delete(fileObj);
      ((app.vault as any).getFiles as any).mockReturnValue([]);
      await deleteHandler(fileObj);
      await manager.cleanCache();
      expect(manager.getCache()[notePath]?.[newHash]).toBeUndefined();
    });
  });

  // ========== Renaming with the note open ==========
  // Obsidian rewrites the links to a renamed file after the vault's rename event, so until then the open note's
  // text names the old path. The plugin checked the open note's links against its saved alignments then, and
  // deleted the alignment it had just moved to the new name, or to the moved note's path.
  describe('renaming with the note open, before Obsidian rewrites its links', () => {
    async function managerFor(files: ReturnType<typeof fakeTFile>[], activeNote: ReturnType<typeof fakeTFile>, noteText: string) {
      const vault: any = fakeVault({ files });
      vault.cachedRead = vi.fn(async () => noteText);
      const testApp: any = fakeApp({ vault });
      testApp.workspace.getActiveFile = vi.fn(() => activeNote);
      const testPlugin: any = new ImageConverterPlugin(testApp, { id: 'image-converter', dir: '/plugins/image-converter' } as any);
      testPlugin.manifest = { id: 'image-converter', dir: '/plugins/image-converter' };
      testPlugin.settings = { ...plugin.settings };
      const renamer = new ImageAlignmentManager(testApp, testPlugin, new SupportedImageFormats(testApp));
      await renamer.initialize();
      const handler = vault.on.mock.calls.find((callArgs: any[]) => callArgs[0] === 'rename')[1];
      // The rename event, and any check of the open note it starts
      const rename = async (file: any, newPath: string) => {
        const checks = vi.spyOn(renamer, 'validateNoteCache');
        const oldPath = file.path;
        file.path = newPath;
        file.name = newPath.split('/').pop();
        await handler(file, oldPath);
        await Promise.all(checks.mock.results.map((result): unknown => result.value));
        checks.mockRestore();
      };
      return { renamer, rename };
    }

    it.each([
      ['a wikilink by name', '![[a.png]]'],
      ['a wikilink by path', '![[imgs/a.png|200]]'],
      ['a Markdown link', '![](imgs/a.png)'],
    ])('keeps a renamed image\'s alignment, linked by %s', async (_label, noteText) => {
      const note = fakeTFile({ path: 'Notes/n1.md' });
      const image = fakeTFile({ path: 'imgs/a.png' });
      const { renamer, rename } = await managerFor([note, image], note, noteText);
      await renamer.saveImageAlignmentToCache(note.path, 'imgs/a.png', 'right', '', '', true);

      await rename(image, 'imgs/a-renamed.png');

      expect(renamer.getImageAlignment(note.path, 'imgs/a-renamed.png')).toMatchObject({ position: 'right', wrap: true });
    });

    it('keeps the alignments of a note moved to another folder, linking its image by a relative path', async () => {
      const note = fakeTFile({ path: 'Notes/sub/n1.md' });
      const image = fakeTFile({ path: 'imgs/a.png' });
      const { renamer, rename } = await managerFor([note, image], note, '![](../../imgs/a.png)');
      await renamer.saveImageAlignmentToCache(note.path, 'imgs/a.png', 'center', '', '', false);

      await rename(note, 'Notes/n1.md');

      expect(renamer.getImageAlignment('Notes/n1.md', 'imgs/a.png')).toMatchObject({ position: 'center', wrap: false });
    });
  });

  // ========== 12.9 Cache cleanup ==========
  describe('12.9 Cache cleanup', () => {
    it('12.9.a removes entries whose images no longer exist in vault', async () => {
      const notePath = 'Notes/n1.md';
      const present = 'imgs/exists.png';
      const missing = 'imgs/missing.png';

      const realFile = fakeTFile({ path: present, name: 'exists.png', extension: 'png' });
      ((app.vault as any).getFiles as any).mockReturnValueOnce([realFile]).mockReturnValue([realFile]);

      await manager.saveImageAlignmentToCache(notePath, present, 'left', '10px', '10px', false);
      await manager.saveImageAlignmentToCache(notePath, missing, 'left', '10px', '10px', false);

      await manager.cleanCache();

      const noteCache = manager.getCache()[notePath];
      const remaining = Object.values(noteCache);
      expect(remaining.length).toBe(1);
      expect((remaining[0] as any).position).toBe('left');
    });

    it('12.9.b persists updated cache file after pruning', async () => {
      const writeSpy = vi.spyOn((app.vault as any).adapter, 'write');

      const notePath = 'Notes/n1.md';
      const missing = 'imgs/missing.png';

      await manager.saveImageAlignmentToCache(notePath, missing, 'left', '10px', '10px', false);
      ((app.vault as any).getFiles as any).mockReturnValue([]);

      await manager.cleanCache();

      expect(writeSpy).toHaveBeenCalled();
      expect(manager.getCache()[notePath]).toBeUndefined();
    });
  });

  // ========== 12.10-12.12 are unit tests in ImageAlignmentManager.utilities.test.ts ==========

  // ========== 12.13 ensureDefaultAlignment ==========
  describe('12.13 ensureDefaultAlignment', () => {
    it('12.13.a creates cache entry and returns true when no alignment exists for image', async () => {
      const notePath = 'Notes/n1.md';
      const src = 'imgs/new-image.png';

      const hash = manager.getImageHash(notePath, src);
      expect(manager.getCache()[notePath]?.[hash]).toBeUndefined();

      const result = await manager.ensureDefaultAlignment(notePath, src, 'center', false);

      expect(result).toBe(true);
      expect(manager.getCache()[notePath][hash]).toEqual({
        position: 'center',
        width: '',
        height: '',
        wrap: false,
      });
    });

    it('12.13.b returns false and does not overwrite when alignment already exists', async () => {
      const notePath = 'Notes/n1.md';
      const src = 'imgs/existing.png';

      await manager.saveImageAlignmentToCache(notePath, src, 'left', '100px', '50px', true);
      const hash = manager.getImageHash(notePath, src);
      const originalEntry = { ...manager.getCache()[notePath][hash] };

      const result = await manager.ensureDefaultAlignment(notePath, src, 'right', false);

      expect(result).toBe(false);
      expect(manager.getCache()[notePath][hash]).toEqual(originalEntry);
    });

    it('12.13.c returns false for empty notePath or imageSrc', async () => {
      expect(await manager.ensureDefaultAlignment('', 'imgs/pic.png', 'center')).toBe(false);
      expect(await manager.ensureDefaultAlignment('Notes/n1.md', '', 'center')).toBe(false);
    });

    it('12.13.d normalizes imageSrc via getRelativePath before checking/saving', async () => {
      const notePath = 'Notes/n1.md';
      const rawSrc = 'imgs/pic.png?v=123';
      const normalizedSrc = 'imgs/pic.png';

      const result = await manager.ensureDefaultAlignment(notePath, rawSrc, 'left', true);
      expect(result).toBe(true);

      const hash = manager.getImageHash(notePath, normalizedSrc);
      expect(manager.getCache()[notePath][hash]).toBeTruthy();
      expect(manager.getCache()[notePath][hash].position).toBe('left');
      expect(manager.getCache()[notePath][hash].wrap).toBe(true);
    });
  });

  // ========== 12.14-12.18 applyAlignmentsToNote default alignment behavior ==========
  describe('12.14-12.18 applyAlignmentsToNote default alignment behavior', () => {
    it('12.14 applies default alignment to images with no cache entry when defaults are enabled', async () => {
      const notePath = 'Notes/n1.md';
      const src = 'imgs/new-image.png';

      plugin.settings.isImageAlignmentEnabled = true;
      plugin.settings.imageAlignmentDefaultAlignment = 'center';

      const { img } = setupDomWithImage(src);
      (app.workspace.getActiveFile as any) = vi.fn(() => fakeTFile({ path: notePath }));

      const hash = manager.getImageHash(notePath, src);
      expect(manager.getCache()[notePath]?.[hash]).toBeUndefined();

      await manager.applyAlignmentsToNote(notePath);

      expect(img.classList.contains('image-converter-aligned')).toBe(true);
      expect(img.classList.contains('image-position-center')).toBe(true);
      expect(img.classList.contains('image-no-wrap')).toBe(true);
      expect(manager.getCache()[notePath][hash]).toBeTruthy();
      expect(manager.getCache()[notePath][hash].position).toBe('center');
    });

    it("12.15 does NOT apply default alignment when imageAlignmentDefaultAlignment is none", async () => {
		const notePath = "Notes/n1.md";
		const src = "imgs/another.png";

		plugin.settings.isImageAlignmentEnabled = true;
		plugin.settings.imageAlignmentDefaultAlignment = "none";

		const { img } = setupDomWithImage(src);
		(app.workspace.getActiveFile as any) = vi.fn(() =>
			fakeTFile({ path: notePath })
		);

		await manager.applyAlignmentsToNote(notePath);

		expect(img.classList.contains("image-converter-aligned")).toBe(false);
		expect(img.classList.contains("image-position-center")).toBe(false);
		expect(img.classList.contains("image-position-left")).toBe(false);
		expect(img.classList.contains("image-position-right")).toBe(false);
		const hash = manager.getImageHash(notePath, src);
		expect(manager.getCache()[notePath]?.[hash]).toBeUndefined();
	});

    it('12.16 does NOT apply default alignment when isImageAlignmentEnabled is false', async () => {
      const notePath = 'Notes/n1.md';
      const src = 'imgs/disabled.png';

      plugin.settings.isImageAlignmentEnabled = false;
      plugin.settings.imageAlignmentDefaultAlignment = 'center';

      const { img } = setupDomWithImage(src);
      (app.workspace.getActiveFile as any) = vi.fn(() => fakeTFile({ path: notePath }));

      await manager.applyAlignmentsToNote(notePath);

      expect(img.classList.contains('image-converter-aligned')).toBe(false);
      const hash = manager.getImageHash(notePath, src);
      expect(manager.getCache()[notePath]?.[hash]).toBeUndefined();
    });

    it('12.17 applies cached alignment when it exists, ignoring default setting', async () => {
      const notePath = 'Notes/n1.md';
      const src = 'imgs/cached.png';

      plugin.settings.isImageAlignmentEnabled = true;
      plugin.settings.imageAlignmentDefaultAlignment = 'center';

      await manager.saveImageAlignmentToCache(notePath, src, 'left', '100px', '50px', true);

      const { img } = setupDomWithImage(src);
      (app.workspace.getActiveFile as any) = vi.fn(() => fakeTFile({ path: notePath }));

      await manager.applyAlignmentsToNote(notePath);

      expect(img.classList.contains('image-position-left')).toBe(true);
      expect(img.classList.contains('image-position-center')).toBe(false);
      expect(img.classList.contains('image-wrap')).toBe(true);
      expect((img as any).style.width).toBe('');
    });

    it('12.18 applies different alignments to multiple images: cached and default', async () => {
      const notePath = 'Notes/n1.md';
      const srcCached = 'imgs/cached.png';
      const srcNew = 'imgs/new.png';

      plugin.settings.isImageAlignmentEnabled = true;
      plugin.settings.imageAlignmentDefaultAlignment = 'right';

      await manager.saveImageAlignmentToCache(notePath, srcCached, 'left', '80px', '40px', false);

      setupDomWithImages([srcCached, srcNew]);
      (app.workspace.getActiveFile as any) = vi.fn(() => fakeTFile({ path: notePath }));

      await manager.applyAlignmentsToNote(notePath);

      const [imgCached, imgNew] = Array.from(document.querySelectorAll('img')) as HTMLImageElement[];

      expect(imgCached.classList.contains('image-position-left')).toBe(true);
      expect((imgCached as any).style.width).toBe('');

      expect(imgNew.classList.contains('image-position-right')).toBe(true);
      const hashNew = manager.getImageHash(notePath, srcNew);
      expect(manager.getCache()[notePath][hashNew].position).toBe('right');
    });
  });

  // ========== 12.21 saveCache pluginDir guard ==========
  describe('12.21 saveCache pluginDir guard', () => {
    it('12.21 saveCache: when pluginDir is empty, returns early without writing', async () => {
      // Spy on console.error BEFORE creating the manager to capture all errors
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      
      // Create a manager with an empty pluginDir by mocking manifest.dir as undefined
      const note = fakeTFile({ path: 'Notes/n1.md', name: 'n1.md', extension: 'md' });
      const vault = fakeVault({ files: [note] });
      const testApp = fakeApp({ vault });
      const testPlugin = new ImageConverterPlugin(testApp as any, { id: 'image-converter', dir: undefined } as any);
      testPlugin.manifest = { id: 'image-converter', dir: undefined } as any;
      testPlugin.settings = {
        isImageAlignmentEnabled: true,
        imageAlignmentDefaultAlignment: 'none',
        imageAlignmentCacheLocation: 'plugin',
        imageAlignmentCacheCleanupInterval: 0,
      } as any;
      
      const testSupported = new SupportedImageFormats(testApp as any);
      const testManager = new ImageAlignmentManager(testApp as any, testPlugin, testSupported);
      
      // Verify console.error was called during construction (when getPluginDir fails)
      expect(consoleErrorSpy).toHaveBeenCalledWith('Could not determine plugin directory');
      
      const writeSpy = vi.spyOn((testApp.vault as any).adapter, 'write');
      
      // Manually set some cache data
      (testManager as any).cache = { 'Notes/n1.md': { 'hash123': { position: 'left', wrap: false } } };
      
      // Try to save - should return early because pluginDir is empty
      await testManager.saveCache();
      
      // Verify that write was NOT called due to empty pluginDir guard
      expect(writeSpy).not.toHaveBeenCalled();
      
      // Verify console.error was also called during saveCache (Plugin directory not found)
      expect(consoleErrorSpy).toHaveBeenCalledWith('Plugin directory not found');
      
      consoleErrorSpy.mockRestore();
    });
  });

  // ========== 12.22 initialize error handling ==========
  describe('12.22 initialize error handling', () => {
    it('12.22 when aligning a drawn image throws, the error is logged and initialization completes', async () => {
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const note = fakeTFile({ path: 'Notes/n1.md', name: 'n1.md', extension: 'md' });
      const testApp = fakeApp({ vault: fakeVault({ files: [note] }) });
      const { root, leaves } = setupWorkspaceDom([{ notePath: 'Notes/n1.md', srcs: ['imgs/a.png', 'imgs/b.png'] }]);
      Object.assign(testApp.workspace as any, { containerEl: root, iterateAllLeaves: (cb: any) => leaves.forEach(cb) });
      const testPlugin = new ImageConverterPlugin(testApp as any, { id: 'image-converter', dir: '/plugins/image-converter' } as any);
      testPlugin.manifest = { id: 'image-converter', dir: '/plugins/image-converter' } as any;
      testPlugin.settings = {
        isImageAlignmentEnabled: true,
        imageAlignmentDefaultAlignment: 'none',
        imageAlignmentCacheLocation: 'plugin',
        imageAlignmentCacheCleanupInterval: 0,
      } as any;
      const testManager = new ImageAlignmentManager(testApp as any, testPlugin, new SupportedImageFormats(testApp as any));
      const testError = new Error('Test alignment error');
      const align = vi.spyOn(testManager, 'alignImage').mockImplementationOnce(() => {
        throw testError;
      });

      await expect(testManager.initialize()).resolves.toBeUndefined();

      expect(consoleErrorSpy).toHaveBeenCalledWith('Failed to align image:', testError);
      // the second image is still aligned
      expect(align).toHaveBeenCalledTimes(2);
      testManager.onunload();
      consoleErrorSpy.mockRestore();
    });
  });

  // ========== 12.23 event handler error handling ==========
  describe('12.23 event handler error handling', () => {
    it('12.23 when validateNoteCache throws during delete event, error does not propagate (void pattern)', async () => {
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      
      const note = fakeTFile({ path: 'Notes/n1.md', name: 'n1.md', extension: 'md' });
      const imgFile = fakeTFile({ path: 'imgs/pic.png', name: 'pic.png', extension: 'png' });
      const vault = fakeVault({ files: [note, imgFile] });
      const testApp = fakeApp({ vault });
      
      // Setup getActiveFile to return note for validation
      (testApp.workspace!.getActiveFile as any) = vi.fn(() => note);
      // Setup cachedRead to return content
      (testApp.vault as any).cachedRead = vi.fn().mockResolvedValue('![](imgs/pic.png)');
      
      const testPlugin = new ImageConverterPlugin(testApp as any, { id: 'image-converter', dir: '/plugins/image-converter' } as any);
      testPlugin.manifest = { id: 'image-converter', dir: '/plugins/image-converter' } as any;
      testPlugin.settings = {
        isImageAlignmentEnabled: true,
        imageAlignmentDefaultAlignment: 'none',
        imageAlignmentCacheLocation: 'plugin',
        imageAlignmentCacheCleanupInterval: 0,
      } as any;
      
      const testSupported = new SupportedImageFormats(testApp as any);
      const testManager = new ImageAlignmentManager(testApp as any, testPlugin, testSupported);
      await testManager.loadCache();
      
      // Initialize to register events
      await testManager.initialize();
      
      // Mock validateNoteCache to throw an error
      const testError = new Error('Validation error');
      vi.spyOn(testManager, 'validateNoteCache').mockRejectedValue(testError);
      
      // Get the delete handler that was registered
      const onMock = (testApp.vault as any).on as any;
      const deleteCall = onMock.mock.calls.find((callArgs: any[]) => callArgs[0] === 'delete');
      expect(deleteCall).toBeTruthy();
      const deleteHandler = deleteCall[1] as (file: any) => Promise<void> | void;
      
      // Calling delete handler should NOT throw even though validateNoteCache throws
      // The void pattern means the promise rejection is intentionally ignored
      await expect(deleteHandler(imgFile)).resolves.toBeUndefined();
      
      consoleErrorSpy.mockRestore();
    });

    it('12.23 a rename does not check the open note\'s links, which Obsidian rewrites after the rename event', async () => {
      const note = fakeTFile({ path: 'Notes/n1.md', name: 'n1.md', extension: 'md' });
      const imgFile = fakeTFile({ path: 'imgs/pic.png', name: 'pic.png', extension: 'png' });
      const vault = fakeVault({ files: [note, imgFile] });
      const testApp = fakeApp({ vault });
      (testApp.workspace!.getActiveFile as any) = vi.fn(() => note);
      (testApp.vault as any).cachedRead = vi.fn().mockResolvedValue('![](imgs/pic.png)');

      const testPlugin = new ImageConverterPlugin(testApp as any, { id: 'image-converter', dir: '/plugins/image-converter' } as any);
      testPlugin.manifest = { id: 'image-converter', dir: '/plugins/image-converter' } as any;
      testPlugin.settings = {
        isImageAlignmentEnabled: true,
        imageAlignmentDefaultAlignment: 'none',
        imageAlignmentCacheLocation: 'plugin',
        imageAlignmentCacheCleanupInterval: 0,
      } as any;
      const testManager = new ImageAlignmentManager(testApp as any, testPlugin, new SupportedImageFormats(testApp as any));
      await testManager.initialize();
      const validating = vi.spyOn(testManager, 'validateNoteCache');

      const onMock = (testApp.vault as any).on as any;
      const renameHandler = onMock.mock.calls.find((callArgs: any[]) => callArgs[0] === 'rename')[1] as (file: any, oldPath: string) => Promise<void>;

      // An image, then the open note itself
      imgFile.path = 'imgs/pic-renamed.png';
      imgFile.name = 'pic-renamed.png';
      await expect(renameHandler(imgFile, 'imgs/pic.png')).resolves.toBeUndefined();
      note.path = 'Notes/n1 renamed.md';
      note.name = 'n1 renamed.md';
      await expect(renameHandler(note, 'Notes/n1.md')).resolves.toBeUndefined();

      expect(validating).not.toHaveBeenCalled();
    });
  });

  describe('ImageAlignmentManager lifecycle and popout regressions', () => {
    it('applies alignments in activeDocument without mutating the inactive main document', async () => {
      const notePath = 'Notes/n1.md';
      const src = 'imgs/popout.png';
      document.body.innerHTML = '';
      const mainImage = document.createElement('img');
      mainImage.setAttribute('src', src);
      document.body.appendChild(mainImage);

      const popoutDocument = document.implementation.createHTMLDocument('popout');
      const popoutImage = popoutDocument.createElement('img');
      popoutImage.setAttribute('src', src);
      popoutDocument.body.appendChild(popoutImage);

      const previousActiveDocument = (globalThis as any).activeDocument;
      const previousActiveWindow = (globalThis as any).activeWindow;
      (globalThis as any).activeDocument = popoutDocument;
      (globalThis as any).activeWindow = popoutDocument.defaultView ?? window;
      (window as any).activeDocument = popoutDocument;
      (window as any).activeWindow = popoutDocument.defaultView ?? window;

      try {
        await manager.saveImageAlignmentToCache(notePath, src, 'center', '120px', '', false);
        await manager.applyAlignmentsToNote(notePath);

        expect(popoutImage.classList.contains('image-position-center')).toBe(true);
        expect(popoutImage.classList.contains('image-converter-aligned')).toBe(true);
        expect(mainImage.classList.contains('image-position-center')).toBe(false);
        expect(mainImage.classList.contains('image-converter-aligned')).toBe(false);
      } finally {
        (globalThis as any).activeDocument = previousActiveDocument;
        (globalThis as any).activeWindow = previousActiveWindow;
        (window as any).activeDocument = previousActiveDocument;
        (window as any).activeWindow = previousActiveWindow;
      }
    });

    it('does not mutate another open note in the same active document when images share a src', async () => {
      const targetNotePath = 'Notes/target.md';
      const otherNotePath = 'Notes/other.md';
      const sharedSrc = 'imgs/shared.png';
      document.body.innerHTML = '';

      const createLeaf = (notePath: string) => {
        const containerEl = document.createElement('div');
        containerEl.className = 'workspace-leaf-content';
        const previewEl = document.createElement('div');
        previewEl.className = 'markdown-reading-view markdown-preview-view';
        const embed = document.createElement('span');
        embed.className = 'internal-embed image-embed';
        const img = document.createElement('img');
        img.setAttribute('src', sharedSrc);
        embed.appendChild(img);
        previewEl.appendChild(embed);
        containerEl.appendChild(previewEl);
        document.body.appendChild(containerEl);

        return {
          img,
          embed,
          leaf: {
            view: {
              file: fakeTFile({ path: notePath, name: notePath.split('/').pop(), extension: 'md' }),
              containerEl,
              getState: () => ({ file: notePath }),
            },
            getViewState: () => ({ type: 'markdown', state: { file: notePath } }),
          },
        };
      };

      const target = createLeaf(targetNotePath);
      const other = createLeaf(otherNotePath);
      (app.workspace.iterateAllLeaves as any) = vi.fn((callback: (leaf: any) => void) => {
        callback(target.leaf);
        callback(other.leaf);
      });

      await manager.saveImageAlignmentToCache(targetNotePath, sharedSrc, 'right', '120px', '', true);
      await manager.applyAlignmentsToNote(targetNotePath);

      expect(target.img.classList.contains('image-position-right')).toBe(true);
      expect(target.img.classList.contains('image-wrap')).toBe(true);
      expect(target.img.classList.contains('image-converter-aligned')).toBe(true);

      expect(other.img.classList.contains('image-position-right')).toBe(false);
      expect(other.img.classList.contains('image-wrap')).toBe(false);
      expect(other.img.classList.contains('image-converter-aligned')).toBe(false);
      expect(other.embed.classList.contains('image-position-right')).toBe(false);
      expect(other.embed.classList.contains('image-wrap')).toBe(false);
    });

    it('unregisters ImageAlignmentManager vault EventRefs from the vault on unload', async () => {
      const note = fakeTFile({ path: 'Notes/n1.md', name: 'n1.md', extension: 'md' });
      const vault = fakeVault({ files: [note] }) as any;
      const vaultEventRefs: any[] = [];
      vault.on = vi.fn((eventName: string, callback: (...args: any[]) => void) => {
        const eventRef = { eventName, callback };
        vaultEventRefs.push(eventRef);
        return eventRef;
      });
      vault.offref = vi.fn();

      const testApp = fakeApp({ vault });
      const workspaceEventRefs: any[] = [];
      (testApp.workspace as any).on = vi.fn((eventName: string, callback: (...args: any[]) => void) => {
        const eventRef = { eventName, callback };
        workspaceEventRefs.push(eventRef);
        return eventRef;
      });
      (testApp.workspace as any).offref = vi.fn();

      const testPlugin = new ImageConverterPlugin(testApp as any, { id: 'image-converter', dir: '/plugins/image-converter' } as any);
      testPlugin.manifest = { id: 'image-converter', dir: '/plugins/image-converter' } as any;
      testPlugin.settings = {
        isImageAlignmentEnabled: true,
        imageAlignmentDefaultAlignment: 'none',
        imageAlignmentCacheLocation: 'plugin',
        imageAlignmentCacheCleanupInterval: 0,
      } as any;

      const testSupported = new SupportedImageFormats(testApp as any);
      const testManager = new ImageAlignmentManager(testApp as any, testPlugin, testSupported);

      await testManager.initialize();
      expect(vaultEventRefs.map((eventRef) => eventRef.eventName)).toEqual(['delete', 'rename']);

      testManager.onunload();

      expect(vault.offref).toHaveBeenCalledTimes(2);
      expect(vault.offref).toHaveBeenNthCalledWith(1, vaultEventRefs[0]);
      expect(vault.offref).toHaveBeenNthCalledWith(2, vaultEventRefs[1]);
      // The pop-out window events are the workspace's, and go back to it
      expect(workspaceEventRefs.map((eventRef) => eventRef.eventName)).toEqual(['window-open', 'window-close']);
      expect((testApp.workspace as any).offref.mock.calls).toEqual(workspaceEventRefs.map((eventRef) => [eventRef]));
      expect((testManager as any).eventRefs).toEqual([]);
    });
  });

  // ========== 12.25-12.28 Rapid alignment changes and race condition tests ==========
  describe('12.25-12.28 Rapid alignment changes', () => {
    it('12.25 rapid toggle-off: getCurrentImageAlignment returns none immediately after toggle-off', async () => {
      const note = 'Notes/n1.md';
      const src = 'imgs/pic.png';
      const { img } = setupDomWithImage(src);
      (app.workspace.getActiveFile as any) = vi.fn(() => fakeTFile({ path: note }));

      const alignment = new ImageAlignment(app as any, plugin, manager);
      plugin.ImageAlignmentManager = manager;

      // Set alignment to center
      await alignment.updateImageAlignment(img as HTMLImageElement, { align: 'center', wrap: false });
      
      // Verify it's set
      let current = alignment.getCurrentImageAlignment(img as HTMLImageElement);
      expect(current.align).toBe('center');

      // Toggle off immediately (don't await - simulates fire-and-forget behavior)
      alignment.updateImageAlignment(img as HTMLImageElement, { align: 'none', wrap: false });
      
      // getCurrentImageAlignment should return 'none' immediately without waiting for disk save
      current = alignment.getCurrentImageAlignment(img as HTMLImageElement);
      expect(current.align).toBe('none');
    });

    it('12.26 rapid sequential changes: final state reflected in getCurrentImageAlignment', async () => {
      const note = 'Notes/n1.md';
      const src = 'imgs/pic.png';
      const { img } = setupDomWithImage(src);
      (app.workspace.getActiveFile as any) = vi.fn(() => fakeTFile({ path: note }));

      const alignment = new ImageAlignment(app as any, plugin, manager);
      plugin.ImageAlignmentManager = manager;

      // Rapid sequential changes without awaiting (simulates user clicking quickly)
      alignment.updateImageAlignment(img as HTMLImageElement, { align: 'left', wrap: false });
      alignment.updateImageAlignment(img as HTMLImageElement, { align: 'center', wrap: false });
      alignment.updateImageAlignment(img as HTMLImageElement, { align: 'right', wrap: true });
      
      // Final state should be reflected immediately
      const current = alignment.getCurrentImageAlignment(img as HTMLImageElement);
      expect(current.align).toBe('right');
      expect(current.wrap).toBe(true);
      
      // Also verify CSS classes match
      expect(img.classList.contains('image-position-right')).toBe(true);
      expect(img.classList.contains('image-wrap')).toBe(true);
    });

    it('12.27 toggle-off consistency: CSS and cache both reflect none in same tick', async () => {
      const note = 'Notes/n1.md';
      const src = 'imgs/pic.png';
      const { img } = setupDomWithImage(src);
      (app.workspace.getActiveFile as any) = vi.fn(() => fakeTFile({ path: note }));

      const alignment = new ImageAlignment(app as any, plugin, manager);
      plugin.ImageAlignmentManager = manager;

      // Set alignment first
      await alignment.updateImageAlignment(img as HTMLImageElement, { align: 'center', wrap: false });
      expect(img.classList.contains('image-position-center')).toBe(true);
      
      // Toggle off - CSS should be removed and getCurrentImageAlignment should return none
      alignment.updateImageAlignment(img as HTMLImageElement, { align: 'none', wrap: false });
      
      // Both should be consistent in the same tick
      expect(img.classList.contains('image-position-center')).toBe(false);
      expect(img.classList.contains('image-converter-aligned')).toBe(false);
      
      const current = alignment.getCurrentImageAlignment(img as HTMLImageElement);
      expect(current.align).toBe('none');
    });

    it('12.28 in-memory cache update is synchronous: getCache reflects new value before lock acquired', async () => {
      const note = 'Notes/n1.md';
      const src = 'imgs/pic.png';
      
      // Don't await - call and immediately check cache
      manager.saveImageAlignmentToCache(note, src, 'left', '100px', '50px', false);
      
      // Cache should be updated synchronously (before disk save completes)
      const hash = manager.getImageHash(note, src);
      expect(manager.getCache()[note]).toBeDefined();
      expect(manager.getCache()[note][hash]).toBeDefined();
      expect(manager.getCache()[note][hash].position).toBe('left');
      
      // Now test removal
      manager.removeImageFromCache(note, src);
      
      // Cache entry should be removed synchronously
      expect(manager.getCache()[note]?.[hash]).toBeUndefined();
    });

    it('12.28.b rapid-fire saves demonstrate last-write-wins behavior', async () => {
      const note = 'Notes/n1.md';
      const src = 'imgs/pic.png';
      
      // Rapid-fire saves without awaiting - simulates rapid user clicks
      manager.saveImageAlignmentToCache(note, src, 'left', '100px', '50px', false);
      manager.saveImageAlignmentToCache(note, src, 'center', '120px', '60px', true);
      manager.saveImageAlignmentToCache(note, src, 'right', '140px', '70px', false);
      
      // Cache should reflect the LAST call's values (last-write-wins)
      const hash = manager.getImageHash(note, src);
      expect(manager.getCache()[note][hash].position).toBe('right');
      expect(manager.getCache()[note][hash].width).toBe('140px');
      expect(manager.getCache()[note][hash].height).toBe('70px');
      expect(manager.getCache()[note][hash].wrap).toBe(false);
    });
  });

  // ========== 12.29-12.30 Bug regression tests with default alignment enabled ==========
  describe('12.29-12.30 Bug regression tests (default alignment enabled)', () => {
    it('12.29 Bug 1 regression: toggle-off persists after applyAlignmentsToNote when default enabled', async () => {
      const note = 'Notes/n1.md';
      const src = 'imgs/pic.png';
      const { img } = setupDomWithImage(src);
      (app.workspace.getActiveFile as any) = vi.fn(() => fakeTFile({ path: note }));

      // Enable default alignment (this is the key difference from other tests)
      plugin.settings.imageAlignmentDefaultAlignment = 'center';

      const alignment = new ImageAlignment(app as any, plugin, manager);
      plugin.ImageAlignmentManager = manager;

      // Set alignment to center
      await alignment.updateImageAlignment(img as HTMLImageElement, { align: 'center', wrap: false });
      expect(alignment.getCurrentImageAlignment(img as HTMLImageElement).align).toBe('center');

      // Toggle off to none
      await alignment.updateImageAlignment(img as HTMLImageElement, { align: 'none', wrap: false });
      expect(alignment.getCurrentImageAlignment(img as HTMLImageElement).align).toBe('none');

      // Simulate layout-change by calling applyAlignmentsToNote
      await manager.applyAlignmentsToNote(note);

      // BUG 1 CHECK: alignment should still be 'none', NOT 'center' (the default)
      // Before fix: would return 'center' because cache entry was deleted and default reapplied
      // After fix: returns 'none' because cache entry with position='none' blocks default
      const finalAlignment = alignment.getCurrentImageAlignment(img as HTMLImageElement);
      expect(finalAlignment.align).toBe('none');
    });

    it('12.30 Bug 2 regression: CSS state preserved after applyAlignmentsToNote when default enabled', async () => {
      const note = 'Notes/n1.md';
      const src = 'imgs/pic.png';
      const { img } = setupDomWithImage(src);
      (app.workspace.getActiveFile as any) = vi.fn(() => fakeTFile({ path: note }));

      // Enable default alignment
      plugin.settings.imageAlignmentDefaultAlignment = 'center';

      const alignment = new ImageAlignment(app as any, plugin, manager);
      plugin.ImageAlignmentManager = manager;

      // Set alignment to left first
      await alignment.updateImageAlignment(img as HTMLImageElement, { align: 'left', wrap: false });
      expect(img.classList.contains('image-position-left')).toBe(true);

      // Toggle off to none
      await alignment.updateImageAlignment(img as HTMLImageElement, { align: 'none', wrap: false });
      expect(img.classList.contains('image-position-left')).toBe(false);
      expect(img.classList.contains('image-position-center')).toBe(false);

      // Simulate layout-change (e.g., view mode switch)
      await manager.applyAlignmentsToNote(note);

      // BUG 2 CHECK: image should have NO alignment classes
      // Before fix: would have 'image-position-center' from default reapplication
      // After fix: no alignment classes because position='none' is preserved
      expect(img.classList.contains('image-position-left')).toBe(false);
      expect(img.classList.contains('image-position-center')).toBe(false);
      expect(img.classList.contains('image-position-right')).toBe(false);
      expect(img.classList.contains('image-converter-aligned')).toBe(false);
    });
  });

  // ========== 12.31 Stale DOM reference after view mode switch ==========
  describe('12.31 Stale DOM reference after view mode switch', () => {
    it('12.31.a alignment change with stale img reference after DOM re-render', async () => {
      const note = 'Notes/n1.md';
      const src = 'imgs/pic.png';
      
      // Step 1: Set up initial DOM and set alignment to center
      const { img: oldImg } = setupDomWithImage(src);
      (app.workspace.getActiveFile as any) = vi.fn(() => fakeTFile({ path: note }));

      const alignment = new ImageAlignment(app as any, plugin, manager);
      plugin.ImageAlignmentManager = manager;

      await alignment.updateImageAlignment(oldImg as HTMLImageElement, { align: 'center', wrap: false });
      expect(oldImg.classList.contains('image-position-center')).toBe(true);

      // Step 2: Simulate view mode switch - DOM is re-created (new img element)
      const { img: newImg } = setupDomWithImage(src);
      await manager.applyAlignmentsToNote(note);
      expect(newImg.classList.contains('image-position-center')).toBe(true);

      // Step 3: User changes alignment using OLD img reference (stale context menu)
      await alignment.updateImageAlignment(oldImg as HTMLImageElement, { align: 'left', wrap: false });
      
      // Cache should be updated correctly
      const hash = manager.getImageHash(note, src);
      expect(manager.getCache()[note][hash].position).toBe('left');

      // Wait for debounced re-application (50ms debounce + buffer for async lock)
      await new Promise(resolve => setTimeout(resolve, 100));

      // BUG CHECK: NEW img element should have 'left' alignment
      // This will FAIL if CSS was only applied to the stale oldImg
      expect(newImg.classList.contains('image-position-left')).toBe(true);
      expect(newImg.classList.contains('image-position-center')).toBe(false);
    });

    it('12.31.b quick succession with fresh DOM reference works correctly', async () => {
      const note = 'Notes/n1.md';
      const src = 'imgs/pic.png';
      
      // Set up and set alignment
      let { img } = setupDomWithImage(src);
      (app.workspace.getActiveFile as any) = vi.fn(() => fakeTFile({ path: note }));

      const alignment = new ImageAlignment(app as any, plugin, manager);
      plugin.ImageAlignmentManager = manager;

      await alignment.updateImageAlignment(img as HTMLImageElement, { align: 'center', wrap: false });

      // Simulate view mode switch - recreate DOM and get FRESH reference
      const result = setupDomWithImage(src);
      img = result.img;
      await manager.applyAlignmentsToNote(note);

      // Quick succession with FRESH reference should work
      await alignment.updateImageAlignment(img as HTMLImageElement, { align: 'right', wrap: false });
      expect(img.classList.contains('image-position-right')).toBe(true);

      await alignment.updateImageAlignment(img as HTMLImageElement, { align: 'left', wrap: false });
      expect(img.classList.contains('image-position-left')).toBe(true);
      expect(img.classList.contains('image-position-right')).toBe(false);
    });
  });
});

describe('ImageAlignmentManager — cleanCache correctness and scan count (issue #396)', () => {
  let app: any;
  let plugin: any;
  let manager: ImageAlignmentManager;

  beforeEach(async () => {
    const note = fakeTFile({ path: 'Notes/n1.md', name: 'n1.md', extension: 'md' });
    const imgA = fakeTFile({ path: 'images/a.png' });
    const imgB = fakeTFile({ path: 'images/b.png' });
    const vault = fakeVault({ files: [note, imgA, imgB] });
    app = fakeApp({ vault });
    plugin = new ImageConverterPlugin(app as any, { id: 'image-converter', dir: '/plugins/image-converter' } as any);
    plugin.manifest = { id: 'image-converter', dir: '/plugins/image-converter' } as any;
    plugin.settings = {
      isImageAlignmentEnabled: true,
      imageAlignmentDefaultAlignment: 'none',
      imageAlignmentCacheLocation: 'plugin',
      imageAlignmentCacheCleanupInterval: 0,
    } as any;
    const supported = new SupportedImageFormats(app as any);
    manager = new ImageAlignmentManager(app as any, plugin, supported);
    await manager.loadCache();
  });

  it('keeps valid entries, drops stale entries and missing notes, and lists vault files once', async () => {
    const validHash = manager.getImageHash('Notes/n1.md', 'images/a.png');
    const staleHash = manager.getImageHash('Notes/n1.md', 'images/deleted.png');
    const orphanHash = manager.getImageHash('Notes/gone.md', 'images/a.png');

    manager.cache = {
      'Notes/n1.md': {
        [validHash]: { position: 'left', wrap: false },
        [staleHash]: { position: 'right', wrap: false },
      },
      'Notes/gone.md': {
        [orphanHash]: { position: 'left', wrap: false },
      },
    };

    const getFilesSpy = vi.spyOn(app.vault, 'getFiles');
    await manager.cleanCache();

    // Valid entry kept under its note; stale entry dropped; missing note removed entirely
    expect(Object.keys(manager.cache)).toEqual(['Notes/n1.md']);
    expect(manager.cache['Notes/n1.md'][validHash]).toEqual({ position: 'left', wrap: false });
    expect(manager.cache['Notes/n1.md'][staleHash]).toBeUndefined();

    // Regression guard: the vault must not be re-listed once per cached entry
    expect(getFilesSpy.mock.calls.length).toBeLessThanOrEqual(1);
  });

  it('keeps an entry for an image whose filename contains a question mark', async () => {
    const note = fakeTFile({ path: 'Notes/n2.md', name: 'n2.md', extension: 'md' });
    const img = fakeTFile({ path: 'images/what?.png', name: 'what?.png', extension: 'png' });
    ((app.vault as any).getFiles as any).mockReturnValue([note, img]);
    ((app.vault as any).getAbstractFileByPath as any).mockImplementation((path: string) =>
      [note, img].find(file => file.path === path) ?? null
    );

    // getImageHash runs the path through getRelativePath, as every save does
    const hash = manager.getImageHash('Notes/n2.md', 'images/what?.png');
    manager.cache = { 'Notes/n2.md': { [hash]: { position: 'center', wrap: false } } };

    await manager.cleanCache();

    expect(manager.cache['Notes/n2.md']?.[hash]).toEqual({ position: 'center', wrap: false });
  });

  it('stops scanning vault images once the images each note links to match its entries', async () => {
    const noteA = fakeTFile({ path: 'Notes/a.md', name: 'a.md', extension: 'md' });
    const noteB = fakeTFile({ path: 'Notes/b.md', name: 'b.md', extension: 'md' });
    const images = Array.from({ length: 50 }, (_, i) => fakeTFile({ path: `images/img-${i}.png` }));
    const files = [noteA, noteB, ...images];
    ((app.vault as any).getFiles as any).mockReturnValue(files);
    ((app.vault as any).getAbstractFileByPath as any).mockImplementation((path: string) =>
      files.find(file => file.path === path) ?? null
    );
    app.metadataCache.resolvedLinks = {
      'Notes/a.md': { 'images/img-49.png': 1 },
      'Notes/b.md': { 'images/img-48.png': 1 },
    };

    const hashA = manager.getImageHash('Notes/a.md', 'images/img-49.png');
    const hashB = manager.getImageHash('Notes/b.md', 'images/img-48.png');
    manager.cache = {
      'Notes/a.md': { [hashA]: { position: 'left', wrap: false } },
      'Notes/b.md': { [hashB]: { position: 'right', wrap: false } },
    };

    // Count image path reads during cleanup only
    let pathReads = 0;
    for (const file of images) {
      const { path } = file;
      Object.defineProperty(file, 'path', { get: () => { pathReads++; return path; } });
    }

    await manager.cleanCache();

    expect(manager.cache['Notes/a.md'][hashA]).toEqual({ position: 'left', wrap: false });
    expect(manager.cache['Notes/b.md'][hashB]).toEqual({ position: 'right', wrap: false });
    // One read per image to list them; a full scan per note would read them all again
    expect(pathReads).toBeLessThanOrEqual(images.length);
  });
});

describe('ImageAlignmentManager — Windows vault keys', () => {
  const notePath = 'Notes/n1.md';
  const imgPath = 'images/a.png';
  // What Obsidian renders as <img src> for a vault at D:\Vault
  const winSrc = makeObsidianAppResourcePath(imgPath, { basePath: 'D:/Vault' });
  let app: any;
  let manager: ImageAlignmentManager;
  // The key older Windows builds saved: the hash of "/" + vault path
  const legacyHash = (note: string, path: string) => manager.getImageHash(note, `/${path}`);

  beforeEach(async () => {
    const note = fakeTFile({ path: notePath, name: 'n1.md', extension: 'md' });
    const img = fakeTFile({ path: imgPath });
    const vault: any = fakeVault({ files: [note, img] });
    const adapter = Object.create(FileSystemAdapter.prototype);
    Object.assign(adapter, vault.adapter, { getBasePath: () => 'D:\\Vault' });
    vault.adapter = adapter;
    app = fakeApp({ vault });
    const plugin: any = new ImageConverterPlugin(app as any, { id: 'image-converter', dir: '/plugins/image-converter' } as any);
    plugin.manifest = { id: 'image-converter', dir: '/plugins/image-converter' } as any;
    plugin.settings = {
      isImageAlignmentEnabled: true,
      imageAlignmentDefaultAlignment: 'none',
      imageAlignmentCacheLocation: 'plugin',
      imageAlignmentCacheCleanupInterval: 0,
    } as any;
    manager = new ImageAlignmentManager(app as any, plugin, new SupportedImageFormats(app as any));
    await manager.loadCache();
  });

  it('keeps an alignment saved from the rendered image through cleanup', async () => {
    // ImageAlignment.updateImageAlignment saves the normalized src
    await manager.saveImageAlignmentToCache(notePath, manager.getRelativePath(winSrc), 'center', '', '', false);
    expect(manager.getImageAlignment(notePath, winSrc)?.position).toBe('center');

    await manager.cleanCache();

    expect(manager.getImageAlignment(notePath, winSrc)?.position).toBe('center');
  });

  it('reads an entry saved by an older Windows build', () => {
    manager.cache = { [notePath]: { [legacyHash(notePath, imgPath)]: { position: 'right', wrap: true } } };

    expect(manager.getImageAlignment(notePath, winSrc)).toEqual({ position: 'right', wrap: true });
  });

  it('moves an older Windows entry to the current key during cleanup', async () => {
    manager.cache = { [notePath]: { [legacyHash(notePath, imgPath)]: { position: 'right', wrap: true } } };

    await manager.cleanCache();

    expect(manager.cache[notePath]).toEqual({
      [manager.getImageHash(notePath, imgPath)]: { position: 'right', wrap: true },
    });
  });

  it('moves an older Windows entry for a linked image when the note links are indexed', async () => {
    app.metadataCache.resolvedLinks = { [notePath]: { [imgPath]: 1 } };
    manager.cache = { [notePath]: { [legacyHash(notePath, imgPath)]: { position: 'right', wrap: true } } };

    await manager.cleanCache();

    expect(manager.cache[notePath]).toEqual({
      [manager.getImageHash(notePath, imgPath)]: { position: 'right', wrap: true },
    });
  });

  it('replaces an older Windows entry when the alignment is saved again', async () => {
    manager.cache = { [notePath]: { [legacyHash(notePath, imgPath)]: { position: 'right', wrap: true } } };

    await manager.saveImageAlignmentToCache(notePath, manager.getRelativePath(winSrc), 'left', '', '', false);

    expect(Object.keys(manager.cache[notePath])).toEqual([manager.getImageHash(notePath, imgPath)]);
    expect(manager.getImageAlignment(notePath, winSrc)?.position).toBe('left');
  });

  it('keeps an older Windows entry when the note still links the image', async () => {
    manager.cache = { [notePath]: { [legacyHash(notePath, imgPath)]: { position: 'right', wrap: true } } };

    await manager.validateNoteCache(notePath, `![[${imgPath}]]`);

    expect(manager.getImageAlignment(notePath, winSrc)).toEqual({ position: 'right', wrap: true });
  });

  it('moves an older Windows entry when its image is renamed', async () => {
    manager.cache = { [notePath]: { [legacyHash(notePath, imgPath)]: { position: 'right', wrap: true } } };
    const renamed = fakeTFile({ path: 'images/b.png' });
    (manager as any).registerEvents();
    const handler = app.vault.on.mock.calls.find((callArgs: any[]) => callArgs[0] === 'rename')[1];

    await handler(renamed, imgPath);

    expect(manager.cache[notePath]).toEqual({
      [manager.getImageHash(notePath, 'images/b.png')]: { position: 'right', wrap: true },
    });
  });
});

describe('ImageAlignmentManager — notes renamed or moved, #subpath links, web images', () => {
  const imgA = 'images/a.png';
  const imgB = 'images/sub/b.png';
  const web = 'https://example.com/pic.png';
  let app: any;
  let manager: ImageAlignmentManager;
  let note: any;
  let contents: Map<string, string>;
  let renameHandler: (file: any, oldPath: string) => Promise<void>;

  beforeEach(async () => {
    note = fakeTFile({ path: 'Notes/n1.md', name: 'n1.md', extension: 'md' });
    contents = new Map([['Notes/n1.md', `![[${imgA}|200]]\n![](${web})\n![[b.png#part|100]]\n`]]);
    const vault: any = fakeVault({ files: [note, fakeTFile({ path: imgA }), fakeTFile({ path: imgB })] });
    vault.cachedRead = vi.fn(async (file: any) => contents.get(file.path) ?? '');
    app = fakeApp({ vault });
    // Obsidian resolves a link from the note: here by file name or full path
    app.metadataCache.getFirstLinkpathDest = vi.fn((linkpath: string) =>
      vault.getFiles().find((file: any) => file.path === linkpath || file.name === linkpath) ?? null
    );
    const plugin: any = new ImageConverterPlugin(app as any, { id: 'image-converter', dir: '/plugins/image-converter' } as any);
    plugin.manifest = { id: 'image-converter', dir: '/plugins/image-converter' } as any;
    plugin.settings = {
      isImageAlignmentEnabled: true,
      imageAlignmentDefaultAlignment: 'none',
      imageAlignmentCacheLocation: 'plugin',
      imageAlignmentCacheCleanupInterval: 0,
    } as any;
    manager = new ImageAlignmentManager(app as any, plugin, new SupportedImageFormats(app as any));
    await manager.initialize();
    renameHandler = app.vault.on.mock.calls.find((callArgs: any[]) => callArgs[0] === 'rename')[1];
    await manager.saveImageAlignmentToCache('Notes/n1.md', imgA, 'right', '', '', true);
    await manager.saveImageAlignmentToCache('Notes/n1.md', web, 'center', '', '', false);
    await manager.saveImageAlignmentToCache('Notes/n1.md', imgB, 'left', '', '', true);
  });

  afterEach(() => manager.onunload());

  const positions = (notePath: string) => [imgA, web, imgB].map((src) => manager.getImageAlignment(notePath, src)?.position ?? 'gone');

  it('keeps the alignments of a renamed note (#254)', async () => {
    note.path = 'Notes/renamed.md';
    contents.set('Notes/renamed.md', contents.get('Notes/n1.md')!);

    await renameHandler(note, 'Notes/n1.md');

    expect(positions('Notes/renamed.md')).toEqual(['right', 'center', 'left']);
    expect(manager.cache['Notes/n1.md']).toBeUndefined();
  });

  it('keeps the alignments of a note moved to another folder, after the saved alignments are checked (#254)', async () => {
    note.path = 'Archive/2024/n1.md';
    contents.set('Archive/2024/n1.md', contents.get('Notes/n1.md')!);
    (app.workspace.getActiveFile as any) = vi.fn(() => note);

    await renameHandler(note, 'Notes/n1.md');
    await manager.validateNoteCache(note.path, contents.get(note.path)!);

    expect(positions('Archive/2024/n1.md')).toEqual(['right', 'center', 'left']);
  });

  it('finds a vault image\'s alignment under the new path before the note text is read', async () => {
    note.path = 'Notes/renamed.md';
    let release!: () => void;
    app.vault.cachedRead = vi.fn(() => new Promise<string>((resolve) => {
      release = () => resolve(contents.get('Notes/n1.md')!);
    }));

    const renaming = renameHandler(note, 'Notes/n1.md');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(manager.getImageAlignment('Notes/renamed.md', imgA)?.position).toBe('right');
    release();
    await renaming;
    expect(positions('Notes/renamed.md')).toEqual(['right', 'center', 'left']);
  });

  it('drops alignments of images the renamed note no longer has, as cleanup would', async () => {
    await manager.saveImageAlignmentToCache('Notes/n1.md', 'https://example.com/removed.png', 'left', '', '', false);
    note.path = 'Notes/renamed.md';
    contents.set('Notes/renamed.md', contents.get('Notes/n1.md')!);

    await renameHandler(note, 'Notes/n1.md');

    expect(Object.keys(manager.cache['Notes/renamed.md'])).toHaveLength(3);
  });

  it('keeps the alignment of a link with a #subpath when the saved alignments are checked (#325)', async () => {
    await manager.validateNoteCache('Notes/n1.md', contents.get('Notes/n1.md')!);

    expect(positions('Notes/n1.md')).toEqual(['right', 'center', 'left']);
  });

  it('keeps the alignment of a markdown link with an encoded space or a link in a table', async () => {
    const spaced = fakeTFile({ path: 'images/my pic.png' });
    app.vault.getFiles().push(spaced);
    await manager.saveImageAlignmentToCache('Notes/n1.md', 'images/my pic.png', 'right', '', '', false);

    await manager.validateNoteCache('Notes/n1.md', `![](images/my%20pic.png)\n| ![[${imgA}\\|200]] |`);

    expect(manager.getImageAlignment('Notes/n1.md', 'images/my pic.png')?.position).toBe('right');
    expect(manager.getImageAlignment('Notes/n1.md', imgA)?.position).toBe('right');
  });

  describe('Markdown links with brackets in their path or in <…> (#565)', () => {
    const paren = 'images/pic (1).png';
    const angled = 'images/pic (2).png';
    const webParen = 'https://example.com/pic%20(3).png';
    // As Obsidian links "pic (1).png", a path in <…> with a title, and a web address with brackets
    const text = `![|200](images/pic%20(1).png)\n![](<${angled}> "A title")\n![](${webParen})\n`;
    const bracketPositions = (notePath: string) =>
      [paren, angled, webParen].map((src) => manager.getImageAlignment(notePath, src)?.position ?? 'gone');

    beforeEach(async () => {
      app.vault.getFiles().push(fakeTFile({ path: paren }), fakeTFile({ path: angled }));
      contents.set('Notes/n1.md', text);
      await manager.saveImageAlignmentToCache('Notes/n1.md', paren, 'right', '', '', true);
      await manager.saveImageAlignmentToCache('Notes/n1.md', angled, 'left', '', '', true);
      await manager.saveImageAlignmentToCache('Notes/n1.md', webParen, 'center', '', '', false);
    });

    it('keeps their alignments when the saved alignments are checked', async () => {
      await manager.validateNoteCache('Notes/n1.md', text);

      expect(bracketPositions('Notes/n1.md')).toEqual(['right', 'left', 'center']);
    });

    it('keeps a web image\'s alignment through cleanup', async () => {
      await manager.cleanCache();

      expect(bracketPositions('Notes/n1.md')).toEqual(['right', 'left', 'center']);
    });

    it('keeps a web image\'s alignment when the note is renamed', async () => {
      note.path = 'Notes/renamed.md';
      contents.set('Notes/renamed.md', text);

      await renameHandler(note, 'Notes/n1.md');

      expect(bracketPositions('Notes/renamed.md')).toEqual(['right', 'left', 'center']);
    });
  });

  describe('HTML <img> tags and data: URLs', () => {
    // As "Copy as Base64 encoded image" pastes an image, and a web image written as a tag
    const base64 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const otherBase64 = 'data:image/png;base64,R0lGODlhAQABAAAAACw=';
    const webTag = 'https://example.com/tag.png?w=200&h=100';
    const tagOnly = `<img src="${base64}" alt="pasted">\n\n<img src="${webTag.replace(/&/g, '&amp;')}" width="200">\n`;
    // Saved as the plugin saves them: under the tag's src, as the browser reads it
    const tagPositions = (notePath: string) =>
      [base64, webTag, otherBase64].map((src) => manager.getImageAlignment(notePath, src)?.position ?? 'gone');

    beforeEach(async () => {
      contents.set('Notes/n1.md', `${contents.get('Notes/n1.md')!}${tagOnly}![](${otherBase64})\n`);
      await manager.saveImageAlignmentToCache('Notes/n1.md', base64, 'left', '', '', true);
      await manager.saveImageAlignmentToCache('Notes/n1.md', webTag, 'right', '', '', false);
      await manager.saveImageAlignmentToCache('Notes/n1.md', otherBase64, 'center', '', '', false);
    });

    it('keeps their alignments through cleanup', async () => {
      await manager.cleanCache();

      expect(tagPositions('Notes/n1.md')).toEqual(['left', 'right', 'center']);
      expect(positions('Notes/n1.md')).toEqual(['right', 'center', 'left']);
    });

    it('keeps their alignments when the saved alignments are checked', async () => {
      await manager.validateNoteCache('Notes/n1.md', contents.get('Notes/n1.md')!);

      expect(tagPositions('Notes/n1.md')).toEqual(['left', 'right', 'center']);
      expect(positions('Notes/n1.md')).toEqual(['right', 'center', 'left']);
    });

    it('keeps the alignments of a note that has only <img> tags when the saved alignments are checked', async () => {
      contents.set('Notes/n1.md', tagOnly);

      await manager.validateNoteCache('Notes/n1.md', tagOnly);

      expect(tagPositions('Notes/n1.md')).toEqual(['left', 'right', 'gone']);
    });

    it('keeps their alignments when the note is renamed', async () => {
      note.path = 'Notes/renamed.md';
      contents.set('Notes/renamed.md', contents.get('Notes/n1.md')!);

      await renameHandler(note, 'Notes/n1.md');

      expect(tagPositions('Notes/renamed.md')).toEqual(['left', 'right', 'center']);
    });

    it('keeps the alignment of an <img> tag for a vault image', async () => {
      await manager.saveImageAlignmentToCache('Notes/n1.md', imgB, 'right', '', '', false);
      contents.set('Notes/n1.md', `<img src="${imgB}" width="300">\n`);

      await manager.validateNoteCache('Notes/n1.md', contents.get('Notes/n1.md')!);
      await manager.cleanCache();

      expect(manager.getImageAlignment('Notes/n1.md', imgB)?.position).toBe('right');
    });

    it('still drops the alignment of a tag or data: URL the note no longer has', async () => {
      contents.set('Notes/n1.md', `<img src="${base64}">\n`);

      await manager.cleanCache();
      expect(tagPositions('Notes/n1.md')).toEqual(['left', 'gone', 'gone']);

      await manager.validateNoteCache('Notes/n1.md', '');
      expect(manager.cache['Notes/n1.md']).toBeUndefined();
    });
  });

  it('still drops the alignment of an image the note no longer links to', async () => {
    await manager.validateNoteCache('Notes/n1.md', `![[${imgA}]]`);

    expect(positions('Notes/n1.md')).toEqual(['right', 'gone', 'gone']);
  });

  it('keeps the alignment of a web image the note links to through cleanup', async () => {
    await manager.saveImageAlignmentToCache('Notes/n1.md', 'https://example.com/unlinked.png', 'left', '', '', false);

    await manager.cleanCache();

    expect(positions('Notes/n1.md')).toEqual(['right', 'center', 'left']);
    expect(manager.getImageAlignment('Notes/n1.md', 'https://example.com/unlinked.png')).toBeNull();
  });

  it('keeps an alignment saved while cleanup reads the notes', async () => {
    let release!: () => void;
    app.vault.cachedRead = vi.fn(() => new Promise<string>((resolve) => {
      release = () => resolve(contents.get('Notes/n1.md')!);
    }));
    await manager.saveImageAlignmentToCache('Notes/n1.md', 'https://example.com/gone.png', 'left', '', '', false);

    const cleaning = manager.cleanCache();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await manager.saveImageAlignmentToCache('Notes/n1.md', 'https://example.com/new.png', 'right', '', '', false);
    release();
    await cleaning;

    expect(manager.getImageAlignment('Notes/n1.md', 'https://example.com/new.png')?.position).toBe('right');
    expect(manager.getImageAlignment('Notes/n1.md', 'https://example.com/gone.png')).toBeNull();
    expect(positions('Notes/n1.md')).toEqual(['right', 'center', 'left']);
  });
});

describe('ImageAlignmentManager — icons other plugins and Obsidian draw in the text (#567)', () => {
  const note = 'Notes/n1.md';
  const emojiSrc = 'https://cdn.example.com/twemoji/2b06.svg';
  const dotSrc = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>';
  const embedSrc = 'imgs/pic.png';
  const ALIGNED = ['image-converter-aligned', 'image-position-center', 'image-no-wrap'];
  let app: any;
  let plugin: any;
  let manager: ImageAlignmentManager;

  beforeEach(async () => {
    const vault = fakeVault({ files: [fakeTFile({ path: note, name: 'n1.md', extension: 'md' })] });
    app = fakeApp({ vault });
    plugin = new ImageConverterPlugin(app as any, { id: 'image-converter', dir: '/plugins/image-converter' } as any);
    plugin.manifest = { id: 'image-converter', dir: '/plugins/image-converter' } as any;
    plugin.settings = {
      isImageAlignmentEnabled: true,
      imageAlignmentDefaultAlignment: 'center',
      imageAlignmentCacheLocation: 'plugin',
      imageAlignmentCacheCleanupInterval: 0,
    } as any;
    manager = new ImageAlignmentManager(app as any, plugin, new SupportedImageFormats(app as any));
    await manager.loadCache();
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  // A note open in Live Preview, a line with an emoji Iconize draws and a highlight's colour dot, and an image embed
  function livePreview() {
    document.body.innerHTML = '';
    const viewEl = document.createElement('div');
    viewEl.className = 'workspace-leaf-content';
    viewEl.innerHTML = [
      '<div class="markdown-source-view"><div class="cm-content">',
      `<div class="cm-line">High <span class="cm-iconize-icon"><img class="emoji" src="${emojiSrc}"></span></div>`,
      `<div class="cm-line">Some <span class="cm-highlight-color-widget"><img class="highlight-swatch" src='${dotSrc}'></span>red</div>`,
      `<div class="cm-line"><div class="internal-embed image-embed" src="${embedSrc}"><img src="${embedSrc}"></div></div>`,
      '</div></div>',
    ].join('');
    document.body.appendChild(viewEl);
    const [emoji, dot, embedImg] = Array.from(viewEl.querySelectorAll('img'));
    return { emoji, dot, embedImg };
  }

  const alignedClasses = (el: Element) => ALIGNED.filter((c) => el.classList.contains(c));

  it('gives an emoji and a highlight\'s dot no default alignment and saves none, and the note\'s image the default', async () => {
    const { emoji, dot, embedImg } = livePreview();
    expect(manager.alignImage(emoji, note)).toBeNull();
    expect(manager.alignImage(dot, note)).toBeNull();
    await manager.alignImage(embedImg, note);

    expect(alignedClasses(emoji)).toEqual([]);
    expect(alignedClasses(dot)).toEqual([]);
    expect(alignedClasses(embedImg)).toEqual(ALIGNED);
    expect(manager.getImageAlignment(note, emojiSrc)).toBeNull();
    expect(manager.getImageAlignment(note, dotSrc)).toBeNull();
    expect(manager.getImageAlignment(note, embedSrc)?.position).toBe('center');
  });

  it('does not apply an alignment saved for an icon before, and takes off the classes it left', async () => {
    plugin.settings.imageAlignmentDefaultAlignment = 'none';
    const { emoji, dot } = livePreview();
    await manager.saveImageAlignmentToCache(note, emojiSrc, 'center', '', '', false);
    await manager.saveImageAlignmentToCache(note, dotSrc, 'center', '', '', false);
    emoji.classList.add(...ALIGNED);

    manager.alignImage(emoji, note);
    manager.alignImage(dot, note);

    expect(alignedClasses(emoji)).toEqual([]);
    expect(alignedClasses(dot)).toEqual([]);
  });

  it('in Reading view, gives a web image the note writes the default, and an emoji beside text none', async () => {
    document.body.innerHTML = '';
    const viewEl = document.createElement('div');
    viewEl.className = 'workspace-leaf-content';
    viewEl.innerHTML = [
      '<div class="markdown-reading-view"><div class="markdown-preview-view markdown-rendered"><div class="markdown-preview-sizer">',
      `<div><ul><li>High <span><img class="emoji" src="${emojiSrc}"></span></li></ul></div>`,
      '<div><p>Web <img src="https://example.com/web.png"></p></div>',
      '</div></div></div>',
    ].join('');
    document.body.appendChild(viewEl);
    const view = { containerEl: viewEl, file: { path: note }, getMode: () => 'preview', data: '- High ⏫\n\nWeb ![](https://example.com/web.png)\n' };
    app.workspace.iterateAllLeaves = (callback: (leaf: any) => void) => callback({ view });
    const [emoji, web] = Array.from(viewEl.querySelectorAll('img'));

    manager.alignImage(emoji, note);
    await manager.alignImage(web, note);

    expect(alignedClasses(emoji)).toEqual([]);
    expect(alignedClasses(web)).toEqual(ALIGNED);
    expect(manager.getImageAlignment(note, emojiSrc)).toBeNull();
    expect(manager.getImageAlignment(note, 'https://example.com/web.png')?.position).toBe('center');
  });

  describe('in a note another note embeds', () => {
    const webSrc = 'https://example.com/embedded.png';

    // A note open in Reading view that embeds Notes/Other.md, which has an emoji and a web image beside text
    function embedding() {
      document.body.innerHTML = '';
      const viewEl = document.createElement('div');
      viewEl.className = 'workspace-leaf-content';
      viewEl.innerHTML = [
        '<div class="markdown-reading-view"><div class="markdown-preview-view markdown-rendered"><div class="markdown-preview-sizer">',
        '<div><span class="internal-embed markdown-embed" src="Other"><div class="markdown-embed-content"><div class="markdown-preview-view markdown-rendered">',
        `<div><p>High <span><img class="emoji" src="${emojiSrc}"></span> and <img src="${webSrc}"> beside text</p></div>`,
        '</div></div></span></div>',
        '</div></div></div>',
      ].join('');
      document.body.appendChild(viewEl);
      const view = { containerEl: viewEl, file: { path: note }, getMode: () => 'preview', data: 'Host\n\n![[Other]]\n' };
      app.workspace.iterateAllLeaves = (callback: (leaf: any) => void) => callback({ view });
      const other = fakeTFile({ path: 'Notes/Other.md', name: 'Other.md', extension: 'md' });
      app.metadataCache.getFirstLinkpathDest = vi.fn((linkpath: string) => (linkpath === 'Other' ? other : null));
      app.vault.cachedRead = vi.fn(async () => `High ⏫ and ![](${webSrc}) beside text`);
      const [emoji, web] = Array.from(viewEl.querySelectorAll('img'));
      return { emoji, web };
    }
    const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

    it('gives a web image beside text the default once that note is read, and an emoji none', async () => {
      const { emoji, web } = embedding();
      manager.alignImage(emoji, note);
      manager.alignImage(web, note);
      // Not yet: an icon is never aligned for a moment
      expect(alignedClasses(web)).toEqual([]);
      await flush();
      await flush();

      expect(alignedClasses(web)).toEqual(ALIGNED);
      expect(alignedClasses(emoji)).toEqual([]);
      expect(manager.getImageAlignment(note, webSrc)?.position).toBe('center');
      expect(manager.getImageAlignment(note, emojiSrc)).toBeNull();
    });

    it('keeps an alignment chosen for that image from the right-click menu, with no default, the note not read before', async () => {
      plugin.settings.imageAlignmentDefaultAlignment = 'none';
      const { web } = embedding();
      // As the menu does: the classes, the alignment saved, and the note's images aligned again
      web.classList.add('image-converter-aligned', 'image-position-right', 'image-no-wrap');
      await manager.saveImageAlignmentToCache(note, webSrc, 'right', '', '', false);
      manager.alignImage(web, note);
      // Left as it is while the embedded note is read, not taken off for a moment
      expect(web.classList.contains('image-position-right')).toBe(true);
      await flush();
      await flush();

      expect(web.classList.contains('image-position-right')).toBe(true);
      expect(app.vault.cachedRead).toHaveBeenCalledTimes(1);
    });
  });

  describe('imageAlignmentDefaultWrap and toggleWrapForNote', () => {
    const note = 'notes/wrap-modes.md';
    const newImgSrc = 'app://local/vault/assets/new-img.png';
    const existingImgSrc = 'app://local/vault/assets/existing-img.png';
    const secondImgSrc = 'app://local/vault/assets/second-img.png';
    const noneImgSrc = 'app://local/vault/assets/none-img.png';

    function makeImg(src: string): HTMLImageElement {
      const viewEl = document.createElement('div');
      viewEl.className = 'workspace-leaf-content';
      viewEl.innerHTML = `<div class="markdown-source-view"><div class="cm-content"><div class="cm-line"><div class="internal-embed image-embed" src="${src}"><img src="${src}"></div></div></div></div>`;
      document.body.appendChild(viewEl);
      return viewEl.querySelector('img')!;
    }

    it('false (default): applies no wrap to new images and preserves existing wrap: false', async () => {
      plugin.settings.imageAlignmentDefaultAlignment = 'left';
      plugin.settings.imageAlignmentDefaultWrap = false;

      const newImg = makeImg(newImgSrc);
      await manager.alignImage(newImg, note);
      expect(newImg.classList.contains('image-no-wrap')).toBe(true);
      expect(newImg.classList.contains('image-wrap')).toBe(false);
      expect(manager.getImageAlignment(note, newImgSrc)?.wrap).toBe(false);

      await manager.saveImageAlignmentToCache(note, existingImgSrc, 'right', '', '', false);
      const existingImg = makeImg(existingImgSrc);
      manager.alignImage(existingImg, note);
      expect(existingImg.classList.contains('image-no-wrap')).toBe(true);
      expect(existingImg.classList.contains('image-wrap')).toBe(false);
    });

    it('true: applies wrap to new images but preserves existing wrap: false', async () => {
      plugin.settings.imageAlignmentDefaultAlignment = 'left';
      plugin.settings.imageAlignmentDefaultWrap = true;

      const newImg = makeImg(newImgSrc);
      await manager.alignImage(newImg, note);
      expect(newImg.classList.contains('image-wrap')).toBe(true);
      expect(newImg.classList.contains('image-no-wrap')).toBe(false);
      expect(manager.getImageAlignment(note, newImgSrc)?.wrap).toBe(true);

      await manager.saveImageAlignmentToCache(note, existingImgSrc, 'right', '', '', false);
      const existingImg = makeImg(existingImgSrc);
      manager.alignImage(existingImg, note);
      expect(existingImg.classList.contains('image-no-wrap')).toBe(true);
      expect(existingImg.classList.contains('image-wrap')).toBe(false);
    });

    it('toggleWrapForNote returns count 0 when no aligned images exist in cache', async () => {
      expect(await manager.toggleWrapForNote(note)).toEqual({ wrapped: false, count: 0 });

      await manager.saveImageAlignmentToCache(note, noneImgSrc, 'none', '', '', false);
      expect(await manager.toggleWrapForNote(note)).toEqual({ wrapped: false, count: 0 });
    });

    it('toggleWrapForNote wraps all aligned images when any are unwrapped, unwraps when all are wrapped, and leaves individual edits intact', async () => {
      plugin.settings.imageAlignmentDefaultAlignment = 'left';
      plugin.settings.imageAlignmentDefaultWrap = true;

      await manager.saveImageAlignmentToCache(note, existingImgSrc, 'left', '', '', false);
      await manager.saveImageAlignmentToCache(note, secondImgSrc, 'right', '', '', true);
      await manager.saveImageAlignmentToCache(note, noneImgSrc, 'none', '', '', false);

      const firstImg = makeImg(existingImgSrc);
      const secondImg = makeImg(secondImgSrc);
      const noneImg = makeImg(noneImgSrc);

      // Mixed state (one unwrapped, one wrapped) -> wraps all aligned images
      const wrapResult = await manager.toggleWrapForNote(note);
      expect(wrapResult).toEqual({ wrapped: true, count: 2 });
      expect(manager.getImageAlignment(note, existingImgSrc)?.wrap).toBe(true);
      expect(manager.getImageAlignment(note, secondImgSrc)?.wrap).toBe(true);
      expect(manager.getImageAlignment(note, noneImgSrc)?.wrap).toBe(false);
      expect(firstImg.classList.contains('image-wrap')).toBe(true);
      expect(secondImg.classList.contains('image-wrap')).toBe(true);
      expect(noneImg.classList.contains('image-wrap')).toBe(false);

      // Unwrap a single image manually -> stays unwrapped on re-apply
      await manager.saveImageAlignmentToCache(note, existingImgSrc, 'left', '', '', false);
      manager.alignImage(firstImg, note);
      expect(manager.getImageAlignment(note, existingImgSrc)?.wrap).toBe(false);
      expect(firstImg.classList.contains('image-no-wrap')).toBe(true);
      expect(firstImg.classList.contains('image-wrap')).toBe(false);

      // Wrap again so all are wrapped, then toggling unwraps all aligned images
      await manager.toggleWrapForNote(note);
      const unwrapResult = await manager.toggleWrapForNote(note);
      expect(unwrapResult).toEqual({ wrapped: false, count: 2 });
      expect(manager.getImageAlignment(note, existingImgSrc)?.wrap).toBe(false);
      expect(manager.getImageAlignment(note, secondImgSrc)?.wrap).toBe(false);
      expect(firstImg.classList.contains('image-no-wrap')).toBe(true);
      expect(secondImg.classList.contains('image-no-wrap')).toBe(true);
    });

    it('applyWrapToAllImages updates aligned images across notes, skips position: none, and allows individual edits afterwards', async () => {
      const otherNote = 'notes/other-wrap.md';
      const otherImgSrc = 'app://local/vault/assets/other-img.png';

      await manager.saveImageAlignmentToCache(note, existingImgSrc, 'left', '', '', false);
      await manager.saveImageAlignmentToCache(note, noneImgSrc, 'none', '', '', false);
      await manager.saveImageAlignmentToCache(otherNote, otherImgSrc, 'right', '', '', false);

      expect(await manager.applyWrapToAllImages(true)).toEqual({ noteCount: 2, imageCount: 2 });
      expect(manager.getImageAlignment(note, existingImgSrc)?.wrap).toBe(true);
      expect(manager.getImageAlignment(otherNote, otherImgSrc)?.wrap).toBe(true);
      expect(manager.getImageAlignment(note, noneImgSrc)?.wrap).toBe(false);

      // Re-running with the same value makes no changes
      expect(await manager.applyWrapToAllImages(true)).toEqual({ noteCount: 0, imageCount: 0 });

      // Unwrapping a single image persists normally
      const firstImg = makeImg(existingImgSrc);
      await manager.saveImageAlignmentToCache(note, existingImgSrc, 'left', '', '', false);
      manager.alignImage(firstImg, note);
      expect(manager.getImageAlignment(note, existingImgSrc)?.wrap).toBe(false);
      expect(firstImg.classList.contains('image-no-wrap')).toBe(true);

      // Applying false unwraps remaining wrapped aligned images
      expect(await manager.applyWrapToAllImages(false)).toEqual({ noteCount: 1, imageCount: 1 });
      expect(manager.getImageAlignment(otherNote, otherImgSrc)?.wrap).toBe(false);
    });

    it('toggleWrapForNote discovers and wraps off-screen/uncached images, skips non-image embeds, and deduplicates repeats', async () => {
      plugin.settings.imageAlignmentDefaultAlignment = 'left';
      const longNote = 'notes/long.md';
      const visibleSrc = 'assets/visible.png';
      const offscreenWiki = 'assets/offscreen-wiki.png';
      const offscreenMd = 'assets/offscreen-md.webp';

      const fakeFile = fakeTFile({ path: longNote, name: 'long.md', extension: 'md' });
      app.vault.getAbstractFileByPath = vi.fn((p: string) => (p === longNote ? fakeFile : null));
      app.vault.cachedRead = vi.fn().mockResolvedValue([
        '![[assets/visible.png]]',
        '![[assets/offscreen-wiki.png|300]]',
        '![[assets/offscreen-wiki.png]]', // duplicate should only count once
        '![Alt](assets/offscreen-md.webp)',
        '![[notes/other.md]]', // non-image embed must be skipped
      ].join('\n'));
      app.metadataCache.getFirstLinkpathDest = vi.fn((p: string) => ({ path: p }));

      // Only the visible image was in cache (already wrapped)
      await manager.saveImageAlignmentToCache(longNote, visibleSrc, 'left', '', '', true);

      // Should detect the 2 off-screen uncached images and wrap all 3
      const result = await manager.toggleWrapForNote(longNote);
      expect(result).toEqual({ wrapped: true, count: 3 });
      expect(manager.getImageAlignment(longNote, offscreenWiki)?.wrap).toBe(true);
      expect(manager.getImageAlignment(longNote, offscreenMd)?.wrap).toBe(true);
      expect(manager.getImageAlignment(longNote, 'notes/other.md')).toBeNull();

      // Now all 3 are wrapped -> next toggle unwraps all 3
      const unwrapResult = await manager.toggleWrapForNote(longNote);
      expect(unwrapResult).toEqual({ wrapped: false, count: 3 });
      expect(manager.getImageAlignment(longNote, visibleSrc)?.wrap).toBe(false);
      expect(manager.getImageAlignment(longNote, offscreenWiki)?.wrap).toBe(false);
      expect(manager.getImageAlignment(longNote, offscreenMd)?.wrap).toBe(false);
    });

    it('applyWrapToAllImages discovers and wraps uncached images across unopened vault notes when default alignment is set', async () => {
      plugin.settings.imageAlignmentDefaultAlignment = 'right';
      const unopenedA = fakeTFile({ path: 'notes/a.md', name: 'a.md', extension: 'md' });
      const unopenedB = fakeTFile({ path: 'notes/b.md', name: 'b.md', extension: 'md' });
      const contents: Record<string, string> = {
        'notes/a.md': '![[img/one.png]]\n<img src="https://example.com/web.jpg">',
        'notes/b.md': 'No images here at all',
      };

      app.vault.getMarkdownFiles = vi.fn(() => [unopenedA, unopenedB]);
      app.vault.getAbstractFileByPath = vi.fn((p: string) =>
        p === 'notes/a.md' ? unopenedA : p === 'notes/b.md' ? unopenedB : null
      );
      app.vault.cachedRead = vi.fn((f: { path: string }) => Promise.resolve(contents[f.path] ?? ''));
      app.metadataCache.getFirstLinkpathDest = vi.fn((p: string) => ({ path: p }));

      const res = await manager.applyWrapToAllImages(true);
      expect(res).toEqual({ noteCount: 1, imageCount: 2 });
      expect(manager.getImageAlignment('notes/a.md', 'img/one.png')).toMatchObject({ position: 'right', wrap: true });
      expect(manager.getImageAlignment('notes/a.md', 'https://example.com/web.jpg')).toMatchObject({ position: 'right', wrap: true });
      expect(manager.getImageAlignment('notes/b.md', 'img/one.png')).toBeNull();
    });
  });
});
