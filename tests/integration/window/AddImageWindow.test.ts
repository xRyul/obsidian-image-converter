/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Platform } from 'obsidian';
import { FolderAndFilenameManagement } from '../../../src/FolderAndFilenameManagement';
import { DEFAULT_SETTINGS } from '../../../src/settings/defaults';
import type { ImageConverterSettings } from '../../../src/settings/types';
import { SupportedImageFormats } from '../../../src/SupportedImageFormats';
import { VariableProcessor } from '../../../src/VariableProcessor';
import { AddImageWindow } from '../../../src/window/AddImageWindow';
import { fakeApp, fakeVault, fakeTFile } from '../../factories/obsidian';

const pngFile = (name = 'image.png') => new File([new Uint8Array([1, 2, 3])], name, { type: 'image/png' });

function setup(changes: Partial<ImageConverterSettings> = {}) {
  const note = fakeTFile({ path: 'notes/Fox.md' });
  const vault = fakeVault({ files: [note], attachmentFolderPath: 'attachments' }) as any;
  const app = fakeApp({ vault }) as any;
  app.workspace.getActiveFile = () => note;
  const conversionPresets = DEFAULT_SETTINGS.conversionPresets.map((preset) => ({ ...preset }));
  conversionPresets.push({ ...conversionPresets[1], name: 'Small', quality: 40, outputFormat: 'JPEG', skipConversionPatterns: '*.gif' });
  const settings: ImageConverterSettings = {
    ...DEFAULT_SETTINGS,
    conversionPresets,
    folderPresets: [...DEFAULT_SETTINGS.folderPresets, { type: 'CUSTOM', name: 'Assets', customTemplate: 'assets' }],
    globalPresets: [
      { ...DEFAULT_SETTINGS.globalPresets[0], filenamePreset: 'Keep original name' },
      { name: 'Blog', folderPreset: 'Assets', filenamePreset: 'Keep original name', conversionPreset: 'Small', linkFormatPreset: 'Markdown, Relative', resizePreset: 'Width 500px' }
    ],
    selectedGlobalPreset: 'WebP 75',
    selectedConversionPreset: 'WEBP (75, no resizing)',
    modalSessionState: undefined,
    ...changes
  };
  const supportedImageFormats = new SupportedImageFormats(app);
  const variableProcessor = new VariableProcessor(app, settings);
  const plugin = {
    settings, supportedImageFormats, variableProcessor,
    folderAndFilenameManagement: new FolderAndFilenameManagement(app, settings, supportedImageFormats, variableProcessor),
    saveSettings: vi.fn(async () => {}), commandOpenSettingsTab: vi.fn(async () => {}), formatFileSize: (bytes: number) => `${bytes} bytes`
  } as any;
  return { app, plugin, settings };
}

const opened: AddImageWindow[] = [];

function openWindow(env: ReturnType<typeof setup>, { image = pngFile(), conversionOff = false } = {}) {
  const onDone = vi.fn();
  const modal = new AddImageWindow(env.app, env.plugin, image, conversionOff, onDone);
  // Obsidian calls onClose once when close() is called.
  let isClosed = false;
  modal.close = () => { if (!isClosed) { isClosed = true; modal.onClose(); } };
  const { contentEl } = modal;
  document.body.appendChild(contentEl);
  modal.onOpen();
  opened.push(modal);
  const field = (name: string) => {
    const label = Array.from(contentEl.querySelectorAll('.image-converter-window-field label')).find((el) => el.textContent === name);
    return label ? contentEl.querySelector<HTMLInputElement>(`#${label.getAttribute('for')}`) : null;
  };
  const type = (input: HTMLInputElement, value: string) => {
    input.value = value;
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new Event('change'));
  };
  const header = (title: string) => Array.from(contentEl.querySelectorAll<HTMLButtonElement>('.image-converter-module-header')).find((el) => el.textContent?.startsWith(title)) as HTMLButtonElement;
  const row = (name: string) => Array.from(contentEl.querySelectorAll('div')).find((el) => el.children.length === 3 && el.children[0].textContent?.trim() === name) as HTMLElement;
  const preset = contentEl.querySelector('select') as HTMLSelectElement;
  const pick = (value: string) => {
    preset.value = value;
    preset.dispatchEvent(new Event('change'));
  };
  return {
    modal, contentEl, onDone, field, type, header, row,
    preset, pick,
    summary: (title: string) => header(title).querySelector('.image-converter-module-summary')?.textContent,
    total: () => { const el = contentEl.querySelector('.image-converter-window-preset .image-converter-changes')!; return el.classList.contains('image-converter-hidden') ? null : el.textContent; },
    status: () => contentEl.querySelector('.image-converter-window-status')?.textContent,
    button: (label: string) => Array.from(contentEl.querySelectorAll('button')).find((el) => el.textContent === label && !el.classList.contains('image-converter-hidden')) as HTMLButtonElement,
    press: (target: EventTarget, init: Partial<KeyboardEvent> = {}) => (modal.scope as any).keys
      .filter(({ key }: any) => key === 'Enter').map(({ func }: any) => func({ target, isComposing: false, ...init }))
  };
}

