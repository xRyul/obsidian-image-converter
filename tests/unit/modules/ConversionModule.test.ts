import { describe, it, expect, vi } from 'vitest';
import { ConversionModule } from '../../../src/modules/ConversionModule';
import type { ConversionOptions, OutputFormat, ResizeMode } from '../../../src/settings/types';

const WEBP: ConversionOptions = {
  outputFormat: 'WEBP',
  quality: 75,
  colorDepth: 1,
  resizeMode: 'None',
  desiredWidth: 800,
  desiredHeight: 600,
  desiredLongestEdge: 1000,
  enlargeOrReduce: 'Auto',
  allowLargerFiles: false,
  revertToOriginalIfLarger: false,
  minimumCompressionSavingsInKB: 30,
  pngquantQuality: '65-80',
  ffmpegCrf: 23,
  ffmpegPreset: 'medium'
};

function draw(changes: Partial<ConversionOptions> = {}, renderTools?: (containerEl: HTMLElement) => void) {
  const options: ConversionOptions = { ...WEBP, ...changes };
  const containerEl = document.createElement('div');
  const module = new ConversionModule(options, { revertDefaults: { revertToOriginalIfLarger: true, minimumCompressionSavingsInKB: 12 }, renderTools });
  module.render(containerEl);

  // The Obsidian mock puts the name, description and controls in each setting row.
  const row = (name: string) => Array.from(containerEl.querySelectorAll('div')).find((el) => el.children.length === 3 && el.children[0].textContent?.trim() === name);
  const rows = () => Array.from(containerEl.querySelectorAll('div')).filter((el) => el.children.length === 3 && el.children[0].textContent).map((el) => el.children[0].textContent?.trim());
  const change = (name: string, value: string, index = 0) => {
    const control = row(name)?.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select')[index];
    if (!control) throw new Error(`No control in "${name}"`);
    control.value = value;
    control.dispatchEvent(new Event(control.type === 'range' ? 'input' : 'change'));
  };
  return { options, containerEl, row, rows, change };
}

describe('ConversionModule', () => {
  it.each<[OutputFormat, string[]]>([
    ['WEBP', ['Quality']],
    ['JPEG', ['Quality']],
    ['ORIGINAL', ['Quality']],
    ['PNG', ['Color depth']],
    ['PNGQUANT', ['Quality range']],
    ['AVIF', ['Quality (CRF)', 'Encoding speed']],
    ['NONE', []]
  ])('shows only the controls used by %s', (outputFormat, own) => {
    const { rows } = draw({ outputFormat });

    expect(rows()).toEqual(['Output format', ...own, 'Resize', 'Revert to original if larger']);
  });

  it('stores the selected format and replaces the previous format options', () => {
    const { options, rows, change } = draw();

    change('Output format', 'PNG');

    expect(options.outputFormat).toBe('PNG');
    expect(rows()).toContain('Color depth');
    expect(rows()).not.toContain('Quality');
  });

  it.each<[ResizeMode, number]>([['Fit', 2], ['Fill', 2], ['Width', 1], ['Height', 1], ['LongestEdge', 1], ['ShortestEdge', 1]])(
    'shows the sizes and scale for %s resizing', (resizeMode, sizes) => {
      const { row, rows } = draw({ resizeMode });

      expect(row('Resize')?.querySelectorAll('input')).toHaveLength(sizes);
      expect(rows()).toContain('Scale');
    });

  it('shows no size and no scale without a resize', () => {
    const { row, rows } = draw();

    expect(row('Resize')?.querySelectorAll('input')).toHaveLength(0);
    expect(rows()).not.toContain('Scale');
  });

  it('stores the selected size for each resize mode', () => {
    const { options, change } = draw();

    change('Resize', 'Fit');
    change('Resize', '640', 1);
    change('Resize', '480', 2);
    change('Resize', 'ShortestEdge');
    change('Resize', '1200', 1);

    expect(options).toMatchObject({ resizeMode: 'ShortestEdge', desiredWidth: 640, desiredHeight: 480, desiredLongestEdge: 1200 });
  });

  it.each(['', '0', '-5', 'wide', '12.5'])('keeps the previous size when "%s" is entered', (typed) => {
    const { options, change } = draw({ resizeMode: 'Width' });

    change('Resize', typed, 1);

    expect(options.desiredWidth).toBe(800);
  });

  it('keeps the previous CRF for empty or invalid input', () => {
    const { options, change } = draw({ outputFormat: 'AVIF' });

    for (const value of ['', 'wide', '12.5', '-1']) {
      change('Quality (CRF)', value);
      expect(options.ffmpegCrf).toBe(23);
    }
    change('Quality (CRF)', '30');
    expect(options.ffmpegCrf).toBe(30);
  });

  it('offers the speeds of the detected encoder, and hides them for an encoder that has none', () => {
    const withSpeeds = draw({ outputFormat: 'AVIF', detectedEncoder: 'av1_nvenc', ffmpegPreset: 'p2' });
    const speeds = Array.from(withSpeeds.row('Encoding speed')?.querySelectorAll('option') ?? []).map((option) => option.value);
    expect(speeds).toEqual(['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7']);
    expect(withSpeeds.options.ffmpegPreset).toBe('p2');

    expect(draw({ outputFormat: 'AVIF', detectedEncoder: 'av1_qsv' }).rows()).not.toContain('Encoding speed');
  });

  it('uses the middle speed when the detected encoder does not support the saved one', () => {
    const { options } = draw({ outputFormat: 'AVIF', detectedEncoder: 'av1_nvenc', ffmpegPreset: 'medium' });

    expect(options.ffmpegPreset).toBe('p4');
  });

  it('does not change options when drawn without a detected encoder', () => {
    expect(draw().options).toEqual(WEBP);
    expect(draw({ outputFormat: 'AVIF' }).options).toEqual({ ...WEBP, outputFormat: 'AVIF' });
  });

  it('shows the minimum savings only while "Revert to original if larger" is on, and stores both', async () => {
    const { options, row, rows, change } = draw();
    expect(rows()).not.toContain('Minimum compression savings (KB)');

    const toggle = row('Revert to original if larger')?.querySelector('input') as HTMLInputElement;
    toggle.checked = true;
    toggle.dispatchEvent(new Event('change'));
    await vi.waitFor(() => expect(rows()).toContain('Minimum compression savings (KB)'));
    change('Minimum compression savings (KB)', '50');

    expect(options).toMatchObject({ revertToOriginalIfLarger: true, minimumCompressionSavingsInKB: 50 });
  });

  it('shows the supplied revert defaults when a preset predates those values', () => {
    const { row } = draw({ revertToOriginalIfLarger: undefined, minimumCompressionSavingsInKB: undefined });

    expect(row('Minimum compression savings (KB)')?.querySelector('input')?.value).toBe('12');
  });

  it('renders the supplied tool settings after the format and refreshes them on format changes', () => {
    const renderTools = vi.fn((containerEl: HTMLElement) => { containerEl.createDiv({ cls: 'tools' }); });
    const { containerEl, change } = draw({}, renderTools);

    change('Output format', 'AVIF');

    expect(renderTools).toHaveBeenCalledTimes(2);
    expect(containerEl.querySelectorAll('.tools')).toHaveLength(1);
  });
});

