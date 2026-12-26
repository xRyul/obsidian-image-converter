/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unnecessary-type-assertion */
import { describe, it, expect, vi, afterEach } from 'vitest';
import ImageConverterPlugin from '../../../src/main';
import { fakeApp, fakeVault, fakeTFile, fakePluginManifest } from '../../factories/obsidian';
import { makeImageBytesOfSize } from '../../factories/image';

function makePluginWithNote() {
  const note = fakeTFile({ path: 'Notes/n.md', name: 'n.md', extension: 'md' });
  const vault = fakeVault({ files: [note] }) as any;
  const app = fakeApp({ vault, metadataCache: { resolvedLinks: { [note.path]: {} } as any } }) as any;
  (app.workspace.getActiveFile as any) = vi.fn(() => note);

  const plugin = new ImageConverterPlugin(app as any, fakePluginManifest({ id: 'image-converter' }));
  vi.spyOn(plugin as any, 'loadData').mockResolvedValue(undefined);
  return { app, note, plugin };
}

function makeFile(name: string, type: string, size = 8): File {
  const buf = new Uint8Array(size).map((_, i) => (i % 256));
  return new File([buf], name, { type });
}

describe('Concurrent drop/paste handling (Phase 9: 26.9, 26.10 subset)', () => {
  it('Given multiple files dropped, When handled concurrently, Then creates all files and inserts links without duplication', async () => {
    const { app, plugin } = makePluginWithNote();
    await plugin.loadSettings();
    await plugin.onload();

    // Force modalBehavior=never for automation
    (plugin as any).settings.modalBehavior = 'never';

    // Bypass LinkFormatter internals to avoid resource lookups in tests
    (plugin as any).linkFormatter = { formatLink: vi.fn(async () => '![](/mock)') };

    // Stub processor to avoid heavy image work
    (plugin as any).imageProcessor = { processImage: vi.fn(async () => makeImageBytesOfSize('WEBP', 16)) } as any;
    (plugin as any).showSizeComparisonNotification = vi.fn();

    // Unique destination/newFilename per file
    const destinations: Array<{ destinationPath: string; newFilename: string }> = [
      { destinationPath: 'images', newFilename: 'a.webp' },
      { destinationPath: 'images', newFilename: 'b.webp' },
      { destinationPath: 'images', newFilename: 'c.webp' }
    ];
    const detSpy = vi.spyOn((plugin as any).folderAndFilenameManagement, 'determineDestination').mockImplementation(async () => destinations.shift()!);

    const editor = {
      posAtMouse: () => ({ line: 0, ch: 0 }),
      replaceRange: vi.fn(),
      setCursor: vi.fn()
    } as any;

    const files = [
      { name: 'a.png', type: 'image/png', file: makeFile('a.png', 'image/png') },
      { name: 'b.jpg', type: 'image/jpeg', file: makeFile('b.jpg', 'image/jpeg') },
      { name: 'c.webp', type: 'image/webp', file: makeFile('c.webp', 'image/webp') }
    ];

    // Call private handler directly
    await (plugin as any).handleDrop(files, editor, new Event('drop') as any, { line: 0, ch: 0 });

    // Assert: one createBinary and one replaceRange per file
    expect((app.vault.createBinary as any).mock.calls.length).toBe(3);
    expect((editor.replaceRange as any).mock.calls.length).toBe(3);
    expect(detSpy).toHaveBeenCalledTimes(3);
  });

  it('Given rapid successive pastes, When handled, Then processes all without crash and accumulates creates', async () => {
    const { app, plugin } = makePluginWithNote();
    await plugin.loadSettings();
    await plugin.onload();
    (plugin as any).settings.modalBehavior = 'never';
    (plugin as any).imageProcessor = { processImage: vi.fn(async () => makeImageBytesOfSize('WEBP', 8)) } as any;
    (plugin as any).showSizeComparisonNotification = vi.fn();
    (plugin as any).linkFormatter = { formatLink: vi.fn(async () => '![](/mock)') };

    // Determine unique targets
    const detSpy = vi.spyOn((plugin as any).folderAndFilenameManagement, 'determineDestination').mockImplementationOnce(async () => ({ destinationPath: 'images', newFilename: 'p1.webp' }))
      .mockImplementationOnce(async () => ({ destinationPath: 'images', newFilename: 'p2.webp' }))
      .mockImplementationOnce(async () => ({ destinationPath: 'images', newFilename: 'p3.webp' }))
      .mockImplementationOnce(async () => ({ destinationPath: 'images', newFilename: 'p4.webp' }));

    const editor = {
      getCursor: () => ({ line: 0, ch: 0 }),
      replaceRange: vi.fn(),
      setCursor: vi.fn()
    } as any;

    const pasteBatch = (names: string[]) => names.map((filename) => ({ kind: 'file', type: filename.endsWith('.png') ? 'image/png' : 'image/jpeg', file: makeFile(filename, filename.endsWith('.png') ? 'image/png' : 'image/jpeg') }));

    await (plugin as any).handlePaste(pasteBatch(['p1.png', 'p2.jpg']), editor, { line: 0, ch: 0 });
    await (plugin as any).handlePaste(pasteBatch(['p3.jpg', 'p4.png']), editor, { line: 0, ch: 0 });

    expect((app.vault.createBinary as any).mock.calls.length).toBeGreaterThanOrEqual(4);
    expect((editor.replaceRange as any).mock.calls.length).toBeGreaterThanOrEqual(4);
    expect(detSpy).toHaveBeenCalledTimes(4);
  });
});
// Images dropped or pasted together are processed at the same time, and finish in any order (#575)
describe('The links of several images dropped or pasted together (#575)', () => {
  // How long each image takes to process: they finish as 2 and 3, 5, 1 and 4
  const DELAYS = [20, 0, 0, 20, 10];

  // A note with the text "[]" and the cursor between the brackets. The third image fails when `failing` is set,
  // and with `savings`, the KB a conversion must save, the originals are kept.
  async function setup(filenamePreset: string, { cursorLocation = 'front', failing = false, savings = 0 } = {}) {
    const { app, plugin } = makePluginWithNote();
    await plugin.loadSettings();
    await plugin.onload();
    const { settings } = plugin as any;
    settings.modalBehavior = 'never';
    settings.dropPasteCursorLocation = cursorLocation;
    settings.selectedFilenamePreset = filenamePreset;
    settings.selectedConversionPreset = 'WEBP (75, no resizing)';
    const conversionPreset = settings.conversionPresets.find((preset: any) => preset.name === 'WEBP (75, no resizing)');
    conversionPreset.revertToOriginalIfLarger = savings > 0;
    conversionPreset.minimumCompressionSavingsInKB = savings;
    settings.folderPresets.push({ type: 'CUSTOM', name: 'Images', customTemplate: 'Images' });
    settings.selectedFolderPreset = 'Images';
    vi.spyOn(Date, 'now').mockReturnValue(1700000000000);

    // As in Obsidian, a path that is taken when the file is written is an error
    const { createBinary } = app.vault;
    const saved = new Map<string, number>();
    app.vault.createBinary = vi.fn(async (path: string, data: ArrayBuffer) => {
      if (saved.has(path)) throw new Error('File already exists.');
      saved.set(path, data.byteLength % 100);
      return createBinary(path, data);
    });

    // The last two digits of an image's size are its number, converted or not
    (plugin as any).imageProcessor = {
      processImage: vi.fn(async (file: File) => {
        const number = file.size % 100;
        await new Promise((resolve) => setTimeout(resolve, DELAYS[number - 1]));
        if (failing && number === 3) throw new Error('Broken image');
        return makeImageBytesOfSize('WEBP', 100 + number);
      }),
    };
    (plugin as any).showSizeComparisonNotification = vi.fn();
    (plugin as any).linkFormatter = { formatLink: vi.fn(async (path: string) => `![](${path})`) };

    let text = '[]';
    const editor = {
      replaceRange: (inserted: string, { ch }: { ch: number }) => { text = text.slice(0, ch) + inserted + text.slice(ch); },
      setCursor: vi.fn(),
    } as any;
    const linkedImages = () => [...text.matchAll(/!\[\]\((.*?)\)/g)].map(([, path]) => saved.get(path));
    return { plugin, editor, linkedImages, getText: () => text };
  }

  // Screenshots all have the same name on the clipboard
  const images = DELAYS.map((_, i) => makeFile('image.png', 'image/png', 200 + i + 1));
  const cursor = { line: 0, ch: 1 };
  const handle = {
    drop: (plugin: any, editor: any) => plugin.handleDrop(images.map((file) => ({ name: file.name, type: file.type, file })), editor, new Event('drop'), cursor),
    paste: (plugin: any, editor: any) => plugin.handlePaste(images.map((file) => ({ kind: 'file', type: file.type, file })), editor, cursor),
  };

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe.each(['drop', 'paste'] as const)('on %s', (how) => {
    it.each(['Keep original name', 'NoteName-Timestamp'])('Given images that get the same name from "%s", When they are not done in order, Then each is linked once, in order', async (preset) => {
      const { plugin, editor, linkedImages, getText } = await setup(preset);
      await handle[how](plugin, editor);
      expect(linkedImages()).toEqual([1, 2, 3, 4, 5]);
      expect(getText()).toMatch(/^\[!.*\)\]$/);
    });

    it('Given originals that are kept, When they get the same name, Then each is linked once, in order', async () => {
      const { plugin, editor, linkedImages } = await setup('Keep original name', { savings: 1 });
      await handle[how](plugin, editor);
      expect(linkedImages()).toEqual([1, 2, 3, 4, 5]);
    });

    it('Given an image that fails, When the others are saved, Then they are linked in order', async () => {
      const { plugin, editor, linkedImages } = await setup('Keep original name', { failing: true });
      await handle[how](plugin, editor);
      expect(linkedImages()).toEqual([1, 2, 4, 5]);
    });

    it('Given the cursor goes after the links, When they are in, Then it is after the last one', async () => {
      const { plugin, editor, getText } = await setup('Keep original name', { cursorLocation: 'back' });
      await handle[how](plugin, editor);
      expect(editor.setCursor).toHaveBeenLastCalledWith({ line: 0, ch: getText().length - 1 });
    });
  });
});
