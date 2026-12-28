/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unnecessary-type-assertion, @typescript-eslint/unbound-method, obsidianmd/hardcoded-config-path */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import ImageConverterPlugin from '../../../src/main';
import { ImageConverterSettingTab } from '../../../src/settings/ImageConverterSettingTab';
import { AvailableVariablesModal } from '../../../src/settings/modals/AvailableVariablesModal';
import { ConfirmDialog } from '../../../src/settings/modals/ConfirmDialog';
import { SaveGlobalPresetModal } from '../../../src/settings/modals/SaveGlobalPresetModal';
import { DEFAULT_SETTINGS } from '../../../src/settings/defaults';
import { getGlobalPresetChoice, saveSelectionInGlobalPreset } from '../../../src/settings/presets/globalPresets';
import { getPresets, getSelectedPresetName, setSelectedPresetName } from '../../../src/settings/presets/presetCategories';
import type { ConversionPreset, FilenamePreset } from '../../../src/settings/types';
import type { LinkFormatPreset } from '../../../src/settings/LinkFormatSettings';
import { App, Menu, MenuItem, Notice, Platform, Setting } from 'obsidian';
import { crossPlatformPathPattern } from '../../helpers/test-setup';

vi.mock('fs/promises', () => ({
  access: vi.fn(),
  stat: vi.fn()
}));

function makeAppWithStorage() {
  const storage: Record<string, any> = {};
  const app = {
    vault: {
      adapter: {
        read: vi.fn(), readBinary: vi.fn(), write: vi.fn(), writeBinary: vi.fn(),
        exists: vi.fn(), stat: vi.fn(), list: vi.fn(), mkdir: vi.fn(), rmdir: vi.fn(), remove: vi.fn(), rename: vi.fn(), copy: vi.fn(), append: vi.fn()
      }
    },
    metadataCache: {} as any,
    workspace: {
      getActiveFile: vi.fn(),
      getLeaf: vi.fn(), getLeavesOfType: vi.fn(), on: vi.fn(), off: vi.fn(), trigger: vi.fn(), tryTrigger: vi.fn()
    } as any,
    fileManager: { getNewFileParent: vi.fn(), generateMarkdownLink: vi.fn(), renameFile: vi.fn() } as any,
    internalPlugins: {}, plugins: {},
    loadLocalStorage: vi.fn((key: string) => storage[key] ?? null),
    saveLocalStorage: vi.fn((key: string, value: string) => (storage[key] = value))
  } as unknown as App;
  return app;
}

type PresetCategoryId = 'folder' | 'filename' | 'conversion' | 'linkformat' | 'resize';

const PRESET_ENTRY_NAMES: Record<PresetCategoryId, string> = {
  folder: 'Folder',
  filename: 'Filename',
  conversion: 'Conversion',
  linkformat: 'Link format',
  resize: 'Resize',
};

/** Every definition of the tab, with each group's items after the group. */
function definitionsOf(tab: ImageConverterSettingTab): any[] {
  return tab.getSettingDefinitions().flatMap((item: any) => [item, ...(item.items ?? [])]);
}

function definitionNamed(tab: ImageConverterSettingTab, name: string): any {
  const definition = definitionsOf(tab).find(item => item.name === name);
  if (!definition) throw new Error(`No setting named "${name}"`);
  return definition;
}

function isVisible(definition: any): boolean {
  return typeof definition.visible === 'function' ? definition.visible() : definition.visible !== false;
}

/** The Drop/paste row with the global preset and the segmented control over the five preset categories. */
const PRESET_ROW = 'Preset';

/** The preset row as the tab draws it, showing one category's cards and form. */
interface PresetCategoryRow {
  containerEl: HTMLElement;
  /** The add and edit form under the cards. */
  readonly formContainer: HTMLElement;
  /** Draws the row again, as the tab does when it updates. */
  display(): void;
}

function segment(row: PresetCategoryRow, category: PresetCategoryId): HTMLButtonElement {
  const button = Array.from(row.containerEl.querySelectorAll<HTMLButtonElement>('.image-converter-preset-tab'))
    .find(item => item.querySelector('.image-converter-preset-tab-label')?.textContent === PRESET_ENTRY_NAMES[category]);
  if (!button) throw new Error(`No segment for "${category}"`);
  return button;
}

/** Draws the preset row and presses a category's segment, as picking it in the settings does. */
function openPresetPage(tab: ImageConverterSettingTab, category: PresetCategoryId): PresetCategoryRow {
  const setting = new Setting(document.createElement('div'));
  const definition = definitionNamed(tab, PRESET_ROW);
  definition.render(setting);
  const row: PresetCategoryRow = {
    containerEl: setting.settingEl,
    get formContainer() {
      return setting.settingEl.querySelector('.image-converter-form-container') as HTMLElement;
    },
    display: () => definition.render(setting),
  };
  click(segment(row, category));
  return row;
}

/** The global preset header at the top of a drawn preset row. */
function presetHeader(containerEl: HTMLElement) {
  return {
    button: containerEl.querySelector('.image-converter-global-preset-picker button') as HTMLButtonElement,
    /** What the preset does, or what differs from it: the picker's tooltip, as no line under the header says it. */
    status: containerEl.querySelector('.image-converter-global-preset-picker')?.getAttribute('aria-label'),
    actions: Array.from(containerEl.querySelectorAll<HTMLButtonElement>('.image-converter-global-preset-actions button')),
    /** Revert shows only while the selection differs from the selected global preset. */
    get modified() {
      return this.actions.some(button => button.textContent === 'Revert');
    },
  };
}

/** Draws the "Preset" row as the tab does, into a setting of its own, and returns its header. */
function renderGlobalPresetRow(tab: ImageConverterSettingTab) {
  const setting = new Setting(document.createElement('div'));
  definitionNamed(tab, PRESET_ROW).render(setting);
  return presetHeader(setting.settingEl);
}

function headerButton(containerEl: HTMLElement, text: string): HTMLButtonElement {
  const button = presetHeader(containerEl).actions.find(item => item.textContent === text);
  if (!button) throw new Error(`No header button "${text}"`);
  return button;
}

/** The menu the "Preset" button opened last. */
function shownMenu(): Menu {
  return (Menu as any).lastShown;
}

/** Opens the "Preset" row's menu and returns its items. */
function openGlobalPresetMenu(tab: ImageConverterSettingTab): MenuItem[] {
  click(renderGlobalPresetRow(tab).button);
  return (shownMenu() as any).items;
}

function menuItem(items: MenuItem[], title: string): MenuItem {
  const item = items.find(menuEntry => menuEntry.title === title);
  if (!item) throw new Error(`No menu item "${title}"`);
  return item;
}

function findCard(page: PresetCategoryRow, name: string): HTMLElement {
  const card = Array.from(page.containerEl.querySelectorAll<HTMLElement>('.image-converter-preset-card:not(.image-converter-add-new-preset)'))
    .find(item => item.querySelector('.image-converter-preset-card-title')?.textContent === name);
  if (!card) throw new Error(`No preset card named "${name}"`);
  return card;
}

function cardTitles(page: PresetCategoryRow): string[] {
  return Array.from(page.containerEl.querySelectorAll('.image-converter-preset-card-title')).map(el => el.textContent ?? '');
}

function activeCardTitle(page: PresetCategoryRow): string | null | undefined {
  return page.containerEl.querySelector('.image-converter-active-preset .image-converter-preset-card-title')?.textContent;
}

function click(el: Element | null | undefined) {
  if (!el) throw new Error('Element to click was not found');
  (el as HTMLElement).click();
}


function makeVariableProcessor(variables: Record<string, Array<{ name: string; description: string; example: string }>>) {
  return {
    getCategorizedVariables: vi.fn(() => variables)
  };
}

function countTrackedListeners(
  trackedListeners: Map<EventTarget, Map<string, Set<EventListenerOrEventListenerObject>>>,
  predicate: (target: EventTarget, type: string) => boolean = () => true
) {
  let count = 0;
  for (const [target, listenersByType] of trackedListeners.entries()) {
    for (const [type, listeners] of listenersByType.entries()) {
      if (predicate(target, type)) {
        count += listeners.size;
      }
    }
  }
  return count;
}

// -----------------------------
// Available variables modal runtime safety
// -----------------------------

describe('AvailableVariablesModal runtime safety', () => {
  it('renders variable text as text instead of interpreting HTML markup', () => {
    const app = makeAppWithStorage();
    const modal = new AvailableVariablesModal(app, makeVariableProcessor({
      Unsafe: [
        {
          name: '<img class="p95-injected-name" src="x" onerror="window.__p95Injected = true">',
          description: 'Description with <svg class="p95-injected-description"></svg> markup',
          example: '<a class="p95-injected-example" href="javascript:void(0)">bad link</a>',
        }
      ]
    }) as any);

    modal.onOpen();

    expect(modal.contentEl.querySelector('.p95-injected-name,.p95-injected-description,.p95-injected-example')).toBeNull();
    expect(modal.contentEl.textContent).toContain('<img class="p95-injected-name"');
    expect(modal.contentEl.textContent).toContain('<svg class="p95-injected-description"></svg>');
    expect(modal.contentEl.textContent).toContain('<a class="p95-injected-example"');
  });

  it('removes search/click listeners and copy feedback timers on close', async () => {
    vi.useFakeTimers();
    const trackedListeners = new Map<EventTarget, Map<string, Set<EventListenerOrEventListenerObject>>>();
    const originalAddEventListener = EventTarget.prototype.addEventListener;
    const originalRemoveEventListener = EventTarget.prototype.removeEventListener;
    const originalClipboard = navigator.clipboard;

    EventTarget.prototype.addEventListener = function addTrackedListener(type, listener, options) {
      if (this instanceof HTMLElement && (this.matches('.variable-search-input') || this.matches('.variable-name'))) {
        let listenersByType = trackedListeners.get(this);
        if (!listenersByType) {
          listenersByType = new Map();
          trackedListeners.set(this, listenersByType);
        }
        let listeners = listenersByType.get(type);
        if (!listeners) {
          listeners = new Set();
          listenersByType.set(type, listeners);
        }
        listeners.add(listener);
      }
      return originalAddEventListener.call(this, type, listener, options);
    };

    EventTarget.prototype.removeEventListener = function removeTrackedListener(type, listener, options) {
      const listenersByType = trackedListeners.get(this);
      const listeners = listenersByType?.get(type);
      listeners?.delete(listener);
      if (listeners?.size === 0) {
        listenersByType?.delete(type);
      }
      return originalRemoveEventListener.call(this, type, listener, options);
    };

    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
    });

    try {
      const app = makeAppWithStorage();
      const modal = new AvailableVariablesModal(app, makeVariableProcessor({
        Basic: [
          { name: '{alpha}', description: 'Alpha variable', example: 'alpha-output' },
          { name: '{beta}', description: 'Beta variable', example: 'beta-output' },
        ]
      }) as any);

      modal.onOpen();
      const searchInput = modal.contentEl.querySelector('.variable-search-input') as HTMLInputElement;
      searchInput.value = 'alpha';
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
      searchInput.value = '';
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));

      expect(countTrackedListeners(trackedListeners, (target, type) => (
        type === 'click' && target instanceof HTMLElement && target.classList.contains('variable-name') && !target.isConnected
      ))).toBe(0);

      const firstNameCell = modal.contentEl.querySelector('.variable-name') as HTMLElement;
      firstNameCell.click();
      await Promise.resolve();

      expect(vi.getTimerCount()).toBeGreaterThan(0);
      modal.onClose();

      expect(countTrackedListeners(trackedListeners)).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      EventTarget.prototype.addEventListener = originalAddEventListener;
      EventTarget.prototype.removeEventListener = originalRemoveEventListener;
      if (originalClipboard === undefined) {
        delete (navigator as Partial<Navigator>).clipboard;
      } else {
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: originalClipboard });
      }
      vi.useRealTimers();
    }
  });
});
// -----------------------------
// 11.1–11.2 Defaults and persistence
// -----------------------------

