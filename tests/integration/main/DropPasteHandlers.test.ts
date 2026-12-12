/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unnecessary-type-assertion */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import ImageConverterPlugin from '../../../src/main';
import { fakeApp, fakeVault, fakeTFile, fakePluginManifest } from '../../factories/obsidian';
import { Notice, Platform } from 'obsidian';

function makeAppWithNote() {
  const note = fakeTFile({ path: 'Notes/n.md', name: 'n.md', extension: 'md' });
  const vault = fakeVault({ files: [note] }) as any;
  const app = fakeApp({ vault, metadataCache: { resolvedLinks: {} } as any }) as any;
  // Workspace.getActiveFile should return our note for drop/paste flows
  (app.workspace.getActiveFile as any) = vi.fn(() => note);
  return { app, note };
}

function makePluginForDropPaste() {
  const { app } = makeAppWithNote();
  const plugin = new ImageConverterPlugin(app as any, fakePluginManifest({ id: 'image-converter' }));
  (plugin as any).settings = { enableDropPaste: true, neverProcessFilenames: [] };
  (plugin as any).supportedImageFormats = { isSupported: vi.fn(() => true) };
  (plugin as any).folderAndFilenameManagement = { matchesPatterns: vi.fn(() => false) };
  return { app, plugin };
}

function getRegisteredWorkspaceHandler(app: any, eventName: string) {
  const calls = (app.workspace.on as any).mock.calls as any[];
  const call = calls.find((callArgs) => callArgs[0] === eventName);
  expect(call, `expected ${eventName} handler to be registered`).toBeTruthy();
  return call[1] as (...args: any[]) => Promise<void>;
}

function makeImageFile() {
  return new File([new Uint8Array([137, 80, 78, 71])], 'already-handled.png', { type: 'image/png' });
}

describe('Platform-specific registration of drop/paste handlers (Phase 9: 25.4/25.5)', () => {
  let originalMobile: boolean;

  beforeEach(() => {
    originalMobile = Platform.isMobile;
  });

  afterEach(() => {
    Platform.isMobile = originalMobile;
  });

  it('When Platform.isMobile=true, Then editor-drop/editor-paste handlers are NOT registered', async () => {
    const { app } = makeAppWithNote();
    Platform.isMobile = true;

    const plugin = new ImageConverterPlugin(app as any, fakePluginManifest({ id: 'image-converter' }));
    vi.spyOn(plugin as any, 'loadData').mockResolvedValue(undefined);
    await plugin.loadSettings();

    // onload registers handlers
    await plugin.onload();

    const calls = (app.workspace.on as any).mock.calls as any[];
    const events = calls.map((callArgs) => callArgs[0]);
    expect(events.includes('editor-drop')).toBe(false);
    expect(events.includes('editor-paste')).toBe(false);
  });

  it('When Platform.isMobile=false, Then editor-drop/editor-paste handlers ARE registered', async () => {
    const { app } = makeAppWithNote();
    Platform.isMobile = false;

    const plugin = new ImageConverterPlugin(app as any, fakePluginManifest({ id: 'image-converter' }));
    vi.spyOn(plugin as any, 'loadData').mockResolvedValue(undefined);
    await plugin.loadSettings();

    await plugin.onload();

    const calls = (app.workspace.on as any).mock.calls as any[];
    const events = calls.map((callArgs) => callArgs[0]);
    expect(events.filter((e: string) => e === 'editor-drop').length).toBeGreaterThanOrEqual(1);
    expect(events.filter((e: string) => e === 'editor-paste').length).toBeGreaterThanOrEqual(1);
  });
});

