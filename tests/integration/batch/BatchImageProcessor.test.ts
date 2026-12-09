/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BatchImageProcessor } from '../../../src/BatchImageProcessor';
import { fakeApp, fakeVault, fakeTFile } from '../../factories/obsidian';
import { makeImageBytesOfSize } from '../../factories/image';

function makePluginStub(overrides: any = {}) {
  return {
    settings: {
      // Current Note defaults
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
      ProcessAllVaultRevertToOriginalIfLarger: false,
      ProcessAllVaultMinimumCompressionSavingsInKB: 30,
      ProcessCurrentNoteSkipFormats: '',
      ProcessCurrentNoteskipImagesInTargetFormat: true,
      // All Vault defaults
      ProcessAllVaultconvertTo: 'webp',
      ProcessAllVaultquality: 0.8,
      ProcessAllVaultResizeModalresizeMode: 'None',
      ProcessAllVaultResizeModaldesiredWidth: 0,
      ProcessAllVaultResizeModaldesiredHeight: 0,
      ProcessAllVaultResizeModaldesiredLength: 0,
      ProcessAllVaultEnlargeOrReduce: 'Always',
      ProcessAllVaultSkipFormats: '',
      ProcessAllVaultskipImagesInTargetFormat: true,
      ...overrides.settings
    },
    supportedImageFormats: {
      isSupported: vi.fn((mime?: string, name?: string) => /\.(png|jpg|jpeg|webp)$/i.test(name || ''))
    },
    addStatusBarItem: vi.fn(() => ({ setText: vi.fn(), remove: vi.fn() })),
    ...overrides
  };
}

