/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Notice } from 'obsidian';
import { BatchImageProcessor } from '../../../src/BatchImageProcessor';
import { FolderAndFilenameManagement } from '../../../src/FolderAndFilenameManagement';
import { DEFAULT_SETTINGS } from '../../../src/settings/defaults';
import type { ImageConverterSettings } from '../../../src/settings/types';
import { ConvertTarget, ConvertWindow } from '../../../src/window/ConvertWindow';
import { fakeApp, fakeVault, fakeTFile, fakeTFolder } from '../../factories/obsidian';
import { makeImageBytesOfSize } from '../../factories/image';

const PATHS = ['images/a.png', 'images/b.png', 'images/c.webp', 'images/d.gif', 'images/sub/e.png'];

/** A vault with five images, all linked by images/n.md */
function setup(changes: Partial<ImageConverterSettings> = {}) {
  const note = fakeTFile({ path: 'images/n.md' });
  const images = PATHS.map((path) => fakeTFile({ path }));
  const binaryContents = new Map(PATHS.map((path) => [path, makeImageBytesOfSize('PNG', 100)]));
  const vault = fakeVault({ files: [note, ...images], folders: [fakeTFolder({ path: 'images' })], binaryContents }) as any;
  vault.getResourcePath = (file: { path: string }) => `app://${file.path}`;
  const app = fakeApp({ vault, metadataCache: { resolvedLinks: { [note.path]: Object.fromEntries(PATHS.map((path) => [path, 1])) } } as any }) as any;
  app.fileManager = { renameFile: vi.fn((file: any, path: string) => vault.rename(file, path)) };
  const conversionPresets = DEFAULT_SETTINGS.conversionPresets.map((preset) => ({ ...preset }));
  conversionPresets.push({ ...conversionPresets[1], name: 'Small', quality: 40, skipConversionPatterns: '*.gif' });
  const settings: ImageConverterSettings = {
    ...DEFAULT_SETTINGS, conversionPresets, selectedGlobalPreset: 'WebP 75', selectedConversionPreset: 'WEBP (75, no resizing)', ...changes
  };
  const supportedImageFormats = { isSupported: (_mime?: string, name?: string) => /\.(png|jpe?g|webp|gif)$/i.test(name || '') };
  const imageProcessor = { processImage: vi.fn(async (_image: Blob, format: string) => makeImageBytesOfSize(format, 20)) };
  const management = new FolderAndFilenameManagement(app, settings, supportedImageFormats as any, {} as any);
  const plugin = {
    settings, supportedImageFormats, imageProcessor, folderAndFilenameManagement: management,
    saveSettings: vi.fn(async () => {}), commandOpenSettingsTab: vi.fn(async () => {}), showSizeComparisonNotification: vi.fn(),
    formatFileSize: (bytes: number) => `${bytes} B`, addStatusBarItem: () => ({ setText: vi.fn(), remove: vi.fn() })
  } as any;
  plugin.batchImageProcessor = new BatchImageProcessor(app, plugin, imageProcessor as any, management);
  return { app, vault, note, images, settings, plugin, imageProcessor };
}

