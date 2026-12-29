/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call */
import { describe, it, expect, vi } from 'vitest';
import ImageConverterPlugin from '../../../src/main';
import { fakeApp, fakeVault, fakeTFile, fakePluginManifest } from '../../factories/obsidian';
import { makeImageBytesOfSize } from '../../factories/image';

// Images saved at the same time find the same name free, as none of them is in the vault yet
describe('Images that get the same name while others are being saved', () => {
  // Pastes two images named image.png, each time paste() is called, with a preset that names them all "same"
  async function setup(conflictResolution: string, thereBefore: string[] = []) {
    const note = fakeTFile({ path: 'Notes/n.md', name: 'n.md', extension: 'md' });
    const there = thereBefore.map((path) => fakeTFile({ path, name: path.split('/').pop(), extension: 'webp' }));
    const app = fakeApp({ vault: fakeVault({ files: [note, ...there] }) as any, metadataCache: { resolvedLinks: { [note.path]: {} } as any } }) as any;
    app.workspace.getActiveFile = vi.fn(() => note);
    const plugin = new ImageConverterPlugin(app, fakePluginManifest({ id: 'image-converter' })) as any;
    vi.spyOn(plugin, 'loadData').mockResolvedValue(undefined);
    await plugin.loadSettings();
    await plugin.onload();
    Object.assign(plugin.settings, {
      modalBehavior: 'never',
      filenamePresets: [{ name: 'Same', customTemplate: 'same', skipRenamePatterns: '', conflictResolution }],
      selectedFilenamePreset: 'Same',
      selectedConversionPreset: 'WEBP (75, no resizing)',
      folderPresets: [{ type: 'CUSTOM', name: 'Images', customTemplate: 'Images' }],
      selectedFolderPreset: 'Images',
    });

    // As in Obsidian, a path that is taken when the file is written is an error
    app.vault.adapter.exists = vi.fn(async (path: string) => app.vault.getAbstractFileByPath(path) !== null);
    const { createBinary } = app.vault;
    const created: string[] = [];
    app.vault.createBinary = vi.fn(async (path: string, data: ArrayBuffer) => {
      if (app.vault.getAbstractFileByPath(path)) throw new Error('File already exists.');
      created.push(path);
      return createBinary(path, data);
    });

    // Each image is done sooner than the one before
    let delay = 20;
    plugin.imageProcessor = {
      processImage: vi.fn(async () => {
        delay -= 4;
        await new Promise((resolve) => setTimeout(resolve, delay));
        return makeImageBytesOfSize('WEBP', 16);
      }),
    };
    plugin.showSizeComparisonNotification = vi.fn();
    plugin.linkFormatter = { formatLink: vi.fn(async (path: string) => `(${path})`) };
    const inserted: string[] = [];
    const editor = { getCursor: () => ({ line: 0, ch: 0 }), getLine: () => '', lineCount: () => 1, setCursor: vi.fn(), replaceRange: (text: string) => inserted.push(text) };
    const items = [1, 2].map((size) => ({ kind: 'file', type: 'image/png', file: new File([new Uint8Array(size)], 'image.png', { type: 'image/png' }) }));
    const paste = () => plugin.handlePaste(items, editor, { line: 0, ch: 0 });
    return { plugin, paste, inserted, created };
  }

  it.each(['increment', 'reuse'])('Given "%s", When images are pasted twice at once, Then each is saved and linked', async (rule) => {
    const { plugin, paste, inserted, created } = await setup(rule);
    await Promise.all([paste(), paste()]);
    const all = ['Images/same-1.webp', 'Images/same-2.webp', 'Images/same-3.webp', 'Images/same.webp'];
    expect([...created].sort()).toEqual(all);
    expect(inserted.join('').match(/[^()]+/g)?.sort()).toEqual(all);
    // No name stays taken once its image is saved
    expect(plugin.folderAndFilenameManagement.pendingPaths.size).toBe(0);
  });

  it('Given "reuse" and a file of that name there before, When images are pasted, Then that file is linked and none is saved', async () => {
    const { paste, inserted, created } = await setup('reuse', ['Images/same.webp']);
    await paste();
    expect(created).toEqual([]);
    expect(inserted).toEqual(['(Images/same.webp)(Images/same.webp)']);
  });
});
