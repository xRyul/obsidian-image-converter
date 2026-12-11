/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return, obsidianmd/no-tfile-tfolder-cast */
// The top of the three batch windows: their title, what they work on and the warning (#564).
// How they look on a desktop, a tablet and a phone is checked in a real Obsidian by
// npm run test:batch-windows.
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
  const note = fakeTFile({ path: 'notes/未命名 2.md' });
  const folder = fakeTFolder({ path: 'notes/images', name: 'images' });
  (folder as any).children = [];
  const app = fakeApp({ vault: fakeVault({ files: [note], folders: [folder] }) as any, metadataCache: { resolvedLinks: { [note.path]: {} } } as any }) as unknown as App;
  const plugin = new ImageConverterPlugin(app, { id: 'image-converter' } as any);
  vi.spyOn(plugin as any, 'loadData').mockResolvedValue(undefined);
  await plugin.loadSettings();
  (plugin as any).supportedImageFormats = { isSupported: vi.fn(() => true) };
  (plugin as any).folderAndFilenameManagement = new FolderAndFilenameManagement(app as any, plugin.settings, { isSupported: vi.fn(() => true) } as any, {} as any);
  return { app, plugin, note };
}

const windows = {
  note: { open: (app: App, plugin: ImageConverterPlugin, note: TFile) => new ProcessCurrentNote(app, plugin, note, processor), title: 'Convert, compress and resize', subtitle: 'all images in: 未命名 2.md', warning: 'current note' },
  folder: { open: (app: App, plugin: ImageConverterPlugin) => new ProcessFolderModal(app, plugin, 'notes/images', processor), title: 'Convert, compress and resize', subtitle: 'all images in: /images', warning: 'selected folder' },
  vault: { open: (app: App, plugin: ImageConverterPlugin) => new ProcessAllVaultModal(app, plugin, processor), title: 'Convert, compress and resize all images', subtitle: 'In the vault', warning: 'in the vault' },
};
const names = Object.keys(windows) as (keyof typeof windows)[];

async function opened(name: keyof typeof windows) {
  const { app, plugin, note } = await makePlugin();
  const modal = windows[name].open(app, plugin, note);
  await modal.onOpen();
  return { modalEl: (modal as any).modalEl as HTMLElement, contentEl: (modal as any).contentEl as HTMLElement };
}

describe('the top of the batch windows', () => {
  it.each(names)('the %s window shows its title, what it works on, then the warning under them', async (name) => {
    const { contentEl } = await opened(name);
    const header = contentEl.querySelector('.image-converter-batch-header') as HTMLElement;

    expect(header).not.toBeNull();
    expect([...header.children].map((el) => `${el.tagName.toLowerCase()}.${el.className}: ${el.textContent}`)).toEqual([
      `h2.image-converter-batch-title: ${windows[name].title}`,
      `h6.image-converter-batch-subtitle: ${windows[name].subtitle}`,
    ]);
    // After the header, not in it: on its own line however the header is laid out
    const warning = header.nextElementSibling as HTMLElement;
    expect(warning.className).toBe('image-converter-batch-warning');
    expect(warning.textContent).toContain(windows[name].warning);
    expect(contentEl.querySelectorAll('.image-converter-batch-warning')).toHaveLength(1);
  });

  // Obsidian styles its own .modal-header, and on phones lays it out as a row: with that class, the
  // title, what the window works on and the warning stood side by side, a word or two per line (#564)
  it.each(names)("the %s window's own parts have none of Obsidian's classes (modal-…)", async (name) => {
    const { contentEl } = await opened(name);
    const obsidians = [...contentEl.querySelectorAll('*')].flatMap((el) => [...el.classList].filter((c) => c.startsWith('modal-')));

    expect(obsidians).toEqual([]);
  });

  it.each(names)("the %s window is styled on its content, not on Obsidian's window frame", async (name) => {
    const { modalEl, contentEl } = await opened(name);

    expect(contentEl.classList.contains('image-convert-modal')).toBe(true);
    expect(modalEl.classList.contains('image-convert-modal')).toBe(false);
  });
});
