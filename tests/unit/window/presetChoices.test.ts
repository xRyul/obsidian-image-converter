import { describe, it, expect } from 'vitest';
import { DEFAULT_SETTINGS } from '../../../src/settings/defaults';
import { applyGlobalPreset, renamePresetReferences, replaceDeletedPreset } from '../../../src/settings/presets/globalPresets';
import type { ActivePresetSetting, GlobalPreset, ImageConverterSettings } from '../../../src/settings/types';
import { getNewImagePreset } from '../../../src/window/newImageOptions';
import { getDefaultPreset, getPresetChoices, getStartingChoice, rememberLastUsed, resolvePreset } from '../../../src/window/presetChoices';

const WEBP = 'WEBP (75, no resizing)';

function makeSettings(changes: Partial<ImageConverterSettings> = {}): ImageConverterSettings {
  const conversionPresets = DEFAULT_SETTINGS.conversionPresets.map((preset) => ({ ...preset }));
  conversionPresets.push({ ...conversionPresets[1], name: 'Small', quality: 40, skipConversionPatterns: '*.gif' });
  return { ...DEFAULT_SETTINGS, conversionPresets, selectedGlobalPreset: 'WebP 75', selectedConversionPreset: WEBP, ...changes };
}

describe('the default preset', () => {
  it('is the selected preset', () => {
    expect(getDefaultPreset(makeSettings())).toBe('preset:WebP 75');
  });

  it.each([{ selectedConversionPreset: 'Small' }, { selectedConversionPreset: 'Small', selectedGlobalPreset: '' }])(
    'is the selected conversion preset when that is not the one of the selected preset', (changes) => {
      expect(getDefaultPreset(makeSettings(changes))).toBe('conversion:Small');
    });
});

describe('"Last used"', () => {
  function useLast(settings: ImageConverterSettings, edited: boolean) {
    const resolved = resolvePreset(settings, 'vault', 'conversion:Small');
    if (edited) resolved.options.quality = 20;
    rememberLastUsed(settings, 'vault', 'conversion:Small', resolved, edited);
  }

  it('is listed and picked in a batch window once it has run, and is each window\'s own', () => {
    const settings = makeSettings();
    expect(getPresetChoices(settings, 'vault').last).toBeUndefined();
    expect(getStartingChoice(settings, 'vault')).toBe('preset:WebP 75');

    useLast(settings, false);

    expect(getPresetChoices(settings, 'vault').last).toBe('Last used (Small)');
    expect(getStartingChoice(settings, 'vault')).toBe('last');
    expect(getStartingChoice(settings, 'noteOrFolder')).toBe('preset:WebP 75');
  });

  it('is listed but not picked in the image window', () => {
    const settings = makeSettings();
    rememberLastUsed(settings, 'image', 'conversion:Small', resolvePreset(settings, 'image', 'conversion:Small'), false);

    expect(getPresetChoices(settings, 'image').last).toBe('Last used (Small)');
    expect(getStartingChoice(settings, 'image')).toBe('preset:WebP 75');
  });

  it('follows later changes to a preset that was not edited', () => {
    const settings = makeSettings();
    useLast(settings, false);
    settings.conversionPresets[3].quality = 50;

    expect(resolvePreset(settings, 'vault', 'last').options.quality).toBe(50);
  });

  it('keeps edited values, with the skip patterns of the preset', () => {
    const settings = makeSettings();
    useLast(settings, true);
    settings.conversionPresets[3].quality = 50;

    expect(getPresetChoices(settings, 'vault').last).toBe('Last used (Small, edited)');
    expect(resolvePreset(settings, 'vault', 'last')).toMatchObject({ options: { quality: 20 }, patterns: '*.gif' });
  });

  it('keeps its values when the preset is deleted, and its name when the preset is renamed', () => {
    const settings = makeSettings();
    useLast(settings, false);

    settings.conversionPresets[3].name = 'Tiny';
    renamePresetReferences(settings, 'selectedConversionPreset', 'Small', 'Tiny');
    expect(getPresetChoices(settings, 'vault').last).toBe('Last used (Tiny)');

    settings.conversionPresets.pop();
    expect(getPresetChoices(settings, 'vault').last).toBe('Last used');
    expect(resolvePreset(settings, 'vault', 'last')).toMatchObject({ options: { quality: 40 }, patterns: '*.gif' });
  });

  it('stays edited when it is run again unchanged', () => {
    const settings = makeSettings();
    useLast(settings, true);

    rememberLastUsed(settings, 'vault', 'last', resolvePreset(settings, 'vault', 'last'), false);

    expect(getPresetChoices(settings, 'vault').last).toBe('Last used (Small, edited)');
  });
});