async function open(env: ReturnType<typeof setup>, target: ConvertTarget) {
  const modal = new ConvertWindow(env.app, env.plugin, target);
  modal.onOpen();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const { contentEl } = modal;
  const text = (selector: string) => contentEl.querySelector(selector)?.textContent ?? '';
  const button = (label: string | RegExp) => Array.from(contentEl.querySelectorAll('button')).find((el) => (typeof label === 'string' ? el.textContent === label : label.test(el.textContent ?? ''))) as HTMLButtonElement;
  const header = (title: string) => Array.from(contentEl.querySelectorAll<HTMLButtonElement>('.image-converter-module-header')).find((el) => el.querySelector('.image-converter-module-title span')?.textContent === title) as HTMLButtonElement;
  const row = (name: string) => Array.from(contentEl.querySelectorAll('div')).find((el) => el.children.length === 3 && el.children[0].textContent?.trim() === name) as HTMLElement;
  const preset = contentEl.querySelector('select') as HTMLSelectElement;
  return {
    modal, contentEl, button, header, row, preset,
    pick(value: string) { preset.value = value; preset.dispatchEvent(new Event('change')); },
    set(name: string, value: string) {
      const control = row(name).querySelector('input, select') as HTMLInputElement;
      control.value = value;
      control.dispatchEvent(new Event(control.type === 'range' ? 'input' : 'change'));
    },
    modules: () => Array.from(contentEl.querySelectorAll('.image-converter-module-title')).map((el) => el.children[0].textContent),
    summary: (title: string) => header(title).querySelector('.image-converter-module-summary')?.textContent,
    changes: (title: string) => { const el = header(title).querySelector('.image-converter-changes')!; return el.classList.contains('image-converter-hidden') ? null : el.textContent; },
    detail: () => text('.image-converter-window-subject-detail'),
    status: () => text('.image-converter-window-status'),
    action: () => contentEl.querySelector('.image-converter-window-buttons .cta') as HTMLButtonElement
  };
}

const FOLDER: ConvertTarget = { type: 'folder', path: 'images', recursive: false, source: 'direct' };
const notices = () => ((Notice as any).instances as { message: string }[]).map((notice) => notice.message);

beforeEach(() => { (Notice as any).instances.length = 0; });

describe('the shared window', () => {
  it('has the modules each target needs, all folded', async () => {
    const env = setup();
    const expected: [ConvertTarget, string, string[]][] = [
      [{ type: 'image', file: env.images[0] }, 'Convert image', ['Preview', 'Conversion']],
      [{ type: 'note', file: env.note }, 'Convert images in note', ['Conversion', 'Skip']],
      [FOLDER, 'Convert images in folder', ['Which images', 'Conversion', 'Skip']],
      [{ type: 'vault' }, 'Convert images in vault', ['Conversion', 'Skip']]
    ];

    for (const [target, title, modules] of expected) {
      const window = await open(env, target);
      expect(window.modal.titleEl.textContent).toBe(title);
      expect(window.modules()).toEqual(modules);
      expect(window.contentEl.querySelectorAll('[aria-expanded="true"]')).toHaveLength(0);
      expect(window.contentEl.querySelector('select')).toBe(window.preset);
    }
  });

  it('opens on the default preset, and lists the presets and conversion presets', async () => {
    const { preset, summary } = await open(setup(), { type: 'vault' });

    expect(preset.value).toBe('preset:WebP 75');
    expect(Array.from(preset.querySelectorAll('optgroup')).map((group) => group.getAttribute('label'))).toEqual(['Presets', 'Conversion only']);
    expect(summary('Conversion')).toBe('WebP · quality 75 · original size');
  });

  it('picks a preset and shows its options in the module that is open', async () => {
    const { pick, header, row, summary } = await open(setup(), { type: 'vault' });
    header('Conversion').click();

    pick('conversion:Small');

    expect((row('Quality').querySelector('input') as HTMLInputElement).value).toBe('40');
    expect(summary('Conversion')).toBe('WebP · quality 40 · original size');
    expect(summary('Skip')).toContain('*.gif (preset)');
  });

  it('counts changes on the module and the preset, and resets them together', async () => {
    const env = setup();
    const { header, set, changes, button, contentEl, summary } = await open(env, { type: 'vault' });
    const total = contentEl.querySelector('.image-converter-window-preset .image-converter-changes') as HTMLElement;
    header('Conversion').click();
    set('Quality', '20');
    set('Resize', 'Width');

    expect(changes('Conversion')).toBe('2 changes');
    expect(total.textContent).toBe('2 changes');
    expect(env.settings.conversionPresets[1].quality).toBe(75);

    button('Reset all').click();

    expect(changes('Conversion')).toBeNull();
    expect(summary('Conversion')).toBe('WebP · quality 75 · original size');
  });
});

