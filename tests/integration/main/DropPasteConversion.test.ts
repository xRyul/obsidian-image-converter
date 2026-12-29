/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Notice, Platform } from 'obsidian';
import ImageConverterPlugin from '../../../src/main';
import { AddImageWindow } from '../../../src/window/AddImageWindow';
import { fakeApp, fakeVault, fakeTFile, fakePluginManifest } from '../../factories/obsidian';
import { makeImageBytesOfSize } from '../../factories/image';

// Conversion turned off with "Toggle conversion on drop/paste", or "Skip conversion for next drop/paste", saves a dropped or pasted image
// as it is: its own bytes and extension, but still in the folder and under the name its presets
// give it, with the link its link format gives it.

const PATTERN_NOTICE = 'Skipped conversion of image "skip-me.png" due to skip pattern match in the conversion preset.';

/** A plugin that saves to "Images" as "{notename}-{imagename}" and converts to WEBP, with no window. */
async function makePlugin() {
  const note = fakeTFile({ path: 'Notes/Note.md', name: 'Note.md', extension: 'md' });
  const vault = fakeVault({ files: [note] }) as any;
  const app = fakeApp({ vault, metadataCache: { resolvedLinks: { [note.path]: {} } as any } }) as any;
  (app.workspace.getActiveFile as any) = vi.fn(() => note);

  const plugin = new ImageConverterPlugin(app as any, fakePluginManifest({ id: 'image-converter' }));
  vi.spyOn(plugin as any, 'loadData').mockResolvedValue(undefined);
  vi.spyOn(plugin as any, 'saveData').mockResolvedValue(undefined);
  await plugin.loadSettings();
  await plugin.onload();

  const { settings } = plugin as any;
  settings.modalBehavior = 'never';
  settings.folderPresets.push({ type: 'CUSTOM', name: 'Images', customTemplate: 'Images' });
  settings.selectedFolderPreset = 'Images';
  settings.filenamePresets.push({ name: 'Shot', customTemplate: '{notename}-{imagename}', skipRenamePatterns: '', conflictResolution: 'increment' });
  settings.selectedFilenamePreset = 'Shot';
  // A new array: the presets of DEFAULT_SETTINGS are shared between tests
  settings.conversionPresets = [{
    ...settings.conversionPresets[0],
    name: 'Webp',
    outputFormat: 'WEBP',
    quality: 75,
    revertToOriginalIfLarger: false,
    skipConversionPatterns: 'skip-me.png',
  }];
  settings.selectedConversionPreset = 'Webp';

  const linkFormatter = { formatLink: vi.fn(async (path: string) => `![[${path}]]`) };
  const imageProcessor = { processImage: vi.fn(async () => makeImageBytesOfSize('WEBP', 12)) };
  (plugin as any).linkFormatter = linkFormatter;
  (plugin as any).imageProcessor = imageProcessor;
  (plugin as any).showSizeComparisonNotification = vi.fn();
  return { app, plugin, linkFormatter, imageProcessor };
}

const pngBytes = [137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3];
const png = (name = 'image.png') => new File([new Uint8Array(pngBytes)], name, { type: 'image/png' });
const editor = () => ({ posAtMouse: () => ({ line: 0, ch: 0 }), getCursor: () => ({ line: 0, ch: 0 }), replaceRange: vi.fn(), setCursor: vi.fn() }) as any;

async function paste(plugin: ImageConverterPlugin, files: File[], skipConversion?: boolean) {
  const items = files.map((file) => ({ kind: 'file', type: file.type, file }));
  await (plugin as any).handlePaste(items, editor(), { line: 0, ch: 0 }, skipConversion);
}

async function drop(plugin: ImageConverterPlugin, files: File[], skipConversion?: boolean) {
  const data = files.map((file) => ({ name: file.name, type: file.type, file }));
  await (plugin as any).handleDrop(data, editor(), new Event('drop'), { line: 0, ch: 0 }, skipConversion);
}