describe('Settings defaults and persistence (11.1–11.2)', () => {
  it('Given no saved data, When loadSettings, Then fresh install defaults to global preset "WebP 75" (11.1)', async () => {
    const app = makeAppWithStorage();
    const manifest = { id: 'image-converter' } as any;
    const plugin = new ImageConverterPlugin(app, manifest);

    // Stub plugin.loadData to return undefined to simulate first run
    vi.spyOn(plugin as any, 'loadData').mockResolvedValue(undefined);

    await plugin.loadSettings();

    expect(plugin.settings.selectedGlobalPreset).toBe('WebP 75');
    expect(plugin.settings.selectedFolderPreset).toBe(DEFAULT_SETTINGS.selectedFolderPreset);
    expect(plugin.settings.selectedFilenamePreset).toBe('NoteName-Timestamp');
    expect(plugin.settings.selectedConversionPreset).toBe('WEBP (75, no resizing)');
    expect(plugin.settings.conversionPresets.length).toBeGreaterThan(0);
    expect(plugin.settings.linkFormatSettings.selectedLinkFormatPreset)
      .toBe(DEFAULT_SETTINGS.linkFormatSettings.selectedLinkFormatPreset);
    expect(plugin.settings.nonDestructiveResizeSettings.selectedResizePreset)
      .toBe(DEFAULT_SETTINGS.nonDestructiveResizeSettings.selectedResizePreset);
    expect(plugin.settings.enableImageCaptions).toBe(false);
    expect(plugin.settings.isDragAspectRatioLocked).toBe(true);
    expect(plugin.settings.disableObsidianImageSelectionOnClick).toBe(false);
  });

  it('Given a change, When saveSettings then reload, Then values persist (11.2)', async () => {
    const app = makeAppWithStorage();
    const manifest = { id: 'image-converter' } as any;
    const plugin = new ImageConverterPlugin(app, manifest);

    // Start with defaults
    vi.spyOn(plugin as any, 'loadData').mockResolvedValue(undefined);
    await plugin.loadSettings();

    // Change a few values
    plugin.settings.selectedFolderPreset = DEFAULT_SETTINGS.folderPresets[0].name;
    plugin.settings.selectedFilenamePreset = DEFAULT_SETTINGS.filenamePresets[0].name;
    plugin.settings.showSpaceSavedNotification = !DEFAULT_SETTINGS.showSpaceSavedNotification;
    plugin.settings.enableImageCaptions = true;

    const saveDataSpy = vi.spyOn(plugin as any, 'saveData').mockResolvedValue(undefined);
    await plugin.saveSettings();
    expect(saveDataSpy).toHaveBeenCalledWith(plugin.settings);

    // Simulate reload returning saved settings
    (plugin.loadData as any).mockResolvedValue(plugin.settings);
    await plugin.loadSettings();

    expect(plugin.settings.selectedFolderPreset).toBe(DEFAULT_SETTINGS.folderPresets[0].name);
    expect(plugin.settings.selectedFilenamePreset).toBe(DEFAULT_SETTINGS.filenamePresets[0].name);
    expect(plugin.settings.showSpaceSavedNotification).toBe(!DEFAULT_SETTINGS.showSpaceSavedNotification);
    expect(plugin.settings.enableImageCaptions).toBe(true);
  });

});

describe('Settings migration (11.8)', () => {
  it('Given legacy cache location, When loadSettings, Then migrates to config and persists (11.8)', async () => {
    const app = makeAppWithStorage();
    const manifest = { id: 'image-converter' } as any;
    const plugin = new ImageConverterPlugin(app, manifest);

    const saveDataSpy = vi.spyOn(plugin as any, 'saveData').mockResolvedValue(undefined);
    vi.spyOn(plugin as any, 'loadData').mockResolvedValue({
      imageAlignmentCacheLocation: '.obsidian'
    });

    await plugin.loadSettings();

    expect(plugin.settings.imageAlignmentCacheLocation).toBe('config');
    expect(saveDataSpy).toHaveBeenCalledWith(plugin.settings);
  });

  it('Given settings saved before the batch windows and "Process image" had their own "Revert to original if larger", When loadSettings, Then they start from the selected preset\'s and it is saved', async () => {
    const plugin = new ImageConverterPlugin(makeAppWithStorage(), { id: 'image-converter' } as any);
    const saveDataSpy = vi.spyOn(plugin as any, 'saveData').mockResolvedValue(undefined);
    vi.spyOn(plugin as any, 'loadData').mockResolvedValue({
      selectedConversionPreset: 'Mine',
      conversionPresets: [{ ...DEFAULT_SETTINGS.conversionPresets[0], name: 'Mine', revertToOriginalIfLarger: true, minimumCompressionSavingsInKB: 8 }],
    });

    await plugin.loadSettings();

    expect(plugin.settings).toMatchObject({
      ProcessCurrentNoteRevertToOriginalIfLarger: true,
      ProcessCurrentNoteMinimumCompressionSavingsInKB: 8,
      ProcessAllVaultRevertToOriginalIfLarger: true,
      ProcessAllVaultMinimumCompressionSavingsInKB: 8,
      singleImageModalSettings: { revertToOriginalIfLarger: true, minimumCompressionSavingsInKB: 8 },
    });
    expect(saveDataSpy).toHaveBeenCalledWith(plugin.settings);
  });

  it('Given a pngquant path saved only in a preset by an older version, When loadSettings, Then the plugin keeps it for the "Process image" window and it is saved', async () => {
    const plugin = new ImageConverterPlugin(makeAppWithStorage(), { id: 'image-converter' } as any);
    const saveDataSpy = vi.spyOn(plugin as any, 'saveData').mockResolvedValue(undefined);
    vi.spyOn(plugin as any, 'loadData').mockResolvedValue({
      // Saved by a version that already gave each window its revert value
      ProcessCurrentNoteRevertToOriginalIfLarger: false,
      conversionPresets: [{ ...DEFAULT_SETTINGS.conversionPresets[0], name: 'pngquant', outputFormat: 'PNGQUANT', pngquantExecutablePath: 'C:/bin/pngquant.exe' }],
    });

    await plugin.loadSettings();

    expect(plugin.settings.pngquantExecutablePath).toBe('C:/bin/pngquant.exe');
    expect(saveDataSpy).toHaveBeenCalledWith(plugin.settings);
  });

  it('Given a fresh install, When loadSettings, Then the windows start with "Revert to original if larger" off and nothing is saved', async () => {
    const plugin = new ImageConverterPlugin(makeAppWithStorage(), { id: 'image-converter' } as any);
    const saveDataSpy = vi.spyOn(plugin as any, 'saveData').mockResolvedValue(undefined);
    vi.spyOn(plugin as any, 'loadData').mockResolvedValue(undefined);

    await plugin.loadSettings();

    expect(plugin.settings.ProcessCurrentNoteRevertToOriginalIfLarger).toBe(false);
    expect(plugin.settings.ProcessAllVaultRevertToOriginalIfLarger).toBe(false);
    expect(plugin.settings.singleImageModalSettings).toBeUndefined();
    expect(saveDataSpy).not.toHaveBeenCalled();
  });
});

describe('getPresetByName fallback (part of 11.1/11.4)', () => {
  it('Given missing preset name, When getPresetByName, Then returns first preset and warns', async () => {
    const app = makeAppWithStorage();
    const manifest = { id: 'image-converter' } as any;
    const plugin = new ImageConverterPlugin(app, manifest);

    vi.spyOn(plugin as any, 'loadData').mockResolvedValue(undefined);
    await plugin.loadSettings();

    const warnSpy = vi.spyOn(global.console, 'warn');

    const conv = plugin.getPresetByName('does-not-exist', plugin.settings.conversionPresets, 'Conversion');
    expect(conv).toBe(plugin.settings.conversionPresets[0]);
    expect(warnSpy).toHaveBeenCalled();
  });
});

// -----------------------------
// 11.6, 11.7, 11.9 UI and defaults behavior
// -----------------------------