beforeEach(() => {
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:picture'), revokeObjectURL: vi.fn() }));
});
afterEach(() => {
  opened.splice(0).forEach((modal) => {
    modal.close();
    modal.contentEl.remove();
  });
  vi.unstubAllGlobals();
  vi.useRealTimers();
  Platform.isMobile = false;
});

describe('the add image window', () => {
  it('opens on the preset, with the filename in view and everything else folded', async () => {
    const { modal, preset, field, contentEl, summary, total } = openWindow(setup());

    expect(modal.titleEl.textContent).toBe('Add image');
    expect(preset.value).toBe('preset:WebP 75');
    expect(preset.textContent).not.toContain('Last used');
    expect(field('Filename')?.value).toBe('{imagename}');
    expect(contentEl.querySelectorAll('[aria-expanded="true"]')).toHaveLength(0);
    expect(summary('Conversion')).toBe('WebP · quality 75 · original size');
    expect(summary('In the note')).toBe('Default (Wikilink, Shortest) · Default (No Resize)');
    expect(total()).toBeNull();
    await vi.waitFor(() => expect(summary('Save to')).toBe('attachments/image.webp'));
  });

  it('sets all five options from one preset, and hands them on', () => {
    const { pick, field, button, onDone } = openWindow(setup());
    pick('preset:Blog');
    expect(field('Filename')?.value).toBe('{imagename}');

    button('Add image').click();

    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onDone.mock.calls[0][0]).toMatchObject({
      selectedConversionPreset: { name: 'Blog', outputFormat: 'JPEG', quality: 40, skipConversionPatterns: '*.gif' },
      selectedFolderPreset: { type: 'CUSTOM', customTemplate: 'assets' },
      selectedFilenamePreset: { customTemplate: '{imagename}' },
      selectedLinkFormatPreset: { name: 'Markdown, Relative' },
      selectedResizePreset: { name: 'Width 500px' },
      caption: ''
    });
  });

  it('changes this image alone, not the saved presets', () => {
    const env = setup();
    const { header, row, button, onDone } = openWindow(env);
    header('Conversion').click();
    const slider = row('Quality').querySelector('input') as HTMLInputElement;
    slider.value = '20';
    slider.dispatchEvent(new Event('input'));

    button('Add image').click();

    expect(onDone.mock.calls[0][0].selectedConversionPreset.quality).toBe(20);
    expect(env.settings.conversionPresets[1].quality).toBe(75);
  });

  it('shows where the image is saved as the name, folder and format change', async () => {
    const { field, type, header, row, summary, pick } = openWindow(setup());
    type(field('Filename')!, '{notename}-shot');
    await vi.waitFor(() => expect(summary('Save to')).toBe('attachments/Fox-shot.webp'));

    header('Save to').click();
    type(row('Folder path').querySelector('input')!, 'zoo/{notename}');
    await vi.waitFor(() => expect(summary('Save to')).toBe('zoo/Fox/Fox-shot.webp'));

    pick('conversion:Small');
    await vi.waitFor(() => expect(summary('Save to')).toBe('zoo/Fox/Fox-shot.jpg'));
  });

  it('ignores a path preview that finishes after the options change', async () => {
    vi.useFakeTimers();
    const env = setup();
    const pending: ((result: { path: string }) => void)[] = [];
    env.plugin.folderAndFilenameManagement.previewPath = vi.fn(() => new Promise<{ path: string }>((resolve) => pending.push(resolve)));
    const { field, type, summary } = openWindow(env);
    await vi.advanceTimersByTimeAsync(150);
    expect(pending).toHaveLength(1);

    type(field('Filename')!, 'fox');
    await vi.advanceTimersByTimeAsync(150);
    expect(pending).toHaveLength(2);

    pending[0]({ path: 'attachments/old.webp' });
    await Promise.resolve();
    expect(summary('Save to')).toBe('…');

    pending[1]({ path: 'attachments/fox.webp' });
    await Promise.resolve();
    expect(summary('Save to')).toBe('attachments/fox.webp');
  });

  it('adds nothing when it is closed or cancelled', () => {
    for (const leave of ['close', 'Cancel'] as const) {
      const env = setup();
      const { modal, field, type, button, onDone } = openWindow(env);
      type(field('Filename')!, 'fox');
      if (leave === 'close') modal.close();
      else button('Cancel').click();

      expect(onDone.mock.calls).toEqual([[null]]);
      expect(env.settings.modalSessionState).toBeUndefined();
      expect(env.plugin.saveSettings).not.toHaveBeenCalled();
    }
  });
});

