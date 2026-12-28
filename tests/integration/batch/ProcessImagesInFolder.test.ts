/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unnecessary-type-assertion */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BatchImageProcessor } from '../../../src/BatchImageProcessor';
import { fakeApp, fakeRenameFile, fakeVault, fakeTFile, fakeTFolder } from '../../factories/obsidian';
import { makeImageBytesOfSize } from '../../factories/image';

function makePluginStub(overrides: any = {}) {
  return {
    settings: {
      ProcessCurrentNoteconvertTo: 'webp',
      ProcessCurrentNotequality: 0.8,
      ProcessCurrentNoteResizeModalresizeMode: 'None',
      ProcessCurrentNoteresizeModaldesiredWidth: 0,
      ProcessCurrentNoteresizeModaldesiredHeight: 0,
      ProcessCurrentNoteresizeModaldesiredLength: 0,
      ProcessCurrentNoteEnlargeOrReduce: 'Always',
      allowLargerFiles: true,
      ProcessCurrentNoteRevertToOriginalIfLarger: false,
      ProcessCurrentNoteMinimumCompressionSavingsInKB: 30,
      ProcessCurrentNoteSkipFormats: '',
      ProcessCurrentNoteskipImagesInTargetFormat: true,
      ...overrides.settings
    },
    supportedImageFormats: {
      isSupported: vi.fn((_mime?: string, name?: string) => /\.(png|jpg|jpeg|webp)$/i.test(name || ''))
    },
    addStatusBarItem: vi.fn(() => ({ setText: vi.fn(), remove: vi.fn() })),
    ...overrides
  } as any;
}