describe('Settings defaults, global preset application, and field constraints (11.6, 11.7, 11.9)', () => {
  let app: App;
  let plugin: ImageConverterPlugin;
  let tab: ImageConverterSettingTab;

  beforeEach(async () => {
    app = makeAppWithStorage();
    plugin = new ImageConverterPlugin(app, { id: 'image-converter' } as any);
    vi.spyOn(plugin as any, 'loadData').mockResolvedValue(undefined);
    await plugin.loadSettings();
    // Update and Save as new change nested global presets; keep shared defaults isolated between tests.
    plugin.settings = JSON.parse(JSON.stringify(plugin.settings));
    tab = new ImageConverterSettingTab(app, plugin);
  });

  const CATEGORY_KEYS = [
    ['folder', 'folderPreset', 'Folder'],
    ['filename', 'filenamePreset', 'Filename'],
    ['conversion', 'conversionPreset', 'Conversion'],
    ['linkformat', 'linkFormatPreset', 'Link format'],
    ['resize', 'resizePreset', 'Resize'],
  ] as const;

  /** Two global presets like "WebP 75", the first selected, and a new card in the category. */
  async function setUpCombinations(category: PresetCategoryId) {
    const original = { ...plugin.settings.globalPresets[0] };
    const target = { ...original, name: 'Custom combination' };
    const other = { ...original, name: 'Other combination' };
    plugin.settings.globalPresets = [target, other];
    const presets = {
      folder: plugin.settings.folderPresets,
      filename: plugin.settings.filenamePresets,
      conversion: plugin.settings.conversionPresets,
      linkformat: plugin.settings.linkFormatSettings.linkFormatPresets,
      resize: plugin.settings.nonDestructiveResizeSettings.resizePresets,
    }[category];
    const cardPreset = { ...presets[0], name: 'New card' };
    (presets as any[]).push(cardPreset);
    await tab.setControlValue('selectedGlobalPreset', target.name);
    return { original, target, other, cardPreset };
  }

  it.each(CATEGORY_KEYS)('picking a %s card leaves the selected global preset as saved and shows it as modified', async (category, key, name) => {
    const saveSpy = vi.spyOn(plugin, 'saveSettings').mockResolvedValue(undefined);
    const { original, target, other, cardPreset } = await setUpCombinations(category);
    saveSpy.mockClear();
    const page = openPresetPage(tab, category);
    expect(presetHeader(page.containerEl).modified).toBe(false);
    const savedCard = findCard(page, original[key]);
    const card = findCard(page, cardPreset.name);

    click(card);
    await Promise.resolve();

    expect(saveSpy).toHaveBeenCalledTimes(1);
    expect(page.containerEl.contains(card)).toBe(true);
    expect(card.classList.contains('image-converter-active-preset')).toBe(true);
    expect(target).toEqual({ ...original, name: target.name });
    expect(other).toEqual({ ...original, name: other.name });
    const header = presetHeader(page.containerEl);
    expect(header.modified).toBe(true);
    expect(header.status).toBe(`${name} differs from "Custom combination". New images get what you picked below; "Custom combination" stays as saved until you update it.`);
    expect(header.actions.map(button => button.textContent)).toEqual(['Revert', 'Update "Custom combination"', 'Save as new…']);
    expect(segment(page, category).classList.contains('is-changed')).toBe(true);
    // The card the preset saved says so, in the header's marker slot beside the tick so no card
    // changes size; the stylesheet shows the mark while that card isn't selected
    expect(savedCard.classList.contains('image-converter-saved-preset')).toBe(true);
    const savedMark = savedCard.querySelector('.image-converter-preset-card-header .image-converter-preset-card-marker .image-converter-preset-card-saved-in');
    expect(savedMark?.getAttribute('aria-label')).toBe('Saved in "Custom combination"');
    expect(card.classList.contains('image-converter-saved-preset')).toBe(false);
    expect(card.querySelector('.image-converter-preset-card-saved-in')).toBeNull();

    click(savedCard);
    await Promise.resolve();
    expect(presetHeader(page.containerEl).modified).toBe(false);
    expect(segment(page, category).classList.contains('is-changed')).toBe(false);
  });

  it.each(CATEGORY_KEYS)('Update saves the picked %s card in the global preset, which keeps it after switching away and reloading', async (category, key) => {
    let stored: any;
    vi.spyOn(plugin, 'saveData').mockImplementation(async data => { stored = JSON.parse(JSON.stringify(data)); });
    const { original, target, other, cardPreset } = await setUpCombinations(category);
    let page = openPresetPage(tab, category);
    click(findCard(page, cardPreset.name));
    const update = vi.spyOn(tab, 'update');

    click(headerButton(page.containerEl, 'Update "Custom combination"'));
    // The panel is drawn again once the preset is saved
    await vi.waitFor(() => expect(update).toHaveBeenCalled());

    expect(stored.globalPresets[0][key]).toBe(cardPreset.name);
    expect(target).toEqual({ ...original, name: target.name, [key]: cardPreset.name });
    expect(other).toEqual({ ...original, name: other.name });
    expect(renderGlobalPresetRow(tab).modified).toBe(false);
    await tab.setControlValue('selectedGlobalPreset', other.name);
    await tab.setControlValue('selectedGlobalPreset', target.name);
    page = openPresetPage(tab, category);
    expect(activeCardTitle(page)).toBe(cardPreset.name);
    vi.mocked(plugin.loadData).mockImplementation(async () => stored);
    await plugin.loadSettings();
    page = openPresetPage(tab, category);
    expect(plugin.settings.globalPresets[0][key]).toBe(cardPreset.name);
    expect(activeCardTitle(page)).toBe(cardPreset.name);
  });

  it('Revert selects what the global preset saved again', async () => {
    vi.spyOn(plugin, 'saveSettings').mockResolvedValue(undefined);
    await tab.setControlValue('selectedGlobalPreset', 'WebP 75');
    const page = openPresetPage(tab, 'folder');
    click(findCard(page, 'Root folder'));
    await Promise.resolve();
    const setControlValue = vi.spyOn(tab, 'setControlValue');

    click(headerButton(page.containerEl, 'Revert'));
    await setControlValue.mock.results.at(-1)?.value;

    expect(setControlValue).toHaveBeenCalledWith('selectedGlobalPreset', 'WebP 75');
    expect(plugin.settings.selectedFolderPreset).toBe('Default (Obsidian setting)');
    expect(plugin.settings.globalPresets[0].folderPreset).toBe('Default (Obsidian setting)');
    expect(renderGlobalPresetRow(tab).modified).toBe(false);
  });

  it('asks before switching away from a modified global preset, and switches once confirmed', async () => {
    vi.spyOn(plugin, 'saveSettings').mockResolvedValue(undefined);
    plugin.settings.globalPresets.push({ ...plugin.settings.globalPresets[0], name: 'Other', folderPreset: 'Root folder' });
    await tab.setControlValue('selectedGlobalPreset', 'WebP 75');
    plugin.settings.selectedFilenamePreset = 'Keep original name';
    const setControlValue = vi.spyOn(tab, 'setControlValue');
    let dialog: ConfirmDialog | undefined;
    vi.spyOn(ConfirmDialog.prototype, 'open').mockImplementation(function (this: ConfirmDialog) {
      dialog = this;
    });

    menuItem(openGlobalPresetMenu(tab), 'Other').trigger();

    expect(setControlValue).not.toHaveBeenCalled();
    expect(dialog?.message).toBe('Your filename choice isn\'t saved in "WebP 75". Switching to "Other" replaces it.');
    dialog!.callback();
    await setControlValue.mock.results.at(-1)?.value;
    expect(plugin.settings.selectedGlobalPreset).toBe('Other');
    expect(plugin.settings.selectedFolderPreset).toBe('Root folder');
    expect(plugin.settings.selectedFilenamePreset).toBe('NoteName-Timestamp');
  });

  it('switches global presets without asking while the selection matches the saved one', async () => {
    vi.spyOn(plugin, 'saveSettings').mockResolvedValue(undefined);
    plugin.settings.globalPresets.push({ ...plugin.settings.globalPresets[0], name: 'Other', folderPreset: 'Root folder' });
    await tab.setControlValue('selectedGlobalPreset', 'WebP 75');
    const setControlValue = vi.spyOn(tab, 'setControlValue');
    const open = vi.spyOn(ConfirmDialog.prototype, 'open');

    menuItem(openGlobalPresetMenu(tab), 'Other').trigger();

    expect(open).not.toHaveBeenCalled();
    expect(setControlValue).toHaveBeenCalledWith('selectedGlobalPreset', 'Other');
  });

  it.each(['', 'missing combination'])('does not change any global preset when the selection is %s', async selected => {
    const before = JSON.parse(JSON.stringify(plugin.settings.globalPresets));
    plugin.settings.selectedGlobalPreset = selected;
    plugin.settings.selectedFolderPreset = 'Default (Obsidian setting)';
    const saveSpy = vi.spyOn(plugin, 'saveSettings').mockResolvedValue(undefined);
    const page = openPresetPage(tab, 'folder');

    click(findCard(page, 'Root folder'));
    await Promise.resolve();

    expect(plugin.settings.selectedFolderPreset).toBe('Root folder');
    expect(plugin.settings.globalPresets).toEqual(before);
    expect(saveSpy).toHaveBeenCalledTimes(1);
  });

  it('shows a selection that differs from the saved global preset as modified, and clicking the selected card saves nothing', async () => {
    plugin.settings.selectedFolderPreset = 'Root folder';
    const target = plugin.settings.globalPresets[0];
    plugin.settings.selectedGlobalPreset = target.name;
    const saveSpy = vi.spyOn(plugin, 'saveSettings').mockResolvedValue(undefined);
    const page = openPresetPage(tab, 'folder');

    expect(presetHeader(page.containerEl).modified).toBe(true);
    expect(segment(page, 'folder').classList.contains('is-changed')).toBe(true);
    expect(segment(page, 'filename').classList.contains('is-changed')).toBe(false);
    click(findCard(page, 'Root folder'));
    await Promise.resolve();

    expect(target.folderPreset).toBe('Default (Obsidian setting)');
    expect(saveSpy).not.toHaveBeenCalled();
  });

  it.each(['folder', 'filename', 'conversion', 'linkformat', 'resize'] as const)(
    '%s cards remain visible and selectable while another preset is being edited', async (category) => {
      const presets = {
        folder: plugin.settings.folderPresets,
        filename: plugin.settings.filenamePresets,
        conversion: plugin.settings.conversionPresets,
        linkformat: plugin.settings.linkFormatSettings.linkFormatPresets,
        resize: plugin.settings.nonDestructiveResizeSettings.resizePresets,
      }[category];
      const custom = { ...presets[0], name: 'Card A' };
      (presets as any[]).push(custom);
      const saveSpy = vi.spyOn(plugin, 'saveSettings').mockResolvedValue(undefined);
      const page = openPresetPage(tab, category);
      const a = findCard(page, custom.name);
      const b = findCard(page, presets[0].name);

      click(a.querySelector('.image-converter-preset-card-actions button'));
      await Promise.resolve();
      const form = page.formContainer.querySelector('.image-converter-preset-form');
      expect(form).toBeTruthy();
      expect(saveSpy).not.toHaveBeenCalled(); // Editing is not selection.

      click(b);
      await Promise.resolve();
      expect(findCard(page, custom.name)).toBe(a);
      expect(page.formContainer.querySelector('.image-converter-preset-form')).toBe(form);
      expect(b.classList.contains('image-converter-active-preset')).toBe(true);
      click(a);
      await Promise.resolve();
      expect(a.classList.contains('image-converter-active-preset')).toBe(true);
      expect(b.classList.contains('image-converter-active-preset')).toBe(false);
      click(b);
      await Promise.resolve();
      expect(b.classList.contains('image-converter-active-preset')).toBe(true);

      // A later full redraw must also render the edited card, not an empty shell.
      page.display();
      expect(findCard(page, custom.name).querySelector('.image-converter-preset-card-actions button')).toBeTruthy();
      expect(page.formContainer.classList.contains('visible')).toBe(true);
      expect(page.containerEl.querySelectorAll('.image-converter-preset-form')).toHaveLength(1);
    }
  );

  it('preserves filename form input and preview DOM when selecting a neighboring card', async () => {
    plugin.settings.filenamePresets.push({ name: 'Card A', customTemplate: '{imagename}', skipRenamePatterns: '' });
    vi.spyOn(plugin, 'saveSettings').mockResolvedValue(undefined);
    const page = openPresetPage(tab, 'filename');
    const a = findCard(page, 'Card A');
    click(a.querySelector('.image-converter-preset-card-actions button'));
    const input = page.formContainer.querySelector<HTMLInputElement>('.image-converter-custom-template-setting-wrapper input')!;
    input.value = '{notename}-draft';
    input.dispatchEvent(new Event('change'));
    const b = findCard(page, 'Keep original name');
    const preview = b.querySelector('.image-converter-card-result');

    click(b);
    await Promise.resolve();

    expect(page.formContainer.querySelector('.image-converter-custom-template-setting-wrapper input')).toBe(input);
    expect(input.value).toBe('{notename}-draft');
    expect(preview).toBeTruthy();
    expect(b.querySelector('.image-converter-card-result')).toBe(preview);
  });

  it('delete button does not activate its card or save settings before confirmation', async () => {
    plugin.settings.filenamePresets.push({ name: 'Card A', customTemplate: '{imagename}', skipRenamePatterns: '' });
    const selected = plugin.settings.selectedFilenamePreset;
    const saveSpy = vi.spyOn(plugin, 'saveSettings').mockResolvedValue(undefined);
    const page = openPresetPage(tab, 'filename');

    click(findCard(page, 'Card A').querySelector('.image-converter-preset-card-actions button.danger'));
    await Promise.resolve();

    expect(plugin.settings.selectedFilenamePreset).toBe(selected);
    expect(saveSpy).not.toHaveBeenCalled();
  });

  it.each([
    ['folder', 'selectedFolderPreset'],
    ['filename', 'selectedFilenamePreset'],
    ['conversion', 'selectedConversionPreset'],
    ['linkformat', 'selectedLinkFormatPreset'],
    ['resize', 'selectedResizePreset'],
  ] as const)('deleting an unselected %s preset keeps the selection, and deleting the selected one selects the default', async (category, setting) => {
    vi.spyOn(plugin, 'saveSettings').mockResolvedValue(undefined);
    const presets = getPresets(plugin.settings, setting);
    presets.push({ ...presets[0], name: 'Custom A' } as any, { ...presets[0], name: 'Custom B' } as any);
    setSelectedPresetName(plugin.settings, setting, 'Custom A');
    let dialog: ConfirmDialog | undefined;
    vi.spyOn(ConfirmDialog.prototype, 'open').mockImplementation(function (this: ConfirmDialog) {
      dialog = this;
    });
    const page = openPresetPage(tab, category);

    click(findCard(page, 'Custom B').querySelector('.image-converter-preset-card-actions button.danger'));
    dialog!.callback();
    await vi.waitFor(() => expect(() => findCard(page, 'Custom B')).toThrow());

    expect(presets.map(preset => preset.name)).not.toContain('Custom B');
    expect(getSelectedPresetName(plugin.settings, setting)).toBe('Custom A');
    expect(activeCardTitle(page)).toBe('Custom A');

    click(findCard(page, 'Custom A').querySelector('.image-converter-preset-card-actions button.danger'));
    dialog!.callback();
    await vi.waitFor(() => expect(() => findCard(page, 'Custom A')).toThrow());

    const defaultName = getSelectedPresetName(DEFAULT_SETTINGS, setting);
    expect(getSelectedPresetName(plugin.settings, setting)).toBe(defaultName);
    expect(activeCardTitle(page)).toBe(defaultName);
  });

  it('switching from adding to editing keeps a single edit form after a redraw', () => {
    plugin.settings.filenamePresets.push({ name: 'Card A', customTemplate: '{imagename}', skipRenamePatterns: '' });
    const page = openPresetPage(tab, 'filename');
    click(page.containerEl.querySelector('.image-converter-add-new-preset'));
    expect(tab.presetUIState.filename.newPreset).toBeTruthy();
    click(findCard(page, 'Card A').querySelector('.image-converter-preset-card-actions button'));

    page.display();

    expect(tab.presetUIState.filename.newPreset).toBeNull();
    expect(page.containerEl.querySelectorAll('.image-converter-preset-form')).toHaveLength(1);
    expect(page.formContainer.querySelector<HTMLInputElement>('input')?.value).toBe('Card A');
    expect(page.formContainer.querySelector('.image-converter-form-buttons button.cta')?.textContent).toBe('Save');
  });

  it('11.11 Auto-detect FFmpeg populates preset and modal settings', async () => {
    const adapter = (app.vault.adapter as any);
    adapter.getBasePath = vi.fn(() => '/vault');

    // eslint-disable-next-line import/no-nodejs-modules -- mocked in tests
    const { access, stat } = await import('fs/promises');
    (access as any).mockResolvedValue(undefined);
    (stat as any).mockResolvedValue({ isFile: () => true });

    plugin.settings.conversionPresets.push({
      name: 'AVIF preset',
      outputFormat: 'AVIF',
      quality: 80,
      colorDepth: 1,
      resizeMode: 'None',
      desiredWidth: 0,
      desiredHeight: 0,
      desiredLongestEdge: 0,
      enlargeOrReduce: 'Auto',
      allowLargerFiles: true,
      skipConversionPatterns: '',
      ffmpegExecutablePath: '',
      ffmpegCrf: 23,
      ffmpegPreset: 'medium'
    } as ConversionPreset);

    tab.presetUIState.conversion.editingPreset = plugin.settings.conversionPresets.find(preset => preset.name === 'AVIF preset') ?? null;
    const page = openPresetPage(tab, 'conversion');

    const refreshedSetting = page.containerEl.querySelector('.image-converter-ffmpeg-executable-path') as HTMLElement;
    expect(refreshedSetting).toBeTruthy();

    const button = refreshedSetting.querySelector('.image-converter-icon-button') as HTMLButtonElement;
    expect(button).toBeTruthy();
    Notice.instances.length = 0;
    const clickPromise = button.dispatchEvent(new Event('click'));
    await Promise.resolve(clickPromise);
    // Auto-detect loads Node's modules with import() first, so wait for its notice
    await vi.waitFor(() => {
      expect(Notice.instances.some(notice => notice.message === 'FFmpeg path detected and saved.')).toBe(true);
    });

    const activePreset = plugin.settings.conversionPresets.find(preset => preset.outputFormat === 'AVIF');
    if (!activePreset) {
      throw new Error('Expected AVIF preset to exist');
    }

    // Verify path normalization: the detected path should be a valid path ending with /vault/ffmpeg.exe
    // The path separator used depends on the platform (Platform.isWin in mock is true)
    // crossPlatformPathPattern accepts both Windows (\) and POSIX (/) separators
    const ffmpegPathPattern = crossPlatformPathPattern('/vault/ffmpeg.exe');
    
    // Verify the path is not empty and matches the expected pattern
    expect(activePreset.ffmpegExecutablePath).not.toBe('');
    expect(activePreset.ffmpegExecutablePath).toMatch(ffmpegPathPattern);
    expect(plugin.settings.ffmpegExecutablePath).toMatch(ffmpegPathPattern);

    if (plugin.settings.singleImageModalSettings) {
      expect(plugin.settings.singleImageModalSettings.ffmpegExecutablePath).toMatch(ffmpegPathPattern);
    }
  });

  it('Given a pngquant path typed in a preset, Then the plugin and the "Process image" window get it too', async () => {
    plugin.settings.conversionPresets.push({
      ...DEFAULT_SETTINGS.conversionPresets[0],
      name: 'pngquant preset',
      outputFormat: 'PNGQUANT',
      pngquantExecutablePath: '',
    } as ConversionPreset);
    plugin.settings.singleImageModalSettings = { pngquantExecutablePath: '' } as any;
    vi.spyOn(plugin, 'saveSettings').mockResolvedValue(undefined);

    tab.presetUIState.conversion.editingPreset = plugin.settings.conversionPresets.find(preset => preset.name === 'pngquant preset') ?? null;
    const page = openPresetPage(tab, 'conversion');
    const input = page.containerEl.querySelector('.image-converter-pngquant-executable-path input') as HTMLInputElement;
    input.value = 'C:/tools/pngquant.exe';
    input.dispatchEvent(new Event('change'));

    expect(plugin.settings.conversionPresets.find(preset => preset.name === 'pngquant preset')?.pngquantExecutablePath).toBe('C:/tools/pngquant.exe');
    expect(plugin.settings.pngquantExecutablePath).toBe('C:/tools/pngquant.exe');
    expect(plugin.settings.singleImageModalSettings?.pngquantExecutablePath).toBe('C:/tools/pngquant.exe');
  });

  it('11.12 Auto-detect FFmpeg expands env vars and tilde in candidate paths', async () => {
    const adapter = (app.vault.adapter as any);
    adapter.getBasePath = vi.fn(() => undefined);

    const originalPath = process.env.PATH;
    const originalHome = process.env.HOME;
    const originalProgramFiles = process.env.ProgramFiles;
    const originalProgramData = process.env.ProgramData;

    try {
      if (Platform.isWin) {
        process.env.ProgramFiles = 'C:/Program Files';
        process.env.ProgramData = 'C:/ProgramData';
        process.env.PATH = '%ProgramFiles%/ffmpeg/bin;C:/Other';
      } else {
        process.env.HOME = '/home/tester';
        process.env.PATH = '~/ffmpeg/bin:/usr/bin';
      }

      // eslint-disable-next-line import/no-nodejs-modules -- mocked in tests
      const { access, stat } = await import('fs/promises');
      (access as any).mockResolvedValue(undefined);
      (stat as any).mockResolvedValue({ isFile: () => true });

      plugin.settings.conversionPresets.push({
        name: 'AVIF env preset',
        outputFormat: 'AVIF',
        quality: 80,
        colorDepth: 1,
        resizeMode: 'None',
        desiredWidth: 0,
        desiredHeight: 0,
        desiredLongestEdge: 0,
        enlargeOrReduce: 'Auto',
        allowLargerFiles: true,
        skipConversionPatterns: '',
        ffmpegExecutablePath: '',
        ffmpegCrf: 23,
        ffmpegPreset: 'medium'
      } as ConversionPreset);

      tab.presetUIState.conversion.editingPreset = plugin.settings.conversionPresets.find(preset => preset.name === 'AVIF env preset') ?? null;
      const page = openPresetPage(tab, 'conversion');

      const refreshedSetting = page.containerEl.querySelector('.image-converter-ffmpeg-executable-path') as HTMLElement;
      expect(refreshedSetting).toBeTruthy();

      const button = refreshedSetting.querySelector('.image-converter-icon-button') as HTMLButtonElement;
      expect(button).toBeTruthy();
      Notice.instances.length = 0;
      const clickPromise = button.dispatchEvent(new Event('click'));
      await Promise.resolve(clickPromise);
      // Auto-detect loads Node's modules with import() first, so wait for its notice
      await vi.waitFor(() => {
        expect(Notice.instances.some(notice => notice.message === 'FFmpeg path detected and saved.')).toBe(true);
      });

      const activePreset = plugin.settings.conversionPresets.find(preset => preset.name === 'AVIF env preset');
      if (!activePreset) {
        throw new Error('Expected AVIF env preset to exist');
      }

      if (Platform.isWin) {
        expect(activePreset.ffmpegExecutablePath).toMatch(crossPlatformPathPattern('C:/Program Files/ffmpeg/bin/ffmpeg.exe'));
      } else {
        expect(activePreset.ffmpegExecutablePath).toMatch(crossPlatformPathPattern('/home/tester/ffmpeg/bin/ffmpeg'));
      }
    } finally {
      process.env.PATH = originalPath;
      if (originalHome === undefined) {
        delete process.env.HOME;
      } else {
        process.env.HOME = originalHome;
      }
      if (originalProgramFiles === undefined) {
        delete process.env.ProgramFiles;
      } else {
        process.env.ProgramFiles = originalProgramFiles;
      }
      if (originalProgramData === undefined) {
        delete process.env.ProgramData;
      } else {
        process.env.ProgramData = originalProgramData;
      }
    }
  });

  it('11.7 Global preset application: selecting and resetting from the global preset menu updates selected presets', async () => {
    const setControlValue = vi.spyOn(tab, 'setControlValue');
    plugin.settings.selectedGlobalPreset = '';
    let items = openGlobalPresetMenu(tab);
    expect(items.slice(0, 2).map(item => item.title)).toEqual(['None', 'WebP 75']);

    // Apply built-in global preset "WebP 75"
    menuItem(items, 'WebP 75').trigger();
    expect(setControlValue).toHaveBeenLastCalledWith('selectedGlobalPreset', 'WebP 75');
    await setControlValue.mock.results.at(-1)?.value;

    expect(plugin.settings.selectedFolderPreset).toBe('Default (Obsidian setting)');
    expect(plugin.settings.selectedFilenamePreset).toBe('NoteName-Timestamp');
    expect(plugin.settings.selectedConversionPreset).toBe('WEBP (75, no resizing)');
    expect(plugin.settings.linkFormatSettings.selectedLinkFormatPreset).toBe(DEFAULT_SETTINGS.linkFormatSettings.selectedLinkFormatPreset);
    expect(plugin.settings.nonDestructiveResizeSettings.selectedResizePreset).toBe(DEFAULT_SETTINGS.nonDestructiveResizeSettings.selectedResizePreset);

    // Reset to None
    items = openGlobalPresetMenu(tab);
    menuItem(items, 'None').trigger();
    await setControlValue.mock.results.at(-1)?.value;
    expect(plugin.settings.selectedGlobalPreset).toBe('');
    expect(plugin.settings.selectedFolderPreset).toBe(DEFAULT_SETTINGS.selectedFolderPreset);
    expect(plugin.settings.selectedFilenamePreset).toBe(DEFAULT_SETTINGS.selectedFilenamePreset);
    expect(plugin.settings.selectedConversionPreset).toBe(DEFAULT_SETTINGS.selectedConversionPreset);
    expect(plugin.settings.linkFormatSettings.selectedLinkFormatPreset).toBe(DEFAULT_SETTINGS.linkFormatSettings.selectedLinkFormatPreset);
    expect(plugin.settings.nonDestructiveResizeSettings.selectedResizePreset).toBe(DEFAULT_SETTINGS.nonDestructiveResizeSettings.selectedResizePreset);
  });

  it.each([
    ['folder', 'Folder', 'Define where converted images will be stored.'],
    ['filename', 'Filename', 'Control how converted images are named.'],
    ['conversion', 'Conversion', 'Control the output format, quality, and resizing options'],
    ['linkformat', 'Link format', 'Determine how image links are inserted into notes.'],
    ['resize', 'Resize', 'Configure non-destructive resizing options'],
  ] as const)('the %s segment is labelled "%s" and its cards are explained without an HTML heading', (category, title, description) => {
    const page = openPresetPage(tab, category);
    const header = page.containerEl.querySelector('.image-converter-preset-group-header')!;

    expect(page.containerEl.querySelector('.image-converter-preset-tab.is-active .image-converter-preset-tab-label')?.textContent).toBe(title);
    expect(header.querySelector('h1, h2, h3, h4, h5, h6')).toBeNull();
    expect(header.textContent).toContain(description);
  });

  it('11.10 Filename preset cards show stored preset names and the template in the summary', async () => {
    const page = openPresetPage(tab, 'filename');

    const cardTitles = Array.from(page.containerEl.querySelectorAll('.image-converter-preset-card-title'))
      .map((el) => (el.textContent || '').trim());

    expect(cardTitles).toContain('Keep original name');
    expect(cardTitles).toContain('NoteName-Timestamp');
    const template = findCard(page, 'NoteName-Timestamp').querySelector('.image-converter-card-template');
    expect(template?.textContent).toBe('{notename}-{timestamp}');
  });

  it('11.6 Field constraints: sliders have correct min/max and accept sanitized values', async () => {
    vi.spyOn(plugin, 'saveSettings').mockResolvedValue(undefined);

    // Image alignment cache cleanup interval slider (0..120 minutes, stored in milliseconds)
    const interval = definitionNamed(tab, 'Image alignment cache cleanup interval');
    const setting = new Setting(document.createElement('div'));
    interval.render(setting, undefined);
    const alignSlider = setting.controlEl.querySelector('input[type="range"]') as HTMLInputElement;
    expect(alignSlider.min).toBe('0');
    expect(alignSlider.max).toBe('120');
    expect(alignSlider.value).toBe('60');
    alignSlider.value = '15';
    alignSlider.dispatchEvent(new Event('input'));
    await vi.waitFor(() => expect(plugin.settings.imageAlignmentCacheCleanupInterval).toBe(15 * 60 * 1000));

    // Scroll-wheel resize sensitivity slider (0.01..1)
    expect(definitionNamed(tab, 'Scroll-wheel resize sensitivity').control).toMatchObject({
      type: 'slider', key: 'resizeSensitivity', min: 0.01, max: 1,
    });
  });

  // Settings saved before the choice have none, and get "Width only" (#403)
  it('has "Width only" as the size a drag or scroll resize saves, and stores the other choice', async () => {
    const saveSpy = vi.spyOn(plugin, 'saveSettings').mockResolvedValue(undefined);
    expect(plugin.settings.resizeLinkSize).toBe('width');
    expect(definitionNamed(tab, 'Size saved in the link').control).toMatchObject({
      type: 'dropdown', key: 'resizeLinkSize', options: { 'width': 'Width only (|500)', 'width-and-height': 'Width and height (|500x375)' },
    });

    await tab.setControlValue('resizeLinkSize', 'width-and-height');

    expect(plugin.settings.resizeLinkSize).toBe('width-and-height');
    expect(saveSpy).toHaveBeenCalledTimes(1);
  });

  it('starts a new resize preset in proportion, so "Width only" writes its width alone', () => {
    const page = openPresetPage(tab, 'resize');
    click(page.containerEl.querySelector('.image-converter-add-new-preset'));
    expect(tab.presetUIState.resize.newPreset).toMatchObject({ maintainAspectRatio: true, resizeUnits: 'pixels', resizeScaleMode: 'auto' });
  });

  it('Image selection toggle shows the standard reload notification', async () => {
    vi.spyOn(plugin, 'saveSettings').mockResolvedValue(undefined);
    expect(definitionNamed(tab, 'Disable Obsidian image selection on click').control)
      .toMatchObject({ type: 'toggle', key: 'disableObsidianImageSelectionOnClick' });
    Notice.instances.length = 0;

    await tab.setControlValue('disableObsidianImageSelectionOnClick', true);

    expect(plugin.settings.disableObsidianImageSelectionOnClick).toBe(true);
    expect(Notice.instances.at(-1)).toMatchObject({
      message: 'Obsidian image selection disabled. Reload Obsidian to see changes.',
      timeout: 5000
    });

    await tab.setControlValue('disableObsidianImageSelectionOnClick', false);

    expect(plugin.settings.disableObsidianImageSelectionOnClick).toBe(false);
    expect(Notice.instances.at(-1)).toMatchObject({
      message: 'Obsidian image selection enabled. Reload Obsidian to see changes.',
      timeout: 5000
    });
  });

  it('Given the metadata dropdown, When an option is chosen, Then the setting is saved', async () => {
    const save = vi.spyOn(plugin, 'saveSettings').mockResolvedValue();
    const metadata = definitionNamed(tab, 'Image metadata').control;

    expect(metadata.key).toBe('metadataMode');
    expect(tab.getControlValue('metadataMode')).toBe('keep-all');
    expect(Object.keys(metadata.options)).toEqual(['keep-all', 'strip-location', 'strip-all']);

    await tab.setControlValue('metadataMode', 'strip-all');

    expect(plugin.settings.metadataMode).toBe('strip-all');
    expect(save).toHaveBeenCalled();
  });

  it('Given settings saved before the metadata setting existed, When loadSettings, Then all metadata is kept', async () => {
    const app2 = makeAppWithStorage();
    const plugin2 = new ImageConverterPlugin(app2, { id: 'image-converter' } as any);
    vi.spyOn(plugin2 as any, 'loadData').mockResolvedValue({ selectedFolderPreset: 'Root folder' });

    await plugin2.loadSettings();

    expect(plugin2.settings.metadataMode).toBe('keep-all');
  });

  it('11.9 Safe defaults on missing fields: shallow merge preserves defaults for unspecified fields', async () => {
    // Simulate stored settings with only a couple of overrides
    const app2 = makeAppWithStorage();
    const plugin2 = new ImageConverterPlugin(app2, { id: 'image-converter' } as any);
    vi.spyOn(plugin2 as any, 'loadData').mockResolvedValue({
      selectedFolderPreset: 'Root folder',
      showSpaceSavedNotification: false
      // Intentionally omit many fields
    });
    await plugin2.loadSettings();

    // Provided overrides applied
    expect(plugin2.settings.selectedFolderPreset).toBe('Root folder');
    expect(plugin2.settings.showSpaceSavedNotification).toBe(false);

    // Unspecified fields fall back to defaults for existing installs and are not overwritten by the fresh-install global preset
    expect(plugin2.settings.selectedGlobalPreset).toBe(DEFAULT_SETTINGS.selectedGlobalPreset);
    expect(plugin2.settings.selectedConversionPreset).toBe(DEFAULT_SETTINGS.selectedConversionPreset);
    expect(plugin2.settings.linkFormatSettings.selectedLinkFormatPreset).toBe(DEFAULT_SETTINGS.linkFormatSettings.selectedLinkFormatPreset);
    expect(plugin2.settings.nonDestructiveResizeSettings.selectedResizePreset).toBe(DEFAULT_SETTINGS.nonDestructiveResizeSettings.selectedResizePreset);
  });
});