describe('editor-drop/editor-paste defaultPrevented guard', () => {
  let originalMobile: boolean;

  beforeEach(() => {
    originalMobile = Platform.isMobile;
    Platform.isMobile = false;
    Notice.instances.length = 0;
  });

  afterEach(() => {
    Platform.isMobile = originalMobile;
  });

  it('does not handle or prevent an editor-drop event Obsidian already handled', async () => {
    const { app, plugin } = makePluginForDropPaste();
    const handleDrop = vi.fn().mockResolvedValue(undefined);
    (plugin as any).handleDrop = handleDrop;

    (plugin as any).dropPasteRegisterEvents();
    const handler = getRegisteredWorkspaceHandler(app, 'editor-drop');
    const imageFile = makeImageFile();
    const event = {
      defaultPrevented: true,
      dataTransfer: { files: [imageFile] },
      preventDefault: vi.fn(),
    };
    const editor = { posAtMouse: vi.fn(() => ({ line: 0, ch: 0 })) };

    await handler(event, editor);

    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(handleDrop).not.toHaveBeenCalled();
  });

  it('does not handle or prevent an editor-paste event Obsidian already handled', async () => {
    const { app, plugin } = makePluginForDropPaste();
    const handlePaste = vi.fn().mockResolvedValue(undefined);
    (plugin as any).handlePaste = handlePaste;

    (plugin as any).dropPasteRegisterEvents();
    const handler = getRegisteredWorkspaceHandler(app, 'editor-paste');
    const imageFile = makeImageFile();
    const event = {
      defaultPrevented: true,
      clipboardData: {
        items: [{ kind: 'file', type: 'image/png', getAsFile: () => imageFile }],
      },
      preventDefault: vi.fn(),
    };
    const editor = { getCursor: vi.fn(() => ({ line: 0, ch: 0 })) };

    await handler(event, editor);

    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(handlePaste).not.toHaveBeenCalled();
  });
});

describe('Enable drop/paste setting', () => {
  let originalMobile: boolean;

  beforeEach(() => {
    originalMobile = Platform.isMobile;
    Platform.isMobile = false;
  });

  afterEach(() => {
    Platform.isMobile = originalMobile;
  });

  function makeDropEvent() {
    return { defaultPrevented: false, dataTransfer: { files: [makeImageFile()] }, preventDefault: vi.fn() };
  }

  function makePasteEvent() {
    const imageFile = makeImageFile();
    return {
      defaultPrevented: false,
      clipboardData: { items: [{ kind: 'file', type: 'image/png', getAsFile: () => imageFile }], getData: () => '' },
      preventDefault: vi.fn(),
    };
  }

  it('Given drop/paste is off, When an image is dropped, Then the plugin leaves the drop to Obsidian', async () => {
    const { app, plugin } = makePluginForDropPaste();
    (plugin as any).settings.enableDropPaste = false;
    const handleDrop = vi.fn().mockResolvedValue(undefined);
    (plugin as any).handleDrop = handleDrop;
    (plugin as any).dropPasteRegisterEvents();
    const event = makeDropEvent();

    await getRegisteredWorkspaceHandler(app, 'editor-drop')(event, { posAtMouse: vi.fn(() => ({ line: 0, ch: 0 })) });

    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(handleDrop).not.toHaveBeenCalled();
  });

  it('Given drop/paste is off, When an image is pasted, Then the plugin leaves the paste to Obsidian', async () => {
    const { app, plugin } = makePluginForDropPaste();
    (plugin as any).settings.enableDropPaste = false;
    const handlePaste = vi.fn().mockResolvedValue(undefined);
    (plugin as any).handlePaste = handlePaste;
    (plugin as any).dropPasteRegisterEvents();
    const event = makePasteEvent();

    await getRegisteredWorkspaceHandler(app, 'editor-paste')(event, { getCursor: vi.fn(() => ({ line: 0, ch: 0 })) });

    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(handlePaste).not.toHaveBeenCalled();
  });

  it('Given drop/paste was off, When it is turned on, Then the next paste is processed without a reload', async () => {
    const { app, plugin } = makePluginForDropPaste();
    (plugin as any).settings.enableDropPaste = false;
    const handlePaste = vi.fn().mockResolvedValue(undefined);
    (plugin as any).handlePaste = handlePaste;
    (plugin as any).dropPasteRegisterEvents();
    const handler = getRegisteredWorkspaceHandler(app, 'editor-paste');
    const editor = { getCursor: vi.fn(() => ({ line: 0, ch: 0 })) };

    await handler(makePasteEvent(), editor);
    (plugin as any).settings.enableDropPaste = true;
    const event = makePasteEvent();
    await handler(event, editor);

    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    expect(handlePaste).toHaveBeenCalledTimes(1);
  });
});