describe('resolvePreset', () => {
  it('gives a copy, so a window cannot change the preset', () => {
    const settings = makeSettings();

    resolvePreset(settings, 'image', 'conversion:Small').options.quality = 1;

    expect(settings.conversionPresets[3].quality).toBe(40);
  });

  it('gives a speed the detected encoder has', () => {
    const settings = makeSettings({ ffmpegExecutablePath: '/bin/ffmpeg', detectedEncoder: 'av1_nvenc' });

    expect(resolvePreset(settings, 'image', 'conversion:Small').options).toMatchObject({ detectedEncoder: 'av1_nvenc', ffmpegPreset: 'p4' });
  });
});

describe('a deleted preset', () => {
  const blog: GlobalPreset = { name: 'Blog', folderPreset: 'Gone', filenamePreset: 'Gone', conversionPreset: 'Gone', linkFormatPreset: 'Gone', resizePreset: 'Gone' };
  const withBlog = (changes: Partial<GlobalPreset> = {}) => makeSettings({ globalPresets: [{ ...DEFAULT_SETTINGS.globalPresets[0] }, { ...blog, ...changes }] });

  it.each<[ActivePresetSetting, keyof GlobalPreset, string]>([
    ['selectedFolderPreset', 'folderPreset', 'Default (Obsidian setting)'],
    ['selectedFilenamePreset', 'filenamePreset', DEFAULT_SETTINGS.selectedFilenamePreset],
    ['selectedConversionPreset', 'conversionPreset', DEFAULT_SETTINGS.selectedConversionPreset],
    ['selectedLinkFormatPreset', 'linkFormatPreset', DEFAULT_SETTINGS.linkFormatSettings.selectedLinkFormatPreset],
    ['selectedResizePreset', 'resizePreset', DEFAULT_SETTINGS.nonDestructiveResizeSettings.selectedResizePreset]
  ])('of %s is replaced by the default in the global presets that use it, and only there', (setting, field, expected) => {
    const settings = withBlog();
    const [webp] = settings.globalPresets;
    const before = { ...webp };

    replaceDeletedPreset(settings, setting, 'Gone');

    expect(settings.globalPresets[1]).toEqual({ ...blog, [field]: expected });
    expect(webp).toEqual(before);
  });

  it.each(['preset:Blog', 'conversion:Small'] as const)('leaves a "Last used" that ran %s with the options it ran with', (choice) => {
    const settings = withBlog({ conversionPreset: 'Small' });
    rememberLastUsed(settings, 'vault', choice, resolvePreset(settings, 'vault', choice), false);

    replaceDeletedPreset(settings, 'selectedConversionPreset', 'Small');
    settings.conversionPresets.pop();

    expect(getPresetChoices(settings, 'vault').last).toBe('Last used');
    expect(resolvePreset(settings, 'vault', 'last')).toMatchObject({ options: { quality: 40 }, patterns: '*.gif' });
  });

  it('that a selected preset still names from an older version opens the windows on a preset in their list', () => {
    const settings = withBlog();
    settings.linkFormatSettings = { ...settings.linkFormatSettings };
    settings.nonDestructiveResizeSettings = { ...settings.nonDestructiveResizeSettings };
    settings.selectedGlobalPreset = 'Blog';
    applyGlobalPreset(settings, settings.globalPresets[1]);

    for (const choice of [getDefaultPreset(settings), getNewImagePreset(settings)]) {
      const { presets, conversions } = getPresetChoices(settings, 'image');
      expect([...presets, ...conversions].map(({ value }) => value)).toContain(choice);
      expect(resolvePreset(settings, 'image', choice).options.outputFormat).toBe(settings.conversionPresets[0].outputFormat);
    }
  });
});