// Suite: Orchestration behaviors
describe('BatchImageProcessor orchestration', () => {
  let app: any;
  let note: any;
  let imgA: any;
  let imgB: any;
  let plugin: any;
  let imageProcessor: any;
  let folderAndFilenameManagement: any;

  beforeEach(() => {
    note = fakeTFile({ path: 'notes/n.md' });
    imgA = fakeTFile({ path: 'images/a.png' });
    imgB = fakeTFile({ path: 'images/b.jpg' });

    const vault = fakeVault({ files: [note, imgA, imgB] }) as any;
    vault.getMarkdownFiles = vi.fn(() => [note]);

    const metadataCache = {
      resolvedLinks: {
        [note.path]: {
          [imgA.path]: 1,
          [imgB.path]: 1
        }
      }
    };

    app = fakeApp({ vault, metadataCache }) as any;
    app.fileManager = {
      renameFile: vi.fn(async (file: any, newPath: string) => {
        await app.vault.rename(file, newPath);
      })
    };

    plugin = makePluginStub();

    imageProcessor = {
      processImage: vi.fn(async (_blob: Blob, format: string) => {
        // Return predictable bytes in the requested format
        return makeImageBytesOfSize(format, 4);
      })
    };

    folderAndFilenameManagement = {
      handleNameConflicts: vi.fn(async (_dir: string, name: string) => name)
    };
  });

  it('uses the previewed path even if a variable resolves differently later', async () => {
    app.metadataCache.resolvedLinks[note.path] = { [imgA.path]: 1 };
    app.vault.getConfig = vi.fn(() => true);
    Object.assign(plugin.settings, {
      ProcessCurrentNoteconvertTo: 'disabled', ProcessCurrentNotequality: 1,
      ProcessCurrentNoteskipImagesInTargetFormat: false,
      selectedFolderPreset: 'Folder', selectedFilenamePreset: 'Name',
      folderPresets: [{ name: 'Folder', type: 'ROOT' }],
      filenamePresets: [{ name: 'Name', skipRenamePatterns: '', conflictResolution: 'reuse' }],
    });
    Object.assign(folderAndFilenameManagement, {
      matchesPathPatterns: vi.fn(() => false), matchesPatterns: vi.fn(() => false),
      planExistingImageDestination: vi.fn().mockResolvedValueOnce('first.png').mockResolvedValue('later.png'),
      existingImageDestinationIsAvailable: vi.fn(async () => true),
    });
    const processor = new BatchImageProcessor(app, plugin, imageProcessor, folderAndFilenameManagement);
    const plan = await processor.previewNotePathPresets(note);
    expect(plan[0].originalTarget).toBe('first.png');
    expect(app.vault.createFolder).not.toHaveBeenCalled();
    await processor.processImagesInNote(note, true, plan);
    expect(app.fileManager.renameFile).toHaveBeenCalledWith(imgA, 'first.png');
    expect(imageProcessor.processImage).not.toHaveBeenCalled();
  });

  it('plans and organizes using the default folder preset', async () => {
    app.metadataCache.resolvedLinks[note.path] = { [imgA.path]: 1 };
    app.vault.getConfig = vi.fn(() => true);
    Object.assign(plugin.settings, {
      ProcessCurrentNoteconvertTo: 'disabled', ProcessCurrentNotequality: 1,
      ProcessCurrentNoteskipImagesInTargetFormat: false,
      selectedFolderPreset: 'Default', selectedFilenamePreset: 'Name',
      folderPresets: [{ name: 'Default', type: 'DEFAULT' }],
      filenamePresets: [{ name: 'Name', skipRenamePatterns: '', conflictResolution: 'reuse' }],
    });
    Object.assign(folderAndFilenameManagement, {
      matchesPathPatterns: vi.fn(() => false), matchesPatterns: vi.fn(() => false),
      planExistingImageDestination: vi.fn(async () => 'renamed.png'),
      existingImageDestinationIsAvailable: vi.fn(async () => true),
    });
    const processor = new BatchImageProcessor(app, plugin, imageProcessor, folderAndFilenameManagement);
    const plan = await processor.previewNotePathPresets(note);
    expect(plan[0].reason).toBeUndefined();
    await processor.processImagesInNote(note, true, plan);
    expect(app.fileManager.renameFile).toHaveBeenCalledWith(imgA, 'renamed.png');
  });

  it('leaves shared images and occupied destinations untouched', async () => {
    app.metadataCache.resolvedLinks[note.path] = { [imgA.path]: 1, [imgB.path]: 1 };
    app.metadataCache.resolvedLinks['other.md'] = { [imgA.path]: 1 };
    app.vault.getConfig = vi.fn(() => true);
    Object.assign(plugin.settings, {
      selectedFolderPreset: 'Folder', selectedFilenamePreset: 'Name',
      folderPresets: [{ name: 'Folder', type: 'ROOT' }],
      filenamePresets: [{ name: 'Name', skipRenamePatterns: '', conflictResolution: 'reuse' }],
    });
    Object.assign(folderAndFilenameManagement, {
      matchesPathPatterns: vi.fn(() => false), matchesPatterns: vi.fn(() => false),
      planExistingImageDestination: vi.fn(async () => 'occupied.jpg'),
      existingImageDestinationIsAvailable: vi.fn(async () => false),
    });
    const processor = new BatchImageProcessor(app, plugin, imageProcessor, folderAndFilenameManagement);
    const plan = await processor.previewNotePathPresets(note);
    expect(plan[0].reason).toContain('shared');
    expect(plan[1].reason).toContain('exists');
    await processor.processImagesInNote(note, true, plan);
    expect(app.fileManager.renameFile).not.toHaveBeenCalled();
    expect(app.vault.modifyBinary).not.toHaveBeenCalled();
  });

  it('4.2 Single file: processes, renames when format differs, writes, and updates links', async () => {
    // Only link one image
    app.metadataCache.resolvedLinks[note.path] = { [imgA.path]: 1 };

    const bip = new BatchImageProcessor(app, plugin, imageProcessor, folderAndFilenameManagement);

    await app.vault.modify(note, '![alt](images/a.png)');

    await bip.processImagesInNote(note);

    // Renamed to .webp per settings
    const newPath = 'images/a.webp';
    expect(app.vault.getAbstractFileByPath(newPath)).toBeTruthy();

    // File content updated
    expect(app.vault.modifyBinary).toHaveBeenCalled();

    // Link updated in the note
    const content = await app.vault.read(note);
    expect(content).toContain(newPath);
  });

  it('Given the metadata setting, When images in a note are processed, Then processImage receives the plugin settings', async () => {
    // The metadata setting is read from these settings. Without them, batch
    // jobs would always keep all metadata.
    app.metadataCache.resolvedLinks[note.path] = { [imgA.path]: 1 };
    plugin.settings.metadataMode = 'strip-all';
    const bip = new BatchImageProcessor(app, plugin, imageProcessor, folderAndFilenameManagement);
    await app.vault.modify(note, '![alt](images/a.png)');

    await bip.processImagesInNote(note);

    expect(imageProcessor.processImage).toHaveBeenCalledTimes(1);
    const settingsArg = imageProcessor.processImage.mock.calls[0][11];
    expect(settingsArg).toBe(plugin.settings);
    expect(settingsArg.metadataMode).toBe('strip-all');
  });

  it('4.1 Sequential processing across multiple files and progress updates', async () => {
    const bip = new BatchImageProcessor(app, plugin, imageProcessor, folderAndFilenameManagement);
    await app.vault.modify(note, '![a](images/a.png) and ![b](images/b.jpg)');

    await bip.processImagesInNote(note);

    // Ensure both were processed in sequence (renameFile called twice)
    expect(app.fileManager.renameFile).toHaveBeenCalledTimes(2);
    const calls = app.fileManager.renameFile.mock.calls.map((callArgs: any[]) => callArgs[0].basename);
    expect(calls).toEqual(['a', 'b']);

    // Progress setText called at least twice
    const status = plugin.addStatusBarItem.mock.results[0].value;
    expect(status.setText).toHaveBeenCalled();
  });

  it('4.10 Skipping rules: files in skipFormats are skipped', async () => {
    // Add a GIF which should be unsupported by supportedImageFormats but test skip list logic
    const imgC = fakeTFile({ path: 'images/c.gif' });
    app.vault.getFiles = vi.fn(() => [note, imgA, imgB, imgC]);
    app.vault.getAbstractFileByPath = vi.fn((pathArg: string) => [note, imgA, imgB, imgC].find((fileItem) => fileItem.path === pathArg) || null);
    app.metadataCache.resolvedLinks[note.path] = { [imgA.path]: 1, [imgB.path]: 1, [imgC.path]: 1 };

    plugin.settings.ProcessCurrentNoteSkipFormats = 'gif';

    const bip = new BatchImageProcessor(app, plugin, imageProcessor, folderAndFilenameManagement);
    await bip.processImagesInNote(note);

    // GIF should not be renamed
    expect(app.fileManager.renameFile).toHaveBeenCalledTimes(2);
  });

  it('4.11 Early no-op: when disabled + quality=1 + resize=None → early exit', async () => {
    plugin.settings.ProcessCurrentNoteconvertTo = 'disabled';
    plugin.settings.ProcessCurrentNotequality = 1;
    plugin.settings.ProcessCurrentNoteResizeModalresizeMode = 'None';

    const bip = new BatchImageProcessor(app, plugin, imageProcessor, folderAndFilenameManagement);
    await bip.processImagesInNote(note);

    // No processing should happen
    expect(app.fileManager.renameFile).not.toHaveBeenCalled();
    expect(app.vault.modifyBinary).not.toHaveBeenCalled();
  });

  it('4.10 Skip target format (note): when convertTo=webp and skipImagesInTargetFormat=true, webp files are skipped', async () => {
    // Add a webp image and include it in links with a png
    const imgC = fakeTFile({ path: 'images/c.webp' });
    app.vault.getFiles = vi.fn(() => [note, imgA, imgB, imgC]);
    app.vault.getAbstractFileByPath = vi.fn((pathArg: string) => [note, imgA, imgB, imgC].find((fileItem) => fileItem.path === pathArg) || null);
    app.metadataCache.resolvedLinks[note.path] = { [imgA.path]: 1, [imgC.path]: 1 };

    plugin.settings.ProcessCurrentNoteconvertTo = 'webp';
    plugin.settings.ProcessCurrentNoteskipImagesInTargetFormat = true;

    const bip = new BatchImageProcessor(app, plugin, imageProcessor, folderAndFilenameManagement);
    await bip.processImagesInNote(note);

    // Only png should be renamed; webp skipped. Assert on target path for robustness.
    const renameTargets = app.fileManager.renameFile.mock.calls.map((callArgs: any[]) => callArgs[1]);
    expect(renameTargets).toEqual(['images/a.webp']);
  });

  it('4.10b Skip target format (note): when convertTo=jpg, a .jpeg image is JPEG already, so it is not converted again or renamed (#330)', async () => {
    const imgC = fakeTFile({ path: 'images/c.jpeg' });
    app.vault.getFiles = vi.fn(() => [note, imgA, imgB, imgC]);
    app.vault.getAbstractFileByPath = vi.fn((pathArg: string) => [note, imgA, imgB, imgC].find((fileItem) => fileItem.path === pathArg) || null);
    app.metadataCache.resolvedLinks[note.path] = { [imgA.path]: 1, [imgB.path]: 1, [imgC.path]: 1 };

    plugin.settings.ProcessCurrentNoteconvertTo = 'jpg';
    plugin.settings.ProcessCurrentNoteskipImagesInTargetFormat = true;

    const bip = new BatchImageProcessor(app, plugin, imageProcessor, folderAndFilenameManagement);
    await bip.processImagesInNote(note);

    const renameTargets = app.fileManager.renameFile.mock.calls.map((callArgs: any[]) => callArgs[1]);
    expect(renameTargets).toEqual(['images/a.jpg']);
    expect(imageProcessor.processImage).toHaveBeenCalledTimes(1);
    expect(imgC.path).toBe('images/c.jpeg');
  });

  it('4.10c No processing needed (note): when convertTo=jpg with no compression or resize, .jpeg and .jpg images are left alone (#330)', async () => {
    const imgC = fakeTFile({ path: 'images/c.jpeg' });
    app.vault.getFiles = vi.fn(() => [note, imgB, imgC]);
    app.vault.getAbstractFileByPath = vi.fn((pathArg: string) => [note, imgB, imgC].find((fileItem) => fileItem.path === pathArg) || null);
    app.metadataCache.resolvedLinks[note.path] = { [imgB.path]: 1, [imgC.path]: 1 };

    plugin.settings.ProcessCurrentNoteconvertTo = 'jpg';
    plugin.settings.ProcessCurrentNotequality = 1;
    plugin.settings.ProcessCurrentNoteskipImagesInTargetFormat = false;

    const bip = new BatchImageProcessor(app, plugin, imageProcessor, folderAndFilenameManagement);
    await bip.processImagesInNote(note);

    expect(app.fileManager.renameFile).not.toHaveBeenCalled();
    expect(imageProcessor.processImage).not.toHaveBeenCalled();
    expect(imgC.path).toBe('images/c.jpeg');
  });
});

