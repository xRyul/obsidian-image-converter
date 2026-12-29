import { describe, it, expect } from 'vitest';
import { DEFAULT_SETTINGS } from '../../../src/settings/defaults';
import { LinkFormatSettings } from '../../../src/settings/LinkFormatSettings';
import { NonDestructiveResizeSettings } from '../../../src/settings/NonDestructiveResizeSettings';
import type { ImageConverterSettings } from '../../../src/settings/types';
import { NewImageState, getNewImagePreset } from '../../../src/window/newImageOptions';

const WEBP = 'WEBP (75, no resizing)';

function makeSettings(changes: Partial<ImageConverterSettings> = {}): ImageConverterSettings {
  return {
    ...DEFAULT_SETTINGS,
    folderPresets: [...DEFAULT_SETTINGS.folderPresets, { type: 'CUSTOM', name: 'Assets', customTemplate: 'assets/{YYYY}' }],
    globalPresets: [
      ...DEFAULT_SETTINGS.globalPresets,
      { name: 'Blog', folderPreset: 'Assets', filenamePreset: 'Keep original name', conversionPreset: WEBP, linkFormatPreset: 'Markdown, Relative', resizePreset: 'Width 500px' }
    ],
    linkFormatSettings: new LinkFormatSettings(),
    nonDestructiveResizeSettings: new NonDestructiveResizeSettings(),
    selectedGlobalPreset: 'WebP 75',
    selectedConversionPreset: WEBP,
    selectedFilenamePreset: 'NoteName-Timestamp',
    ...changes
  };
}

describe('getNewImagePreset', () => {
  it('is the selected preset while the settings still match it', () => {
    expect(getNewImagePreset(makeSettings())).toBe('preset:WebP 75');
  });

  it('is the conversion preset once any of the five is picked differently, so the window saves as a paste without it does', () => {
    const settings = makeSettings({ selectedFolderPreset: 'Assets' });

    expect(getNewImagePreset(settings)).toBe(`conversion:${WEBP}`);
    expect(new NewImageState(settings, `conversion:${WEBP}`).options).toMatchObject({ folderPreset: 'Assets', folder: 'assets/{YYYY}', filename: '{notename}-{timestamp}' });
  });
});

describe('NewImageState', () => {
  it('compares typed text with the picked template, and resets one row at a time', () => {
    const state = new NewImageState(makeSettings(), 'preset:WebP 75');
    state.set('filename', 'fox');
    state.set('folderPreset', 'Assets');
    state.set('folder', 'zoo');
    expect(state.getChanged().sort()).toEqual(['filename', 'folder', 'folderPreset']);

    state.reset('folder');
    expect(state.options.folder).toBe('assets/{YYYY}');
    state.reset('folderPreset');
    expect(state.options.folder).toBe('');
    expect(state.getChanged()).toEqual(['filename']);
  });

  it('gives copies of the presets, with a typed folder as a custom one', () => {
    const settings = makeSettings();
    const state = new NewImageState(settings, 'preset:WebP 75');
    expect(state.getPresets().selectedFolderPreset).toMatchObject({ type: 'DEFAULT', customTemplate: '' });

    state.set('folder', 'zoo');
    state.set('filename', 'fox');

    expect(state.getPresets()).toMatchObject({ selectedFolderPreset: { type: 'CUSTOM', customTemplate: 'zoo' }, selectedFilenamePreset: { customTemplate: 'fox', conflictResolution: 'increment' } });
    expect(settings.folderPresets[0]).toEqual(DEFAULT_SETTINGS.folderPresets[0]);
    expect(settings.filenamePresets[1].customTemplate).toBe('{notename}-{timestamp}');
  });

  it('keeps only typed text that differs, and marks it for the next image', () => {
    const settings = makeSettings();
    const first = new NewImageState(settings, 'preset:WebP 75');
    first.set('filename', '{notename}-fox');
    first.keepText();
    expect(settings.modalSessionState).toEqual({ customFilenameOverride: '{notename}-fox' });

    const second = new NewImageState(settings, 'preset:WebP 75');
    second.useKeptText();
    expect(second.options.filename).toBe('{notename}-fox');
    expect(second.getChanged()).toEqual(['filename']);

    second.reset('filename');
    second.keepText();
    expect(settings.modalSessionState).toEqual({});
  });

  it('ignores an empty folder override left by an older version', () => {
    const state = new NewImageState(makeSettings({ modalSessionState: { customFolderOverride: '' } }), 'preset:Blog');

    state.useKeptText();

    expect(state.options.folder).toBe('assets/{YYYY}');
  });
});