describe('the main button', () => {
  it.each(['image', 'folder'] as const)('starts one %s run when it is clicked twice', async (kind) => {
    const env = setup();
    const { action } = await open(env, kind === 'image' ? { type: 'image', file: env.images[0] } : FOLDER);

    action().click();
    action().click();
    await vi.waitFor(() => expect(env.vault.getAbstractFileByPath('images/a.webp')).toBeTruthy());
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(env.imageProcessor.processImage).toHaveBeenCalledTimes(kind === 'image' ? 1 : 4);
  });
});

describe('a batch window', () => {
  it('counts what it will convert, again when the images or what to skip change', async () => {
    const { detail, action, header, row, set } = await open(setup(), FOLDER);
    expect(detail()).toBe('4 images found');
    expect(action().textContent).toBe('Convert 4 images');

    header('Skip').click();
    set('File formats', 'gif');
    expect(detail()).toBe('4 images found, 1 skipped');

    header('Which images').click();
    const toggle = row('Include subfolders').querySelector('input') as HTMLInputElement;
    toggle.checked = true;
    toggle.dispatchEvent(new Event('change'));
    await vi.waitFor(() => expect(detail()).toBe('5 images found, 1 skipped'));
    expect(action().textContent).toBe('Convert 4 images');
  });

  it('converts, closes, and opens on "Last used" with what it skipped', async () => {
    const env = setup();
    const { modal, header, set, action, detail } = await open(env, FOLDER);
    const close = vi.spyOn(modal, 'close');
    header('Conversion').click();
    set('Quality', '20');
    header('Skip').click();
    set('File formats', 'gif, webp');
    expect(detail()).toBe('4 images found, 2 skipped');

    action().click();
    await vi.waitFor(() => expect(env.vault.getAbstractFileByPath('images/b.webp')).toBeTruthy());

    expect(close).toHaveBeenCalled();
    expect(env.imageProcessor.processImage.mock.calls.map((call: unknown[]) => call[2])).toEqual([0.2, 0.2]);
    expect(env.plugin.saveSettings).toHaveBeenCalled();
    expect(DEFAULT_SETTINGS.batchSkipOptions.noteOrFolder.formats).toBe('tif, tiff, heic');

    const again = await open(env, { type: 'note', file: env.note });
    expect(again.preset.value).toBe('last');
    expect(again.preset.querySelector('option')?.textContent).toBe('Last used (WebP 75, edited)');
    expect(again.summary('Conversion')).toBe('WebP · quality 20 · original size');
    expect(again.changes('Conversion')).toBeNull();
    expect(again.summary('Skip')).toBe('gif, webp');
    expect((await open(env, { type: 'vault' })).preset.value).toBe('preset:WebP 75');
  });

  it('remembers nothing when it is cancelled', async () => {
    const env = setup();
    const { modal, header, set, button } = await open(env, FOLDER);
    header('Conversion').click();
    set('Quality', '20');

    button('Cancel').click();
    modal.onClose();

    expect(env.settings.lastUsedConversions).toEqual({});
    expect(env.plugin.saveSettings).not.toHaveBeenCalled();
  });

  it.each([
    ['conversion:None', 'This preset changes nothing here. Pick another.'],
    ['conversion:PNGQUANT (65-80, no resizing)', 'Set the path to pngquant under Conversion.']
  ])('cannot start with %s, and says why', async (choice, reason) => {
    const { pick, status, action } = await open(setup(), { type: 'vault' });

    pick(choice);

    expect(status()).toBe(reason);
    expect(action().disabled).toBe(true);
  });

  it('says when every image is skipped', async () => {
    const { header, set, status, action } = await open(setup(), FOLDER);
    header('Skip').click();
    set('File formats', 'png, webp, gif');

    expect(status()).toBe('Every image is skipped.');
    expect(action().disabled).toBe(true);
  });

  it('opens the conversion options when their tool has no path, and can start once it has one', async () => {
    const env = setup();
    const { pick, header, set, action } = await open(env, { type: 'vault' });
    pick('conversion:PNGQUANT (65-80, no resizing)');
    expect(header('Conversion').getAttribute('aria-expanded')).toBe('true');

    set('Executable path for pngquant', '/bin/pngquant');

    expect(env.settings.pngquantExecutablePath).toBe('/bin/pngquant');
    expect(action().disabled).toBe(false);
  });
});

