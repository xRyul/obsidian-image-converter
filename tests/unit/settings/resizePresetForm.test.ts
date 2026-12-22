import { describe, expect, it } from 'vitest';
import { ResizePresetForm } from '../../../src/settings/presets/ResizePresetForm';
import { NonDestructiveResizePreset } from '../../../src/settings/NonDestructiveResizeSettings';
import { PresetSummaries } from '../../../src/settings/presets/PresetSummaries';
import type ImageConverterPlugin from '../../../src/main';

// What the link gets from a resize preset: the width alone, or both (#403)
describe('Resize preset form: "Size saved in the link"', () => {
  const base: NonDestructiveResizePreset = {
    name: 'p', resizeDimension: 'width', width: 500, resizeScaleMode: 'auto',
    respectEditorMaxWidth: true, maintainAspectRatio: true, resizeUnits: 'pixels',
  };
  function render(preset: NonDestructiveResizePreset) {
    const container = document.createElement('div');
    new ResizePresetForm().renderResizePresetFormFields(container, preset);
    const linkSizeSelects = () => container.querySelectorAll<HTMLSelectElement>('.image-converter-resize-link-size-setting select');
    return { container, linkSizeSelects };
  }

  it('shows "Width only" for a preset saved before the choice, and stores what is picked', () => {
    const preset = { ...base };
    const [select] = render(preset).linkSizeSelects();
    expect(select.value).toBe('width');

    select.value = 'width-and-height';
    select.dispatchEvent(new Event('change'));

    expect(preset).toEqual({ ...base, linkSize: 'width-and-height' });
  });

  it('has the choice once for each dimension that works a size out, and not for none or a custom size', () => {
    const { container, linkSizeSelects } = render({ ...base });
    const [dimension] = container.querySelectorAll('select');
    const shown = ['height', 'longest-edge', 'editor-max-width', 'both', 'width', 'none'].map((value) => {
      dimension.value = value;
      dimension.dispatchEvent(new Event('change'));
      return linkSizeSelects().length;
    });
    expect(shown).toEqual([1, 1, 1, 0, 1, 0]);
  });

  it('is named on the preset\'s card, but not for a custom size', () => {
    const summaries = new PresetSummaries({} as ImageConverterPlugin, {} as never);
    const lines = (preset: NonDestructiveResizePreset) => Array.from(summaries.getResizePresetSummary(preset).children).map(el => el.textContent);
    expect(lines(base)).toContain('Size in the Link: Width only (|500)');
    expect(lines({ ...base, linkSize: 'width-and-height' })).toContain('Size in the Link: Width and height (|500x375)');
    expect(lines({ ...base, resizeDimension: 'both', customValue: '300x100' }).join()).not.toContain('Size in the Link');
  });
});