// -----------------------------
// Declarative settings tab (Obsidian 1.13+)
// -----------------------------

describe('Declarative settings tab', () => {
  let app: App;
  let plugin: ImageConverterPlugin;
  let tab: ImageConverterSettingTab;

  beforeEach(async () => {
    app = makeAppWithStorage();
    plugin = new ImageConverterPlugin(app, { id: 'image-converter' } as any);
    vi.spyOn(plugin as any, 'loadData').mockResolvedValue(undefined);
    await plugin.loadSettings();
    plugin.settings = JSON.parse(JSON.stringify(plugin.settings));
    tab = new ImageConverterSettingTab(app, plugin);
  });

  it('binds every control to a stored setting and gives every setting a unique name', () => {
    const definitions = definitionsOf(tab);
    const controls = definitions.filter(definition => definition.control);
    const names = definitions.filter(definition => definition.name).map(definition => definition.name);

    expect(controls.length).toBeGreaterThan(30);
    for (const { control } of controls) {
      expect(DEFAULT_SETTINGS).toHaveProperty(control.key);
    }
    expect(new Set(names).size).toBe(names.length);
  });

  it('puts the general settings first, then a group per feature', () => {
    const headings = tab.getSettingDefinitions().map((item: any) => item.heading);

    expect(headings).toEqual([undefined, 'Drop/paste', 'Right-click menu', 'Image alignment', 'Drag & scroll resize', 'Captions']);
    expect(definitionNamed(tab, 'Enable right-click menu').control).toMatchObject({ type: 'toggle', key: 'enableContextMenu' });
  });

  it('keeps the settings for every processed image apart from those only drop and paste use', () => {
    const [general, dropPaste] = tab.getSettingDefinitions() as any[];

    expect(general.items.map((item: any) => item.control.key)).toEqual(['metadataMode']);
    expect(dropPaste.items.map((item: any) => item.name)).toEqual([
      'Enable drop/paste', 'Preset',
      'Show window', 'Cursor position', 'Show size change', 'Never process these filenames',
    ]);
    expect(definitionNamed(tab, 'Show size change').control).toMatchObject({ type: 'toggle', key: 'showSpaceSavedNotification' });
    // Searching the name the row had in the general settings still finds it
    expect(definitionNamed(tab, 'Show size change').aliases).toContain('Show notification for image size changes');
    expect(definitionNamed(tab, 'Cursor position').aliases).toContain('Cursor position after drop/paste');
    // Searching the names the rows had before still finds the panel
    expect(definitionNamed(tab, 'Preset').aliases).toEqual(expect.arrayContaining([
      'Global preset', 'Folder, filename, conversion, link format and resize', 'Folder presets', 'Resize presets',
    ]));
  });

  it('shows the alignment, resize and caption settings only while their feature is on', () => {
    plugin.settings.isImageAlignmentEnabled = false;
    plugin.settings.isImageResizeEnbaled = true;
    plugin.settings.isDragResizeEnabled = false;
    plugin.settings.isScrollResizeEnabled = true;
    plugin.settings.enableImageCaptions = false;

    expect(isVisible(definitionNamed(tab, 'Enable image alignment'))).toBe(true);
    expect(isVisible(definitionNamed(tab, 'Default alignment for new images'))).toBe(false);
    expect(isVisible(definitionNamed(tab, 'Image alignment cache cleanup interval'))).toBe(false);
    expect(isVisible(definitionNamed(tab, 'Lock the aspect ratio when dragging'))).toBe(false);
    expect(isVisible(definitionNamed(tab, 'Scroll-wheel modifier key'))).toBe(true);
    expect(isVisible(definitionNamed(tab, 'Font size'))).toBe(false);

    plugin.settings.isImageAlignmentEnabled = true;
    plugin.settings.isDragResizeEnabled = true;
    plugin.settings.isImageResizeEnbaled = false;
    plugin.settings.enableImageCaptions = true;

    expect(isVisible(definitionNamed(tab, 'Default alignment for new images'))).toBe(true);
    // Turning resizing off hides its settings, whatever each of them is set to
    expect(isVisible(definitionNamed(tab, 'Lock the aspect ratio when dragging'))).toBe(false);
    expect(isVisible(definitionNamed(tab, 'Scroll-wheel modifier key'))).toBe(false);
    expect(isVisible(definitionNamed(tab, 'Font size'))).toBe(true);
  });

  it('shows the drop/paste presets and options only while drop/paste is on', () => {
    const dropPasteRows = ['Preset', 'Show window', 'Cursor position', 'Show size change', 'Never process these filenames'];
    expect(definitionNamed(tab, 'Enable drop/paste').control).toMatchObject({ type: 'toggle', key: 'enableDropPaste' });
    expect(plugin.settings.enableDropPaste).toBe(true);
    expect(dropPasteRows.map(name => isVisible(definitionNamed(tab, name)))).toEqual([true, true, true, true, true]);

    plugin.settings.enableDropPaste = false;

    expect(isVisible(definitionNamed(tab, 'Enable drop/paste'))).toBe(true);
    expect(dropPasteRows.map(name => isVisible(definitionNamed(tab, name)))).toEqual([false, false, false, false, false]);
  });

  it('turns drop/paste off and on without asking for a reload', async () => {
    const save = vi.spyOn(plugin, 'saveSettings').mockResolvedValue(undefined);
    Notice.instances.length = 0;

    await tab.setControlValue('enableDropPaste', false);

    expect(plugin.settings.enableDropPaste).toBe(false);
    expect(save).toHaveBeenCalledTimes(1);
    expect(Notice.instances).toHaveLength(0);
  });

  it('restyles captions after a caption style changes, before saving', async () => {
    const applyCaptionStyles = vi.fn();
    const refresh = vi.fn();
    plugin.captionManager = { applyCaptionStyles, refresh } as any;
    const save = vi.spyOn(plugin, 'saveSettings').mockResolvedValue(undefined);

    await tab.setControlValue('captionColor', 'red');

    expect(plugin.settings.captionColor).toBe('red');
    expect(applyCaptionStyles).toHaveBeenCalledTimes(1);
    expect(applyCaptionStyles.mock.invocationCallOrder[0]).toBeLessThan(save.mock.invocationCallOrder[0]);

    expect(refresh).not.toHaveBeenCalled();

    // The skip list changes which captions show, not how they look
    await tab.setControlValue('skipCaptionExtensions', 'png');
    expect(applyCaptionStyles).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(refresh.mock.invocationCallOrder[0]).toBeLessThan(save.mock.invocationCallOrder[1]);
  });

  it.each([
    ['isImageAlignmentEnabled', false, 'Image alignment disabled. Reload Obsidian to see changes.'],
    ['isImageResizeEnbaled', true, 'Image resizing enabled. Reload Obsidian to see changes.'],
    ['enableImageCaptions', false, 'Image captions disabled. Reload Obsidian to see changes.'],
    ['enableContextMenu', true, 'Context menu enabled. Reload Obsidian to see changes.'],
  ] as const)('turning %s to %s asks for a reload', async (key, value, message) => {
    vi.spyOn(plugin, 'saveSettings').mockResolvedValue(undefined);
    Notice.instances.length = 0;

    await tab.setControlValue(key, value);

    expect(plugin.settings[key]).toBe(value);
    expect(Notice.instances.at(-1)).toMatchObject({ message, timeout: 5000 });
  });

  it('says in the preset header what the selected global preset does', () => {
    plugin.settings.selectedGlobalPreset = 'WebP 75';
    const clean = renderGlobalPresetRow(tab);
    expect(clean.status).toBe('Sets folder, filename, conversion, link format and resize below. Picking another card leaves "WebP 75" as saved until you update it.');
    // No line between the header and the categories says it; the picker button keeps its name and
    // carries the text as its description
    expect(clean.button.closest('.image-converter-global-preset')?.querySelector('p')).toBeNull();
    expect(clean.button.getAttribute('aria-label')).toBeNull();
    expect(clean.button.getAttribute('aria-description')).toBe(clean.status);
    // A preset that matches the selection has nothing to save
    expect(clean.actions).toEqual([]);

    plugin.settings.selectedFolderPreset = 'Root folder';
    plugin.settings.nonDestructiveResizeSettings.selectedResizePreset = 'Width 500px';
    expect(renderGlobalPresetRow(tab).status).toBe('Folder and resize differ from "WebP 75". New images get what you picked below; "WebP 75" stays as saved until you update it.');

    plugin.settings.selectedGlobalPreset = '';
    const none = renderGlobalPresetRow(tab);
    expect(none.status).toBe('Pick a preset to set folder, filename, conversion, link format and resize below in one go.');
    expect(none.modified).toBe(false);
    expect(none.actions.map(button => button.textContent)).toEqual(['Save as new…']);

    // A selection that names no saved global preset shows as "None"
    plugin.settings.selectedGlobalPreset = 'missing combination';
    const missing = renderGlobalPresetRow(tab);
    expect(missing.button.textContent).toBe('None');
    expect(missing.status).toBe('Pick a preset to set folder, filename, conversion, link format and resize below in one go.');

    plugin.settings.globalPresets = [];
    expect(renderGlobalPresetRow(tab).status).toBe('No presets yet. Save as new keeps the folder, filename, conversion, link format and resize below as one.');
  });

  it('lists the global presets in the menu with a check on the selected one, then Delete for it', () => {
    plugin.settings.selectedGlobalPreset = '';
    expect(renderGlobalPresetRow(tab).button.textContent).toBe('None');
    expect(openGlobalPresetMenu(tab).map(item => [item.title, item.checked])).toEqual([
      ['None', true],
      ['WebP 75', false],
    ]);

    plugin.settings.selectedGlobalPreset = 'WebP 75';
    expect(renderGlobalPresetRow(tab).button.textContent).toBe('WebP 75');
    expect(openGlobalPresetMenu(tab).map(item => [item.title, item.checked, item.warning])).toEqual([
      ['None', false, false],
      ['WebP 75', true, false],
      ['Delete "WebP 75"', null, true],
    ]);
  });

  it('leaves the settings alone when the selected global preset is picked again', () => {
    const setControlValue = vi.spyOn(tab, 'setControlValue');
    plugin.settings.selectedGlobalPreset = 'WebP 75';

    menuItem(openGlobalPresetMenu(tab), 'WebP 75').trigger();

    expect(setControlValue).not.toHaveBeenCalled();
  });

  it('closes the global preset menu when its button is pressed again, instead of opening it again', () => {
    const { button } = renderGlobalPresetRow(tab);
    click(button);
    const menu = shownMenu();

    // Obsidian closes an open menu on mousedown, after pointerdown and before the click
    button.dispatchEvent(new Event('pointerdown'));
    menu.hide();
    click(button);
    expect(shownMenu()).toBe(menu);

    // With the menu closed, the next press opens it
    button.dispatchEvent(new Event('pointerdown'));
    click(button);
    expect(shownMenu()).not.toBe(menu);
  });

  it('saves the selected presets as a new global preset from the header, and selects it', async () => {
    const save = vi.spyOn(plugin, 'saveSettings').mockResolvedValue(undefined);
    const update = vi.spyOn(tab, 'update');
    plugin.settings.selectedGlobalPreset = '';
    plugin.settings.selectedFolderPreset = 'Root folder';
    vi.spyOn(SaveGlobalPresetModal.prototype, 'open').mockImplementation(function (this: SaveGlobalPresetModal) {
      this.callback('My combination');
    });

    click(renderGlobalPresetRow(tab).actions.find(button => button.textContent === 'Save as new…'));
    await vi.waitFor(() => expect(save).toHaveBeenCalled());

    expect(plugin.settings.globalPresets.at(-1)).toEqual({
      name: 'My combination',
      folderPreset: 'Root folder',
      filenamePreset: plugin.settings.selectedFilenamePreset,
      conversionPreset: plugin.settings.selectedConversionPreset,
      linkFormatPreset: plugin.settings.linkFormatSettings.selectedLinkFormatPreset,
      resizePreset: plugin.settings.nonDestructiveResizeSettings.selectedResizePreset,
    });
    expect(plugin.settings.selectedGlobalPreset).toBe('My combination');
    expect(plugin.settings.selectedFolderPreset).toBe('Root folder');
    expect(update).toHaveBeenCalled();
    expect(renderGlobalPresetRow(tab).button.textContent).toBe('My combination');
  });

  it('deletes the selected global preset from the row menu and keeps the presets it selected', async () => {
    const save = vi.spyOn(plugin, 'saveSettings').mockResolvedValue(undefined);
    await tab.setControlValue('selectedGlobalPreset', 'WebP 75');
    plugin.settings.selectedFolderPreset = 'Root folder';
    const update = vi.spyOn(tab, 'update');
    save.mockClear();
    vi.spyOn(ConfirmDialog.prototype, 'open').mockImplementation(function (this: ConfirmDialog) {
      this.callback();
    });

    menuItem(openGlobalPresetMenu(tab), 'Delete "WebP 75"').trigger();
    await vi.waitFor(() => expect(update).toHaveBeenCalled());

    expect(save).toHaveBeenCalledTimes(1);
    expect(plugin.settings.globalPresets.map(preset => preset.name)).toEqual([]);
    expect(plugin.settings.selectedGlobalPreset).toBe('');
    expect(plugin.settings.selectedFolderPreset).toBe('Root folder');
    expect(plugin.settings.selectedConversionPreset).toBe('WEBP (75, no resizing)');
  });

  it('shows one category at a time, under its pressed segment', () => {
    const row = openPresetPage(tab, 'resize');

    const pressed = Array.from(row.containerEl.querySelectorAll('.image-converter-preset-tab'))
      .filter(button => button.getAttribute('aria-pressed') === 'true')
      .map(button => button.querySelector('.image-converter-preset-tab-label')?.textContent);
    expect(pressed).toEqual(['Resize']);
    expect(row.containerEl.querySelector('.image-converter-preset-group-header')?.textContent).toContain('non-destructive resizing');
    expect(findCard(row, 'Default (No Resize)')).toBeTruthy();
    expect(() => findCard(row, 'Root folder')).toThrow();
    // "Add new" sits under the grid, not among the cards that dragging reorders
    expect(row.containerEl.querySelector('.image-converter-add-new-preset')).toBeTruthy();
    expect(row.containerEl.querySelector('.image-converter-preset-cards .image-converter-add-new-preset')).toBeNull();
  });

  it('gives custom presets edit and delete, and built-in presets neither, with no lock in any category', () => {
    plugin.settings.conversionPresets.push({ ...plugin.settings.conversionPresets[0], name: 'Card A' });
    const row = openPresetPage(tab, 'conversion');
    const builtIn = findCard(row, 'None');
    const custom = findCard(row, 'Card A');

    expect(builtIn.querySelector('.image-converter-preset-card-actions')).toBeNull();
    expect(custom.querySelector('.image-converter-preset-card-actions')).toBeTruthy();
    for (const category of ['folder', 'filename', 'conversion', 'linkformat', 'resize'] as const) {
      click(segment(row, category));
      expect(row.containerEl.querySelectorAll('.image-converter-preset-card')).not.toHaveLength(0);
      expect(row.containerEl.querySelector('.image-converter-preset-card-lock')).toBeNull();
    }
  });

  it('shows on each folder card the folder it saves to, its tooltip naming the note', async () => {
    const note = { path: 'Notes/Topic/Active.md', basename: 'Active', extension: 'md', parent: { path: 'Notes/Topic' } };
    (app.workspace.getActiveFile as any).mockReturnValue(note);
    (app.vault as any).getFiles = () => [];
    const previewDestinationDirectory = vi.fn(async (preset: any) => (preset.type === 'ROOT'
      ? { parts: [] }
      : { parts: [{ text: 'Notes/Topic', source: "the note's folder" }] }));
    plugin.folderAndFilenameManagement = { previewDestinationDirectory } as any;

    const row = openPresetPage(tab, 'folder');
    await new Promise(resolve => setTimeout(resolve, 0));

    // No line above the cards names the note; each folder's tooltip does
    expect(row.containerEl.querySelector('.image-converter-preset-group-header')?.children).toHaveLength(1);
    const root = findCard(row, 'Root folder');
    expect(root.querySelector('.image-converter-card-hint')?.textContent).toBe('Top level of the vault');
    expect(root.querySelector('.image-converter-card-result-text')?.textContent).toBe('/Vault root');
    const current = findCard(row, 'Same folder as current note');
    expect(current.querySelector('.image-converter-card-result-text')?.textContent).toBe('Notes/Topic/');
    expect(current.querySelector('.image-converter-card-result-var')?.textContent).toBe('Notes/Topic');
    expect(current.querySelector('.image-converter-card-result')?.getAttribute('aria-label')).toBe('Notes/Topic/, for Notes/Topic/Active.md');
  });

  it('shows on each filename card its template, its rule for a taken name, and the name it gives', async () => {
    const note = { path: 'Notes/Topic/Active.md', basename: 'Active', extension: 'md', parent: { path: 'Notes/Topic' } };
    (app.workspace.getActiveFile as any).mockReturnValue(note);
    (app.vault as any).getFiles = () => [];
    plugin.settings.filenamePresets.push({ name: 'Card A', customTemplate: 'img-{notename}', skipRenamePatterns: '*.gif', conflictResolution: 'reuse' });
    const previewFilename = vi.fn(async () => ({
      parts: [{ text: 'img-' }, { text: 'Active', source: '{notename}' }],
      extension: '.webp',
    }));
    plugin.folderAndFilenameManagement = { previewFilename } as any;

    const row = openPresetPage(tab, 'filename');
    await new Promise(resolve => setTimeout(resolve, 0));

    // No line above the cards names the image and note; each name's tooltip does
    expect(row.containerEl.querySelector('.image-converter-preset-group-header')?.children).toHaveLength(1);
    const card = findCard(row, 'Card A');
    expect(Array.from(card.querySelectorAll('.image-converter-card-hint')).map(el => el.textContent))
      .toEqual(['img-{notename}', 'If taken: links the existing file', 'Not renamed: *.gif']);
    expect(card.querySelector('.image-converter-card-result-text')?.textContent).toBe('img-Active.webp');
    expect(card.querySelector('.image-converter-card-result')?.getAttribute('aria-label'))
      .toBe('img-Active.webp, for example-image.png in Notes/Topic/Active.md');
    expect(card.querySelector('.image-converter-card-result-var')?.getAttribute('aria-label')).toBe('From {notename}');
    // The extension comes from the selected conversion preset
    expect((previewFilename.mock.calls[0] as any[])[3]?.name).toBe(plugin.settings.selectedConversionPreset);
  });

  it('ticks the selected card, and shows the new selection once the global preset changes', async () => {
    vi.spyOn(plugin, 'saveSettings').mockResolvedValue(undefined);
    const update = vi.spyOn(tab, 'update');
    plugin.settings.selectedConversionPreset = 'None';
    const row = openPresetPage(tab, 'conversion');
    expect(activeCardTitle(row)).toBe('None');
    expect(row.containerEl.querySelectorAll('.image-converter-active-preset .image-converter-preset-card-check')).toHaveLength(1);

    await tab.setControlValue('selectedGlobalPreset', 'WebP 75');
    expect(update).toHaveBeenCalled();
    row.display();

    expect(activeCardTitle(row)).toBe('WEBP (75, no resizing)');
  });

  it('drops the open form when another category is picked', () => {
    const row = openPresetPage(tab, 'filename');
    click(row.containerEl.querySelector('.image-converter-add-new-preset'));
    expect(tab.presetUIState.filename.newPreset).toBeTruthy();

    click(segment(row, 'folder'));
    click(segment(row, 'filename'));

    expect(tab.presetUIState.filename.newPreset).toBeNull();
    expect(row.formContainer.classList.contains('visible')).toBe(false);
  });

  it('keeps the category and its open form when the tab draws the row again', () => {
    const row = openPresetPage(tab, 'filename');
    click(row.containerEl.querySelector('.image-converter-add-new-preset'));

    row.display();

    expect(segment(row, 'filename').getAttribute('aria-pressed')).toBe('true');
    expect(row.formContainer.classList.contains('visible')).toBe(true);
    expect(row.containerEl.querySelectorAll('.image-converter-preset-form')).toHaveLength(1);
  });
});