describe('Skip conversion for next drop/paste, in the drop and paste handlers', () => {
  let originalMobile: boolean;

  beforeEach(() => {
    originalMobile = Platform.isMobile;
    Platform.isMobile = false;
    Notice.instances.length = 0;
  });

  afterEach(() => {
    Platform.isMobile = originalMobile;
  });

  const SKIPPED = 'Conversion skipped for this drop/paste.';
  const editor = { getCursor: vi.fn(() => ({ line: 0, ch: 0 })), posAtMouse: vi.fn(() => ({ line: 0, ch: 0 })) };
  const pasteOf = (items: any[], getData: (type: string) => string = () => '') => ({
    defaultPrevented: false,
    clipboardData: { items, getData },
    preventDefault: vi.fn(),
  });
  const imageItem = (file: File = makeImageFile()) => ({ kind: 'file', type: file.type, getAsFile: () => file });

  /** A plugin whose handlers are registered, with handlePaste and handleDrop stubbed to record whether each was skipped. */
  function makeArmedPlugin() {
    const { app, plugin } = makePluginForDropPaste();
    const handlePaste = vi.fn().mockResolvedValue(undefined);
    const handleDrop = vi.fn().mockResolvedValue(undefined);
    (plugin as any).handlePaste = handlePaste;
    (plugin as any).handleDrop = handleDrop;
    (plugin as any).dropPasteRegisterEvents();
    (plugin as any).conversionSkip.toggle();
    return {
      plugin,
      handlePaste,
      handleDrop,
      paste: getRegisteredWorkspaceHandler(app, 'editor-paste'),
      drop: getRegisteredWorkspaceHandler(app, 'editor-drop'),
      armed: () => (plugin as any).conversionSkip.isArmed as boolean,
    };
  }

  it('Given the skip is armed, When an image is pasted, Then that paste is skipped, a notice says so, and the next paste is not', async () => {
    const { paste, handlePaste, armed } = makeArmedPlugin();

    await paste(pasteOf([imageItem(), imageItem()]), editor);
    await paste(pasteOf([imageItem()]), editor);

    expect(handlePaste.mock.calls.map((call) => call[3])).toEqual([true, false]);
    expect(armed()).toBe(false);
    expect(Notice.instances.map((notice) => notice.message)).toEqual([SKIPPED]);
  });

  it('Given the skip is armed, When an image is dropped, Then that drop is skipped', async () => {
    const { drop, handleDrop, armed } = makeArmedPlugin();

    await drop({ defaultPrevented: false, dataTransfer: { files: [makeImageFile()] }, preventDefault: vi.fn() }, editor);

    expect(handleDrop.mock.calls[0][4]).toBe(true);
    expect(armed()).toBe(false);
  });

  it('Given the skip is armed, When text, a table, a never-processed or empty image, or a paste Obsidian already handled comes first, Then the skip waits for the next image', async () => {
    const { plugin, paste, handlePaste, armed } = makeArmedPlugin();
    (plugin as any).folderAndFilenameManagement.matchesPatterns = vi.fn((name: string) => name === 'never.png');

    await paste(pasteOf([{ kind: 'string', type: 'text/plain', getAsFile: () => null }]), editor);
    await paste(pasteOf([imageItem()], (type) => (type === 'text/html' ? '<table></table>' : '')), editor);
    await paste(pasteOf([imageItem(new File([new Uint8Array([1])], 'never.png', { type: 'image/png' }))]), editor);
    await paste(pasteOf([imageItem(new File([], 'image.png', { type: 'image/png' }))]), editor);
    await paste({ ...pasteOf([imageItem()]), defaultPrevented: true }, editor);

    expect(armed()).toBe(true);
    // The empty image goes on to handlePaste, which tells it is empty
    expect(handlePaste.mock.calls.map((call) => call[3])).toEqual([false]);

    await paste(pasteOf([imageItem()]), editor);

    expect(handlePaste.mock.calls.map((call) => call[3])).toEqual([false, true]);
    expect(armed()).toBe(false);
  });

  it('Given the skip is armed, When two pastes come before the first is saved, Then only the first is skipped', async () => {
    const { paste, handlePaste } = makeArmedPlugin();
    handlePaste.mockImplementation(() => new Promise<void>(() => undefined));

    void paste(pasteOf([imageItem()]), editor);
    void paste(pasteOf([imageItem()]), editor);

    expect(handlePaste.mock.calls.map((call) => call[3])).toEqual([true, false]);
  });

  it('Given the skip is armed and drop/paste is off, When an image is pasted, Then Obsidian gets the paste and the skip stays armed', async () => {
    const { plugin, paste, handlePaste, armed } = makeArmedPlugin();
    (plugin as any).settings.enableDropPaste = false;
    const event = pasteOf([imageItem()]);

    await paste(event, editor);

    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(handlePaste).not.toHaveBeenCalled();
    expect(armed()).toBe(true);
  });
});

