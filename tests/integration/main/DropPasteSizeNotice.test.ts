/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Notice } from 'obsidian';
import ImageConverterPlugin from '../../../src/main';
import { fakeApp, fakeVault, fakeTFile, fakePluginManifest } from '../../factories/obsidian';
import { makeImageBytesOfSize } from '../../factories/image';

/** A plugin that turns a.png (1 KB) into a 12-byte WEBP, with no window and a fixed destination. */
async function makePlugin(showSizeChange: boolean) {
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
  settings.showSpaceSavedNotification = showSizeChange;
  // A new array: the presets of DEFAULT_SETTINGS are shared between tests
  settings.conversionPresets = [{ ...settings.conversionPresets[0], name: 'Webp', outputFormat: 'WEBP', revertToOriginalIfLarger: false }];
  settings.selectedConversionPreset = 'Webp';

  (plugin as any).linkFormatter = { formatLink: vi.fn(async () => '![](/mock)') };
  (plugin as any).imageProcessor = { processImage: vi.fn(async () => makeImageBytesOfSize('WEBP', 12)) };
  vi.spyOn((plugin as any).folderAndFilenameManagement, 'determineDestination')
    .mockImplementation(async () => ({ destinationPath: 'images', newFilename: 'a.webp' }));
  return { app, plugin };
}

const image = () => new File([new Uint8Array(1024)], 'a.png', { type: 'image/png' });
const editor = () => ({ posAtMouse: () => ({ line: 0, ch: 0 }), getCursor: () => ({ line: 0, ch: 0 }), replaceRange: vi.fn(), setCursor: vi.fn() }) as any;

async function drop(plugin: ImageConverterPlugin) {
  await (plugin as any).handleDrop([{ name: 'a.png', type: 'image/png', file: image() }], editor(), new Event('drop'), { line: 0, ch: 0 });
}

async function paste(plugin: ImageConverterPlugin) {
  await (plugin as any).handlePaste([{ kind: 'file', type: 'image/png', file: image() }], editor(), { line: 0, ch: 0 });
}

/** The notices that give an image's size before and after, such as "1.0 KB → 12 bytes (-98.8%)". */
function sizeNotices(): string[] {
  return ((Notice as any).instances as { message: string }[])
    .map((notice) => notice.message)
    .filter((message) => / → .*%\)$/.test(message));
}

describe('"Show size change" in the Drop/paste settings', () => {
  beforeEach(() => {
    ((Notice as any).instances as unknown[]).length = 0;
  });

  it.each([
    ['drop', drop],
    ['paste', paste],
  ])('Given it is on, When an image is converted on %s, Then its size before and after is shown', async (_name, handle) => {
    const { app, plugin } = await makePlugin(true);

    await handle(plugin);

    expect(app.vault.createBinary).toHaveBeenCalledTimes(1);
    expect(sizeNotices()).toEqual(['1.0 KB → 12 bytes (-98.8%)']);
  });

  it.each([
    ['drop', drop],
    ['paste', paste],
  ])('Given it is off, When an image is converted on %s, Then no size is shown', async (_name, handle) => {
    const { app, plugin } = await makePlugin(false);

    await handle(plugin);

    expect(app.vault.createBinary).toHaveBeenCalledTimes(1);
    expect(sizeNotices()).toEqual([]);
  });
});
