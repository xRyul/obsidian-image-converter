/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Notice } from 'obsidian';
import ImageConverterPlugin from '../../../src/main';
import { fakeApp, fakeVault, fakeTFile, fakePluginManifest } from '../../factories/obsidian';
import { makeImageBytesOfSize } from '../../factories/image';

// Obsidian leaves a folder whose name starts with a dot out of the vault, unless a plugin such as
// Unhide shows it. An image saved there is written, but createBinary gives null instead of a file,
// and saving failed with "Cannot read properties of null (reading 'path')" (#305). It now says why.

/** A plugin that turns any image into a 12-byte WEBP, with no window, saving to `folder`. */
async function makePlugin(folder: string) {
  const note = fakeTFile({ path: 'Notes/n.md', name: 'n.md', extension: 'md' });
  const vault = fakeVault({ files: [note] }) as any;
  const app = fakeApp({ vault, metadataCache: { resolvedLinks: { [note.path]: {} } as any } }) as any;
  (app.workspace.getActiveFile as any) = vi.fn(() => note);

  const plugin = new ImageConverterPlugin(app as any, fakePluginManifest({ id: 'image-converter' }));
  vi.spyOn(plugin as any, 'loadData').mockResolvedValue(undefined);
  await plugin.loadSettings();
  await plugin.onload();

  const { settings } = plugin as any;
  settings.modalBehavior = 'never';
  settings.showSpaceSavedNotification = false;
  // A new array: the presets of DEFAULT_SETTINGS are shared between tests
  settings.conversionPresets = [{ ...settings.conversionPresets[0], name: 'Webp', outputFormat: 'WEBP', revertToOriginalIfLarger: false, skipConversionPatterns: '' }];
  settings.selectedConversionPreset = 'Webp';

  const linkFormatter = { formatLink: vi.fn(async () => '![](/mock)') };
  (plugin as any).linkFormatter = linkFormatter;
  (plugin as any).imageProcessor = { processImage: vi.fn(async () => makeImageBytesOfSize('WEBP', 12)) };
  vi.spyOn((plugin as any).folderAndFilenameManagement, 'determineDestination')
    .mockImplementation(async () => ({ destinationPath: folder, newFilename: 'photo.webp' }));
  vi.spyOn((plugin as any).folderAndFilenameManagement, 'ensureFolderExists').mockResolvedValue(undefined);
  return { app, plugin, settings, linkFormatter };
}

const image = (name = 'photo.png') => new File([new Uint8Array(1024)], name, { type: 'image/png' });
const editor = () => ({ posAtMouse: () => ({ line: 0, ch: 0 }), getCursor: () => ({ line: 0, ch: 0 }), replaceRange: vi.fn(), setCursor: vi.fn() }) as any;

const save = {
  paste: (plugin: ImageConverterPlugin) => (plugin as any).handlePaste([{ kind: 'file', type: 'image/png', file: image() }], editor(), { line: 0, ch: 0 }),
  drop: (plugin: ImageConverterPlugin) => (plugin as any).handleDrop([{ name: 'photo.png', type: 'image/png', file: image() }], editor(), new Event('drop'), { line: 0, ch: 0 }),
};

const notices = (): { message: string; timeout?: number }[] => (Notice as any).instances;

describe('An image saved to a folder Obsidian hides (#305)', () => {
  beforeEach(() => {
    (Notice as any).instances = [];
  });

  describe.each(['paste', 'drop'] as const)('on %s', (how) => {
    it.each([
      ['.image', '.image'],
      ['Attachments/.Note.assets/2026', 'Attachments/.Note.assets'],
    ])('saving to %s says the folder is hidden, instead of failing on null', async (folder, hidden) => {
      const { app, plugin, linkFormatter } = await makePlugin(folder);
      vi.mocked(app.vault.createBinary).mockResolvedValue(null);

      await save[how](plugin);

      expect(linkFormatter.formatLink).not.toHaveBeenCalled();
      const messages = notices().map((notice) => notice.message);
      expect(messages).toEqual([
        `"photo.webp" was saved to "${hidden}", but Obsidian hides folders whose names start with a dot, so it can't be linked in the note. Save images to another folder, or turn on a plugin that shows hidden folders, such as Unhide.`,
      ]);
      expect(notices()[0].timeout).toBe(15000);
    });

    it('the original, when it is kept, says so too', async () => {
      const { app, plugin, settings, linkFormatter } = await makePlugin('.image');
      // A converted image no smaller than the original keeps the original
      settings.conversionPresets[0].revertToOriginalIfLarger = true;
      (plugin as any).imageProcessor.processImage = vi.fn(async () => makeImageBytesOfSize('WEBP', 4096));
      vi.mocked(app.vault.createBinary).mockResolvedValue(null);

      await save[how](plugin);

      expect(app.vault.createBinary).toHaveBeenCalledWith('.image/photo.png', expect.anything());
      expect(linkFormatter.formatLink).not.toHaveBeenCalled();
      expect(notices().map((notice) => notice.message).join(' | ')).toContain('"photo.png" was saved to ".image", but Obsidian hides folders');
    });

    it('a skipped conversion says so too', async () => {
      const { app, plugin, settings, linkFormatter } = await makePlugin('.image');
      settings.conversionPresets[0].skipConversionPatterns = '*.png';
      vi.mocked(app.vault.createBinary).mockResolvedValue(null);

      await save[how](plugin);

      expect(linkFormatter.formatLink).not.toHaveBeenCalled();
      const messages = notices().map((notice) => notice.message);
      expect(messages.join(' | ')).toContain('"photo.webp" was saved to ".image", but Obsidian hides folders');
      expect(messages.join(' | ')).not.toContain('unexpected error');
    });

    it('with a plugin that shows hidden folders, the image is linked as any other', async () => {
      const { app, plugin, linkFormatter } = await makePlugin('.image');
      vi.mocked(app.vault.createBinary).mockImplementation(async (path: string) => fakeTFile({ path }) as any);

      await save[how](plugin);

      expect(linkFormatter.formatLink).toHaveBeenCalledWith('.image/photo.webp', expect.anything(), expect.anything(), expect.anything(), expect.anything(), '');
      expect(notices()).toEqual([]);
    });

    it('a file Obsidian leaves out for another reason gets a plainer notice', async () => {
      const { app, plugin, linkFormatter } = await makePlugin('images');
      vi.mocked(app.vault.createBinary).mockResolvedValue(null);

      await save[how](plugin);

      expect(linkFormatter.formatLink).not.toHaveBeenCalled();
      expect(notices().map((notice) => notice.message)).toEqual([
        '"photo.webp" was saved to "images/photo.webp", but Obsidian did not add it to the vault, so it can\'t be linked in the note.',
      ]);
    });
  });
});