describe('ConversionModule with a baseline', () => {
  function drawWithBaseline(changes: Partial<ConversionOptions> = {}, baseline: ConversionOptions = WEBP) {
    const options: ConversionOptions = { ...baseline, ...changes };
    const containerEl = document.createElement('div');
    const onChange = vi.fn();
    new ConversionModule(options, { baseline, onChange, revertDefaults: { revertToOriginalIfLarger: false, minimumCompressionSavingsInKB: 30 } }).render(containerEl);
    const row = (name: string) => {
      const el = Array.from(containerEl.querySelectorAll('div')).find((candidate) => candidate.children.length === 3 && candidate.children[0].textContent?.trim() === name);
      if (!el) throw new Error(`No row "${name}"`);
      return el;
    };
    const resetButton = (name: string) => Array.from(row(name).querySelectorAll('button')).find((button) => button.textContent === 'Reset') as HTMLButtonElement;
    const isMarked = (name: string) => row(name).classList.contains('image-converter-changed') && !resetButton(name).classList.contains('image-converter-hidden');
    const set = (name: string, value: string, index = 0) => {
      const control = row(name).querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select')[index];
      control.value = value;
      control.dispatchEvent(new Event(control.type === 'range' ? 'input' : 'change'));
    };
    return { options, onChange, isMarked, resetButton, set };
  }

  it('marks only the rows that differ', () => {
    const { isMarked, set } = drawWithBaseline();
    expect(isMarked('Quality')).toBe(false);

    set('Quality', '20');

    expect(isMarked('Quality')).toBe(true);
    expect(isMarked('Output format')).toBe(false);

    set('Quality', '75');
    expect(isMarked('Quality')).toBe(false);
  });

  it('resets one row and leaves the others changed', () => {
    const { options, onChange, isMarked, resetButton } = drawWithBaseline({ quality: 20, outputFormat: 'JPEG' });

    resetButton('Quality').click();

    expect(options).toMatchObject({ quality: 75, outputFormat: 'JPEG' });
    expect(isMarked('Quality')).toBe(false);
    expect(isMarked('Output format')).toBe(true);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('resets a resize with its sizes', () => {
    const { options, set, resetButton } = drawWithBaseline({}, { ...WEBP, resizeMode: 'Fit' });
    set('Resize', '10', 2);
    set('Resize', 'Width');
    set('Resize', '20', 1);

    resetButton('Resize').click();

    expect(options).toMatchObject({ resizeMode: 'Fit', desiredWidth: 800, desiredHeight: 600 });
  });
});
