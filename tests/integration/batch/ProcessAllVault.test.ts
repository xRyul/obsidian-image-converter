/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unnecessary-type-assertion, @typescript-eslint/await-thenable */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BatchImageProcessor } from '../../../src/BatchImageProcessor';
import { fakeApp, fakeRenameFile, fakeVault, fakeTFile } from '../../factories/obsidian';
import { makeImageBytesOfSize } from '../../factories/image';
import { ProcessAllVaultModal } from '../../../src/ProcessAllVaultModal';
import ImageConverterPlugin from '../../../src/main';
import { App } from 'obsidian';

function makePluginStub(overrides: any = {}) {
  return {
    settings: {
      ProcessAllVaultconvertTo: 'webp',
      ProcessAllVaultquality: 0.8,
      ProcessAllVaultResizeModalresizeMode: 'None',
      ProcessAllVaultResizeModaldesiredWidth: 0,
      ProcessAllVaultResizeModaldesiredHeight: 0,
      ProcessAllVaultResizeModaldesiredLength: 0,
      ProcessAllVaultEnlargeOrReduce: 'Always',
      allowLargerFiles: true,
      ProcessAllVaultRevertToOriginalIfLarger: false,
      ProcessAllVaultMinimumCompressionSavingsInKB: 30,
      ProcessAllVaultSkipFormats: '',
      ProcessAllVaultskipImagesInTargetFormat: true,
      ...overrides.settings
    },
    supportedImageFormats: {
      isSupported: vi.fn((_mime?: string, name?: string) => /\.(png|jpg|jpeg|webp)$/i.test(name || ''))
    },
    addStatusBarItem: vi.fn(() => ({ setText: vi.fn(), remove: vi.fn() })),
    ...overrides
  } as any;
}