// Suite: Progress, scope, and error behaviors
describe('BatchImageProcessor — Progress, scope, and error behaviors', () => {
  let app: any;
  let note1: any;
  let note2: any;
  let imgA: any;
  let imgB: any;
  let plugin: any;
  let imageProcessor: any;
  let folderAndFilenameManagement: any;

  beforeEach(() => {
    // Arrange common vault
    note1 = fakeTFile({ path: 'notes/n1.md' });
    note2 = fakeTFile({ path: 'notes/n2.md' });
    imgA = fakeTFile({ path: 'images/a.png' });
    imgB = fakeTFile({ path: 'images/b.jpg' });

    const vault = fakeVault({ files: [note1, note2, imgA, imgB] }) as any;
    vault.getMarkdownFiles = vi.fn(() => [note1, note2]);

    const metadataCache = {
      resolvedLinks: {
        [note1.path]: { [imgA.path]: 1, [imgB.path]: 1 },
        [note2.path]: { [imgA.path]: 1 }
      }
    };

    app = fakeApp({ vault, metadataCache }) as any;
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

  it('4.3 Given multiple files, When processing runs, Then progress shows "Processing image X of N"', async () => {
    // Arrange
    const bip = new BatchImageProcessor(app, plugin, imageProcessor, folderAndFilenameManagement);
    await app.vault.modify(note1, '![a](images/a.png) and ![b](images/b.jpg)');
    vi.useFakeTimers();

    // Act
    await bip.processImagesInNote(note1);

    // Assert
    const status = plugin.addStatusBarItem.mock.results[0].value;
    const calls = status.setText.mock.calls.map((callArgs: any[]) => callArgs[0]);
    expect(calls.some((text: string) => /Processing image \d+ of 2/.test(text))).toBe(true);

    // Cleanup remove after timeout
    vi.advanceTimersByTime(5000);
    expect(status.remove).toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('4.6 Given two notes link an image, When processing current note, Then only that note\'s links are updated', async () => {
    // Arrange
    const bip = new BatchImageProcessor(app, plugin, imageProcessor, folderAndFilenameManagement);
    await app.vault.modify(note1, '![a](images/a.png)');
    await app.vault.modify(note2, '![a](images/a.png)');

    // Act
    await bip.processImagesInNote(note1);

    // Assert (note1 updated to .webp)
    const content1 = await app.vault.read(note1);
    expect(content1).toContain('images/a.webp');
    // note2 untouched
    const content2 = await app.vault.read(note2);
    expect(content2).toBe('![a](images/a.png)');
  });

  it('4.8 Given a run, When completed, Then status item removed after delay', async () => {
    const bip = new BatchImageProcessor(app, plugin, imageProcessor, folderAndFilenameManagement);
    await app.vault.modify(note1, '![a](images/a.png)');

    vi.useFakeTimers();
    await bip.processImagesInNote(note1);

    const status = plugin.addStatusBarItem.mock.results[0].value;
    expect(status.setText).toHaveBeenCalled();
    vi.advanceTimersByTime(5000);
    expect(status.remove).toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('4.8 Completion summary: shows "Finished processing X images, total time: Y seconds"', async () => {
    const bip = new BatchImageProcessor(app, plugin, imageProcessor, folderAndFilenameManagement);
    await app.vault.modify(note1, '![a](images/a.png) and ![b](images/b.jpg)');

    await bip.processImagesInNote(note1);

    const status = plugin.addStatusBarItem.mock.results[0].value;
    const calls = status.setText.mock.calls.map((callArgs: any[]) => callArgs[0]);
    expect(calls.some((text: string) => text.startsWith('Finished processing ') && text.includes(' images, total time: '))).toBe(true);
  });

  it('4.9 Given renamed file cannot be retrieved, When continuing, Then skip that file and continue others', async () => {
    // Arrange: force getAbstractFileByPath to return null for newPath once
    const originalGet = app.vault.getAbstractFileByPath;
    let failedOnce = false;
    app.vault.getAbstractFileByPath = vi.fn((path: string) => {
      if (/\.webp$/i.test(path) && !failedOnce) {
        failedOnce = true;
        return null; // simulate a single failure retrieving the first renamed file
      }
      return originalGet(path);
    });

    const bip = new BatchImageProcessor(app, plugin, imageProcessor, folderAndFilenameManagement);
    await app.vault.modify(note1, '![a](images/a.png) and ![b](images/b.jpg)');

    // Act
    await bip.processImagesInNote(note1);

    // Assert: we hit the retrieval-failure path, skipped that file, and continued processing the rest
    expect(failedOnce).toBe(true);
    expect(app.vault.modifyBinary).toHaveBeenCalledTimes(1);

    const content = await app.vault.read(note1);
    expect(content).toContain('images/a.png');
    expect(content).toContain('images/b.webp');

    // Ensure we didn't leave a broken link by keeping the original file name for the failed item
    expect(app.vault.getAbstractFileByPath('images/a.png')).toBeTruthy();
    expect(app.vault.getAbstractFileByPath('images/a.webp')).toBeNull();
    expect(app.vault.getAbstractFileByPath('images/b.webp')).toBeTruthy();
  });

  it('23.7 Per-file processing error: processImage throws -> skips that file and continues others', async () => {
    // Arrange: throw on first processImage (simulate OOM/decoder error)
    imageProcessor.processImage.mockImplementationOnce(async () => {
      throw new Error('OOM');
    });

    const bip = new BatchImageProcessor(app, plugin, imageProcessor, folderAndFilenameManagement);
    await app.vault.modify(note1, '![a](images/a.png) and ![b](images/b.jpg)');

    // Act
    await bip.processImagesInNote(note1);

    // Assert: first image stays unchanged, second is processed
    const content = await app.vault.read(note1);
    expect(content).toContain('images/a.png');
    expect(content).toContain('images/b.webp');

    expect(app.vault.modifyBinary).toHaveBeenCalledTimes(1);
    const renameTargets = app.fileManager.renameFile.mock.calls.map((callArgs: any[]) => callArgs[1]);
    expect(renameTargets).toEqual(['images/b.webp']);
  });

  it('26.3 Extremely large image read failure: readBinary throws -> skips that file and continues others', async () => {
    const originalReadBinary = app.vault.readBinary;
    let first = true;
    app.vault.readBinary = vi.fn(async (...args: any[]) => {
      if (first) {
        first = false;
        throw new Error('OOM while reading');
      }
      return originalReadBinary(...args);
    });

    const bip = new BatchImageProcessor(app, plugin, imageProcessor, folderAndFilenameManagement);
    await app.vault.modify(note1, '![a](images/a.png) and ![b](images/b.jpg)');

    await bip.processImagesInNote(note1);

    const content = await app.vault.read(note1);
    expect(content).toContain('images/a.png');
    expect(content).toContain('images/b.webp');

    expect(app.vault.modifyBinary).toHaveBeenCalledTimes(1);
    const renameTargets = app.fileManager.renameFile.mock.calls.map((callArgs: any[]) => callArgs[1]);
    expect(renameTargets).toEqual(['images/b.webp']);
  });

  it('23.8 Long operations: processing awaits each image sequentially (no concurrency)', async () => {
    let resolveFirst!: (buf: ArrayBuffer) => void;
    const firstPromise = new Promise<ArrayBuffer>((resolve) => {
      resolveFirst = resolve;
    });

    let signalFirstCalled!: () => void;
    const firstCalled = new Promise<void>((resolve) => {
      signalFirstCalled = resolve;
    });

    imageProcessor.processImage
      .mockImplementationOnce(async () => {
        signalFirstCalled();
        return firstPromise;
      })
      .mockImplementationOnce(async () => makeImageBytesOfSize('WEBP', 4));

    const bip = new BatchImageProcessor(app, plugin, imageProcessor, folderAndFilenameManagement);
    await app.vault.modify(note1, '![a](images/a.png) and ![b](images/b.jpg)');

    const runPromise = bip.processImagesInNote(note1);

    // Until the first promise resolves, the loop must not advance to the second image.
    await firstCalled;
    expect(imageProcessor.processImage).toHaveBeenCalledTimes(1);

    resolveFirst(makeImageBytesOfSize('WEBP', 4));
    await runPromise;

    expect(imageProcessor.processImage).toHaveBeenCalledTimes(2);
  });

  it('23.3 Permission denied / disk full on write: modifyBinary throws -> skips that item and continues others', async () => {
    const originalModifyBinary = app.vault.modifyBinary;
    let first = true;

    app.vault.modifyBinary = vi.fn(async (file: any, data: ArrayBuffer) => {
      if (first) {
        first = false;
        const err: any = new Error('ENOSPC: no space left on device');
        err.code = 'ENOSPC';
        throw err;
      }
      return originalModifyBinary(file, data);
    });

    const bip = new BatchImageProcessor(app, plugin, imageProcessor, folderAndFilenameManagement);
    await app.vault.modify(note1, '![a](images/a.png) and ![b](images/b.jpg)');

    await bip.processImagesInNote(note1);

    // First image should remain with original link (rename reverted); second succeeds.
    const content = await app.vault.read(note1);
    expect(content).toContain('images/a.png');
    expect(content).toContain('images/b.webp');

    expect(app.vault.modifyBinary.mock.calls.length).toBe(2);
    expect(app.vault.getAbstractFileByPath('images/a.png')).toBeTruthy();
    expect(app.vault.getAbstractFileByPath('images/a.webp')).toBeNull();
    expect(app.vault.getAbstractFileByPath('images/b.webp')).toBeTruthy();
  });

  it('23.1 External URLs are ignored: http/https image links do not trigger processing or writes', async () => {
    const bip = new BatchImageProcessor(app, plugin, imageProcessor, folderAndFilenameManagement);
    await app.vault.modify(note1, '![ext](https://example.com/a.png) and ![ext2](http://example.com/b.jpg)');
    app.metadataCache.resolvedLinks[note1.path] = {};
    await bip.processImagesInNote(note1);
    expect(app.fileManager.renameFile).not.toHaveBeenCalled();
    expect(app.vault.modifyBinary).not.toHaveBeenCalled();
  });

  it('23.2 Missing file: unresolved link is skipped and remaining items continue', async () => {
    const bip = new BatchImageProcessor(app, plugin, imageProcessor, folderAndFilenameManagement);
    const missingPath = 'images/missing.png';
    app.metadataCache.resolvedLinks[note1.path] = { [missingPath]: 1, [imgA.path]: 1 };
    await app.vault.modify(note1, '![m](images/missing.png) and ![a](images/a.png)');
    await bip.processImagesInNote(note1);
    expect(app.fileManager.renameFile).toHaveBeenCalledTimes(1);
    const renameTargets = app.fileManager.renameFile.mock.calls.map((callArgs: any[]) => callArgs[1]);
    expect(renameTargets).toEqual(['images/a.webp']);
  });

  it('23.5 Duplicate references: same image referenced twice processed once', async () => {
    const bip = new BatchImageProcessor(app, plugin, imageProcessor, folderAndFilenameManagement);
    app.metadataCache.resolvedLinks[note1.path] = { [imgA.path]: 2 };
    await app.vault.modify(note1, '![a](images/a.png) and ![a2](images/a.png)');
    await bip.processImagesInNote(note1);
    expect(app.fileManager.renameFile).toHaveBeenCalledTimes(1);
    const renameTargets = app.fileManager.renameFile.mock.calls.map((callArgs: any[]) => callArgs[1]);
    expect(renameTargets).toEqual(['images/a.webp']);
  });

});
