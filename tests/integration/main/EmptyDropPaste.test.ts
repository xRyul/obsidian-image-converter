/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Notice, Platform } from 'obsidian';
import ImageConverterPlugin from '../../../src/main';
import { fakeApp, fakeVault, fakeTFile, fakePluginManifest } from '../../factories/obsidian';
import { makeImageBytesOfSize } from '../../factories/image';

// On Windows the clipboard can give a screenshot as an empty file (#398).
// Saving it left a 0-byte image behind a broken link, and no word of it.

const PASTE_NOTICE = 'The pasted image is empty (0 bytes), so it was not saved. Paste again, or take the screenshot again.';

/** A plugin that turns any image into a 12-byte WEBP, with no window and a fixed destination. */
async function makePlugin() {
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
  // A new array: the presets of DEFAULT_SETTINGS are shared between tests
  settings.conversionPresets = [{ ...settings.conversionPresets[0], name: 'Webp', outputFormat: 'WEBP', revertToOriginalIfLarger: false }];
  settings.selectedConversionPreset = 'Webp';

  const linkFormatter = { formatLink: vi.fn(async () => '![](/mock)') };
  const imageProcessor = { processImage: vi.fn(async () => makeImageBytesOfSize('WEBP', 12)) };
  (plugin as any).linkFormatter = linkFormatter;
  (plugin as any).imageProcessor = imageProcessor;
  let saved = 0;
  vi.spyOn((plugin as any).folderAndFilenameManagement, 'determineDestination')
    .mockImplementation(async () => ({ destinationPath: 'images', newFilename: `a${++saved}.webp` }));
  return { app, plugin, linkFormatter, imageProcessor };
}

const emptyImage = (name = 'image.png') => new File([], name, { type: 'image/png' });
const image = (name = 'image.png') => new File([new Uint8Array(1024)], name, { type: 'image/png' });
const editor = () => ({ posAtMouse: () => ({ line: 0, ch: 0 }), getCursor: () => ({ line: 0, ch: 0 }), replaceRange: vi.fn(), setCursor: vi.fn() }) as any;

async function paste(plugin: ImageConverterPlugin, files: File[]) {
  const items = files.map((file) => ({ kind: 'file', type: file.type, file }));
  await (plugin as any).handlePaste(items, editor(), { line: 0, ch: 0 });
}

async function drop(plugin: ImageConverterPlugin, files: File[]) {
  const data = files.map((file) => ({ name: file.name, type: file.type, file }));
  await (plugin as any).handleDrop(data, editor(), new Event('drop'), { line: 0, ch: 0 });
}

function notices(): { message: string; timeout?: number }[] {
  return (Notice as any).instances as { message: string; timeout?: number }[];
}

describe('An empty image on drop or paste (#398)', () => {
  let originalMobile: boolean;

  beforeEach(() => {
    notices().length = 0;
    originalMobile = Platform.isMobile;
    Platform.isMobile = false;
  });

  afterEach(() => {
    Platform.isMobile = originalMobile;
  });

  it('Given the clipboard gives an empty image, When it is pasted, Then nothing is saved and a notice stays until clicked', async () => {
    const { app, plugin, linkFormatter, imageProcessor } = await makePlugin();

    await paste(plugin, [emptyImage()]);

    expect(imageProcessor.processImage).not.toHaveBeenCalled();
    expect(app.vault.createBinary).not.toHaveBeenCalled();
    expect(linkFormatter.formatLink).not.toHaveBeenCalled();
    expect(notices()).toEqual([expect.objectContaining({ message: PASTE_NOTICE, timeout: 0 })]);
  });

  it('Given an empty file, When it is dropped, Then nothing is saved and the notice names it', async () => {
    const { app, plugin, linkFormatter } = await makePlugin();

    await drop(plugin, [emptyImage('slide.png')]);

    expect(app.vault.createBinary).not.toHaveBeenCalled();
    expect(linkFormatter.formatLink).not.toHaveBeenCalled();
    expect(notices()).toEqual([expect.objectContaining({ message: '"slide.png" is empty (0 bytes), so it was not saved.', timeout: 0 })]);
  });

  it.each([
    ['paste', paste],
    ['drop', drop],
  ])('Given an empty image and one with bytes, When both come in one %s, Then only the one with bytes is saved', async (_name, handle) => {
    const { app, plugin, linkFormatter } = await makePlugin();

    await handle(plugin, [emptyImage('empty.png'), image('full.png')]);

    expect(app.vault.createBinary).toHaveBeenCalledTimes(1);
    expect(linkFormatter.formatLink).toHaveBeenCalledTimes(1);
    expect(notices().filter((notice) => notice.message.includes('0 bytes'))).toHaveLength(1);
  });

  it('Given the clipboard gives an empty image, When it is pasted into a note, Then Obsidian does not save it either', async () => {
    const { app } = await makePlugin();
    const calls = (app.workspace.on as any).mock.calls as any[];
    const handler = calls.find((callArgs) => callArgs[0] === 'editor-paste')[1] as (...args: any[]) => Promise<void>;
    const file = emptyImage();
    const event = {
      defaultPrevented: false,
      clipboardData: {
        items: [{ kind: 'file', type: 'image/png', getAsFile: () => file }],
        getData: () => '',
      },
      preventDefault: vi.fn(),
    };

    await handler(event, editor());

    // Left to Obsidian, the empty image would be saved as a 0-byte file
    expect(event.preventDefault).toHaveBeenCalled();
    expect(app.vault.createBinary).not.toHaveBeenCalled();
    expect(notices().map((notice) => notice.message)).toEqual([PASTE_NOTICE]);
  });
});