describe('Drop/paste commands', () => {
  /** A loaded plugin, its commands by id, and the settings it last saved. */
  async function makePluginWithCommands(saved?: any) {
    const { app } = makeAppWithNote();
    const plugin = new ImageConverterPlugin(app as any, fakePluginManifest({ id: 'image-converter' }));
    const store = { data: saved };
    vi.spyOn(plugin as any, 'loadData').mockImplementation(async () => store.data);
    vi.spyOn(plugin as any, 'saveData').mockImplementation(async (data: any) => { store.data = structuredClone(data); });
    const commands = new Map<string, any>();
    (plugin as any).addCommand = vi.fn((command: any) => commands.set(command.id, command));
    await plugin.onload();
    const run = async (id: string) => {
      const command = commands.get(id);
      expect(command, `expected the ${id} command`).toBeTruthy();
      await command.callback();
    };
    return { app, plugin, commands, store, run };
  }

  const messages = () => Notice.instances.map((notice) => notice.message);

  beforeEach(() => {
    Notice.instances.length = 0;
  });

  it('names its three commands', async () => {
    const { commands } = await makePluginWithCommands();

    expect([...commands.values()]
      .filter((command) => ['toggle-drop-paste', 'toggle-drop-paste-conversion', 'skip-conversion-next-drop-paste'].includes(command.id))
      .map((command) => command.name)).toEqual([
      'Toggle drop/paste',
      'Toggle conversion on drop/paste',
      'Skip conversion for next drop/paste',
    ]);
  });

  it('Toggle drop/paste turns "Enable drop/paste" off and on, and saves it', async () => {
    const { plugin, store, run } = await makePluginWithCommands();

    await run('toggle-drop-paste');
    expect(plugin.settings.enableDropPaste).toBe(false);
    expect(store.data.enableDropPaste).toBe(false);

    await run('toggle-drop-paste');
    expect(plugin.settings.enableDropPaste).toBe(true);
    expect(store.data.enableDropPaste).toBe(true);

    expect(messages()).toEqual([
      'Drop/paste turned off. Obsidian will handle dropped and pasted images.',
      'Drop/paste turned on.',
    ]);
  });

  it('Toggle conversion on drop/paste turns conversion off and on, and a reload keeps it off', async () => {
    const { app, plugin, store, run } = await makePluginWithCommands();
    expect(plugin.settings.enableDropPasteConversion).toBe(true);

    await run('toggle-drop-paste-conversion');
    expect(plugin.settings.enableDropPasteConversion).toBe(false);

    const reloaded = new ImageConverterPlugin(app as any, fakePluginManifest({ id: 'image-converter' }));
    vi.spyOn(reloaded as any, 'loadData').mockResolvedValue(store.data);
    await reloaded.loadSettings();
    expect(reloaded.settings.enableDropPasteConversion).toBe(false);

    await run('toggle-drop-paste-conversion');
    expect(plugin.settings.enableDropPasteConversion).toBe(true);
    expect(messages()).toEqual([
      'Conversion turned off. Dropped and pasted images are saved as they are. Folder, filename and link presets still apply.',
      'Conversion turned on.',
    ]);
  });

  it('Given settings saved before conversion could be turned off, When they load, Then conversion is on', async () => {
    const { plugin } = await makePluginWithCommands({ enableDropPaste: true, modalBehavior: 'never' });

    expect(plugin.settings.enableDropPasteConversion).toBe(true);
  });

  it('Skip conversion for next drop/paste arms the skip, and running it again cancels it', async () => {
    const { plugin, run } = await makePluginWithCommands();

    await run('skip-conversion-next-drop-paste');
    expect((plugin as any).conversionSkip.isArmed).toBe(true);
    await run('skip-conversion-next-drop-paste');
    expect((plugin as any).conversionSkip.isArmed).toBe(false);

    expect(messages()).toEqual([
      'The next drop or paste will be saved without conversion.',
      'Skip cancelled.',
    ]);
  });

  it.each([
    ['conversion is off', 'enableDropPasteConversion', 'Conversion is already off.'],
    ['drop/paste is off', 'enableDropPaste', 'Drop/paste is off.'],
  ] as const)('Given %s, When Skip conversion for next drop/paste runs, Then it says so and is not armed', async (_state, key, message) => {
    const { plugin, run } = await makePluginWithCommands();
    (plugin.settings as any)[key] = false;

    await run('skip-conversion-next-drop-paste');

    expect((plugin as any).conversionSkip.isArmed).toBe(false);
    expect(messages()).toEqual([message]);
  });

  it('Given the skip is armed and conversion is then turned off, When Skip conversion for next drop/paste runs, Then it cancels the skip', async () => {
    const { plugin, run } = await makePluginWithCommands();

    await run('skip-conversion-next-drop-paste');
    await run('toggle-drop-paste-conversion');
    await run('skip-conversion-next-drop-paste');

    expect((plugin as any).conversionSkip.isArmed).toBe(false);
    expect(messages().at(-1)).toBe('Skip cancelled.');
  });
});

