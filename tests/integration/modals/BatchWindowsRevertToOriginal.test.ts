/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return, obsidianmd/no-tfile-tfolder-cast */
import { describe, it, expect, vi } from 'vitest';
import { App, TFile } from 'obsidian';
import ImageConverterPlugin from '../../../src/main';
import { BatchImageProcessor } from '../../../src/BatchImageProcessor';
import { FolderAndFilenameManagement } from '../../../src/FolderAndFilenameManagement';
import { ProcessAllVaultModal } from '../../../src/ProcessAllVaultModal';
import { ProcessCurrentNote } from '../../../src/ProcessCurrentNote';
import { ProcessFolderModal } from '../../../src/ProcessFolderModal';
import { fakeApp, fakeTFile, fakeTFolder, fakeVault } from '../../factories/obsidian';

const processor = {
  processImagesInNote: vi.fn(),
  processImagesInFolder: vi.fn(),
  processLinkedImagesInFolder: vi.fn(),
  processAllVaultImages: vi.fn(),
} as unknown as BatchImageProcessor;

async function makePlugin() {
  const note = fakeTFile({ path: 'notes/n.md' });
  const folder = fakeTFolder({ path: 'images', name: 'images' });
  (folder as any).children = [];
  const app = fakeApp({ vault: fakeVault({ files: [note], folders: [folder] }) as any, metadataCache: { resolvedLinks: { [note.path]: {} } } as any }) as unknown as App;
  const plugin = new ImageConverterPlugin(app, { id: 'image-converter' } as any);
  vi.spyOn(plugin as any, 'loadData').mockResolvedValue(undefined);
  await plugin.loadSettings();
  (plugin as any).supportedImageFormats = { isSupported: vi.fn(() => true) };
  (plugin as any).folderAndFilenameManagement = new FolderAndFilenameManagement(app as any, plugin.settings, { isSupported: vi.fn(() => true) } as any, {} as any);
  const save = vi.spyOn(plugin, 'saveSettings').mockResolvedValue(undefined);
  return { app, plugin, note, save };
}

const windows = {
  note: (app: App, plugin: ImageConverterPlugin, note: TFile) => new ProcessCurrentNote(app, plugin, note, processor),
  folder: (app: App, plugin: ImageConverterPlugin) => new ProcessFolderModal(app, plugin, 'images', processor),
  vault: (app: App, plugin: ImageConverterPlugin) => new ProcessAllVaultModal(app, plugin, processor),
};

const keysOf = {
  note: ['ProcessCurrentNoteRevertToOriginalIfLarger', 'ProcessCurrentNoteMinimumCompressionSavingsInKB'],
  folder: ['ProcessCurrentNoteRevertToOriginalIfLarger', 'ProcessCurrentNoteMinimumCompressionSavingsInKB'],
  vault: ['ProcessAllVaultRevertToOriginalIfLarger', 'ProcessAllVaultMinimumCompressionSavingsInKB'],
} as const;

describe('"Revert to original if larger" in the batch windows', () => {
  it.each(Object.keys(windows) as (keyof typeof windows)[])('the %s window shows it, and keeps a change with its other options', async (name) => {
    const { app, plugin, note, save } = await makePlugin();
    const [revertKey, savingsKey] = keysOf[name];
    const modal = windows[name](app, plugin, note);
    await modal.onOpen();
    const container = ((modal as any).contentEl as HTMLElement).querySelector('.revert-container') as HTMLElement;
    const savingsInput = () => container.querySelector<HTMLInputElement>('input[type="text"]');

    expect(container.textContent).toContain('Revert to original if larger');
    expect(savingsInput()).toBeNull();

    const toggle = container.querySelector('input[type="checkbox"]') as HTMLInputElement;
    toggle.checked = true;
    toggle.dispatchEvent(new Event('change'));
    await vi.waitFor(() => expect(savingsInput()).toBeTruthy());
    const input = savingsInput() as HTMLInputElement;
    input.value = '45';
    input.dispatchEvent(new Event('change'));
    await vi.waitFor(() => expect((plugin.settings as any)[savingsKey]).toBe(45));

    expect((plugin.settings as any)[revertKey]).toBe(true);
    expect(save).toHaveBeenCalled();
    // The drop/paste presets and the hidden plugin-wide values stay as they were
    expect(plugin.settings.revertToOriginalIfLarger).toBe(false);
    expect(plugin.settings.conversionPresets.every((preset) => preset.revertToOriginalIfLarger !== true)).toBe(true);
  });

  it('the note and folder windows share their value, and the vault window keeps its own', async () => {
    const { app, plugin, note } = await makePlugin();
    plugin.settings.ProcessCurrentNoteRevertToOriginalIfLarger = true;
    plugin.settings.ProcessAllVaultRevertToOriginalIfLarger = false;

    const checked = async (name: keyof typeof windows) => {
      const modal = windows[name](app, plugin, note);
      await modal.onOpen();
      return (((modal as any).contentEl as HTMLElement).querySelector('.revert-container input[type="checkbox"]') as HTMLInputElement).checked;
    };

    expect(await checked('note')).toBe(true);
    expect(await checked('folder')).toBe(true);
    expect(await checked('vault')).toBe(false);
  });
});