describe('BatchImageProcessor — Folder processing (recursive, skipFormats)', () => {
  let app: any;
  let plugin: any;
  let imageProcessor: any;
  let folderAndFilenameManagement: any;
  let folderA: any;
  let subA1: any;
  let note: any;
  let aPng: any; let aJpg: any; let aGif: any; let aWebp: any; let aPngSub: any;

  beforeEach(() => {
    // Folder structure: /images, /images/sub
    folderA = fakeTFolder({ path: 'images', name: 'images' });
    subA1 = fakeTFolder({ path: 'images/sub', name: 'sub', parent: folderA });

    aPng = fakeTFile({ path: 'images/a.png' });
    aJpg = fakeTFile({ path: 'images/b.jpg' });
    aGif = fakeTFile({ path: 'images/c.gif' }); // unsupported by supportedImageFormats fn
    aWebp = fakeTFile({ path: 'images/d.webp' });
    aPngSub = fakeTFile({ path: 'images/sub/e.png' });
    note = fakeTFile({ path: 'notes/n.md' });

    const files = [aPng, aJpg, aGif, aWebp, aPngSub, note];
    const folders = [folderA, subA1];

    // Wire children for stronger TFolder semantics (not strictly required after prefix scan change)
    (folderA as any).children = [aPng, aJpg, aGif, aWebp, subA1];
    (subA1 as any).children = [aPngSub];

    const vault = fakeVault({ files, folders }) as any;

    app = fakeApp({ vault, metadataCache: { resolvedLinks: {} } as any }) as any;
    app.fileManager = {
      renameFile: vi.fn(async (file: any, newPath: string) => {
        await app.vault.rename(file, newPath);
      })
    };

    plugin = makePluginStub();

    imageProcessor = {
      processImage: vi.fn(async (_blob: Blob, format: string) => makeImageBytesOfSize(format, 4))
    };

    folderAndFilenameManagement = {
      handleNameConflicts: vi.fn(async (_dir: string, name: string) => name)
    };
  });

  it('4.4 Given processImagesInFolder, When skipFormats set, Then those extensions are skipped and links are not updated', async () => {
    // Arrange
    const bip = new BatchImageProcessor(app, plugin, imageProcessor as any, folderAndFilenameManagement as any);
    plugin.settings.ProcessCurrentNoteSkipFormats = 'webp,jpg';

    // Act
    await bip.processImagesInFolder('images', false);

    // Assert
    // webp and jpg skipped, png processed, gif not supported
    const renameCalls = (app.fileManager.renameFile as any).mock.calls.map((callArgs: any[]) => (callArgs[0] as any).basename);
    expect(renameCalls).toEqual(['a']); // Non-recursive: only images/a.png

    // Link updates should not occur in folder processing
    expect(app.vault.modify).not.toHaveBeenCalledWith(expect.objectContaining({ path: 'notes/n.md' }), expect.any(String));
  });

  it('4.5 Given recursive flag, When true vs false, Then subfolder files are included only when true', async () => {
    // Build a fresh environment for non-recursive
    let fA = fakeTFolder({ path: 'images', name: 'images' });
    let fSub = fakeTFolder({ path: 'images/sub', name: 'sub', parent: fA });
    const files1 = [fakeTFile({ path: 'images/a.png' }), fakeTFile({ path: 'images/b.jpg' }), fakeTFile({ path: 'images/d.webp' }), fakeTFile({ path: 'images/sub/e.png' })];
    (fA as any).children = [files1[0], files1[1], files1[2], fSub];
    (fSub as any).children = [files1[3]];
    const vault1 = fakeVault({ files: [...files1], folders: [fA, fSub] }) as any;
    const app1 = fakeApp({ vault: vault1, metadataCache: { resolvedLinks: {} } as any }) as any;
    app1.fileManager = { renameFile: vi.fn(async (file: any, newPath: string) => { await app1.vault.rename(file, newPath); }) };
    const plugin1 = makePluginStub();
    const imageProcessor1 = { processImage: vi.fn(async (_blob: Blob, format: string) => makeImageBytesOfSize(format, 4)) };
    const ffm1 = { handleNameConflicts: vi.fn(async (_dir: string, name: string) => name) };
    const bip1 = new BatchImageProcessor(app1, plugin1, imageProcessor1 as any, ffm1 as any);

    await bip1.processImagesInFolder('images', false);
    const nonRecursiveRenames = (app1.fileManager.renameFile as any).mock.calls.length;

    // Fresh environment for recursive
    fA = fakeTFolder({ path: 'images', name: 'images' });
    fSub = fakeTFolder({ path: 'images/sub', name: 'sub', parent: fA });
    const files2 = [fakeTFile({ path: 'images/a.png' }), fakeTFile({ path: 'images/b.jpg' }), fakeTFile({ path: 'images/d.webp' }), fakeTFile({ path: 'images/sub/e.png' })];
    (fA as any).children = [files2[0], files2[1], files2[2], fSub];
    (fSub as any).children = [files2[3]];
    const vault2 = fakeVault({ files: [...files2], folders: [fA, fSub] }) as any;
    const app2 = fakeApp({ vault: vault2, metadataCache: { resolvedLinks: {} } as any }) as any;
    app2.fileManager = { renameFile: vi.fn(async (file: any, newPath: string) => { await app2.vault.rename(file, newPath); }) };
    const plugin2 = makePluginStub();
    const imageProcessor2 = { processImage: vi.fn(async (_blob: Blob, format: string) => makeImageBytesOfSize(format, 4)) };
    const ffm2 = { handleNameConflicts: vi.fn(async (_dir: string, name: string) => name) };
    const bip2 = new BatchImageProcessor(app2, plugin2, imageProcessor2 as any, ffm2 as any);

    await bip2.processImagesInFolder('images', true);
    const recursiveRenames = (app2.fileManager.renameFile as any).mock.calls.length;

    expect(recursiveRenames).toBeGreaterThan(nonRecursiveRenames);
  });

  it('4.6 Linked mode — Given note in folder links images outside folder, When processing linked images, Then images are processed and note links updated', async () => {
    // Arrange
    const welcome = fakeTFolder({ path: 'Welcome', name: 'Welcome' });
    const note = fakeTFile({ path: 'Welcome/Untitled.md' });
    const img1 = fakeTFile({ path: 'SubSubfolder2-1757522743837.jpg' });
    const img2 = fakeTFile({ path: 'SubSubfolder2-1757527917825.jpg' });

    const files = [note, img1, img2];
    const folders = [welcome];
    const vault = fakeVault({ files, folders }) as any;
    // The last line only has an image's name in it
    const web = '![](https://example.com/SubSubfolder2-1757522743837.jpg)';
    await (vault as any).modify(note, `![](SubSubfolder2-1757522743837.jpg)\n![](SubSubfolder2-1757527917825.jpg)\n${web}`);

    const metadataCache = { resolvedLinks: { [note.path]: { [img1.path]: 1, [img2.path]: 1 } } } as any;
    const app = fakeApp({ vault, metadataCache }) as any;
    app.fileManager = { renameFile: fakeRenameFile(app) };

    const plugin = makePluginStub();
    const imageProcessor = { processImage: vi.fn(async (_blob: Blob, format: string) => makeImageBytesOfSize(format, 4)) };
    const ffm = { handleNameConflicts: vi.fn(async (_dir: string, name: string) => name) };
    const bip = new BatchImageProcessor(app, plugin as any, imageProcessor as any, ffm as any);

    // Act
    await bip.processLinkedImagesInFolder('Welcome', false);

    // Assert
    const renameCalls = (app.fileManager.renameFile as any).mock.calls.map((args: any[]) => (args[0] as any).path);
    expect(renameCalls.some((pathStr: string) => pathStr.endsWith('SubSubfolder2-1757522743837.webp') || pathStr.endsWith('SubSubfolder2-1757522743837.jpg'))).toBe(true);
    expect(renameCalls.some((pathStr: string) => pathStr.endsWith('SubSubfolder2-1757527917825.webp') || pathStr.endsWith('SubSubfolder2-1757527917825.jpg'))).toBe(true);

    // If convertTo is webp (default in stub), links in note should be updated
    const contentAfter = await app.vault.read(note);
    expect(contentAfter).toContain('SubSubfolder2-1757522743837.webp');
    expect(contentAfter).toContain('SubSubfolder2-1757527917825.webp');
    expect(contentAfter).toContain(web);
  });

  it.each([
    ['processImagesInFolder', 'images'],
    ['processLinkedImagesInFolder', 'notes'],
  ] as const)('Given the metadata setting, When %s runs, Then processImage receives the plugin settings', async (method, folderPath) => {
    // Linked mode processes the images that the notes in the folder link to.
    const notesFolder = fakeTFolder({ path: 'notes', name: 'notes' });
    const vault = fakeVault({ files: [note, aPng], folders: [folderA, notesFolder] }) as any;
    await vault.modify(note, '![](images/a.png)');
    app = fakeApp({ vault, metadataCache: { resolvedLinks: { [note.path]: { [aPng.path]: 1 } } } as any }) as any;
    app.fileManager = { renameFile: vi.fn(async (file: any, newPath: string) => { await app.vault.rename(file, newPath); }) };
    plugin.settings.metadataMode = 'strip-location';
    const bip = new BatchImageProcessor(app, plugin, imageProcessor as any, folderAndFilenameManagement as any);

    await bip[method](folderPath, false);

    expect(imageProcessor.processImage).toHaveBeenCalled();
    for (const call of imageProcessor.processImage.mock.calls) {
      expect(call[11]).toBe(plugin.settings);
    }
  });
});
describe('BatchImageProcessor — a JPEG image saved as JPEG keeps its name (#330)', () => {
  it.each([
    ['processImagesInNote'],
    ['processImagesInFolder'],
    ['processLinkedImagesInFolder'],
    ['processAllVaultImages'],
  ] as const)('Given convertTo=jpg, When %s compresses .jpeg and .JPG images, Then they keep their names and only the .png is renamed', async (method) => {
    const folder = fakeTFolder({ path: 'images', name: 'images' });
    const notesFolder = fakeTFolder({ path: 'notes', name: 'notes' });
    const note = fakeTFile({ path: 'notes/n.md' });
    const jpeg = fakeTFile({ path: 'images/photo.jpeg' });
    const upperJpg = fakeTFile({ path: 'images/X.JPG' });
    const png = fakeTFile({ path: 'images/a.png' });
    (folder as any).children = [jpeg, upperJpg, png];
    const vault = fakeVault({ files: [note, jpeg, upperJpg, png], folders: [folder, notesFolder] }) as any;
    await vault.modify(note, '![](images/photo.jpeg) ![](images/X.JPG) ![](images/a.png)');
    const app = fakeApp({ vault, metadataCache: { resolvedLinks: { [note.path]: { [jpeg.path]: 1, [upperJpg.path]: 1, [png.path]: 1 } } } as any }) as any;
    app.fileManager = { renameFile: vi.fn(async (file: any, newPath: string) => { await app.vault.rename(file, newPath); }) };
    // Set after: makePluginStub({ settings }) would replace every other setting
    const plugin = makePluginStub();
    Object.assign(plugin.settings, {
      ProcessCurrentNoteconvertTo: 'jpg',
      ProcessCurrentNoteskipImagesInTargetFormat: false,
      ProcessAllVaultconvertTo: 'jpg',
      ProcessAllVaultquality: 0.8,
      ProcessAllVaultResizeModalresizeMode: 'None',
      ProcessAllVaultEnlargeOrReduce: 'Always',
      ProcessAllVaultSkipFormats: '',
      ProcessAllVaultskipImagesInTargetFormat: false,
      ProcessAllVaultRevertToOriginalIfLarger: false,
      ProcessAllVaultMinimumCompressionSavingsInKB: 30,
    });
    const imageProcessor = { processImage: vi.fn(async (_blob: Blob, format: string) => makeImageBytesOfSize(format, 4)) };
    const bip = new BatchImageProcessor(app, plugin, imageProcessor as any, { handleNameConflicts: vi.fn(async (_dir: string, name: string) => name) } as any);

    if (method === 'processImagesInNote') {
      await bip.processImagesInNote(note);
    } else if (method === 'processAllVaultImages') {
      await bip.processAllVaultImages();
    } else {
      await bip[method](method === 'processImagesInFolder' ? 'images' : 'notes', false);
    }

    expect(imageProcessor.processImage).toHaveBeenCalledTimes(3);
    const renameTargets = app.fileManager.renameFile.mock.calls.map((callArgs: any[]) => callArgs[1]);
    expect(renameTargets).toEqual(['images/a.jpg']);
    expect(jpeg.path).toBe('images/photo.jpeg');
    expect(upperJpg.path).toBe('images/X.JPG');
  });
});