/** The path and bytes of each image saved, in order. */
function saved(app: any): { path: string; bytes: number[] }[] {
  return (app.vault.createBinary as any).mock.calls.map(([path, data]: [string, ArrayBuffer]) => ({
    path,
    bytes: Array.from(new Uint8Array(data)),
  }));
}

function noticeMessages(): string[] {
  return ((Notice as any).instances as { message: string }[]).map((notice) => notice.message);
}

describe('Saving a dropped or pasted image without conversion', () => {
  let originalMobile: boolean;

  beforeEach(() => {
    (Notice as any).instances.length = 0;
    originalMobile = Platform.isMobile;
    Platform.isMobile = false;
  });

  afterEach(() => {
    Platform.isMobile = originalMobile;
    vi.restoreAllMocks();
  });

  it.each([['pasted', paste], ['dropped', drop]] as const)('Given conversion is on, When an image is %s, Then it is converted to WEBP', async (_how, handle) => {
    const { app, plugin, imageProcessor } = await makePlugin();

    await handle(plugin, [png()]);

    expect(imageProcessor.processImage).toHaveBeenCalledTimes(1);
    expect(saved(app).map(({ path }) => path)).toEqual(['Images/Note-image.webp']);
  });

  it.each([['pasted', paste], ['dropped', drop]] as const)('Given a preset with no conversion but a resize, When an image is %s, Then the quality left from another format is not applied', async (_how, handle) => {
    const { plugin, imageProcessor } = await makePlugin();
    Object.assign((plugin as any).settings.conversionPresets[0], { outputFormat: 'NONE', quality: 75, resizeMode: 'Width', desiredWidth: 100 });

    await handle(plugin, [png()]);

    expect((imageProcessor.processImage.mock.calls as unknown[][])[0].slice(1, 5)).toEqual(['NONE', 1, 1, 'Width']);
  });

  it.each([['pasted', paste], ['dropped', drop]] as const)('Given conversion is off, When an image is %s, Then it is saved as it is, in its preset folder, under its preset name, with its link', async (_how, handle) => {
    const { app, plugin, imageProcessor, linkFormatter } = await makePlugin();
    (plugin as any).settings.enableDropPasteConversion = false;

    await handle(plugin, [png()]);

    expect(imageProcessor.processImage).not.toHaveBeenCalled();
    expect(saved(app)).toEqual([{ path: 'Images/Note-image.png', bytes: pngBytes }]);
    expect(linkFormatter.formatLink).toHaveBeenCalledWith('Images/Note-image.png', expect.anything(), expect.anything(), expect.anything(), expect.anything(), '');
    expect((plugin as any).showSizeComparisonNotification).not.toHaveBeenCalled();
    expect(noticeMessages()).toEqual([]);
  });

  it.each([['paste', paste], ['drop', drop]] as const)('Given the %s is skipped, When it holds two images, Then both are saved as they are, and the next one is converted again', async (how, handle) => {
    const { app, plugin, imageProcessor } = await makePlugin();

    await handle(plugin, [png('a.png'), png('b.png')], true);

    expect(imageProcessor.processImage).not.toHaveBeenCalled();
    const skipped = saved(app);
    expect(skipped.map(({ path }) => path).sort()).toEqual(['Images/Note-a.png', 'Images/Note-b.png']);
    expect(skipped.every(({ bytes }) => bytes.join() === pngBytes.join())).toBe(true);

    await handle(plugin, [png('c.png')]);

    expect(imageProcessor.processImage).toHaveBeenCalledTimes(1);
    expect(saved(app).at(-1)!.path, how).toMatch(/\.webp$/);
  });

  it('Given an image the conversion preset\'s skip pattern names, When it is pasted, Then the notice says why only while conversion is on', async () => {
    const { app, plugin, imageProcessor } = await makePlugin();

    await paste(plugin, [png('skip-me.png')]);
    expect(noticeMessages()).toEqual([PATTERN_NOTICE]);

    (Notice as any).instances.length = 0;
    (plugin as any).settings.enableDropPasteConversion = false;
    await paste(plugin, [png('skip-me.png')]);
    expect(noticeMessages()).toEqual([]);

    expect(imageProcessor.processImage).not.toHaveBeenCalled();
    expect(saved(app).map(({ path }) => path)).toEqual(['Images/Note-skip-me.png', 'Images/Note-skip-me-1.png']);
  });

  it('Given "Show window" is on and conversion is off, When an image is pasted, Then the window locks its conversion and what it picks there is not applied', async () => {
    const { app, plugin, imageProcessor } = await makePlugin();
    (plugin as any).settings.modalBehavior = 'always';
    (plugin as any).settings.enableDropPasteConversion = false;
    const conversionOff: boolean[] = [];
    vi.spyOn(AddImageWindow.prototype, 'open').mockImplementation(function (this: any) {
      conversionOff.push(this.conversionOff);
      this.submit();
      this.onClose();
    });

    await paste(plugin, [png()]);

    expect(conversionOff).toEqual([true]);
    expect(imageProcessor.processImage).not.toHaveBeenCalled();
    expect(saved(app).map(({ path }) => path)).toEqual(['Images/Note-image.png']);
  });

  it('Given "Show window" is on and conversion is on, When an image is pasted, Then the window offers its conversion', async () => {
    const { plugin } = await makePlugin();
    (plugin as any).settings.modalBehavior = 'always';
    const conversionOff: boolean[] = [];
    vi.spyOn(AddImageWindow.prototype, 'open').mockImplementation(function (this: any) {
      conversionOff.push(this.conversionOff);
      this.submit();
      this.onClose();
    });

    await paste(plugin, [png()]);
    await paste(plugin, [png()], true);

    expect(conversionOff).toEqual([false, true]);
  });

  describe('the caption typed in the window goes in the image\'s link (#516)', () => {
    // The window for each image, applied with the caption `About <the image's name>`
    function applyWithCaption() {
      vi.spyOn(AddImageWindow.prototype, 'open').mockImplementation(function (this: any) {
        this.caption = `About ${this.image.name}`;
        this.submit();
        this.onClose();
      });
    }
    /** The path and caption each link was made with, by path. */
    const captions = (linkFormatter: any) => linkFormatter.formatLink.mock.calls
      .map(([path, , , , , caption]: any[]) => [path, caption])
      .sort(([a]: string[], [b]: string[]) => a.localeCompare(b));

    it.each([['converted', false], ['saved as they are', true]])('Given several images, %s, When they are dropped or pasted, Then each link gets its own image\'s caption', async (_how, skipConversion) => {
      const extension = skipConversion ? 'png' : 'webp';
      for (const add of [drop, paste]) {
        const { plugin, linkFormatter } = await makePlugin();
        (plugin as any).settings.modalBehavior = 'always';
        applyWithCaption();

        await add(plugin, [png('a.png'), png('b.png')], skipConversion);

        expect(captions(linkFormatter)).toEqual([
          [`Images/Note-a.${extension}`, 'About a.png'],
          [`Images/Note-b.${extension}`, 'About b.png'],
        ]);
      }
    });

    it('Given the image is already in the vault and is reused, When it is dropped or pasted, Then the new link gets the caption', async () => {
      for (const add of [drop, paste]) {
        const { app, plugin, linkFormatter } = await makePlugin();
        const { settings } = plugin as any;
        settings.modalBehavior = 'always';
        settings.filenamePresets.find((preset: any) => preset.name === 'Shot').conflictResolution = 'reuse';
        applyWithCaption();
        await add(plugin, [png('a.png')]);
        await add(plugin, [png('a.png')]);

        expect(saved(app)).toHaveLength(1);
        expect(captions(linkFormatter)).toEqual([['Images/Note-a.webp', 'About a.png'], ['Images/Note-a.webp', 'About a.png']]);
      }
    });

    it('Given "Show window" is off, When an image is pasted, Then its link gets no caption', async () => {
      const { plugin, linkFormatter } = await makePlugin();

      await paste(plugin, [png('a.png')]);

      expect(captions(linkFormatter)).toEqual([['Images/Note-a.webp', '']]);
    });
  });
});