describe('the image window', () => {
  it('converts the image, shows the size change and closes, whatever the preset skips', async () => {
    const env = setup({ selectedGlobalPreset: '', selectedConversionPreset: 'Small' });
    const { modal, action } = await open(env, { type: 'image', file: env.images[3] });
    const close = vi.spyOn(modal, 'close');

    action().click();
    await vi.waitFor(() => expect(close).toHaveBeenCalled());

    expect(env.vault.getAbstractFileByPath('images/d.webp')).toBeTruthy();
    expect(env.plugin.showSizeComparisonNotification).toHaveBeenCalledWith(100, 20);
  });

  it('stays open when the image cannot be converted', async () => {
    const env = setup();
    env.imageProcessor.processImage.mockImplementation(async () => makeImageBytesOfSize('PNG', 100));
    const { modal, action, status } = await open(env, { type: 'image', file: env.images[0] });
    const close = vi.spyOn(modal, 'close');

    action().click();
    await vi.waitFor(() => expect(notices()).toHaveLength(1));

    expect(notices()[0]).toBe('"a.png" could not be converted to WEBP. The file was not changed.');
    expect(close).not.toHaveBeenCalled();
    expect(action().disabled).toBe(false);
    expect(status()).toBe('Replaces the original.');
    expect(env.app.fileManager.renameFile).not.toHaveBeenCalled();
  });

  it('stays usable when the rename fails', async () => {
    const env = setup();
    env.app.fileManager.renameFile.mockRejectedValueOnce(new Error('in use'));
    const { modal, action, status } = await open(env, { type: 'image', file: env.images[0] });
    const close = vi.spyOn(modal, 'close');

    action().click();
    await vi.waitFor(() => expect(notices()).toContain('Failed to process image "a.png": in use'));
    expect(env.vault.modifyBinary).not.toHaveBeenCalled();

    expect(close).not.toHaveBeenCalled();
    expect(action().disabled).toBe(false);
    expect(status()).toBe('Replaces the original.');
  });

  it('opens on the preset it ran with last, and on "Last used" once that was edited', async () => {
    const env = setup();
    const first = await open(env, { type: 'image', file: env.images[0] });
    first.pick('conversion:Small');
    first.action().click();
    await vi.waitFor(() => expect(env.settings.lastUsedConversions.image).toBeTruthy());

    const second = await open(env, { type: 'image', file: env.images[1] });
    expect(second.preset.value).toBe('conversion:Small');
    expect(second.preset.textContent).not.toContain('Last used');

    second.header('Conversion').click();
    second.set('Quality', '20');
    second.action().click();
    await vi.waitFor(() => expect(env.settings.lastUsedConversions.image?.edited).toBe(true));

    const third = await open(env, { type: 'image', file: env.images[2] });
    expect(third.preset.value).toBe('last');
    expect(third.preset.querySelector('option')?.textContent).toBe('Last used (Small, edited)');
    expect(third.summary('Conversion')).toBe('WebP · quality 20 · original size');
  });

  it('makes the preview only while it is open', async () => {
    const env = setup();
    const { header, contentEl } = await open(env, { type: 'image', file: env.images[0] });
    expect(env.imageProcessor.processImage).not.toHaveBeenCalled();

    header('Preview').click();
    await vi.waitFor(() => expect(contentEl.querySelector('.image-converter-window-preview img')).toBeTruthy());
    header('Preview').click();

    expect(env.imageProcessor.processImage).toHaveBeenCalledTimes(1);
    expect(contentEl.querySelector('.image-converter-window-preview')).toBeNull();
  });
});