describe('body state classes in every window', () => {
  const CLASSES = ['image-converter-disable-native-image-selection', 'image-captions-enabled'];
  afterEach(() => {
    (globalThis as any).activeDocument = document;
    (window as any).activeDocument = document;
    document.body.classList.remove(...CLASSES);
  });

  // A popout window: a document of its own, with a leaf drawn in it
  function withPopout(app: any) {
    const popoutDocument = document.implementation.createHTMLDocument('popout');
    const containerEl = popoutDocument.body.appendChild(popoutDocument.createElement('div'));
    app.workspace.iterateAllLeaves = (callback: (leaf: any) => void) => callback({ view: { containerEl } });
    return popoutDocument;
  }

  it('puts the body state classes on the main window and each popout window, whichever had the focus last', async () => {
    const { app } = makeAppWithNote();
    const popoutDocument = withPopout(app);
    (globalThis as any).activeDocument = popoutDocument;
    (window as any).activeDocument = popoutDocument;

    const plugin = new ImageConverterPlugin(app as any, fakePluginManifest({ id: 'image-converter' }));
    (plugin as any).saveData = vi.fn().mockResolvedValue(undefined);
    (plugin as any).settings = { disableObsidianImageSelectionOnClick: true };
    await plugin.saveSettings();

    expect(popoutDocument.body.classList.contains('image-converter-disable-native-image-selection')).toBe(true);
    expect(document.body.classList.contains('image-converter-disable-native-image-selection')).toBe(true);

    (plugin as any).settings = { disableObsidianImageSelectionOnClick: false };
    await plugin.saveSettings();

    expect(popoutDocument.body.classList.contains('image-converter-disable-native-image-selection')).toBe(false);
    expect(document.body.classList.contains('image-converter-disable-native-image-selection')).toBe(false);
  });

  // activeDocument is the window that had the focus last: a class taken off only there stayed on the
  // main window, so captions turned off still showed after the plugin loaded again
  it.each([
    { what: 'a popout window had the focus last', closed: false },
    { what: 'the window that had the focus last is closed', closed: true },
  ])('takes the body state classes off every window on unload when $what', async ({ closed }) => {
    const { app } = makeAppWithNote();
    const popoutDocument = withPopout(app);
    const lastFocused = closed ? document.implementation.createHTMLDocument('closed popout') : popoutDocument;
    for (const doc of [document, popoutDocument, lastFocused]) doc.body.classList.add(...CLASSES);
    (globalThis as any).activeDocument = lastFocused;
    (window as any).activeDocument = lastFocused;

    const plugin = new ImageConverterPlugin(app as any, fakePluginManifest({ id: 'image-converter' }));
    await plugin.onunload();

    for (const className of CLASSES) {
      expect(document.body.classList.contains(className)).toBe(false);
      expect(popoutDocument.body.classList.contains(className)).toBe(false);
    }
  });
});