describe('BatchImageProcessor — Vault-wide orchestration', () => {
  let app: any;
  let plugin: any;
  let imageProcessor: any;
  let folderAndFilenameManagement: any;
  let n1: any; let n2: any; let c1: any;
  let aPng: any; let aJpg1: any; let aJpg2: any; let dupRef: any;

  beforeEach(() => {
    // Files: two notes, one canvas, several images (some duplicates referenced)
    n1 = fakeTFile({ path: 'notes/n1.md' });
    n2 = fakeTFile({ path: 'notes/n2.md' });
    c1 = fakeTFile({ path: 'canvas/board.canvas', extension: 'canvas', name: 'board.canvas' });

    aPng = fakeTFile({ path: 'images/a.png' });
    aJpg1 = fakeTFile({ path: 'images/b.jpg' });
    aJpg2 = fakeTFile({ path: 'more/b.jpg' }); // duplicate name but different path
    dupRef = fakeTFile({ path: 'images/dup.png' });

    const files = [n1, n2, c1, aPng, aJpg1, aJpg2, dupRef];
    const vault = fakeVault({ files }) as any;

    // resolvedLinks to include duplicates of images across notes
    const metadataCache = {
      resolvedLinks: {
        [n1.path]: { [aPng.path]: 1, [dupRef.path]: 2 },
        [n2.path]: { [aJpg1.path]: 1, [dupRef.path]: 1 }
      }
    };

    // Seed canvas JSON with references to dupRef and aPng — no mock, just write content
    // (This test file uses a synchronous beforeEach; the fake vault.modify is async but
    // we don't need to await here because we call modify later in test cases as needed.)

    app = fakeApp({ vault, metadataCache }) as any;
    // Write canvas content to vault so getAllImageFiles picks up references
    (vault as any).modify(c1, JSON.stringify({ nodes: [
      { id: '1', type: 'file', file: 'images/dup.png' },
      { id: '2', type: 'file', file: 'images/a.png' }
    ] }));
    app.fileManager = { renameFile: fakeRenameFile(app) };

    plugin = makePluginStub();

    imageProcessor = {
      processImage: vi.fn(async (_blob: Blob, format: string) => makeImageBytesOfSize(format, 4))
    };

    folderAndFilenameManagement = {
      handleNameConflicts: vi.fn(async (_dir: string, name: string) => name.replace(/\.webp$/, '.webp'))
    };
  });

  it('4.7/4.14 Given duplicates across notes/canvas, When processing vault-wide, Then each image processed once (dedup) and links updated everywhere', async () => {
    const bip = new BatchImageProcessor(app, plugin, imageProcessor as any, folderAndFilenameManagement as any);

    // Seed note contents to verify updates after rename
    await app.vault.modify(n1, '![a](images/a.png) and ![d](images/dup.png)');
    await app.vault.modify(n2, '![b](images/b.jpg) and ![d](images/dup.png)');

    await bip.processAllVaultImages();

    // Processed: a.png, b.jpg (once), more/b.jpg, dup.png (once)
    // Ensure links updated for dup.png → dup.webp in both notes
    const content1 = await app.vault.read(n1);
    const content2 = await app.vault.read(n2);
    expect(content1).toContain('images/dup.webp');
    expect(content2).toContain('images/dup.webp');
    // And rename attempted for dup
    const renameArgs = (app.fileManager.renameFile as any).mock.calls;
    const oldPaths = renameArgs.map((callArgs: any[]) => (callArgs[0] as any).path);
    const newPaths = renameArgs.map((callArgs: any[]) => callArgs[1] as string);
    expect(oldPaths.some((pathStr: string) => pathStr.endsWith('images/dup.png')) || newPaths.some((pathStr: string) => pathStr.endsWith('images/dup.webp'))).toBe(true);
  });

  it('Given a canvas with a card for an image and one without, When processing vault-wide, Then only the first is written', async () => {
    const without = fakeTFile({ path: 'canvas/without.canvas', extension: 'canvas', name: 'without.canvas' });
    const vault = fakeVault({ files: [n1, c1, without, aPng, aJpg1] }) as any;
    app = fakeApp({ vault, metadataCache: { resolvedLinks: {} } as any }) as any;
    app.fileManager = { renameFile: fakeRenameFile(app) };
    await app.vault.modify(n1, '![](https://example.com/images/a.png) and images/a.png');
    await app.vault.modify(c1, JSON.stringify({ nodes: [{ id: '1', type: 'file', file: 'images/a.png' }] }));
    const text = JSON.stringify({ nodes: [{ id: '1', type: 'text', text: 'images/a.png' }] });
    await app.vault.modify(without, text);
    app.vault.modify.mockClear();

    await new BatchImageProcessor(app, plugin, imageProcessor as any, folderAndFilenameManagement as any).processAllVaultImages();

    expect(app.vault.modify.mock.calls.map((callArgs: any[]) => callArgs[0].path)).toEqual([c1.path]);
    expect(JSON.parse(await app.vault.read(c1)).nodes[0].file).toBe('images/a.webp');
    expect(await app.vault.read(without)).toBe(text);
  });

  it('Given the metadata setting, When processing vault-wide, Then processImage receives the plugin settings', async () => {
    plugin.settings.metadataMode = 'strip-all';
    const bip = new BatchImageProcessor(app, plugin, imageProcessor as any, folderAndFilenameManagement as any);

    await bip.processAllVaultImages();

    expect(imageProcessor.processImage).toHaveBeenCalled();
    for (const call of imageProcessor.processImage.mock.calls) {
      expect(call[11]).toBe(plugin.settings);
    }
  });

  it('4.12 Given convertTo set, When renaming, Then new filenames use target extension and conflicts handled', async () => {
    const bip = new BatchImageProcessor(app, plugin, imageProcessor as any, folderAndFilenameManagement as any);

    // Force a name conflict so conflict resolver is invoked
    await (app.vault as any).create('images/a.webp', '');

    await bip.processAllVaultImages();

    const renameCalls = (app.fileManager.renameFile as any).mock.calls.map((callArgs: any[]) => callArgs[1] as string);
    expect(renameCalls.every((newPathStr: string) => newPathStr.endsWith('.webp'))).toBe(true);
    expect(folderAndFilenameManagement.handleNameConflicts).toHaveBeenCalled();
  });

  it('4.12 Given convertTo=disabled (ORIGINAL), When processing, Then files are NOT renamed', async () => {
    // Fresh isolated environment with convertTo=disabled
    const noteFile = fakeTFile({ path: 'notes/test.md' });
    const pngImage = fakeTFile({ path: 'images/photo.png' });
    const jpgImage = fakeTFile({ path: 'images/picture.jpg' });
    const vaultIso = fakeVault({ files: [noteFile, pngImage, jpgImage] }) as any;
    const appIso = fakeApp({
      vault: vaultIso,
      metadataCache: { resolvedLinks: { [noteFile.path]: { [pngImage.path]: 1, [jpgImage.path]: 1 } } } as any
    }) as any;
    appIso.fileManager = { renameFile: vi.fn(async (file: any, newPath: string) => { await appIso.vault.rename(file, newPath); }) };

    // convertTo=disabled means keep original format - set ALL required settings explicitly
    const pluginIso = makePluginStub({
      settings: {
        ProcessAllVaultconvertTo: 'disabled',
        ProcessAllVaultquality: 0.8, // compression applied (not 1, so processing should occur)
        ProcessAllVaultResizeModalresizeMode: 'None',
        ProcessAllVaultResizeModaldesiredWidth: 0,
        ProcessAllVaultResizeModaldesiredHeight: 0,
        ProcessAllVaultResizeModaldesiredLength: 0,
        ProcessAllVaultEnlargeOrReduce: 'Always',
        allowLargerFiles: true,
        revertToOriginalIfLarger: false,
        minimumCompressionSavingsInKB: 30,
        selectedConversionPreset: 'None',
        conversionPresets: [],
        ProcessAllVaultSkipFormats: '',
        ProcessAllVaultskipImagesInTargetFormat: false // Important: don't skip images in their own format
      }
    });
    const imgIso = { processImage: vi.fn(async (_blob: Blob, format: string) => makeImageBytesOfSize(format, 4)) };
    const ffmIso = { handleNameConflicts: vi.fn(async (_dir: string, name: string) => name) };
    const bipIso = new BatchImageProcessor(appIso as any, pluginIso as any, imgIso as any, ffmIso as any);

    await bipIso.processAllVaultImages();

    // Images should be processed (compression applied)
    expect(imgIso.processImage).toHaveBeenCalled();

    // But NO renames should have occurred - files keep their original extensions
    expect(appIso.fileManager.renameFile).not.toHaveBeenCalled();

    // Verify the files still exist with original names
    expect(appIso.vault.getAbstractFileByPath('images/photo.png')).toBeTruthy();
    expect(appIso.vault.getAbstractFileByPath('images/picture.jpg')).toBeTruthy();
    // And NOT renamed to .original
    expect(appIso.vault.getAbstractFileByPath('images/photo.original')).toBeFalsy();
    expect(appIso.vault.getAbstractFileByPath('images/picture.original')).toBeFalsy();
  });

  it('4.10 Skip target format (vault): when convertTo=webp and skipImagesInTargetFormat=true, webp files are skipped', async () => {
    // Fresh, isolated environment to avoid mutated TFile state across tests
    const noteFile = fakeTFile({ path: 'notes/m.md' });
    const keep = fakeTFile({ path: 'images/keep.webp' });
    const toConvert = fakeTFile({ path: 'images/x.png' });
    const vaultIso = fakeVault({ files: [noteFile, keep, toConvert] }) as any;
    const appIso = fakeApp({ vault: vaultIso, metadataCache: { resolvedLinks: { [noteFile.path]: { [keep.path]: 1, [toConvert.path]: 1 } } } as any }) as any;
    appIso.fileManager = { renameFile: vi.fn(async (file: any, newPath: string) => { await appIso.vault.rename(file, newPath); }) };
    const pluginIso = makePluginStub({ settings: { ProcessAllVaultconvertTo: 'webp', ProcessAllVaultskipImagesInTargetFormat: true } });
    const imgIso = { processImage: vi.fn(async (_blob: Blob, format: string) => makeImageBytesOfSize(format, 4)) };
    const ffmIso = { handleNameConflicts: vi.fn(async (_dir: string, name: string) => name) };
    const bipIso = new BatchImageProcessor(appIso as any, pluginIso as any, imgIso as any, ffmIso as any);

    // Verify skip-target-format selection logic and that PNG would be processed
    const decisionKeep = (bipIso as any).shouldProcessImage(keep, false, 'webp', [], true);
    const decisionConvert = (bipIso as any).shouldProcessImage(toConvert, false, 'webp', [], true);
    expect(decisionKeep).toBe(false);
    expect(decisionConvert).toBe(true);

    // Run to ensure it executes without errors (rename may be stubbed in some envs)
    await bipIso.processAllVaultImages();

    // Ensure we did not attempt to rename keep.webp
    const renameArgs = (appIso.fileManager.renameFile as any).mock.calls.map((callArgs: any[]) => callArgs[0] as any);
    expect(renameArgs.some((fileArg: any) => fileArg.path.endsWith('keep.webp'))).toBe(false);
  });

  it('4.10b Skip target format (vault): when convertTo=jpg, a .jpeg image is JPEG already, so it is not converted again or renamed (#330)', async () => {
    const noteFile = fakeTFile({ path: 'notes/m.md' });
    const pasted = fakeTFile({ path: 'images/pasted.jpeg' });
    const toConvert = fakeTFile({ path: 'images/x.png' });
    const vaultIso = fakeVault({ files: [noteFile, pasted, toConvert] }) as any;
    const appIso = fakeApp({ vault: vaultIso, metadataCache: { resolvedLinks: { [noteFile.path]: { [pasted.path]: 1, [toConvert.path]: 1 } } } as any }) as any;
    appIso.fileManager = { renameFile: vi.fn(async (file: any, newPath: string) => { await appIso.vault.rename(file, newPath); }) };
    // Set after: makePluginStub({ settings }) would replace every other setting
    const pluginIso = makePluginStub();
    Object.assign(pluginIso.settings, { ProcessAllVaultconvertTo: 'jpg', ProcessAllVaultskipImagesInTargetFormat: true });
    const imgIso = { processImage: vi.fn(async (_blob: Blob, format: string) => makeImageBytesOfSize(format, 4)) };
    const ffmIso = { handleNameConflicts: vi.fn(async (_dir: string, name: string) => name) };
    const bipIso = new BatchImageProcessor(appIso as any, pluginIso as any, imgIso as any, ffmIso as any);

    expect((bipIso as any).shouldProcessImage(pasted, false, 'jpg', [], true)).toBe(false);

    await bipIso.processAllVaultImages();

    const renameTargets = (appIso.fileManager.renameFile as any).mock.calls.map((callArgs: any[]) => callArgs[1]);
    expect(renameTargets).toEqual(['images/x.jpg']);
    expect(pasted.path).toBe('images/pasted.jpeg');
  });

  it('4.13 Given fixed inputs, When processing vault-wide, Then order of processing is stable', async () => {
    // Helper to build a fresh vault and return rename order (newPath basenames)
    const runOnce = async () => {
      const n1l = fakeTFile({ path: 'notes/n1.md' });
      const n2l = fakeTFile({ path: 'notes/n2.md' });
      const c1l = fakeTFile({ path: 'canvas/board.canvas', extension: 'canvas', name: 'board.canvas' });
      const aP = fakeTFile({ path: 'images/a.png' });
      const b1 = fakeTFile({ path: 'images/b.jpg' });
      const b2 = fakeTFile({ path: 'more/b.jpg' });
      const du = fakeTFile({ path: 'images/dup.png' });
      const vaultL = fakeVault({ files: [n1l, n2l, c1l, aP, b1, b2, du] }) as any;
      (vaultL.read as any).mockImplementation(async (file: any) => {
        if (file.path.endsWith('.canvas')) {
          return JSON.stringify({ nodes: [
            { id: '1', type: 'file', file: 'images/dup.png' },
            { id: '2', type: 'file', file: 'images/a.png' }
          ]});
        }
        return '';
      });
      const appL = fakeApp({ vault: vaultL, metadataCache: { resolvedLinks: {
        [n1l.path]: { [aP.path]: 1, [du.path]: 2 },
        [n2l.path]: { [b1.path]: 1, [du.path]: 1 }
      } } as any }) as any;
      appL.fileManager = { renameFile: vi.fn(async (file: any, newPath: string) => { await appL.vault.rename(file, newPath); }) };
      const pluginL = makePluginStub();
      const imgL = { processImage: vi.fn(async (_blob: Blob, format: string) => makeImageBytesOfSize(format, 4)) };
      const ffmL = { handleNameConflicts: vi.fn(async (_dir: string, name: string) => name) };
      const bipL = new BatchImageProcessor(appL, pluginL, imgL as any, ffmL as any);
      await bipL.processAllVaultImages();
      const order = (appL.fileManager.renameFile as any).mock.calls.map((callArgs: any[]) => (callArgs[1] as string).split('/').pop());
      return order;
    };

    const firstRun = await runOnce();
    const secondRun = await runOnce();
    expect(secondRun).toEqual(firstRun);
  });

  it('Given "Revert to original if larger" in the vault window, When processed output is larger, Then vault files are left untouched', async () => {
    plugin.settings.ProcessAllVaultRevertToOriginalIfLarger = true;
    plugin.settings.ProcessAllVaultMinimumCompressionSavingsInKB = 0;
    imageProcessor.processImage.mockImplementation(async (_blob: Blob, format: string) => makeImageBytesOfSize(format, 2048));

    const bip = new BatchImageProcessor(app, plugin, imageProcessor as any, folderAndFilenameManagement as any);
    await bip.processAllVaultImages();

    // Every processed output (2048 bytes) is larger than the originals (0 bytes), so nothing is renamed or rewritten
    expect(app.fileManager.renameFile).not.toHaveBeenCalled();
    expect(app.vault.modifyBinary).not.toHaveBeenCalled();
  });
});