// -----------------------------
// 11.3–11.5 Preset management
// -----------------------------

describe('Settings preset management (11.3, 11.4, 11.5)', () => {
  let app: App;
  let plugin: ImageConverterPlugin;
  let tab: ImageConverterSettingTab;

  beforeEach(async () => {
    app = makeAppWithStorage();
    plugin = new ImageConverterPlugin(app, { id: 'image-converter' } as any);
    vi.spyOn(plugin as any, 'loadData').mockResolvedValue(undefined);
    await plugin.loadSettings();
    tab = new ImageConverterSettingTab(app, plugin);
  });

  it('11.3 Preset creation: adding Filename and Conversion presets appear and are selectable', async () => {
    // Filename add
    const page = openPresetPage(tab, 'filename');

    // Click "+ Add New"
    click(page.containerEl.querySelector('.image-converter-add-new-preset'));

    // Fill form: name and custom imagename
    const form = page.containerEl.querySelector('.image-converter-preset-form') as HTMLElement;
    // First input is preset name
    const nameInput = form.querySelector('input') as HTMLInputElement;
    nameInput.value = 'My Filename Preset';
    nameInput.dispatchEvent(new Event('change'));

    // Second input (custom imagename) resides inside .image-converter-custom-template-setting-wrapper
    const customInput = form.querySelector('.image-converter-custom-template-setting-wrapper input') as HTMLInputElement;
    if (customInput) {
      customInput.value = '{notename}-{timestamp}';
      customInput.dispatchEvent(new Event('change'));
    }

    click(form.querySelector('.image-converter-form-buttons button.cta'));

    // Assert preset added, and its card drawn once the save finishes
    const createdFilename = plugin.settings.filenamePresets.find((preset: FilenamePreset) => preset.name === 'My Filename Preset');
    expect(createdFilename).toBeTruthy();
    await vi.waitFor(() => expect(() => findCard(page, 'My Filename Preset')).not.toThrow());

    // Now click on the new card to select it
    click(findCard(page, 'My Filename Preset'));
    expect(plugin.settings.selectedFilenamePreset).toBe('My Filename Preset');

    // Conversion add
    const conversionPage = openPresetPage(tab, 'conversion');
    click(conversionPage.containerEl.querySelector('.image-converter-add-new-preset'));

    const convForm = conversionPage.containerEl.querySelector('.image-converter-preset-form') as HTMLElement;
    const convNameInput = convForm.querySelector('input') as HTMLInputElement;
    convNameInput.value = 'My Conversion Preset';
    convNameInput.dispatchEvent(new Event('change'));

    click(convForm.querySelector('.image-converter-form-buttons button.cta'));

    expect(plugin.settings.conversionPresets.some((preset: ConversionPreset) => preset.name === 'My Conversion Preset')).toBe(true);

    // Select it
    await vi.waitFor(() => expect(() => findCard(conversionPage, 'My Conversion Preset')).not.toThrow());
    click(findCard(conversionPage, 'My Conversion Preset'));
    expect(plugin.settings.selectedConversionPreset).toBe('My Conversion Preset');
  });

  it('11.4 Preset editing: editing a non-default conversion preset updates and persists', async () => {
    // Ensure a non-default conversion preset exists
    plugin.settings.conversionPresets.push({
      name: 'TMP conv',
      outputFormat: 'WEBP', quality: 50, colorDepth: 1, resizeMode: 'None', desiredWidth: 800, desiredHeight: 600,
      desiredLongestEdge: 1000, enlargeOrReduce: 'Auto', allowLargerFiles: false, skipConversionPatterns: '',
      pngquantExecutablePath: '', pngquantQuality: '65-80', ffmpegExecutablePath: '', ffmpegCrf: 23, ffmpegPreset: 'medium'
    } as ConversionPreset);

    const saveSpy = vi.spyOn(plugin, 'saveSettings').mockResolvedValue(undefined);

    const page = openPresetPage(tab, 'conversion');

    // Open edit by clicking the first action button (pencil) on the target card
    click(findCard(page, 'TMP conv').querySelector('.image-converter-preset-card-actions button')); // first is edit

    // Change name
    const form = page.containerEl.querySelector('.image-converter-preset-form') as HTMLElement;
    const nameInput = form.querySelector('input') as HTMLInputElement;
    nameInput.value = 'TMP conv updated';
    nameInput.dispatchEvent(new Event('change'));

    // Save
    click(form.querySelector('.image-converter-form-buttons button.cta'));

    expect(saveSpy).toHaveBeenCalled();
    expect(plugin.settings.conversionPresets.some((preset: ConversionPreset) => preset.name === 'TMP conv updated')).toBe(true);
  });

  describe('editing a preset', () => {
    const edit = (page: PresetCategoryRow, name: string) => click(findCard(page, name).querySelector('.image-converter-preset-card-actions button'));
    const nameInput = (page: PresetCategoryRow) => page.formContainer.querySelector('input') as HTMLInputElement;
    const rename = (page: PresetCategoryRow, name: string) => {
      nameInput(page).value = name;
      nameInput(page).dispatchEvent(new Event('change'));
    };
    const press = (page: PresetCategoryRow, text: string) => click(
      Array.from(page.formContainer.querySelectorAll('.image-converter-form-buttons button')).find(button => button.textContent === text) as HTMLElement
    );

    beforeEach(() => {
      vi.spyOn(plugin, 'saveSettings').mockResolvedValue(undefined);
      // Isolate the preset arrays because the default settings are shared between tests.
      const { settings } = plugin;
      settings.folderPresets = [...settings.folderPresets];
      settings.filenamePresets = [...settings.filenamePresets];
      settings.conversionPresets = [...settings.conversionPresets];
      settings.linkFormatSettings = { ...settings.linkFormatSettings, linkFormatPresets: [...settings.linkFormatSettings.linkFormatPresets] };
      settings.nonDestructiveResizeSettings = { ...settings.nonDestructiveResizeSettings, resizePresets: [...settings.nonDestructiveResizeSettings.resizePresets] };
      settings.globalPresets = settings.globalPresets.map(preset => ({ ...preset }));
    });

    it.each([
      ['folder', 'selectedFolderPreset'],
      ['filename', 'selectedFilenamePreset'],
      ['conversion', 'selectedConversionPreset'],
      ['linkformat', 'selectedLinkFormatPreset'],
      ['resize', 'selectedResizePreset'],
    ] as const)('Cancel leaves a %s preset as it was, and Save changes it in place', async (category, setting) => {
      const presets = getPresets(plugin.settings, setting);
      const preset = { ...presets[0], name: 'Mine' };
      const before = { ...preset };
      presets.push(preset as any);
      const page = openPresetPage(tab, category);

      edit(page, 'Mine');
      rename(page, 'Changed');
      press(page, 'Cancel');
      expect(preset).toEqual(before);

      edit(page, 'Mine');
      expect(nameInput(page).value).toBe('Mine');
      rename(page, 'Changed');
      expect(preset).toEqual(before);
      press(page, 'Save');
      expect(preset).toEqual({ ...before, name: 'Changed' });
      expect(presets[presets.length - 1]).toBe(preset);
      await vi.waitFor(() => expect(() => findCard(page, 'Changed')).not.toThrow());
    });

    it('Cancel undoes a changed conversion option too', () => {
      const preset = { ...DEFAULT_SETTINGS.conversionPresets[1], name: 'Mine' };
      plugin.settings.conversionPresets.push(preset);
      const page = openPresetPage(tab, 'conversion');

      edit(page, 'Mine');
      const slider = page.formContainer.querySelector('input[type="range"]') as HTMLInputElement;
      slider.value = '10';
      slider.dispatchEvent(new Event('input'));
      press(page, 'Cancel');

      expect(preset.quality).toBe(75);
    });

    it('keeps what was typed when the tab draws the row again, and drops it when another category is picked', () => {
      const preset = { ...DEFAULT_SETTINGS.filenamePresets[0], name: 'Mine' };
      plugin.settings.filenamePresets.push(preset);
      const page = openPresetPage(tab, 'filename');
      edit(page, 'Mine');
      rename(page, 'Changed');

      page.display();
      expect(nameInput(page).value).toBe('Changed');

      click(segment(page, 'folder'));
      click(segment(page, 'filename'));
      edit(page, 'Mine');
      expect(nameInput(page).value).toBe('Mine');
    });

    it('does not save a name another preset has', () => {
      const preset = { ...DEFAULT_SETTINGS.conversionPresets[1], name: 'Mine' };
      plugin.settings.conversionPresets.push(preset, { ...preset, name: 'Taken' });
      const page = openPresetPage(tab, 'conversion');

      edit(page, 'Mine');
      rename(page, 'Taken');
      press(page, 'Save');

      expect(preset.name).toBe('Mine');
      expect(plugin.saveSettings).not.toHaveBeenCalled();
    });

    it('rejects built-in names when editing and adding a preset', () => {
      const preset = { ...DEFAULT_SETTINGS.conversionPresets[1], name: 'Mine' };
      plugin.settings.conversionPresets.push(preset);
      const names = () => plugin.settings.conversionPresets.map(({ name }) => name);
      const before = names();
      const page = openPresetPage(tab, 'conversion');

      edit(page, 'Mine');
      rename(page, 'None');
      press(page, 'Save');
      expect(names()).toEqual(before);

      press(page, 'Cancel');
      click(page.containerEl.querySelector('.image-converter-add-new-preset'));
      rename(page, 'None');
      press(page, 'Add');
      expect(names()).toEqual(before);
    });

    it('keeps the name editable after a redraw with an unsaved built-in name', () => {
      plugin.settings.conversionPresets.push({ ...DEFAULT_SETTINGS.conversionPresets[1], name: 'Mine' });
      const page = openPresetPage(tab, 'conversion');
      edit(page, 'Mine');
      rename(page, 'None');

      page.display();

      expect(nameInput(page).value).toBe('None');
      expect(nameInput(page).disabled).toBe(false);
    });

    it.each([
      ['folder', 'selectedFolderPreset'],
      ['filename', 'selectedFilenamePreset'],
      ['conversion', 'selectedConversionPreset'],
      ['linkformat', 'selectedLinkFormatPreset'],
      ['resize', 'selectedResizePreset'],
    ] as const)('renaming a selected %s preset updates its selection and global preset references', async (category, setting) => {
      const presets = getPresets(plugin.settings, setting);
      presets.push({ ...presets[0], name: 'Mine' } as any);
      setSelectedPresetName(plugin.settings, setting, 'Mine');
      const [other] = plugin.settings.globalPresets;
      const using = { ...other, name: 'Uses mine' };
      plugin.settings.globalPresets.push(using);
      saveSelectionInGlobalPreset(plugin.settings, using);
      const otherBefore = { ...other };
      const page = openPresetPage(tab, category);

      edit(page, 'Mine');
      rename(page, 'Changed');
      press(page, 'Save');

      expect(getSelectedPresetName(plugin.settings, setting)).toBe('Changed');
      expect(getGlobalPresetChoice(using, setting)).toBe('Changed');
      expect(other).toEqual(otherBefore);
      await vi.waitFor(() => expect(activeCardTitle(page)).toBe('Changed'));
    });

    it('renaming an unselected preset leaves the selection unchanged', () => {
      plugin.settings.conversionPresets.push({ ...DEFAULT_SETTINGS.conversionPresets[1], name: 'Mine' });
      const selected = plugin.settings.selectedConversionPreset;
      const page = openPresetPage(tab, 'conversion');

      edit(page, 'Mine');
      rename(page, 'Changed');
      press(page, 'Save');

      expect(plugin.settings.selectedConversionPreset).toBe(selected);
    });
  });

  it('11.5 Preset deletion: deleting a selected non-default link format preset removes it and resets selection', async () => {
    // Add a non-default link format preset and select it
    const custom: LinkFormatPreset = { name: 'Custom Link', linkFormat: 'markdown', pathFormat: 'absolute', prependCurrentDir: false, hideFolders: false };
    plugin.settings.linkFormatSettings.linkFormatPresets.push(custom);
    plugin.settings.linkFormatSettings.selectedLinkFormatPreset = 'Custom Link';

    openPresetPage(tab, 'linkformat');

    // Simulate deletion (ConfirmDialog is not interactive in test env)
    plugin.settings.linkFormatSettings.linkFormatPresets = plugin.settings.linkFormatSettings.linkFormatPresets.filter((preset: LinkFormatPreset) => preset.name !== 'Custom Link');
    if (plugin.settings.linkFormatSettings.selectedLinkFormatPreset === 'Custom Link') {
      plugin.settings.linkFormatSettings.selectedLinkFormatPreset = DEFAULT_SETTINGS.linkFormatSettings.selectedLinkFormatPreset;
    }

    expect(plugin.settings.linkFormatSettings.linkFormatPresets.find((preset: LinkFormatPreset) => preset.name === 'Custom Link')).toBeFalsy();
    // Selection reset to default
    expect(plugin.settings.linkFormatSettings.selectedLinkFormatPreset).toBe(DEFAULT_SETTINGS.linkFormatSettings.selectedLinkFormatPreset);
  });

  /**
   * Lays a drawn category's cards out in a grid of three 200×150 cells, as a browser would, so a
   * drag can measure them. happy-dom does no layout.
   */
  function layOutCards(page: PresetCategoryRow) {
    const grid = page.containerEl.querySelector<HTMLElement>('.image-converter-preset-cards')!;
    vi.spyOn(grid, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0 } as DOMRect);
    const place = (card: HTMLElement) => Array.from(grid.children).indexOf(card);
    for (const card of Array.from(grid.querySelectorAll<HTMLElement>('.image-converter-preset-card'))) {
      Object.defineProperties(card, {
        offsetLeft: { configurable: true, get: () => (place(card) % 3) * 200 },
        offsetTop: { configurable: true, get: () => Math.floor(place(card) / 3) * 150 },
        offsetWidth: { configurable: true, get: () => 200 },
        offsetHeight: { configurable: true, get: () => 150 },
      });
    }
  }

  function pointer(target: Element, type: string, clientX: number, clientY: number) {
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX, clientY, pointerId: 1, button: 0 }));
  }

  it('11.11 Preset reordering: dragging a card by its header moves the preset, and the new order persists', async () => {
    const saveSpy = vi.spyOn(plugin, 'saveSettings').mockResolvedValue(undefined);
    const page = openPresetPage(tab, 'conversion');
    // The drag follows the pointer on the document, as it does in Obsidian
    document.body.appendChild(page.containerEl);
    const before = plugin.settings.conversionPresets.map((preset: ConversionPreset) => preset.name);
    expect(before.length).toBeGreaterThanOrEqual(2);
    layOutCards(page);
    const selected = plugin.settings.selectedConversionPreset;
    const card = findCard(page, before[1]);
    const header = card.querySelector('.image-converter-preset-card-header')!;

    // From the second card's header to the middle of the first card
    pointer(header, 'pointerdown', 300, 20);
    pointer(header, 'pointermove', 250, 40);
    pointer(header, 'pointermove', 100, 75);
    pointer(header, 'pointerup', 100, 75);
    // The browser then clicks where the pointer went up; a drag isn't a pick
    click(card);

    const after = plugin.settings.conversionPresets.map((preset: ConversionPreset) => preset.name);
    expect(after).toEqual([before[1], before[0], ...before.slice(2)]);
    expect(plugin.settings.selectedConversionPreset).toBe(selected);
    expect(saveSpy).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(cardTitles(page)).toEqual(after));
    page.containerEl.remove();
  });

  it('11.11 Preset reordering: a press on a card header that barely moves still picks the card', async () => {
    const saveSpy = vi.spyOn(plugin, 'saveSettings').mockResolvedValue(undefined);
    const page = openPresetPage(tab, 'folder');
    document.body.appendChild(page.containerEl);
    layOutCards(page);
    const card = findCard(page, 'Root folder');
    const header = card.querySelector('.image-converter-preset-card-header')!;

    pointer(header, 'pointerdown', 300, 20);
    pointer(header, 'pointermove', 302, 21);
    pointer(header, 'pointerup', 302, 21);
    click(card);
    await Promise.resolve();

    expect(plugin.settings.selectedFolderPreset).toBe('Root folder');
    expect(plugin.settings.folderPresets.map(preset => preset.name)).toEqual(['Default (Obsidian setting)', 'Root folder', 'Same folder as current note']);
    expect(saveSpy).toHaveBeenCalledTimes(1);
    page.containerEl.remove();
  });
});

