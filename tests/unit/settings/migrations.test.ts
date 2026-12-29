import { describe, it, expect } from 'vitest';
import { DEFAULT_SETTINGS } from '../../../src/settings/defaults';
import { migrateConversionWindows, migrateExecutablePaths, migrateRevertToOriginal } from '../../../src/settings/migrations';
import type { ConversionPreset, ImageConverterSettings } from '../../../src/settings/types';
import { readLegacyBatchSettings } from '../../../src/settings/legacyBatchSettings';

function makePreset(overrides: Partial<ConversionPreset>): ConversionPreset {
  return { ...DEFAULT_SETTINGS.conversionPresets[0], ...overrides };
}

/** Settings as the plugin builds them from what an older version saved. */
function loadedFrom(loaded: Partial<ImageConverterSettings>): { loaded: Partial<ImageConverterSettings>; settings: ImageConverterSettings } {
  return { loaded, settings: { ...DEFAULT_SETTINGS, ...loaded } };
}

describe('migrateRevertToOriginal', () => {
  /** Saved before the windows had their own value, with the selected preset reverting from 5 KB. */
  function savedBeforeWindowsHadTheirOwn() {
    return loadedFrom({
      conversionPresets: [makePreset({ name: 'Selected', revertToOriginalIfLarger: true, minimumCompressionSavingsInKB: 5 })],
      selectedConversionPreset: 'Selected',
      singleImageModalSettings: { outputFormat: 'PNG', quality: 55 },
    });
  }

  it('Given settings saved before the windows had their own value, Then each window gets the value of the selected preset', () => {
    const { loaded, settings } = savedBeforeWindowsHadTheirOwn();

    expect(migrateRevertToOriginal(loaded, settings)).toBe(true);

    const values = { revertToOriginalIfLarger: true, minimumCompressionSavingsInKB: 5 };
    expect(readLegacyBatchSettings(settings, 'noteOrFolder').options).toMatchObject(values);
    expect(readLegacyBatchSettings(settings, 'vault').options).toMatchObject(values);
    // What the "Process image" window kept stays
    expect(settings.singleImageModalSettings).toEqual({ outputFormat: 'PNG', quality: 55, ...values });
  });

  it('Given a window that has its own value already, Then the settings stay as they are', () => {
    const { loaded, settings } = savedBeforeWindowsHadTheirOwn();
    loaded.ProcessCurrentNoteRevertToOriginalIfLarger = false;
    settings.ProcessCurrentNoteRevertToOriginalIfLarger = false;

    expect(migrateRevertToOriginal(loaded, settings)).toBe(false);
    expect(settings.ProcessAllVaultRevertToOriginalIfLarger).toBeUndefined();
    expect(settings.singleImageModalSettings).toEqual({ outputFormat: 'PNG', quality: 55 });
  });
});

