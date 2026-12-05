import { describe, it, expect, vi } from 'vitest';
import { FilenamePresetForm } from '../../../src/settings/presets/FilenamePresetForm';
import type { FilenamePreset } from '../../../src/settings/types';
import type ImageConverterPlugin from '../../../src/main';
import type { SettingsPreviewContext } from '../../../src/settings/SettingsPreviewContext';

/** A promise and the function that settles it, so a test decides when a slow preview finishes. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

describe('Preset form preview', () => {
  it('keeps showing why a template is refused when an earlier, slower preview finishes after it', async () => {
    const slow = deferred<string>();
    const variableProcessor = {
      validateTemplate: vi.fn((template: string) => (template.includes('{notname}')
        ? { valid: false, errors: ['Cannot use {notname} - it is not a variable. Please modify your template.'] }
        : { valid: true, errors: [] })),
      processTemplate: vi.fn(() => slow.promise),
    };
    const previewContext = { getPreviewContext: () => ({ file: new File([], 'img.png'), activeFile: {} }) };
    const form = new FilenamePresetForm({ variableProcessor } as unknown as ImageConverterPlugin, previewContext as unknown as SettingsPreviewContext);
    const container = document.createElement('div');
    const preset: FilenamePreset = { name: 'p', customTemplate: '{MD5:image}', skipRenamePatterns: '', conflictResolution: 'increment' };

    // The first preview waits on a slow template, such as {MD5:image} of a large image
    form.addCustomTemplateSetting(container, preset, () => {});
    expect(variableProcessor.processTemplate).toHaveBeenCalledTimes(1);

    // Then the template is changed to one saving would refuse, and its preview shows why at once
    const input = container.querySelector('input') as HTMLInputElement;
    input.value = '{notname}';
    input.dispatchEvent(new Event('change'));
    const preview = container.querySelector('.image-converter-preview-path') as HTMLElement;
    expect(preview.textContent).toContain('Cannot use {notname}');

    // The first preview finishes late: it is for a template no longer there, so it changes nothing
    slow.resolve('7a3b9e2c');
    await slow.promise;
    await Promise.resolve();
    expect(preview.textContent).toContain('Cannot use {notname}');
    expect(preview.classList.contains('is-error')).toBe(true);
  });

  it('shows a placeholder, not the old error, while a fixed template loads', async () => {
    const slow = deferred<string>();
    const variableProcessor = {
      validateTemplate: vi.fn((template: string) => (template.includes('{notname}')
        ? { valid: false, errors: ['Cannot use {notname} - it is not a variable. Please modify your template.'] }
        : { valid: true, errors: [] })),
      processTemplate: vi.fn(() => slow.promise),
    };
    const previewContext = { getPreviewContext: () => ({ file: new File([], 'img.png'), activeFile: {} }) };
    const form = new FilenamePresetForm({ variableProcessor } as unknown as ImageConverterPlugin, previewContext as unknown as SettingsPreviewContext);
    const container = document.createElement('div');
    const preset: FilenamePreset = { name: 'p', customTemplate: '{notname}', skipRenamePatterns: '', conflictResolution: 'increment' };
    form.addCustomTemplateSetting(container, preset, () => {});
    const preview = container.querySelector('.image-converter-preview-path') as HTMLElement;
    expect(preview.textContent).toContain('Cannot use {notname}');

    // The typo is fixed, and the new preview takes a while
    const input = container.querySelector('input') as HTMLInputElement;
    input.value = '{notename}';
    input.dispatchEvent(new Event('change'));
    expect(preview.textContent).toBe('…');
    expect(preview.classList.contains('is-error')).toBe(false);

    slow.resolve('My Note');
    await slow.promise;
    await Promise.resolve();
    expect(preview.textContent).toBe('My Note');
  });
});