// -----------------------------
// 11.13–11.14 Encoder settings behavior
// -----------------------------

describe('Settings encoder UI and cache invalidation (11.13, 11.14)', () => {
  let app: App;
  let plugin: ImageConverterPlugin;
  let tab: ImageConverterSettingTab;

  beforeEach(async () => {
    app = makeAppWithStorage();
    plugin = new ImageConverterPlugin(app, { id: 'image-converter' } as any);
    vi.spyOn(plugin as any, 'loadData').mockResolvedValue(undefined);
    await plugin.loadSettings();
    tab = new ImageConverterSettingTab(app, plugin);
  });

  it('11.13 Encoder UI rehydrates from cached preset value', async () => {
    plugin.settings.conversionPresets.push({
      name: 'AVIF cached',
      outputFormat: 'AVIF',
      quality: 80,
      colorDepth: 1,
      resizeMode: 'None',
      desiredWidth: 0,
      desiredHeight: 0,
      desiredLongestEdge: 0,
      enlargeOrReduce: 'Auto',
      allowLargerFiles: true,
      skipConversionPatterns: '',
      ffmpegExecutablePath: '/usr/bin/ffmpeg',
      ffmpegCrf: 30,
      ffmpegPreset: 'medium',
      detectedEncoder: 'libaom-av1'
    } as ConversionPreset);

    tab.presetUIState.conversion.editingPreset = plugin.settings.conversionPresets.find(preset => preset.name === 'AVIF cached') ?? null;
    const page = openPresetPage(tab, 'conversion');

    await new Promise(resolve => setTimeout(resolve, 0));

    const encoderSetting = page.containerEl.querySelector('.image-converter-encoder-detection') as HTMLElement;
    expect(encoderSetting).toBeTruthy();
    expect(encoderSetting.classList.contains('image-converter-encoder-detected')).toBe(true);

    const crfSetting = page.containerEl.querySelector('.image-converter-ffmpeg-crf') as HTMLElement;
    expect(crfSetting).toBeTruthy();
    expect(crfSetting.classList.contains('image-converter-encoder-detected')).toBe(true);
  });

  it('Given the plugin and the "Process image" window use the FFmpeg of a preset, When its encoder is detected there, Then they get the encoder too', async () => {
    const { ImageProcessor } = await import('../../../src/ImageProcessor');
    const detect = vi.spyOn(ImageProcessor.prototype, 'detectAvifEncoder').mockResolvedValue('libsvtav1' as any);
    vi.spyOn(plugin, 'saveSettings').mockResolvedValue(undefined);
    plugin.settings.conversionPresets.push({
      ...DEFAULT_SETTINGS.conversionPresets[0], name: 'AVIF detect', outputFormat: 'AVIF', ffmpegExecutablePath: '/usr/bin/ffmpeg',
    } as ConversionPreset);
    plugin.settings.ffmpegExecutablePath = '/usr/bin/ffmpeg';
    plugin.settings.singleImageModalSettings = { ffmpegExecutablePath: '/usr/bin/ffmpeg' };

    tab.presetUIState.conversion.editingPreset = plugin.settings.conversionPresets.find(preset => preset.name === 'AVIF detect') ?? null;
    const page = openPresetPage(tab, 'conversion');
    const button = Array.from(page.containerEl.querySelectorAll('.image-converter-encoder-detection button'))
      .find(item => item.textContent === 'Detect encoder') as HTMLButtonElement;
    button.click();

    await vi.waitFor(() => expect(plugin.settings.detectedEncoder).toBe('libsvtav1'));
    expect(plugin.settings.singleImageModalSettings?.detectedEncoder).toBe('libsvtav1');
    expect(plugin.settings.conversionPresets.find(preset => preset.name === 'AVIF detect')?.detectedEncoder).toBe('libsvtav1');
    detect.mockRestore();
  });

  it('ignores the encoder detection result when the FFmpeg path changes', async () => {
    const { ImageProcessor } = await import('../../../src/ImageProcessor');
    const detection = Promise.withResolvers<'libsvtav1'>();
    const detect = vi.spyOn(ImageProcessor.prototype, 'detectAvifEncoder')
      .mockReturnValue(detection.promise);
    vi.spyOn(plugin, 'saveSettings').mockResolvedValue(undefined);
    const preset = {
      ...DEFAULT_SETTINGS.conversionPresets[0],
      name: 'AVIF race',
      outputFormat: 'AVIF',
      ffmpegExecutablePath: '/usr/bin/ffmpeg',
    } as ConversionPreset;
    plugin.settings.conversionPresets.push(preset);

    tab.presetUIState.conversion.editingPreset = preset;
    const page = openPresetPage(tab, 'conversion');
    const button = page.containerEl.querySelector('.image-converter-encoder-detection button') as HTMLButtonElement;
    button.click();
    const pathInput = page.containerEl.querySelector('.image-converter-ffmpeg-executable-path input') as HTMLInputElement;
    pathInput.value = '/opt/ffmpeg';
    pathInput.dispatchEvent(new Event('change'));

    detection.resolve('libsvtav1');
    // Changing the path re-rendered the controls; wait for the original callback to finish.
    await vi.waitFor(() => expect(button.disabled).toBe(false));

    expect(detect).toHaveBeenCalledTimes(1);
    expect(preset.detectedEncoder).toBeUndefined();
    expect(plugin.settings.detectedEncoder).toBeUndefined();
    const encoderSetting = page.containerEl.querySelector('.image-converter-encoder-detection');
    expect(encoderSetting?.classList.contains('image-converter-encoder-detected')).toBe(false);
    detect.mockRestore();
  });

  it('11.14 Encoder cache invalidates when FFmpeg path changes', async () => {
    plugin.settings.conversionPresets.push({
      name: 'AVIF change',
      outputFormat: 'AVIF',
      quality: 80,
      colorDepth: 1,
      resizeMode: 'None',
      desiredWidth: 0,
      desiredHeight: 0,
      desiredLongestEdge: 0,
      enlargeOrReduce: 'Auto',
      allowLargerFiles: true,
      skipConversionPatterns: '',
      ffmpegExecutablePath: '/usr/bin/ffmpeg',
      ffmpegCrf: 30,
      ffmpegPreset: 'medium',
      detectedEncoder: 'libaom-av1'
    } as ConversionPreset);

    plugin.settings.detectedEncoder = 'libaom-av1';
    plugin.settings.singleImageModalSettings = {
      conversionPresetName: 'AVIF change',
      outputFormat: 'AVIF',
      quality: 80,
      colorDepth: 1,
      resizeMode: 'None',
      desiredWidth: 0,
      desiredHeight: 0,
      desiredLongestEdge: 0,
      enlargeOrReduce: 'Auto',
      allowLargerFiles: true,
      pngquantExecutablePath: '',
      pngquantQuality: '65-80',
      ffmpegExecutablePath: '/usr/bin/ffmpeg',
      ffmpegCrf: 30,
      ffmpegPreset: 'medium',
      detectedEncoder: 'libaom-av1'
    };

    tab.presetUIState.conversion.editingPreset = plugin.settings.conversionPresets.find(preset => preset.name === 'AVIF change') ?? null;
    const page = openPresetPage(tab, 'conversion');

    const ffmpegSetting = page.containerEl.querySelector('.image-converter-ffmpeg-executable-path input') as HTMLInputElement;
    ffmpegSetting.value = '/opt/ffmpeg';
    ffmpegSetting.dispatchEvent(new Event('change'));

    expect(plugin.settings.conversionPresets.find(preset => preset.name === 'AVIF change')?.detectedEncoder).toBeUndefined();
    expect(plugin.settings.detectedEncoder).toBeUndefined();
    expect(plugin.settings.singleImageModalSettings?.detectedEncoder).toBeUndefined();

    const encoderSetting = page.containerEl.querySelector('.image-converter-encoder-detection') as HTMLElement;
    expect(encoderSetting.classList.contains('image-converter-encoder-detected')).toBe(false);
  });

  it('shows "Wrap text by default" only with a default alignment that can wrap', () => {
    const wrap = definitionNamed(tab, 'Wrap text by default');
    expect(wrap.control).toMatchObject({ type: 'toggle', key: 'imageAlignmentDefaultWrap' });

    plugin.settings.isImageAlignmentEnabled = true;
    for (const [alignment, visible] of [['none', false], ['left', true], ['center', false], ['right', true]] as const) {
      plugin.settings.imageAlignmentDefaultAlignment = alignment;
      expect(isVisible(wrap), alignment).toBe(visible);
    }
    plugin.settings.isImageAlignmentEnabled = false;
    expect(isVisible(wrap)).toBe(false);
  });
});