describe('editor-paste spreadsheet table fallthrough (issues #311/#440)', () => {
  let originalMobile: boolean;

  beforeEach(() => {
    originalMobile = Platform.isMobile;
    Platform.isMobile = false;
  });

  afterEach(() => {
    Platform.isMobile = originalMobile;
  });

  function makePasteEvent(clipboardData: any) {
    return {
      defaultPrevented: false,
      clipboardData,
      preventDefault: vi.fn(),
    };
  }

  function makeEditor() {
    return { getCursor: vi.fn(() => ({ line: 0, ch: 0 })) };
  }

  function makeClipboardData(getDataImpl: (type: string) => string) {
    const imageFile = makeImageFile();
    return {
      items: [{ kind: 'file', type: 'image/png', getAsFile: () => imageFile }],
      getData: getDataImpl,
    };
  }

  it('Given clipboard has image + HTML table, When pasting, Then the plugin does NOT intercept', async () => {
    const { app, plugin } = makePluginForDropPaste();
    const handlePaste = vi.fn().mockResolvedValue(undefined);
    (plugin as any).handlePaste = handlePaste;
    (plugin as any).dropPasteRegisterEvents();
    const handler = getRegisteredWorkspaceHandler(app, 'editor-paste');

    const event = makePasteEvent(makeClipboardData((type: string) =>
      type === 'text/html' ? '<table><tr><td>a</td><td>b</td></tr></table>' : ''
    ));
    await handler(event, makeEditor());

    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(handlePaste).not.toHaveBeenCalled();
  });

  it('Given clipboard has image + tab-separated text, When pasting, Then the plugin does NOT intercept', async () => {
    const { app, plugin } = makePluginForDropPaste();
    const handlePaste = vi.fn().mockResolvedValue(undefined);
    (plugin as any).handlePaste = handlePaste;
    (plugin as any).dropPasteRegisterEvents();
    const handler = getRegisteredWorkspaceHandler(app, 'editor-paste');

    const event = makePasteEvent(makeClipboardData((type: string) =>
      type === 'text/plain' ? 'col1\tcol2\nval1\tval2' : ''
    ));
    await handler(event, makeEditor());

    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(handlePaste).not.toHaveBeenCalled();
  });

  it('Given clipboard has image + non-table HTML (browser copy image), When pasting, Then the plugin DOES intercept', async () => {
    const { app, plugin } = makePluginForDropPaste();
    const handlePaste = vi.fn().mockResolvedValue(undefined);
    (plugin as any).handlePaste = handlePaste;
    (plugin as any).dropPasteRegisterEvents();
    const handler = getRegisteredWorkspaceHandler(app, 'editor-paste');

    const event = makePasteEvent(makeClipboardData((type: string) =>
      type === 'text/html' ? '<img src="https://example.com/cat.png">' : ''
    ));
    await handler(event, makeEditor());

    expect(event.preventDefault).toHaveBeenCalled();
    expect(handlePaste).toHaveBeenCalled();
  });

  it('Given clipboard has image only, When pasting, Then the plugin DOES intercept', async () => {
    const { app, plugin } = makePluginForDropPaste();
    const handlePaste = vi.fn().mockResolvedValue(undefined);
    (plugin as any).handlePaste = handlePaste;
    (plugin as any).dropPasteRegisterEvents();
    const handler = getRegisteredWorkspaceHandler(app, 'editor-paste');

    const event = makePasteEvent(makeClipboardData(() => ''));
    await handler(event, makeEditor());

    expect(event.preventDefault).toHaveBeenCalled();
    expect(handlePaste).toHaveBeenCalled();
  });
});
