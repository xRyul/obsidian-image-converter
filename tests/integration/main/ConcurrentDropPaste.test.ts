/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unnecessary-type-assertion */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { MarkdownView } from 'obsidian';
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
      getCursor: () => ({ line: 0, ch: 0 }),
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

    // Assert: one createBinary per file, and one change to the note with all the links
    expect((app.vault.createBinary as any).mock.calls.length).toBe(3);
    expect(editor.replaceRange).toHaveBeenCalledExactlyOnceWith('![](/mock)'.repeat(3), { line: 0, ch: 0 });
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
    expect((editor.replaceRange as any).mock.calls.map(([text]: [string]) => text)).toEqual(['![](/mock)'.repeat(2), '![](/mock)'.repeat(2)]);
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
      getCursor: () => cursor,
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

// The tab can show another note before the images are saved, and its editor is then that note's
describe('The links of images pasted into a note that is not shown any more', () => {
  const OTHER = fakeTFile({ path: 'Other/deep/o.md', name: 'o.md', extension: 'md' });

  function makeTab(file: any, mode = 'source') {
    const editor = { getCursor: () => ({ line: 1, ch: 4 }), getLine: () => '', lineCount: () => 1, replaceRange: vi.fn(), setCursor: vi.fn() };
    return Object.assign(new (MarkdownView as any)(), { file, editor, getMode: () => mode });
  }

  // Pastes two images into the tab, and calls `meanwhile` before they are saved. Returns the note as saved
  async function pasteAnd(meanwhile: (tabs: any[], note: any) => void, { content = 'One\nTwo two\nThree', link = '![[i.webp]]', tabs = undefined as any[] | undefined } = {}) {
    const { app, note, plugin } = makePluginWithNote();
    await plugin.loadSettings();
    await plugin.onload();
    (plugin as any).settings.modalBehavior = 'never';
    (plugin as any).settings.dropPasteCursorLocation = 'back';
    const tab = makeTab(note);
    const shown = tabs ?? [tab];
    app.workspace.getLeavesOfType = vi.fn(() => shown.map((view) => ({ view })));
    let saved = content;
    app.vault.process = vi.fn(async (_file: any, change: (text: string) => string) => (saved = change(saved)));
    const formatLink = vi.fn(async () => link);
    (plugin as any).linkFormatter = { formatLink };
    (plugin as any).showSizeComparisonNotification = vi.fn();
    (plugin as any).imageProcessor = {
      processImage: vi.fn(async () => {
        app.workspace.getActiveFile = vi.fn(() => OTHER);
        meanwhile(shown, note);
        return makeImageBytesOfSize('WEBP', 16);
      }),
    };
    const files = ['a.png', 'b.png'].map((name) => ({ kind: 'file', type: 'image/png', file: makeFile(name, 'image/png') }));
    await (plugin as any).handlePaste(files, tab.editor, { line: 1, ch: 4 });
    return { app, note, tab, saved, formatLink };
  }

  it('Given another tab is active, When the images are saved, Then the links go in the editor pasted into, made for its note', async () => {
    const { app, note, tab, formatLink } = await pasteAnd(() => {});
    expect(tab.editor.replaceRange).toHaveBeenCalledExactlyOnceWith('![[i.webp]]![[i.webp]]', { line: 1, ch: 4 });
    expect(app.vault.process).not.toHaveBeenCalled();
    expect(formatLink.mock.calls.map((args: any[]) => args[3])).toEqual([note, note]);
  });

  it('Given the tab shows another note, When the images are saved, Then the links go in the file of the note pasted into', async () => {
    const { app, note, tab, saved } = await pasteAnd(([view]) => { view.file = OTHER; });
    expect(tab.editor.replaceRange).not.toHaveBeenCalled();
    expect(tab.editor.setCursor).not.toHaveBeenCalled();
    expect(app.vault.process).toHaveBeenCalledExactlyOnceWith(note, expect.any(Function));
    expect(saved).toBe('One\nTwo ![[i.webp]]![[i.webp]]two\nThree');
  });

  it('Given the tab shows another note and a second one the note, When the images are saved, Then the links go in the second one', async () => {
    let second: any;
    const { app, tab } = await pasteAnd((tabs, note) => {
      tabs[0].file = OTHER;
      if (!second) tabs.push((second = makeTab(note)));
    });
    expect(tab.editor.replaceRange).not.toHaveBeenCalled();
    expect(second.editor.replaceRange).toHaveBeenCalledOnce();
    expect(app.vault.process).not.toHaveBeenCalled();
  });

  it('Given the note got shorter, When the links go in its file, Then they go at its end, before a Windows line ending', async () => {
    const close = (tabs: any[]) => { tabs.length = 0; };
    expect((await pasteAnd(close, { content: 'One' })).saved).toBe('One![[i.webp]]![[i.webp]]');
    expect((await pasteAnd(close, { content: 'One\r\nTw\r\n' })).saved).toBe('One\r\nTw![[i.webp]]![[i.webp]]\r\n');
  });

  it('Given the note is in a table, When the links go in its file, Then each "|" is escaped', async () => {
    const { saved } = await pasteAnd((tabs) => { tabs.length = 0; }, { content: '\n| a | b |\n| --- | --- |', link: '![[i.webp|80]]' });
    expect(saved).toContain('![[i.webp\\|80]]![[i.webp\\|80]]');
  });

  it('Given a table in a note with Windows line endings, When the links go in its file, Then each "|" is escaped and the line endings stay', async () => {
    const { saved } = await pasteAnd((tabs) => { tabs.length = 0; }, { content: '\r\n| a | b |\r\n| --- | --- |\r\n', link: '![[i.webp|80]]' });
    expect(saved).toBe('\r\n| a ![[i.webp\\|80]]![[i.webp\\|80]]| b |\r\n| --- | --- |\r\n');
  });

  it('Given the cursor was put elsewhere meanwhile, When the links go in, Then it stays there', async () => {
    const { tab } = await pasteAnd(([view]) => { view.editor.getCursor = () => ({ line: 0, ch: 0 }); });
    expect(tab.editor.replaceRange).toHaveBeenCalledOnce();
    expect(tab.editor.setCursor).not.toHaveBeenCalled();
  });

  it('Given a drop on a pane that is not active, When Obsidian gives its note, Then the image is named, linked and aligned for that note', async () => {
    const { app, plugin } = makePluginWithNote();
    await plugin.loadSettings();
    await plugin.onload();
    (plugin as any).settings.modalBehavior = 'never';
    const pane = makeTab(OTHER);
    app.workspace.getLeavesOfType = vi.fn(() => [{ view: pane }]);
    const formatLink = vi.fn(async (..._args: any[]) => '![[i.webp]]');
    (plugin as any).linkFormatter = { formatLink };
    (plugin as any).showSizeComparisonNotification = vi.fn();
    (plugin as any).imageProcessor = { processImage: vi.fn(async () => makeImageBytesOfSize('WEBP', 16)) };
    const align = vi.spyOn(plugin as any, 'applyDefaultAlignment');
    const destination = vi.spyOn((plugin as any).folderAndFilenameManagement, 'determineDestination');
    const files = [{ name: 'a.png', type: 'image/png', file: makeFile('a.png', 'image/png') }];
    await (plugin as any).handleDrop(files, pane.editor, new Event('drop'), { line: 0, ch: 0 }, false, OTHER);
    expect(destination.mock.calls[0][1]).toBe(OTHER);
    expect(formatLink.mock.calls[0][3]).toBe(OTHER);
    expect(align.mock.calls[0][1]).toBe(OTHER);
    expect(pane.editor.replaceRange).toHaveBeenCalledOnce();
  });

  it('Given an editor that is not a tab\'s, such as a canvas card\'s, When the images are saved, Then the links go in that editor', async () => {
    const { app, tab } = await pasteAnd(() => {}, { tabs: [] });
    expect(tab.editor.replaceRange).toHaveBeenCalledOnce();
    expect(app.vault.process).not.toHaveBeenCalled();
  });
});