describe('when an image already has the output format but needs a new name', () => {
  const webp = DEFAULT_SETTINGS.conversionPresets[1];

  async function setupUnrenamed() {
    const env = setup();
    await env.vault.modifyBinary(env.images[0], makeImageBytesOfSize('WEBP', 20));
    env.vault.modifyBinary.mockClear();
    return env;
  }

  it('converts the image with the chosen quality, and renames it', async () => {
    const env = await setupUnrenamed();

    await env.plugin.batchImageProcessor.convertImageFile(env.images[0], { ...webp, quality: 40 });

    expect(env.imageProcessor.processImage.mock.calls[0].slice(1, 3)).toEqual(['WEBP', 0.4]);
    expect(env.vault.modifyBinary).toHaveBeenCalledOnce();
    expect(env.images[0].path).toBe('images/a.webp');
  });

  it('keeps the bytes but renames the image when the result is larger', async () => {
    const env = await setupUnrenamed();
    env.imageProcessor.processImage.mockResolvedValue(makeImageBytesOfSize('WEBP', 30));

    await env.plugin.batchImageProcessor.convertImageFile(env.images[0], {
      ...webp,
      revertToOriginalIfLarger: true,
      minimumCompressionSavingsInKB: 0,
    });

    expect(env.images[0].path).toBe('images/a.webp');
    expect(env.imageProcessor.processImage).toHaveBeenCalledOnce();
    expect(env.vault.modifyBinary).not.toHaveBeenCalled();
  });
});

describe('when conversion would otherwise leave an image unchanged', () => {
  const changes = (metadataMode: ImageConverterSettings['metadataMode']) => ({
    metadataMode,
    conversionPresets: [{ ...DEFAULT_SETTINGS.conversionPresets[1], name: 'Full', quality: 100 }],
    globalPresets: [],
    selectedConversionPreset: 'Full',
  });

  it('still converts a single image, whose content may not match its extension', async () => {
    const env = setup(changes('keep-all'));
    const webpWithPngData = env.images[2];
    const { action } = await open(env, { type: 'image', file: webpWithPngData });

    action().click();

    await vi.waitFor(() => expect(env.vault.modifyBinary).toHaveBeenCalledWith(webpWithPngData, makeImageBytesOfSize('WEBP', 20)));
    expect(webpWithPngData.path).toBe('images/c.webp');
  });

  it('refuses a single image without a conversion or a resize', async () => {
    const env = setup();
    const { pick, status, action } = await open(env, { type: 'image', file: env.images[2] });

    pick('conversion:None');

    expect(status()).toBe('This preset changes nothing here. Pick another.');
    expect(action().disabled).toBe(true);
  });

  it.each([['keep-all', 0], ['strip-location', 1], ['strip-all', 1]])('with metadata set to %s, is converted by a batch run %s times, as the window counts', async (mode, count) => {
    const env = setup({ ...changes(mode), batchSkipOptions: { noteOrFolder: { formats: 'png,gif', folders: '', targetFormat: false }, vault: { formats: '', folders: '', targetFormat: false } } });

    const { action } = await open(env, FOLDER);
    expect(action().textContent).toBe(`Convert ${count} ${count === 1 ? 'image' : 'images'}`);

    await env.plugin.batchImageProcessor.run(FOLDER, env.settings.conversionPresets[0], env.settings.batchSkipOptions.noteOrFolder);
    expect(env.imageProcessor.processImage).toHaveBeenCalledTimes(count);
  });

  it('stays unchanged without a conversion, whatever the metadata setting', async () => {
    const env = setup({ ...changes('strip-all'), conversionPresets: [{ ...DEFAULT_SETTINGS.conversionPresets[0], name: 'Full' }] });

    const { action } = await open(env, { type: 'vault' });

    expect(action().disabled).toBe(true);
  });
});