describe('migrateExecutablePaths', () => {
  const presets = [
    makePreset({ name: 'pngquant, no path', outputFormat: 'PNGQUANT', pngquantExecutablePath: '' }),
    makePreset({ name: 'pngquant', outputFormat: 'PNGQUANT', pngquantExecutablePath: 'C:/bin/pngquant.exe' }),
    makePreset({ name: 'AVIF', outputFormat: 'AVIF', ffmpegExecutablePath: 'C:/bin/ffmpeg.exe', detectedEncoder: 'libsvtav1' }),
  ];

  it('Given settings saved before the plugin kept a pngquant path, Then the plugin gets the paths and the encoder that a preset has', () => {
    const { loaded, settings } = loadedFrom({ conversionPresets: presets, ffmpegExecutablePath: '' });

    expect(migrateExecutablePaths(loaded, settings)).toBe(true);

    expect(settings.pngquantExecutablePath).toBe('C:/bin/pngquant.exe');
    expect(settings.ffmpegExecutablePath).toBe('C:/bin/ffmpeg.exe');
    expect(settings.detectedEncoder).toBe('libsvtav1');
  });

  it('Given an FFmpeg path the plugin has already, Then it and its encoder stay', () => {
    const { loaded, settings } = loadedFrom({ conversionPresets: presets, ffmpegExecutablePath: 'D:/ffmpeg.exe', detectedEncoder: 'libaom-av1' });

    migrateExecutablePaths(loaded, settings);

    expect(settings.ffmpegExecutablePath).toBe('D:/ffmpeg.exe');
    expect(settings.detectedEncoder).toBe('libaom-av1');
  });

  it('Given no pngquant preset with a path, Then the plugin gets the path the "Process image" window kept', () => {
    const { loaded, settings } = loadedFrom({ conversionPresets: [presets[0]], singleImageModalSettings: { pngquantExecutablePath: 'E:/pngquant' } });

    migrateExecutablePaths(loaded, settings);

    expect(settings.pngquantExecutablePath).toBe('E:/pngquant');
  });

  it('Given settings that have a plugin-wide pngquant path, Then nothing changes', () => {
    const { loaded, settings } = loadedFrom({ conversionPresets: presets, pngquantExecutablePath: '', ffmpegExecutablePath: '' });

    expect(migrateExecutablePaths(loaded, settings)).toBe(false);
    expect(settings.pngquantExecutablePath).toBe('');
    expect(settings.ffmpegExecutablePath).toBe('');
  });
});

describe('migrateConversionWindows', () => {
  it('makes what each window kept its "Last used", and keeps the old values', () => {
    const { loaded, settings } = loadedFrom({
      ProcessCurrentNoteconvertTo: 'jpg', ProcessCurrentNotequality: 0.6, ProcessCurrentNoteIgnoreFolders: 'old',
      ProcessAllVaultconvertTo: 'disabled', ProcessAllVaultskipImagesInTargetFormat: true, allowLargerFiles: true,
      singleImageModalSettings: { outputFormat: 'AVIF', ffmpegCrf: 31, ffmpegExecutablePath: '/bin/ffmpeg' },
    });

    expect(migrateConversionWindows(loaded, settings)).toBe(true);

    expect(settings.lastUsedConversions.noteOrFolder).toMatchObject({ edited: true, options: { outputFormat: 'JPEG', quality: 60, allowLargerFiles: true } });
    expect(settings.lastUsedConversions.vault).toMatchObject({ edited: true, options: { outputFormat: 'ORIGINAL', quality: 75, allowLargerFiles: true } });
    expect(settings.lastUsedConversions.image?.options).toMatchObject({ outputFormat: 'AVIF', ffmpegCrf: 31, resizeMode: 'None', allowLargerFiles: true });
    // Tool paths are plugin-wide, not window-specific.
    expect(settings.lastUsedConversions.image?.options.ffmpegExecutablePath).toBeUndefined();
    expect(settings.ffmpegExecutablePath).toBe('/bin/ffmpeg');
    expect(settings.batchSkipOptions).toEqual({
      noteOrFolder: { formats: 'tif,tiff,heic', folders: 'old', targetFormat: false },
      vault: { formats: '', folders: '', targetFormat: true },
    });
    expect(settings.ProcessCurrentNoteconvertTo).toBe('jpg');
    expect(DEFAULT_SETTINGS.lastUsedConversions).toEqual({});
  });

  it('leaves the image window without a "Last used" when it was never used', () => {
    const { loaded, settings } = loadedFrom({ singleImageModalSettings: { revertToOriginalIfLarger: true } });

    migrateConversionWindows(loaded, settings);

    expect(settings.lastUsedConversions.image).toBeUndefined();
  });

  it('runs once', () => {
    const { loaded, settings } = loadedFrom({ batchSkipOptions: DEFAULT_SETTINGS.batchSkipOptions });

    expect(migrateConversionWindows(loaded, settings)).toBe(false);
    expect(migrateRevertToOriginal(loaded, settings)).toBe(false);
  });
});