describe('changes in the add image window', () => {
  it('are counted and highlighted, with per-row and all resets', () => {
    const { field, type, header, row, total, button, summary } = openWindow(setup());
    const filename = field('Filename')!;
    type(filename, 'fox');
    header('In the note').click();
    const size = row('Display size').querySelector('select')!;
    const defaultSize = size.value;
    size.value = 'Width 500px';
    size.dispatchEvent(new Event('change'));

    expect(total()).toBe('2 changes');
    expect(filename.closest('.image-converter-window-field')?.classList.contains('image-converter-changed')).toBe(true);
    expect(row('Display size').classList.contains('image-converter-changed')).toBe(true);

    row('Display size').querySelector<HTMLButtonElement>('button.image-converter-reset')!.click();
    expect(row('Display size').querySelector('select')?.value).toBe(defaultSize);
    expect(filename.value).toBe('fox');
    expect(total()).toBe('1 change');

    button('Reset all').click();
    expect(total()).toBeNull();
    expect(summary('In the note')).toBe('Default (Wikilink, Shortest) · Default (No Resize)');
  });

  it('keeps the filename and folder for the next image, highlighted, until another preset is picked', () => {
    const env = setup();
    const first = openWindow(env);
    first.type(first.field('Filename')!, '{notename}-fox');
    first.header('Save to').click();
    first.type(first.row('Folder path').querySelector('input')!, 'zoo');
    first.button('Add image').click();

    const next = openWindow(env);
    expect(next.field('Filename')?.value).toBe('{notename}-fox');
    expect(next.total()).toBe('2 changes');

    next.pick('preset:Blog');
    expect(next.field('Filename')?.value).toBe('{imagename}');
    expect(next.total()).toBeNull();
  });

  it('stay when only the conversion is picked, along with the rest of the preset picked before it', () => {
    const { pick, field, type, header, row, total, button, onDone } = openWindow(setup());
    pick('preset:Blog');
    type(field('Filename')!, 'invoice-march');
    header('In the note').click();
    const size = row('Display size').querySelector('select')!;
    size.value = 'Default (No Resize)';
    size.dispatchEvent(new Event('change'));

    pick('conversion:WEBP (75, no resizing)');

    expect(field('Filename')?.value).toBe('invoice-march');
    expect(total()).toBe('2 changes');
    button('Add image').click();
    expect(onDone.mock.calls[0][0]).toMatchObject({
      selectedConversionPreset: { outputFormat: 'WEBP', quality: 75 },
      selectedFilenamePreset: { customTemplate: 'invoice-march' },
      selectedFolderPreset: { type: 'CUSTOM', customTemplate: 'assets' },
      selectedLinkFormatPreset: { name: 'Markdown, Relative' },
      selectedResizePreset: { name: 'Default (No Resize)' }
    });
  });
});

describe('a template saving would refuse', () => {
  it('stops the image from being added, and says why', () => {
    const { field, type, status, button, press, onDone } = openWindow(setup());
    const filename = field('Filename')!;
    type(filename, '{notname}');

    expect(status()).toContain('{notname}');
    expect(button('Add image').disabled).toBe(true);
    press(filename);
    expect(onDone).not.toHaveBeenCalled();

    type(filename, '{notename}');
    expect(status()).toBe('');
    expect(button('Add image').disabled).toBe(false);
  });

  it('is found in the folder too', () => {
    const { header, row, type, status } = openWindow(setup());
    header('Save to').click();

    type(row('Folder path').querySelector('input')!, '../out');

    expect(status()).not.toBe('');
  });

  it('disables Add image when a custom folder path is empty', () => {
    const { pick, header, row, type, status, button } = openWindow(setup());
    pick('preset:Blog');
    header('Save to').click();
    const folderPath = () => row('Folder path').querySelector('input')!;

    type(folderPath(), '');
    expect(status()).toBe('Enter a folder path under Save to, or pick another folder.');
    expect(button('Add image').disabled).toBe(true);

    type(folderPath(), 'zoo');
    expect(status()).toBe('');
    expect(button('Add image').disabled).toBe(false);

    type(folderPath(), '');
    const folder = row('Folder').querySelector('select')!;
    folder.value = 'Root folder';
    folder.dispatchEvent(new Event('change'));
    expect(status()).toBe('');
    expect(button('Add image').disabled).toBe(false);
  });
});

