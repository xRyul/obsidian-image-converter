/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call */
import { describe, it, expect, vi, afterEach } from 'vitest';
import ImageConverterPlugin from '../../../src/main';
import { ConfirmDialog } from '../../../src/settings/modals/ConfirmDialog';
import { PresetSelectionModal } from '../../../src/PresetSelectionModal';
import { fakeApp, fakeVault, fakeTFile, fakePluginManifest } from '../../factories/obsidian';
import { makeImageBytesOfSize } from '../../factories/image';

// {counter:N} reserves the name it gives an image until that image is saved, so images saved at
// the same time each take a number. An image whose dialog is cancelled is not saved: the drop or
// paste goes on with the others, finishes, and frees each name.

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

describe('{counter:N} reservations in a drop or paste', () => {
  // A drop and a paste of two images, as each handler gets them
  const drop = (plugin: any) => plugin.handleDrop([png('a.png'), png('b.png')], editor(), new Event('drop') as any, { line: 0, ch: 0 });
  const paste = (plugin: any) => plugin.handlePaste([png('a.png'), png('b.png')].map(({ type, file }) => ({ kind: 'file', type, file })), editor(), { line: 0, ch: 0 });

  it.each([['drop', drop], ['paste', paste]])('frees the name of an image once it is saved, when another image of the %s has its dialog cancelled', async (_how, handle) => {
    const { app, note, plugin } = await makePlugin('ask');
    // The first image's "Show Preset Selection Modal?" is cancelled: closing a dialog calls its
    // onClose, as Obsidian's Modal.close does. The second's is answered Yes, and its preset
    // dialog applied with the selected presets.
    let asked = 0;
    vi.spyOn(ConfirmDialog.prototype, 'open').mockImplementation(function (this: any) {
      asked += 1;
      if (asked === 1) this.onClose();
      else this.callback();
    });
    vi.spyOn(PresetSelectionModal.prototype, 'open').mockImplementation(function (this: any) {
      this.onApply(this.selectedConversionPreset, this.selectedFilenamePreset, this.selectedFolderPreset, this.selectedLinkFormatPreset, this.selectedResizePreset);
    });

    // The cancelled image doesn't keep the drop or paste from finishing
    await handle(plugin);
    expect((app.vault.createBinary as any).mock.calls.map((call: any[]) => call[0])).toEqual(['Images/Note-001.webp']);

    // The saved image is deleted: its number is free again, as no other image holds it
    expect(await nextNumber(plugin, note)).toBe(1);
  });

  it.each([['drop', drop], ['paste', paste]])('a %s finishes when an image\'s preset window is closed without Apply, and saves the others', async (_how, handle) => {
    const { app, plugin } = await makePlugin('never');
    (plugin as any).settings.modalBehavior = 'always';
    // The first image's preset window is closed without Apply, the second's applied
    let shown = 0;
    vi.spyOn(PresetSelectionModal.prototype, 'open').mockImplementation(function (this: any) {
      shown += 1;
      if (shown === 1) this.onClose();
      else this.onApply(this.selectedConversionPreset, this.selectedFilenamePreset, this.selectedFolderPreset, this.selectedLinkFormatPreset, this.selectedResizePreset);
    });
    await handle(plugin);
    expect((app.vault.createBinary as any).mock.calls.map((call: any[]) => call[0])).toEqual(['Images/Note-001.webp']);
  });

  it('frees every name once a drop of two images is saved', async () => {
    const { app, note, plugin } = await makePlugin('never');
    await (plugin as any).handleDrop([png('a.png'), png('b.png')], editor(), new Event('drop') as any, { line: 0, ch: 0 });
    expect((app.vault.createBinary as any).mock.calls.map((call: any[]) => call[0]).sort()).toEqual(['Images/Note-001.webp', 'Images/Note-002.webp']);
    expect(await nextNumber(plugin, note)).toBe(1);
  });
});