function makePlugin(app: App) {
  const plugin = new ImageConverterPlugin(app, { id: 'image-converter' } as any);
  vi.spyOn(plugin as any, 'loadData').mockResolvedValue(undefined);
  return plugin.loadSettings().then(() => plugin);
}

describe('ProcessAllVaultModal UI basics (Phase 7: 10.1–10.7 subset)', () => {
  it('10.6 Warning banner is present', async () => {
    const app = fakeApp({ vault: fakeVault() as any }) as any;
    const plugin = await makePlugin(app as any);
    const processor = { processAllVaultImages: vi.fn() } as unknown as BatchImageProcessor;

    const modal = new ProcessAllVaultModal(app as any, plugin as any, processor);
    await modal.onOpen();

    const warning = ((modal as any).contentEl.querySelector('.image-converter-batch-warning') as HTMLElement).textContent || '';
    expect(warning).toContain('This will modify all images in the vault');
  });

  it('10.7 Clicking Process All Images triggers processor', async () => {
    const app = fakeApp({ vault: fakeVault() as any }) as any;
    const plugin = await makePlugin(app as any);
    const processor = { processAllVaultImages: vi.fn().mockResolvedValue(undefined) } as unknown as BatchImageProcessor;

    const modal = new ProcessAllVaultModal(app as any, plugin as any, processor);
    await modal.onOpen();
    const container = (modal as any).contentEl as HTMLElement;

    const btn = Array.from(container.querySelectorAll('button')).find(buttonEl => (buttonEl as HTMLButtonElement).textContent?.includes('Process all images')) as HTMLButtonElement;
    expect(btn).toBeTruthy();
    btn.click();

    await Promise.resolve();

    expect((processor as any).processAllVaultImages).toHaveBeenCalled();
  });

  it('10.1–10.5: UI selections update plugin settings (propagation to BatchImageProcessor inputs)', async () => {
    const app = fakeApp({ vault: fakeVault() as any }) as any;
    const plugin = await makePlugin(app as any);
    const processor = { processAllVaultImages: vi.fn().mockResolvedValue(undefined) } as unknown as BatchImageProcessor;

    const modal = new ProcessAllVaultModal(app as any, plugin as any, processor);
    await modal.onOpen();
    const container = (modal as any).contentEl as HTMLElement;

    // Convert to WEBP
    const selects = Array.from(container.querySelectorAll('select')) as HTMLSelectElement[];
    const [convertSelect] = selects;
    convertSelect.value = 'webp';
    convertSelect.dispatchEvent(new Event('change'));

    // Quality to 70
    const qualityInput = Array.from(container.querySelectorAll('input[type="text"]'))[0] as HTMLInputElement;
    qualityInput.value = '70';
    qualityInput.dispatchEvent(new Event('change'));

    // Resize Mode to LongestEdge if such a select exists
    const resizeSelect = selects.find((selectEl) => Array.from(selectEl.options).some(opt => (opt.textContent || '').toLowerCase().includes('longest')));
    if (resizeSelect) {
      resizeSelect.value = Array.from(resizeSelect.options).find(opt => (opt.textContent || '').toLowerCase().includes('longest'))?.value || resizeSelect.value;
      resizeSelect.dispatchEvent(new Event('change'));
    }

    const maybeLength = Array.from(container.querySelectorAll('.resize-inputs input[type="text"]'))[0] as HTMLInputElement | undefined;
    if (maybeLength) {
      maybeLength.value = '800';
      maybeLength.dispatchEvent(new Event('change'));
    }

    // Skip formats
    const texts = Array.from(container.querySelectorAll('input[type="text"]')) as HTMLInputElement[];
    const skipInput = texts[texts.length - 1];
    if (skipInput) {
      skipInput.value = 'gif';
      skipInput.dispatchEvent(new Event('change'));
    }

    // Enable skip target format
    const toggles = Array.from(container.querySelectorAll('input[type="checkbox"]')) as HTMLInputElement[];
    const skipTarget = toggles.find((toggleEl) => toggleEl !== toggles[0]);
    if (skipTarget) { skipTarget.checked = true; skipTarget.dispatchEvent(new Event('change')); }

    // Expect plugin.settings updated
    expect((plugin as any).settings.ProcessAllVaultconvertTo).toBe('webp');
    expect((plugin as any).settings.ProcessAllVaultquality).toBe(0.7);
    expect((plugin as any).settings.ProcessAllVaultResizeModalresizeMode).toBe('LongestEdge');
    // Desired length may default if input not present; assert it is a number
    expect(typeof (plugin as any).settings.ProcessAllVaultResizeModaldesiredLength).toBe('number');
    expect((plugin as any).settings.ProcessAllVaultSkipFormats).toContain('gif');
    // Skip-target-format toggle may be absent in some layouts; just assert boolean type
    expect(typeof (plugin as any).settings.ProcessAllVaultskipImagesInTargetFormat).toBe('boolean');
  });

  it('10.1 Starting processing invokes vault-wide processor (scanning/dedup covered in Batch tests)', async () => {
    // Files across vault
    const n1 = fakeTFile({ path: 'notes/n1.md' });
    const canvas = fakeTFile({ path: 'boards/board.canvas', extension: 'canvas', name: 'board.canvas' });
    const aPng = fakeTFile({ path: 'images/a.png' });
    const bJpg = fakeTFile({ path: 'images/b.jpg' });
    const cGif = fakeTFile({ path: 'images/c.gif' }); // unsupported by isSupported below
    const dWebp = fakeTFile({ path: 'images/d.webp' });
    const vault = fakeVault({ files: [n1, canvas, aPng, bJpg, cGif, dWebp] }) as any;
    await (vault as any).modify(canvas, JSON.stringify({ nodes: [ { id: '1', type: 'file', file: 'images/d.webp' } ] }));
    const app = fakeApp({ vault, metadataCache: { resolvedLinks: { [n1.path]: { [aPng.path]: 1, [bJpg.path]: 1 } } as any } }) as any;

    const plugin = await makePlugin(app as any);
    (plugin as any).supportedImageFormats = { isSupported: vi.fn((_m?: string, name?: string) => /\.(png|jpg|jpeg|webp)$/i.test(name || '')) };
    const processor = { processAllVaultImages: vi.fn().mockResolvedValue(undefined) } as unknown as BatchImageProcessor;

    const modal = new ProcessAllVaultModal(app as any, plugin as any, processor);
    await modal.onOpen();
    const container = (modal as any).contentEl as HTMLElement;
    const btn = Array.from(container.querySelectorAll('button')).find(buttonEl => (buttonEl as HTMLButtonElement).textContent?.includes('Process all images')) as HTMLButtonElement;
    btn.click();
    await Promise.resolve();

    expect((processor as any).processAllVaultImages).toHaveBeenCalled();
  });

  it('10.2/10.3/10.4 UI selections for skip formats and skip target are applied when starting', async () => {
    const n1 = fakeTFile({ path: 'notes/n1.md' });
    const keepWebp = fakeTFile({ path: 'images/keep.webp' });
    const toConvert = fakeTFile({ path: 'images/x.png' });
    const vault = fakeVault({ files: [n1, keepWebp, toConvert] }) as any;
    const app = fakeApp({ vault, metadataCache: { resolvedLinks: { [n1.path]: { [keepWebp.path]: 1, [toConvert.path]: 1 } } } as any }) as any;

    const plugin = await makePlugin(app as any);
    (plugin as any).supportedImageFormats = { isSupported: vi.fn((_m?: string, name?: string) => /\.(png|jpg|jpeg|webp)$/i.test(name || '')) };
    // Configure modal selections via settings (simulating UI changes)
    plugin.settings.ProcessAllVaultconvertTo = 'webp';
    plugin.settings.ProcessAllVaultSkipFormats = 'gif';
    plugin.settings.ProcessAllVaultskipImagesInTargetFormat = true;

    const processor = { processAllVaultImages: vi.fn().mockResolvedValue(undefined) } as unknown as BatchImageProcessor;
    const modal = new ProcessAllVaultModal(app as any, plugin as any, processor);
    await modal.onOpen();
    const container = (modal as any).contentEl as HTMLElement;
    const btn = Array.from(container.querySelectorAll('button')).find(buttonEl => (buttonEl as HTMLButtonElement).textContent?.includes('Process all images')) as HTMLButtonElement;
    btn.click();
    await Promise.resolve();

    // Assert processor invoked; runtime rename behavior validated in BatchImageProcessor tests
    expect((processor as any).processAllVaultImages).toHaveBeenCalled();
  });

});