describe('BatchImageProcessor — revert to original when output is larger', () => {
  let app: any;
  let plugin: any;
  let imageProcessor: any;
  let folderAndFilenameManagement: any;
  let aPng: any; let bJpg: any;
  let binaryContents: Map<string, ArrayBuffer>;

  beforeEach(() => {
    const folderA = fakeTFolder({ path: 'images', name: 'images' });
    aPng = fakeTFile({ path: 'images/a.png' });
    bJpg = fakeTFile({ path: 'images/b.jpg' });
    (folderA as any).children = [aPng, bJpg];

    binaryContents = new Map<string, ArrayBuffer>([
      ['images/a.png', new ArrayBuffer(100)],
      ['images/b.jpg', new ArrayBuffer(100)]
    ]);

    const vault = fakeVault({ files: [aPng, bJpg], folders: [folderA], binaryContents }) as any;
    app = fakeApp({ vault, metadataCache: { resolvedLinks: {} } as any }) as any;
    app.fileManager = {
      renameFile: vi.fn(async (file: any, newPath: string) => {
        await app.vault.rename(file, newPath);
      })
    };

    plugin = makePluginStub();
    plugin.settings.ProcessCurrentNoteRevertToOriginalIfLarger = true;
    plugin.settings.ProcessCurrentNoteMinimumCompressionSavingsInKB = 0;

    imageProcessor = {
      // PNG output balloons to 200 bytes; JPG shrinks to 20 bytes
      processImage: vi.fn(async (blob: Blob, format: string) =>
        makeImageBytesOfSize(format, blob.type.includes('png') ? 200 : 20))
    };

    folderAndFilenameManagement = {
      handleNameConflicts: vi.fn(async (_dir: string, name: string) => name)
    };
  });

  it('Given revert enabled, When processed output is larger, Then the file is left untouched', async () => {
    const bip = new BatchImageProcessor(app, plugin, imageProcessor as any, folderAndFilenameManagement as any);

    await bip.processImagesInFolder('images', false);

    // a.png (larger output) must not be renamed or rewritten; b.jpg processed normally
    const renamedPaths = (app.fileManager.renameFile as any).mock.calls.map((args: any[]) => args[0].basename);
    expect(renamedPaths).toEqual(['b']);

    expect(app.vault.modifyBinary).toHaveBeenCalledTimes(1);
    expect(binaryContents.get('images/a.png')?.byteLength).toBe(100);
    expect(binaryContents.get('images/b.webp')?.byteLength).toBe(20);
  });

  it('Given revert enabled with a minimum savings threshold, When savings are below it, Then the file is skipped', async () => {
    plugin.settings.ProcessCurrentNoteMinimumCompressionSavingsInKB = 30;
    const bip = new BatchImageProcessor(app, plugin, imageProcessor as any, folderAndFilenameManagement as any);

    await bip.processImagesInFolder('images', false);

    // Even the 20-byte JPG output saves only 80 bytes (< 30 KB), so nothing is written
    expect(app.fileManager.renameFile).not.toHaveBeenCalled();
    expect(app.vault.modifyBinary).not.toHaveBeenCalled();
    expect(binaryContents.get('images/a.png')?.byteLength).toBe(100);
    expect(binaryContents.get('images/b.jpg')?.byteLength).toBe(100);
  });

  it('Given revert disabled, When processed output is larger, Then the file is still written', async () => {
    plugin.settings.ProcessCurrentNoteRevertToOriginalIfLarger = false;
    const bip = new BatchImageProcessor(app, plugin, imageProcessor as any, folderAndFilenameManagement as any);

    await bip.processImagesInFolder('images', false);

    const renamedPaths = (app.fileManager.renameFile as any).mock.calls.map((args: any[]) => args[0].basename);
    expect(renamedPaths.sort()).toEqual(['a', 'b']);
    expect(binaryContents.get('images/a.webp')?.byteLength).toBe(200);
    expect(binaryContents.get('images/b.webp')?.byteLength).toBe(20);
  });
});