describe('an image that is not converted', () => {
  it('has its conversion locked while drop/paste conversion is off, and keeps its extension', async () => {
    const { header, summary, total } = openWindow(setup(), { conversionOff: true });

    expect(header('Conversion').disabled).toBe(true);
    expect(header('In the note').disabled).toBe(false);
    expect(summary('Conversion')).toBe('Off: the image is saved as it is');
    expect(total()).toBeNull();
    await vi.waitFor(() => expect(summary('Save to')).toBe('attachments/image.png'));
  });

  it('is said to be skipped when the preset leaves it out', async () => {
    const { pick, summary } = openWindow(setup(), { image: pngFile('party.gif') });

    pick('conversion:Small');

    expect(summary('Conversion')).toBe('Skipped: the preset leaves this image as it is');
    await vi.waitFor(() => expect(summary('Save to')).toBe('attachments/party.gif'));
  });

  it('needs no tool path when conversion is skipped, while a converted image does', () => {
    const PNGQUANT = 'conversion:PNGQUANT (65-80, no resizing)';
    const converted = openWindow(setup());
    converted.pick(PNGQUANT);
    expect(converted.status()).toBe('Set the path to pngquant under Conversion.');
    expect(converted.header('Conversion').getAttribute('aria-expanded')).toBe('true');

    const off = openWindow(setup(), { conversionOff: true });
    off.pick(PNGQUANT);
    expect(off.button('Add image').disabled).toBe(false);
  });
});

describe('Enter (#324, #450)', () => {
  it('adds the image from the filename, folder and caption fields', () => {
    for (const name of ['Filename', 'Caption', 'Folder path']) {
      const { field, header, row, press, onDone } = openWindow(setup({ enableImageCaptions: true }));
      header('Save to').click();
      const target = field(name) ?? row(name).querySelector('input')!;

      expect(press(target)).toEqual([false]);
      expect(onDone.mock.calls[0][0]).not.toBeNull();
    }
  });

  it('is left to a button or a list, and to an IME composition', () => {
    const { field, preset, button, press, onDone } = openWindow(setup());

    expect(press(button('Cancel'))).toEqual([undefined]);
    expect(press(preset)).toEqual([undefined]);
    expect(press(field('Filename')!, { isComposing: true })).toEqual([undefined]);
    expect(onDone).not.toHaveBeenCalled();
  });
});

describe('the caption and the picture (#516)', () => {
  it('hands on the caption without the spaces around it, and never keeps it', () => {
    const env = setup({ enableImageCaptions: true });
    const { field, type, button, onDone } = openWindow(env);
    type(field('Caption')!, '  A red fox ');

    button('Add image').click();

    expect(onDone.mock.calls[0][0].caption).toBe('A red fox');
    expect(openWindow(env).field('Caption')?.value).toBe('');
  });

  it('has no caption field while captions are off', () => {
    expect(openWindow(setup({ enableImageCaptions: false })).field('Caption')).toBeNull();
  });

  it('gives each window fields of its own, with Tab going from the filename to the caption', () => {
    const env = setup({ enableImageCaptions: true });
    const [first, second] = [openWindow(env, { image: pngFile('a.png') }), openWindow(env, { image: pngFile('b.png') })];

    expect(first.field('Filename')?.id).not.toBe(second.field('Filename')?.id);
    expect(first.preset.id).not.toBe(second.preset.id);
    const stops = Array.from(first.contentEl.querySelectorAll('input, button, select'));
    expect(stops[stops.indexOf(first.field('Filename')!) + 1]).toBe(first.field('Caption'));
  });

  it('names the image and lets go of its picture once closed', () => {
    const { modal, contentEl } = openWindow(setup(), { image: pngFile('shot.png') });
    expect(contentEl.querySelector('.image-converter-window-subject-name')?.textContent).toBe('shot.png');
    expect(contentEl.querySelector('.image-converter-window-picture img')?.getAttribute('src')).toBe('blob:picture');

    modal.close();

    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:picture');
  });
});

describe('the filename on a phone, whose keyboard drops the selection', () => {
  function openOnPhone() {
    vi.useFakeTimers();
    Platform.isMobile = true;
    const view = openWindow(setup());
    view.modal.open();
    const filename = view.field('Filename')!;
    filename.setSelectionRange(filename.value.length, filename.value.length);
    return { ...view, filename };
  }

  it('is selected again, so typing replaces it', () => {
    const { filename } = openOnPhone();

    vi.advanceTimersByTime(1000);

    expect([filename.selectionStart, filename.selectionEnd]).toEqual([0, filename.value.length]);
  });

  it('is left alone once something is typed', () => {
    const { filename, type } = openOnPhone();
    type(filename, 'beach');
    filename.setSelectionRange(5, 5);

    vi.advanceTimersByTime(1000);

    expect(filename.selectionStart).toBe(5);
  });
});
