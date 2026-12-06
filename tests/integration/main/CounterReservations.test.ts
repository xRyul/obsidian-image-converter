/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call */
import { describe, it, expect, vi, afterEach } from 'vitest';
import ImageConverterPlugin from '../../../src/main';
import { fakeApp, fakeVault, fakeTFile, fakePluginManifest } from '../../factories/obsidian';
import { makeImageBytesOfSize } from '../../factories/image';

// {counter:N} reserves the name it gives an image until that image is saved, so images saved at
// the same time each take a number, and frees it then.

async function makePlugin(modalBehavior: 'ask' | 'never') {
  const note = fakeTFile({ path: 'Notes/Note.md', name: 'Note.md', extension: 'md' });
  const vault = fakeVault({ files: [note] }) as any;
  const app = fakeApp({ vault, metadataCache: { resolvedLinks: { [note.path]: {} } as any } }) as any;
  (app.workspace.getActiveFile as any) = vi.fn(() => note);

  const plugin = new ImageConverterPlugin(app as any, fakePluginManifest({ id: 'image-converter' }));
  vi.spyOn(plugin as any, 'loadData').mockResolvedValue(undefined);
  await plugin.loadSettings();
  await plugin.onload();

  const { settings } = plugin as any;
  settings.modalBehavior = modalBehavior;
  settings.folderPresets.push({ type: 'CUSTOM', name: 'Images', customTemplate: 'Images' });
  settings.selectedFolderPreset = 'Images';
  settings.filenamePresets.push({ name: 'Counter', customTemplate: '{notename}-{counter:001}', skipRenamePatterns: '', conflictResolution: 'increment' });
  settings.selectedFilenamePreset = 'Counter';
  (plugin as any).linkFormatter = { formatLink: vi.fn(async () => '![](/mock)') };
  (plugin as any).imageProcessor = { processImage: vi.fn(async () => makeImageBytesOfSize('WEBP', 16)) } as any;
  (plugin as any).showSizeComparisonNotification = vi.fn();
  return { app, note, plugin };
}

const editor = () => ({ posAtMouse: () => ({ line: 0, ch: 0 }), replaceRange: vi.fn(), setCursor: vi.fn(), getCursor: () => ({ line: 0, ch: 0 }) }) as any;
const png = (name: string) => {
  const file = new File([new Uint8Array(32).map((_, i) => i)], name, { type: 'image/png' });
  return { name, type: 'image/png', file };
};
// The next number for the note's images, from the images the vault's Images folder has (none
// here: the fake vault's folders don't list the files saved) and the names still reserved
const nextNumber = (plugin: any, note: any) => plugin.folderAndFilenameManagement.nextCounter(
  '{notename}-{counter:001}',
  { file: new File([new Uint8Array([1])], 'x.png', { type: 'image/png' }), activeFile: note },
  'Images',
);

afterEach(() => {
  vi.restoreAllMocks();
});

describe('{counter:N} reservations in a drop', () => {
  it('frees every name once a drop of two images is saved', async () => {
    const { app, note, plugin } = await makePlugin('never');
    await (plugin as any).handleDrop([png('a.png'), png('b.png')], editor(), new Event('drop') as any, { line: 0, ch: 0 });
    expect((app.vault.createBinary as any).mock.calls.map((call: any[]) => call[0]).sort()).toEqual(['Images/Note-001.webp', 'Images/Note-002.webp']);
    expect(await nextNumber(plugin, note)).toBe(1);
  });
});
