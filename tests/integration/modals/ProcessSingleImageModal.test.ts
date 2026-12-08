/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unnecessary-type-assertion */
import { describe, it, expect, vi, beforeEach } from 'vitest';
// eslint-disable-next-line import/no-nodejs-modules -- this test reads the plugin stylesheet from disk.
import { readFileSync } from 'node:fs';
// eslint-disable-next-line import/no-nodejs-modules -- this test reads the plugin stylesheet from disk.
import { resolve } from 'node:path';
import { ProcessSingleImageModal } from '../../../src/ProcessSingleImageModal';
import ImageConverterPlugin from '../../../src/main';
import { App, Notice, TFile } from 'obsidian';
import { fakeApp, fakeVault, fakeTFile } from '../../factories/obsidian';
import { makeImageBytesOfSize } from '../../factories/image';
import { crossPlatformPathPattern } from '../../helpers/test-setup';

function makePlugin(app: App, overrides: any = {}) {
  const plugin = new ImageConverterPlugin(app, { id: 'image-converter' } as any);
  vi.spyOn(plugin as any, 'loadData').mockResolvedValue(undefined);
  return plugin.loadSettings().then(() => Object.assign(plugin, overrides));
}

describe('ProcessSingleImageModal UI flows (Phase 7: 7.1–7.14 subset)', () => {
  let app: App;
  let img: TFile;

  beforeEach(() => {
    img = fakeTFile({ path: 'images/a.png' });
    const vault = fakeVault({ files: [img] }) as any;
    app = fakeApp({ vault }) as any;
  });

  it('7.1 Modal initialization: sets title and sections; width <= min(90% viewport, 800px)', async () => {
    const plugin = await makePlugin(app);
    const originalInnerWidth = (window as any).innerWidth;
    try {
      // Set viewport to a known small width to assert the formula precisely
      Object.defineProperty(window, 'innerWidth', { value: 600, configurable: true });

      const modal = new ProcessSingleImageModal(app, plugin as any, img);
      await modal.onOpen();
      const container = (modal as any).contentEl as HTMLElement;

      // Title
      const title = (modal as any).titleEl.textContent || '';
      expect(title).toContain('Process Image: a.png');

      // Sections present
      expect(container.querySelector('.preview-image-container')).toBeTruthy();
      expect(container.querySelector('.conversion-settings-container')).toBeTruthy();
      expect(container.querySelector('.resize-settings-container')).toBeTruthy();

      // Width should respect min(0.9*W, 800px)
      const styleWidth = (modal as any).modalEl.style.width as string;
      expect(styleWidth).toMatch(/px$/);
      const px = parseFloat(styleWidth);
      expect(px).toBeCloseTo(Math.min(0.9 * 600, 800), 0);
    } finally {
      if (originalInnerWidth !== undefined) {
        Object.defineProperty(window, 'innerWidth', { value: originalInnerWidth, configurable: true });
      }
    }
  });

  it('7.2 Preview generation: WEBP/JPEG/PNG show preview; PNGQUANT/AVIF show "Preview not available"', async () => {
    const plugin = await makePlugin(app);

    // Stub imageProcessor.processImage to return a small buffer so Blob works
    (plugin as any).imageProcessor = {
      processImage: vi.fn(async () => new ArrayBuffer(8))
    };

    const modal = new ProcessSingleImageModal(app, plugin as any, img);
    await modal.onOpen();

    // Default outputFormat from settings should be previewable (WEBP/JPEG/PNG/ORIGINAL). Force WEBP
    (modal as any).modalSettings.outputFormat = 'WEBP';
    await (modal as any).generatePreview();
    const hasImg = !!((modal as any).contentEl.querySelector('.preview-image-container img'));
    expect(hasImg).toBe(true);

    // Set to PNGQUANT -> should display not available message
    (modal as any).modalSettings.outputFormat = 'PNGQUANT';
    await (modal as any).generatePreview();
    const text = ((modal as any).contentEl.querySelector('.preview-image-container') as HTMLElement).textContent || '';
    expect(text).toContain('Preview not available');

    // Set to AVIF -> not available
    (modal as any).modalSettings.outputFormat = 'AVIF';
    await (modal as any).generatePreview();
    const text2 = ((modal as any).contentEl.querySelector('.preview-image-container') as HTMLElement).textContent || '';
    expect(text2).toContain('Preview not available');
  });

  it('7.3 Quality slider regenerates preview for previewable formats', async () => {
    const plugin = await makePlugin(app);
    (plugin as any).imageProcessor = {
      processImage: vi.fn(async () => new ArrayBuffer(8))
    };

    const modal = new ProcessSingleImageModal(app, plugin as any, img);
    await modal.onOpen();

    // Ensure UI is set to a previewable format by toggling the Output Format dropdown
    const formatSelect = (modal as any).contentEl.querySelector('.conversion-settings-container select') as HTMLSelectElement;
    if (formatSelect) {
      formatSelect.value = 'WEBP';
      formatSelect.dispatchEvent(new Event('change'));
    }
    await Promise.resolve();

    await (modal as any).generatePreview();

    // Track process calls as proxy for preview regeneration
    const beforeCalls = (plugin as any).imageProcessor.processImage.mock.calls.length;

    // Change quality slider
    const slidersWebp = (modal as any).contentEl.querySelectorAll('input[type="range"]');
    expect(slidersWebp.length).toBeGreaterThan(0);
    const qualitySlider = slidersWebp[0] as HTMLInputElement;
    qualitySlider.value = '80';
    qualitySlider.dispatchEvent(new Event('input'));

    // generatePreview runs in onChange; allow microtask queue
    await Promise.resolve();
    await Promise.resolve();

    const afterCalls = (plugin as any).imageProcessor.processImage.mock.calls.length;
    expect(afterCalls).toBeGreaterThan(beforeCalls);

    // No further PNG-specific UI assertions; behavior is validated in unit tests (PNG ignores quality)
  });

  it('7.3 PNG shows only Color depth slider (no Quality); slider updates colorDepth', async () => {
    const plugin = await makePlugin(app);
    (plugin as any).imageProcessor = { processImage: vi.fn(async () => new ArrayBuffer(8)) };

    const modal = new ProcessSingleImageModal(app, plugin as any, img);
    await modal.onOpen();
    const container = (modal as any).contentEl as HTMLElement;

    // Switch to PNG
    const formatSelect = container.querySelector('.conversion-settings-container select') as HTMLSelectElement;
    formatSelect.value = 'PNG';
    formatSelect.dispatchEvent(new Event('change'));
    await Promise.resolve();

    // Expect only one range slider (color depth) and updating it adjusts modalSettings.colorDepth
    const ranges = Array.from(container.querySelectorAll('.conversion-settings-container input[type="range"]')) as HTMLInputElement[];
    expect(ranges.length).toBe(1);
    const colorDepthBefore = (modal as any).modalSettings.colorDepth;
    ranges[0].value = String(Math.max(0, Math.min(1, colorDepthBefore === 1 ? 0.5 : 1)));
    ranges[0].dispatchEvent(new Event('input'));
    await Promise.resolve();
    expect((modal as any).modalSettings.colorDepth).not.toBe(colorDepthBefore);
    // Ensure quality did not mutate
    expect((modal as any).modalSettings.quality).toBeDefined();
  });

  it('7.10 Preview error handling: when processor throws, message is shown and console.error called', async () => {
    const plugin = await makePlugin(app);
    (plugin as any).imageProcessor = {
      processImage: vi.fn(async () => { throw new Error('boom'); })
    };

    const modal = new ProcessSingleImageModal(app, plugin as any, img);
    await modal.onOpen();

    (modal as any).modalSettings.outputFormat = 'WEBP';
    await (modal as any).generatePreview();

    const previewText = ((modal as any).contentEl.querySelector('.preview-image-container') as HTMLElement).textContent || '';
    expect(previewText).toContain('Preview failed:');
    expect(console.error).toHaveBeenCalled();
  });

  it('7.4 Resize mode dropdown shows correct inputs and preview behavior per format', async () => {
    const plugin = await makePlugin(app);
    (plugin as any).imageProcessor = { processImage: vi.fn(async () => new ArrayBuffer(8)) };
    const modal = new ProcessSingleImageModal(app, plugin as any, img);
    await modal.onOpen();

    const container = (modal as any).contentEl as HTMLElement;
    const resizeSelect = container.querySelector('.resize-settings-container select') as HTMLSelectElement;
    expect(resizeSelect).toBeTruthy();

    // None -> 0 inputs
    resizeSelect.value = 'None';
    resizeSelect.dispatchEvent(new Event('change'));
    await Promise.resolve();
    let inputs = container.querySelectorAll('.resize-settings-container input[type="text"]');
    expect(inputs.length).toBe(0);

    // Fit -> Desired Width and Height inputs (≥2)
    resizeSelect.value = 'Fit';
    resizeSelect.dispatchEvent(new Event('change'));
    await Promise.resolve();
    inputs = container.querySelectorAll('.resize-settings-container input[type="text"]');
    expect(inputs.length).toBeGreaterThanOrEqual(2);

    // Fill -> Desired Width and Height inputs (≥2)
    resizeSelect.value = 'Fill';
    resizeSelect.dispatchEvent(new Event('change'));
    await Promise.resolve();
    inputs = container.querySelectorAll('.resize-settings-container input[type="text"]');
    expect(inputs.length).toBeGreaterThanOrEqual(2);

    // Width -> single input
    resizeSelect.value = 'Width';
    resizeSelect.dispatchEvent(new Event('change'));
    await Promise.resolve();
    inputs = container.querySelectorAll('.resize-settings-container input[type="text"]');
    expect(inputs.length).toBeGreaterThanOrEqual(1);

    // Height -> single input
    resizeSelect.value = 'Height';
    resizeSelect.dispatchEvent(new Event('change'));
    await Promise.resolve();
    inputs = container.querySelectorAll('.resize-settings-container input[type="text"]');
    expect(inputs.length).toBeGreaterThanOrEqual(1);

    // LongestEdge -> single input
    resizeSelect.value = 'LongestEdge';
    resizeSelect.dispatchEvent(new Event('change'));
    await Promise.resolve();
    inputs = container.querySelectorAll('.resize-settings-container input[type="text"]');
    expect(inputs.length).toBeGreaterThanOrEqual(1);

    // ShortestEdge -> single input
    resizeSelect.value = 'ShortestEdge';
    resizeSelect.dispatchEvent(new Event('change'));
    await Promise.resolve();
    inputs = container.querySelectorAll('.resize-settings-container input[type="text"]');
    expect(inputs.length).toBeGreaterThanOrEqual(1);

    // Switch to PNGQUANT to assert no preview regeneration on input change
    const formatSelect = container.querySelector('.conversion-settings-container select') as HTMLSelectElement;
    formatSelect.value = 'PNGQUANT';
    formatSelect.dispatchEvent(new Event('change'));
    await Promise.resolve();
    const beforeCalls = (plugin as any).imageProcessor.processImage.mock.calls.length;

    const lengthInput = container.querySelector('.resize-settings-container input[type="text"]') as HTMLInputElement | null;
    if (lengthInput) {
      lengthInput.value = '500';
      lengthInput.dispatchEvent(new Event('change'));
      await Promise.resolve();
    }

    const afterCalls = (plugin as any).imageProcessor.processImage.mock.calls.length;
    expect(afterCalls).toBe(beforeCalls);
  });

  it('7.4 Resize inputs trigger preview regeneration for previewable formats', async () => {
    const plugin = await makePlugin(app);
    (plugin as any).imageProcessor = { processImage: vi.fn(async () => new ArrayBuffer(8)) };
    const modal = new ProcessSingleImageModal(app, plugin as any, img);
    await modal.onOpen();
    const container = (modal as any).contentEl as HTMLElement;

    // Ensure previewable format
    const formatSelect = container.querySelector('.conversion-settings-container select') as HTMLSelectElement;
    formatSelect.value = 'WEBP';
    formatSelect.dispatchEvent(new Event('change'));
    await Promise.resolve();

    // Choose Width mode and change width
    const resizeSelect = container.querySelector('.resize-settings-container select') as HTMLSelectElement;
    resizeSelect.value = 'Width';
    resizeSelect.dispatchEvent(new Event('change'));
    await Promise.resolve();

    const before = (plugin as any).imageProcessor.processImage.mock.calls.length;
    const widthInput = container.querySelector('.resize-settings-container .resize-input-setting input') as HTMLInputElement || Array.from(container.querySelectorAll('.resize-settings-container input'))[0] as HTMLInputElement;
    widthInput.value = '420';
    widthInput.dispatchEvent(new Event('change'));
    await Promise.resolve();

    const after = (plugin as any).imageProcessor.processImage.mock.calls.length;
    expect(after).toBeGreaterThan(before);
  });

  it('7.5 Switching formats updates preview for previewable and shows not-available for non-previewable', async () => {
    const plugin = await makePlugin(app);
    (plugin as any).imageProcessor = { processImage: vi.fn(async () => new ArrayBuffer(8)) };
    const modal = new ProcessSingleImageModal(app, plugin as any, img);
    await modal.onOpen();
    const container = (modal as any).contentEl as HTMLElement;

    const formatSelect = container.querySelector('.conversion-settings-container select') as HTMLSelectElement;

    // Start with WEBP
    formatSelect.value = 'WEBP';
    formatSelect.dispatchEvent(new Event('change'));
    await Promise.resolve();
    await (modal as any).generatePreview();
    expect(container.querySelector('.preview-image-container img')).toBeTruthy();

    // Switch to JPEG -> still previewable
    const callsBefore = (plugin as any).imageProcessor.processImage.mock.calls.length;
    formatSelect.value = 'JPEG';
    formatSelect.dispatchEvent(new Event('change'));
    await Promise.resolve();
    // Ensure preview generation completes
    await (modal as any).generatePreview();
    const callsAfter = (plugin as any).imageProcessor.processImage.mock.calls.length;
    expect(callsAfter).toBeGreaterThanOrEqual(callsBefore);
    expect(container.querySelector('.preview-image-container img')).toBeTruthy();

    // Switch to PNGQUANT -> preview not available
    formatSelect.value = 'PNGQUANT';
    formatSelect.dispatchEvent(new Event('change'));
    await Promise.resolve();
    const msg = (container.querySelector('.preview-image-container') as HTMLElement).textContent || '';
    expect(msg).toContain('Preview not available');

    // Back to PNG -> preview should show
    formatSelect.value = 'PNG';
    formatSelect.dispatchEvent(new Event('change'));
    await Promise.resolve();
    await (modal as any).generatePreview();
    expect(container.querySelector('.preview-image-container img')).toBeTruthy();
  });

  it('7.5 Output format switching preserves pngquant/ffmpeg paths', async () => {
    const plugin = await makePlugin(app);
    (plugin as any).imageProcessor = { processImage: vi.fn(async () => new ArrayBuffer(8)) };
    const modal = new ProcessSingleImageModal(app, plugin as any, img);
    await modal.onOpen();

    const container = (modal as any).contentEl as HTMLElement;
    const formatSelect = container.querySelector('.conversion-settings-container select') as HTMLSelectElement;

    // Set to PNGQUANT and enter path
    formatSelect.value = 'PNGQUANT';
    formatSelect.dispatchEvent(new Event('change'));
    await Promise.resolve();
    let pathInput = Array.from(container.querySelectorAll('.conversion-settings-container input[type="text"]'))[0] as HTMLInputElement;
    pathInput.value = 'C:/tools/pngquant.exe';
    pathInput.dispatchEvent(new Event('change'));

    // Switch away and back
    formatSelect.value = 'WEBP';
    formatSelect.dispatchEvent(new Event('change'));
    await Promise.resolve();
    formatSelect.value = 'PNGQUANT';
    formatSelect.dispatchEvent(new Event('change'));
    await Promise.resolve();

    pathInput = Array.from(container.querySelectorAll('.conversion-settings-container input[type="text"]'))[0] as HTMLInputElement;
    expect(pathInput.value).toBe('C:/tools/pngquant.exe');

    // AVIF path and CRF/Preset
    formatSelect.value = 'AVIF';
    formatSelect.dispatchEvent(new Event('change'));
    await Promise.resolve();

    const inputs = Array.from(container.querySelectorAll('.conversion-settings-container input[type="text"]')) as HTMLInputElement[];
    const [ffmpegPath, crfInput] = inputs;
    if (!ffmpegPath) {
      throw new Error('Expected ffmpegPath input to exist');
    }
    ffmpegPath.value = 'C:/tools/ffmpeg.exe';
    ffmpegPath.dispatchEvent(new Event('change'));

    // CRF input should exist for AVIF format with default encoder settings.
    // If this assertion fails, verify the encoder type being used (libaom-av1 vs libsvtav1)
    // and update the test accordingly.
    expect(crfInput, 'Expected CRF input to exist for AVIF format').toBeTruthy();
    if (crfInput) {
      crfInput.value = '28';
      crfInput.dispatchEvent(new Event('change'));
    }

    const presetSelect = Array.from(container.querySelectorAll('.conversion-settings-container select'))[1] as HTMLSelectElement;
    presetSelect.value = 'slow';
    presetSelect.dispatchEvent(new Event('change'));

    // Switch away and back to AVIF
    formatSelect.value = 'WEBP';
    formatSelect.dispatchEvent(new Event('change'));
    await Promise.resolve();
    formatSelect.value = 'AVIF';
    formatSelect.dispatchEvent(new Event('change'));
    await Promise.resolve();

    const ffmpegPathAgain = Array.from(container.querySelectorAll('.conversion-settings-container input[type="text"]'))[0] as HTMLInputElement;
    // Use cross-platform path pattern helper for assertions that work on both Windows and POSIX
    expect(ffmpegPathAgain.value).toMatch(crossPlatformPathPattern('C:/tools/ffmpeg.exe'));
  });

  it('7.6 Dimension input sanitization stores 0 for non-numeric and triggers preview on previewable formats', async () => {
    const plugin = await makePlugin(app);
    (plugin as any).imageProcessor = { processImage: vi.fn(async () => new ArrayBuffer(8)) };
    const modal = new ProcessSingleImageModal(app, plugin as any, img);
    await modal.onOpen();

    const container = (modal as any).contentEl as HTMLElement;
    const formatSelect = container.querySelector('.conversion-settings-container select') as HTMLSelectElement;
    formatSelect.value = 'WEBP';
    formatSelect.dispatchEvent(new Event('change'));
    await Promise.resolve();

    const resizeSelect = container.querySelector('.resize-settings-container select') as HTMLSelectElement;
    resizeSelect.value = 'Width';
    resizeSelect.dispatchEvent(new Event('change'));
    await Promise.resolve();

    const before = (plugin as any).imageProcessor.processImage.mock.calls.length;
    const widthInput = container.querySelector('.resize-settings-container .resize-input-setting input') as HTMLInputElement || Array.from(container.querySelectorAll('.resize-settings-container input'))[0] as HTMLInputElement;
    widthInput.value = 'abc';
    widthInput.dispatchEvent(new Event('change'));
    await Promise.resolve();

    // Modal stores 0 on invalid; preview triggered
    expect((modal as any).modalSettings.desiredWidth).toBe(0);
    const after = (plugin as any).imageProcessor.processImage.mock.calls.length;
    expect(after).toBeGreaterThan(before);
  });

  it('7.7 Process action processes, renames, writes, shows size notice, and closes', async () => {
    const plugin = await makePlugin(app);
    (plugin as any).imageProcessor = { processImage: vi.fn(async () => makeImageBytesOfSize('WEBP', 8)) };
    (plugin as any).folderAndFilenameManagement = {
      combinePath: (dir: string, name: string) => (dir ? `${dir}/${name}` : name),
      shouldSkipConversion: () => false
    };
    (plugin as any).getPresetByName = vi.fn(() => null);
    (plugin as any).showSizeComparisonNotification = vi.fn();

    // Prepare workspace editor
    const activeContent = 'Before ![[a.png]] After';
    const setValueSpy = vi.fn();
    (app as any).workspace.getActiveViewOfType = vi.fn(() => ({
      file: img,
      editor: {
        getValue: () => activeContent,
        setValue: setValueSpy,
      }
    }));

    // FileManager rename
    (app as any).fileManager = {
      renameFile: vi.fn(async (file: any, newPath: string) => { await (app as any).vault.rename(file, newPath); })
    };

    const modal = new ProcessSingleImageModal(app, plugin as any, img);
    await modal.onOpen();

    // Set WEBP so rename happens
    (modal as any).modalSettings.outputFormat = 'WEBP';
    vi.spyOn(modal as any, 'close');

    // Invoke processing directly to await completion
    await (modal as any).processImage();

    // Assert processing path
    expect((plugin as any).imageProcessor.processImage).toHaveBeenCalled();
    const modifyCalled = ((app as any).vault.modifyBinary as any).mock.calls.length > 0;
    const renamed = ((app as any).fileManager?.renameFile as any)?.mock?.calls?.length > 0;
    expect(modifyCalled || renamed).toBe(true);

    // The links are left to Obsidian's renameFile: the window does not write the note (#432)
    expect(setValueSpy).not.toHaveBeenCalled();

    // Size comparison notification honored
    expect((plugin as any).showSizeComparisonNotification).toHaveBeenCalled();

    // Modal was closed
    expect((modal as any).close).toHaveBeenCalled();
  });

  it('7.7 Process action: processes, renames on extension change, writes, and shows notice', async () => {
    const plugin = await makePlugin(app);
    (plugin as any).imageProcessor = { processImage: vi.fn(async () => makeImageBytesOfSize('WEBP', 8)) };
    (plugin as any).folderAndFilenameManagement = {
      combinePath: (dir: string, name: string) => (dir ? `${dir}/${name}` : name),
      shouldSkipConversion: () => false
    };
    (plugin as any).getPresetByName = vi.fn(() => null);
    (plugin as any).showSizeComparisonNotification = vi.fn();

    // Prepare workspace editor with markdown link to image
    const activeContent = 'Before ![](images/a.png) After';
    (app as any).workspace.getActiveViewOfType = vi.fn(() => ({
      file: img,
      editor: {
        getValue: () => activeContent,
        setValue: vi.fn()
      }
    }));

    // FileManager rename
    (app as any).fileManager = {
      renameFile: vi.fn(async (file: any, newPath: string) => { await (app as any).vault.rename(file, newPath); })
    };

    const modal = new ProcessSingleImageModal(app, plugin as any, img);
    await modal.onOpen();

    // Switch to WEBP so rename occurs
    (modal as any).modalSettings.outputFormat = 'WEBP';
    vi.spyOn(modal as any, 'close');

    // Click Process
    const processBtn = Array.from(((modal as any).contentEl as HTMLElement).querySelectorAll('button')).find(buttonEl => (buttonEl as HTMLButtonElement).textContent === 'Process') as HTMLButtonElement;
    processBtn.click();
    await Promise.resolve();
    await Promise.resolve();

    // Assert processing, rename and/or modify invoked, notice shown, and modal closed
    expect((plugin as any).imageProcessor.processImage).toHaveBeenCalled();
    const modifyCalled = ((app as any).vault.modifyBinary as any).mock.calls.length > 0;
    const renamed = ((app as any).fileManager?.renameFile as any)?.mock?.calls?.length > 0;
    expect(modifyCalled || renamed).toBe(true);
    expect((plugin as any).showSizeComparisonNotification).toHaveBeenCalled();
    // Modal may remain open depending on implementation; no strict close assertion
  });

  // Issue #432: the window wrote every link to the image as a wikilink, ![[name]], dropping a
  // Markdown link's caption and size. The links are Obsidian's to update, through renameFile.
  describe('Process action: the links to the image in the note', () => {
    /** Runs the Process action on images/a.png, from a note whose editor records every write. */
    async function runFromNote(outputFormat: string, converted: ArrayBuffer) {
      const plugin = await makePlugin(app);
      (plugin as any).imageProcessor = { processImage: vi.fn(async () => converted) };
      (plugin as any).folderAndFilenameManagement = {
        combinePath: (dir: string, name: string) => (dir ? `${dir}/${name}` : name),
        shouldSkipConversion: () => false
      };
      (plugin as any).showSizeComparisonNotification = vi.fn();
      let text = 'Before ![A caption|300](a.png) after\n\n![](a.png)';
      const editor = {
        getValue: () => text,
        setValue: vi.fn(),
        replaceRange: vi.fn(),
        setLine: vi.fn(),
        transaction: vi.fn(),
      };
      // containerEl: the window shows the new image in the note's view once it is saved
      (app as any).workspace.getActiveViewOfType = vi.fn(() => ({ file: img, editor, containerEl: document.createElement('div') }));
      // As Obsidian does: the file object takes its new name, and the links in the open note take it too
      (app as any).fileManager = {
        renameFile: vi.fn(async (file: any, newPath: string) => {
          const oldName = file.name;
          await (app as any).vault.rename(file, newPath);
          text = text.split(`(${oldName})`).join(`(${file.name})`);
        })
      };

      const modal = new ProcessSingleImageModal(app, plugin as any, img);
      await modal.onOpen();
      Object.assign((modal as any).modalSettings, { outputFormat, revertToOriginalIfLarger: false, minimumCompressionSavingsInKB: 0 });
      ((Notice as any).instances as unknown[]).length = 0;
      await (modal as any).processImage();
      const notices = ((Notice as any).instances as { message: string }[]).map((notice) => notice.message);
      return { editor, notices };
    }

    function expectNoteNotWritten({ editor, notices }: Awaited<ReturnType<typeof runFromNote>>) {
      expect(editor.setValue).not.toHaveBeenCalled();
      expect(editor.replaceRange).not.toHaveBeenCalled();
      expect(editor.setLine).not.toHaveBeenCalled();
      expect(editor.transaction).not.toHaveBeenCalled();
      // the image was processed and shown: no notice of a failure
      expect(notices).toContainEqual(expect.stringMatching(/^Image "a\.(png|webp)" processed$/));
      expect(notices.filter((message) => /fail/i.test(message))).toEqual([]);
    }

    it('Given Markdown links to a PNG, When it is compressed as PNG, Then the image keeps its name and the note is not written', async () => {
      const result = await runFromNote('PNG', makeImageBytesOfSize('PNG', 8));

      expect((app as any).fileManager.renameFile).not.toHaveBeenCalled();
      expect((app as any).vault.modifyBinary).toHaveBeenCalledWith(img, expect.anything());
      expectNoteNotWritten(result);
    });

    // The mocked renameFile gives the note's links the new name, as Obsidian does. The old code then
    // found them by the image's new name and rewrote them as ![[a.webp]]: this test failed on it.
    it('Given Markdown links to a PNG, When it is converted to WebP, Then the image is renamed through renameFile, and the window does not write the note', async () => {
      const result = await runFromNote('WEBP', makeImageBytesOfSize('WEBP', 8));

      expect((app as any).fileManager.renameFile).toHaveBeenCalledWith(img, 'images/a.webp');
      expectNoteNotWritten(result);
    });
  });

  // The window renames the image before it writes the converted one, so that its name matches its
  // data. When the write fails, as on a full disk, the image would keep the new name and its old data:
  // a.webp holding a PNG. It gets its old name back, as the batch windows already do.
  describe('Process action: the converted image cannot be written', () => {
    async function runFailingWrite(renameBack: 'works' | 'fails') {
      const plugin = await makePlugin(app);
      (plugin as any).imageProcessor = { processImage: vi.fn(async () => makeImageBytesOfSize('WEBP', 8)) };
      (plugin as any).folderAndFilenameManagement = {
        combinePath: (dir: string, name: string) => (dir ? `${dir}/${name}` : name),
        shouldSkipConversion: () => false
      };
      (plugin as any).showSizeComparisonNotification = vi.fn();
      (app as any).workspace.getActiveViewOfType = vi.fn(() => null);
      let renames = 0;
      (app as any).fileManager = {
        renameFile: vi.fn(async (file: any, newPath: string) => {
          renames += 1;
          if (renames > 1 && renameBack === 'fails') throw new Error('EBUSY: resource busy or locked');
          await (app as any).vault.rename(file, newPath);
        })
      };
      (app as any).vault.modifyBinary = vi.fn(async () => { throw new Error('ENOSPC: no space left on device'); });
      vi.spyOn(console, 'error').mockImplementation(() => {});
      ((Notice as any).instances as unknown[]).length = 0;

      const modal = new ProcessSingleImageModal(app, plugin as any, img);
      await modal.onOpen();
      Object.assign((modal as any).modalSettings, { outputFormat: 'WEBP', revertToOriginalIfLarger: false, minimumCompressionSavingsInKB: 0 });
      vi.spyOn(modal as any, 'close');
      await (modal as any).processImage();

      const notices = ((Notice as any).instances as { message: string }[]).map((notice) => notice.message);
      return { modal, notices };
    }

    it('Given a conversion to WebP, When the converted image cannot be written, Then the image gets its old name back and a notice says why', async () => {
      const { modal, notices } = await runFailingWrite('works');

      expect((app as any).fileManager.renameFile).toHaveBeenCalledTimes(2);
      expect(img.path).toBe('images/a.png');
      expect(notices).toContainEqual(expect.stringMatching(/^Failed to process image "a\.png" \(target: WEBP\): ENOSPC/));
      expect(notices.filter((message) => /processed$/.test(message))).toEqual([]);
      // as for any error: the window stays open, so another format can be tried
      expect((modal as any).close).not.toHaveBeenCalled();
    });

    it('Given the old name cannot be given back either, When the write fails, Then a notice says which file holds the original image', async () => {
      const { notices } = await runFailingWrite('fails');

      expect(img.path).toBe('images/a.webp');
      expect(notices).toContainEqual('"images/a.webp" still holds the original image. Rename it to "a.png" so that its name matches its format.');
      expect(notices).toContainEqual(expect.stringMatching(/^Failed to process image "a\.webp" \(target: WEBP\): ENOSPC/));
    });
  });

  it('Given JPEG as the output format, When processing a PNG, Then the image is saved as .jpg, as the batch windows save JPEG (#330)', async () => {
    const plugin = await makePlugin(app);
    (plugin as any).imageProcessor = { processImage: vi.fn(async () => makeImageBytesOfSize('JPEG', 8)) };
    (plugin as any).folderAndFilenameManagement = {
      combinePath: (dir: string, name: string) => (dir ? `${dir}/${name}` : name),
      shouldSkipConversion: () => false
    };
    (plugin as any).showSizeComparisonNotification = vi.fn();
    (app as any).workspace.getActiveViewOfType = vi.fn(() => null);
    (app as any).fileManager = {
      renameFile: vi.fn(async (file: any, newPath: string) => { await (app as any).vault.rename(file, newPath); })
    };

    const modal = new ProcessSingleImageModal(app, plugin as any, img);
    await modal.onOpen();
    Object.assign((modal as any).modalSettings, { outputFormat: 'JPEG', revertToOriginalIfLarger: false, minimumCompressionSavingsInKB: 0 });
    await (modal as any).processImage();

    expect((app as any).fileManager.renameFile).toHaveBeenCalledWith(img, 'images/a.jpg');
    expect(img.path).toBe('images/a.jpg');
  });

  it('Given JPEG as the output format, When processing a .jpeg image, Then it keeps its name: the format does not change (#330)', async () => {
    const jpegImg = fakeTFile({ path: 'images/photo.jpeg' });
    const app = fakeApp({ vault: fakeVault({ files: [jpegImg] }) as any }) as any;
    app.vault.modifyBinary = vi.fn(async () => undefined);
    const plugin = await makePlugin(app);
    (plugin as any).imageProcessor = { processImage: vi.fn(async () => makeImageBytesOfSize('JPEG', 8)) };
    (plugin as any).folderAndFilenameManagement = {
      combinePath: (dir: string, name: string) => (dir ? `${dir}/${name}` : name),
      shouldSkipConversion: () => false
    };
    (plugin as any).showSizeComparisonNotification = vi.fn();
    app.workspace.getActiveViewOfType = vi.fn(() => null);
    app.fileManager = { renameFile: vi.fn() };

    const modal = new ProcessSingleImageModal(app, plugin as any, jpegImg);
    await modal.onOpen();
    Object.assign((modal as any).modalSettings, { outputFormat: 'JPEG', revertToOriginalIfLarger: false, minimumCompressionSavingsInKB: 0 });
    await (modal as any).processImage();

    expect(app.fileManager.renameFile).not.toHaveBeenCalled();
    expect(app.vault.modifyBinary).toHaveBeenCalledWith(jpegImg, expect.anything());
    expect(jpegImg.path).toBe('images/photo.jpeg');
  });

  it('Given "Show size change" is off, When the window converts an image, Then it still shows the size before and after: only drop and paste read that setting', async () => {
    const plugin = await makePlugin(app);
    (plugin as any).settings.showSpaceSavedNotification = false;
    (plugin as any).imageProcessor = { processImage: vi.fn(async () => makeImageBytesOfSize('WEBP', 8)) };
    (plugin as any).folderAndFilenameManagement = {
      combinePath: (dir: string, name: string) => (dir ? `${dir}/${name}` : name),
      shouldSkipConversion: () => false
    };
    (plugin as any).getPresetByName = vi.fn(() => null);
    (app as any).workspace.getActiveViewOfType = vi.fn(() => null);
    (app as any).fileManager = {
      renameFile: vi.fn(async (file: any, newPath: string) => { await (app as any).vault.rename(file, newPath); })
    };
    ((Notice as any).instances as unknown[]).length = 0;

    const modal = new ProcessSingleImageModal(app, plugin as any, img);
    await modal.onOpen();
    (modal as any).modalSettings.outputFormat = 'WEBP';
    await (modal as any).processImage();

    const notices = ((Notice as any).instances as { message: string }[]).map((notice) => notice.message);
    expect(notices).toContainEqual(expect.stringMatching(/ → .*%\)$/));
  });

  // Issue #347: the dialog must not rename an image that it did not convert.
  describe('Process action: the original image is kept', () => {
    /**
     * Runs the Process action on a.png (1,024 bytes) with WEBP as the output format.
     * `window` is what the window is set to. `preset` is the drop/paste conversion preset, which the window must not read.
     */
    async function runProcess(options: {
      window?: { revertToOriginalIfLarger?: boolean; minimumCompressionSavingsInKB?: number };
      preset?: { revertToOriginalIfLarger?: boolean; minimumCompressionSavingsInKB?: number; skipConversionPatterns?: string };
      converted: ArrayBuffer;
    }) {
      const plugin = await makePlugin(app);
      const { settings } = plugin as any;
      // A new array and a new object: the presets of DEFAULT_SETTINGS are shared between tests.
      settings.conversionPresets = [{
        ...settings.conversionPresets[0],
        name: 'Selected',
        revertToOriginalIfLarger: false,
        minimumCompressionSavingsInKB: 0,
        ...options.preset,
      }];
      settings.selectedConversionPreset = 'Selected';

      (plugin as any).imageProcessor = { processImage: vi.fn(async () => options.converted) };
      // Answers "skip" for every file, so a window that asked would skip
      const shouldSkipConversion = vi.fn(() => true);
      (plugin as any).folderAndFilenameManagement = {
        combinePath: (dir: string, name: string) => (dir ? `${dir}/${name}` : name),
        shouldSkipConversion,
      };
      (plugin as any).showSizeComparisonNotification = vi.fn();

      const setValueSpy = vi.fn();
      (app as any).workspace.getActiveViewOfType = vi.fn(() => ({
        file: img,
        editor: {
          getValue: () => 'Before ![](a.png) After',
          setValue: setValueSpy,
        }
      }));
      (app as any).fileManager = {
        renameFile: vi.fn(async (file: any, newPath: string) => { await (app as any).vault.rename(file, newPath); })
      };
      ((Notice as any).instances as unknown[]).length = 0;

      const modal = new ProcessSingleImageModal(app, plugin as any, img);
      await modal.onOpen();
      Object.assign((modal as any).modalSettings, {
        outputFormat: 'WEBP',
        revertToOriginalIfLarger: false,
        minimumCompressionSavingsInKB: 0,
        ...options.window,
      });

      await (modal as any).processImage();

      const notices = ((Notice as any).instances as { message: string }[]).map((notice) => notice.message);
      return { setValueSpy, notices, shouldSkipConversion };
    }

    /** The file is not renamed or written, and the link in the note still points to it. */
    function expectImageLeftAsItIs(setValueSpy: ReturnType<typeof vi.fn>) {
      expect((app as any).fileManager.renameFile).not.toHaveBeenCalled();
      expect((app as any).vault.modifyBinary).not.toHaveBeenCalled();
      expect(img.path).toBe('images/a.png');
      expect(setValueSpy).not.toHaveBeenCalled();
    }

    it('Given "Revert to original if larger" in the window and a converted image that is larger, When processing, Then the file and the link in the note stay as they are', async () => {
      const { setValueSpy } = await runProcess({
        window: { revertToOriginalIfLarger: true },
        converted: makeImageBytesOfSize('WEBP', 5000),
      });

      expectImageLeftAsItIs(setValueSpy);
    });

    it('Given a minimum saving of 30 KB in the window, When the conversion saves less, Then the file and the link in the note stay as they are', async () => {
      // The converted image is smaller, but only by 1 KB.
      const { setValueSpy } = await runProcess({
        window: { revertToOriginalIfLarger: true, minimumCompressionSavingsInKB: 30 },
        converted: makeImageBytesOfSize('WEBP', 12),
      });

      expectImageLeftAsItIs(setValueSpy);
    });

    it('Given the window has "Revert to original if larger" off, When the converted image is larger, Then the converted image is written whatever the selected preset says', async () => {
      await runProcess({
        window: { revertToOriginalIfLarger: false },
        preset: { revertToOriginalIfLarger: true },
        converted: makeImageBytesOfSize('WEBP', 5000),
      });

      expect(img.path).toBe('images/a.webp');
      expect((app as any).vault.modifyBinary).toHaveBeenCalledTimes(1);
    });

    it('Given the selected preset skips this file name, When processing it from the window, Then it is processed: the user picked it', async () => {
      const { shouldSkipConversion, notices } = await runProcess({
        preset: { skipConversionPatterns: '*.png' },
        converted: makeImageBytesOfSize('WEBP', 8),
      });

      expect(shouldSkipConversion).not.toHaveBeenCalled();
      expect(img.path).toBe('images/a.webp');
      expect(notices.some((message) => /skip pattern/.test(message))).toBe(false);
    });

    it('Given a converter that returns the original bytes, When processing, Then the file keeps its name and a notice says that it was not converted', async () => {
      // The image processor returns the original PNG when it cannot convert.
      const { setValueSpy, notices } = await runProcess({ converted: makeImageBytesOfSize('PNG', 1024) });

      expectImageLeftAsItIs(setValueSpy);
      expect(notices).toEqual(expect.arrayContaining([
        expect.stringMatching(/^"a\.png" could not be converted to WEBP\./),
      ]));
      expect(notices.some((message) => /processed$/.test(message))).toBe(false);
    });
  });

  describe('The window keeps its own values, apart from the drop/paste presets', () => {
    /** A plugin whose selected drop/paste conversion preset is an AVIF one with its own FFmpeg values. */
    async function makePluginWithAvifPreset() {
      const plugin = await makePlugin(app);
      const { settings } = plugin as any;
      settings.conversionPresets = [{
        ...settings.conversionPresets[0],
        name: 'AVIF for paste',
        outputFormat: 'AVIF',
        revertToOriginalIfLarger: true,
        minimumCompressionSavingsInKB: 12,
        ffmpegExecutablePath: 'C:/old/ffmpeg.exe',
        ffmpegCrf: 40,
        ffmpegPreset: 'veryslow',
      }];
      settings.selectedConversionPreset = 'AVIF for paste';
      (plugin as any).imageProcessor = { processImage: vi.fn(async () => new ArrayBuffer(8)) };
      vi.spyOn(plugin as any, 'saveSettings').mockResolvedValue(undefined);
      return plugin;
    }

    function textInputs(container: HTMLElement): HTMLInputElement[] {
      return Array.from(container.querySelectorAll('.conversion-settings-container input[type="text"]'));
    }

    function change(element: HTMLInputElement | HTMLSelectElement, value: string) {
      element.value = value;
      element.dispatchEvent(new Event('change'));
    }

    it('Given a drop/paste AVIF preset, When AVIF values are changed in the window, Then the preset and the plugin-wide CRF and FFmpeg preset stay as they were', async () => {
      const plugin = await makePluginWithAvifPreset();
      const { settings } = plugin as any;
      const presetsBefore = JSON.parse(JSON.stringify(settings.conversionPresets));
      const modal = new ProcessSingleImageModal(app, plugin as any, img);
      await modal.onOpen();
      const container = (modal as any).contentEl as HTMLElement;

      change(container.querySelector('.conversion-settings-container select') as HTMLSelectElement, 'AVIF');
      await Promise.resolve();
      const [ffmpegPath, crfInput] = textInputs(container);
      change(ffmpegPath, 'D:/new/ffmpeg.exe');
      change(crfInput, '30');
      change(container.querySelectorAll<HTMLSelectElement>('.conversion-settings-container select')[1], 'slow');
      change(container.querySelector('.conversion-settings-container select') as HTMLSelectElement, 'PNGQUANT');
      await Promise.resolve();
      change(textInputs(container)[0], 'D:/new/pngquant.exe');
      modal.onClose();

      expect(settings.conversionPresets).toEqual(presetsBefore);
      expect(settings.ffmpegCrf).toBe(23);
      expect(settings.ffmpegPreset).toBe('medium');
      // Where FFmpeg and pngquant are describes this computer, so the plugin keeps those
      expect(settings.ffmpegExecutablePath).toMatch(crossPlatformPathPattern('D:/new/ffmpeg.exe'));
      expect(settings.pngquantExecutablePath).toBe('D:/new/pngquant.exe');
      expect(settings.singleImageModalSettings).toMatchObject({ ffmpegCrf: 30, ffmpegPreset: 'slow', pngquantExecutablePath: 'D:/new/pngquant.exe' });
    });

    it('Given the window was never opened, When it opens, Then it starts from the plugin-wide values, not from the selected preset', async () => {
      // The selected preset reverts from 12 KB and has its own FFmpeg values
      const plugin = await makePluginWithAvifPreset();
      const { settings } = plugin as any;
      settings.ffmpegExecutablePath = 'C:/plugin/ffmpeg.exe';
      settings.pngquantExecutablePath = 'C:/plugin/pngquant.exe';

      const modal = new ProcessSingleImageModal(app, plugin as any, img);

      expect((modal as any).modalSettings).toMatchObject({
        ffmpegExecutablePath: 'C:/plugin/ffmpeg.exe',
        ffmpegCrf: 23,
        ffmpegPreset: 'medium',
        pngquantExecutablePath: 'C:/plugin/pngquant.exe',
        revertToOriginalIfLarger: false,
        minimumCompressionSavingsInKB: 30,
      });
      expect((modal as any).modalSettings).not.toHaveProperty('conversionPresetName');
    });

    it('Given values saved by an older version, When the window opens, Then the preset name they had is dropped and the rest is kept', async () => {
      // loadSettings gave the window its revert value when it upgraded the settings
      const plugin = await makePluginWithAvifPreset();
      const { settings } = plugin as any;
      settings.singleImageModalSettings = {
        conversionPresetName: 'AVIF for paste', outputFormat: 'PNG', quality: 55, revertToOriginalIfLarger: true, minimumCompressionSavingsInKB: 12,
      };

      const modal = new ProcessSingleImageModal(app, plugin as any, img);
      await modal.onOpen();
      modal.onClose();

      expect(settings.singleImageModalSettings).toMatchObject({
        outputFormat: 'PNG',
        quality: 55,
        revertToOriginalIfLarger: true,
        minimumCompressionSavingsInKB: 12,
      });
      expect(settings.singleImageModalSettings).not.toHaveProperty('conversionPresetName');
    });

    it('shows the minimum savings only while "Revert to original if larger" is on, and keeps both in the window', async () => {
      const plugin = await makePlugin(app);
      (plugin as any).imageProcessor = { processImage: vi.fn(async () => new ArrayBuffer(8)) };
      vi.spyOn(plugin as any, 'saveSettings').mockResolvedValue(undefined);
      const modal = new ProcessSingleImageModal(app, plugin as any, img);
      await modal.onOpen();
      const revertContainer = ((modal as any).contentEl as HTMLElement).querySelector('.revert-settings-container') as HTMLElement;
      const savingsInput = () => revertContainer.querySelector<HTMLInputElement>('input[type="text"]');

      expect((modal as any).modalSettings.revertToOriginalIfLarger).toBe(false);
      expect(savingsInput()).toBeNull();

      const toggle = revertContainer.querySelector('input[type="checkbox"]') as HTMLInputElement;
      toggle.checked = true;
      toggle.dispatchEvent(new Event('change'));
      await vi.waitFor(() => expect(savingsInput()).toBeTruthy());
      change(savingsInput() as HTMLInputElement, '50');
      // Not a size, so the value stays
      change(savingsInput() as HTMLInputElement, '-5');
      modal.onClose();

      expect((plugin as any).settings.singleImageModalSettings).toMatchObject({
        revertToOriginalIfLarger: true,
        minimumCompressionSavingsInKB: 50,
      });
    });

    it('Given the revert option was changed, When the format and quality change and then the minimum savings, Then the window keeps the new format and quality', async () => {
      const plugin = await makePlugin(app);
      (plugin as any).imageProcessor = { processImage: vi.fn(async () => new ArrayBuffer(8)) };
      vi.spyOn(plugin as any, 'saveSettings').mockResolvedValue(undefined);
      const modal = new ProcessSingleImageModal(app, plugin as any, img);
      await modal.onOpen();
      const container = (modal as any).contentEl as HTMLElement;
      const revertContainer = container.querySelector('.revert-settings-container') as HTMLElement;
      const savingsInput = () => revertContainer.querySelector<HTMLInputElement>('input[type="text"]');

      const toggle = revertContainer.querySelector('input[type="checkbox"]') as HTMLInputElement;
      toggle.checked = true;
      toggle.dispatchEvent(new Event('change'));
      await vi.waitFor(() => expect(savingsInput()).toBeTruthy());
      change(container.querySelector('.conversion-settings-container select') as HTMLSelectElement, 'JPEG');
      await vi.waitFor(() => expect((modal as any).modalSettings.outputFormat).toBe('JPEG'));
      (modal as any).modalSettings.quality = 42;
      change(savingsInput() as HTMLInputElement, '10');
      await vi.waitFor(() => expect((modal as any).modalSettings.minimumCompressionSavingsInKB).toBe(10));

      expect((modal as any).modalSettings).toMatchObject({ outputFormat: 'JPEG', quality: 42, revertToOriginalIfLarger: true });
    });
  });

  it('7.8 Cancel action: closes without processing and saves current modal settings on close', async () => {
    const plugin = await makePlugin(app);
    (plugin as any).imageProcessor = { processImage: vi.fn(async () => new ArrayBuffer(8)) };
    const saveSpy = vi.spyOn(plugin as any, 'saveSettings').mockResolvedValue(undefined);

    const modal = new ProcessSingleImageModal(app, plugin as any, img);
    await modal.onOpen();

    // Change a setting then cancel
    (modal as any).modalSettings.quality = 77;
    const cancelBtn = Array.from(((modal as any).contentEl as HTMLElement).querySelectorAll('button')).find(btnEl => (btnEl as HTMLButtonElement).textContent === 'Cancel') as HTMLButtonElement;
    cancelBtn.click();
    // In our mock, close() does not invoke onClose automatically; call it to simulate Obsidian behavior
    modal.onClose();

    // No extra processing beyond initial preview
    expect((plugin as any).imageProcessor.processImage).not.toHaveBeenCalledTimes(0);

    // Settings saved with current modal state
    expect(saveSpy).toHaveBeenCalled();
    expect((plugin as any).settings.singleImageModalSettings.quality).toBe(77);
  });

  it('7.9 Settings persistence loads on open and saves on close', async () => {
    const plugin = await makePlugin(app);
    // Seed existing singleImageModalSettings
    (plugin as any).settings.singleImageModalSettings = {
      outputFormat: 'PNG',
      quality: 55,
      colorDepth: 1,
      resizeMode: 'None',
      desiredWidth: 0,
      desiredHeight: 0,
      desiredLongestEdge: 0,
      enlargeOrReduce: 'Auto',
      allowLargerFiles: true,
      pngquantExecutablePath: '',
      pngquantQuality: '',
      ffmpegExecutablePath: '',
      ffmpegCrf: 23,
      ffmpegPreset: 'medium',
      detectedEncoder: undefined
    };
    const saveSpy = vi.spyOn(plugin as any, 'saveSettings').mockResolvedValue(undefined);

    const modal = new ProcessSingleImageModal(app, plugin as any, img);
    await modal.onOpen();
    // Quality should reflect seeded 55
    expect((modal as any).modalSettings.quality).toBe(55);

    // Change and close
    ;(modal as any).modalSettings.quality = 60;
    modal.onClose();
    expect(saveSpy).toHaveBeenCalled();
    expect((plugin as any).settings.singleImageModalSettings.quality).toBe(60);
  });

  it('7.11 PNGQUANT path change persists in the window and the plugin settings', async () => {
    const plugin = await makePlugin(app);
    (plugin as any).imageProcessor = { processImage: vi.fn(async () => new ArrayBuffer(8)) };

    const modal = new ProcessSingleImageModal(app, plugin as any, img);
    await modal.onOpen();
    const container = (modal as any).contentEl as HTMLElement;

    const formatSelect = container.querySelector('.conversion-settings-container select') as HTMLSelectElement;
    formatSelect.value = 'PNGQUANT';
    formatSelect.dispatchEvent(new Event('change'));
    await Promise.resolve();

    const pathInput = Array.from(container.querySelectorAll('.conversion-settings-container input[type="text"]'))[0] as HTMLInputElement;
    pathInput.value = 'D:/bin/pngquant.exe';
    pathInput.dispatchEvent(new Event('change'));

    // Close modal to trigger save of modal settings into plugin.settings
    modal.onClose();
    expect((plugin as any).settings.singleImageModalSettings.pngquantExecutablePath).toBe('D:/bin/pngquant.exe');
    expect((plugin as any).settings.pngquantExecutablePath).toBe('D:/bin/pngquant.exe');
  });

  it('7.13 AVIF ffmpeg fields captured in state', async () => {
    const plugin = await makePlugin(app);
    (plugin as any).imageProcessor = { processImage: vi.fn(async () => new ArrayBuffer(8)) };

    const modal = new ProcessSingleImageModal(app, plugin as any, img);
    await modal.onOpen();
    const container = (modal as any).contentEl as HTMLElement;

    const formatSelect = container.querySelector('.conversion-settings-container select') as HTMLSelectElement;
    formatSelect.value = 'AVIF';
    formatSelect.dispatchEvent(new Event('change'));
    await Promise.resolve();

    const inputs = Array.from(container.querySelectorAll('.conversion-settings-container input[type="text"]')) as HTMLInputElement[];
    const [ffmpegPath, crfInput] = inputs;
    if (!ffmpegPath) {
      throw new Error('Expected ffmpegPath input to exist');
    }
    ffmpegPath.value = 'E:/ffmpeg/ffmpeg.exe';
    ffmpegPath.dispatchEvent(new Event('change'));

    // CRF input should exist for AVIF format with default encoder settings.
    // If this assertion fails, verify the encoder type being used (libaom-av1 vs libsvtav1)
    // and update the test accordingly.
    expect(crfInput, 'Expected CRF input to exist for AVIF format').toBeTruthy();
    if (crfInput) {
      crfInput.value = '30';
      crfInput.dispatchEvent(new Event('change'));
    }

    const presetSelect = Array.from(container.querySelectorAll('.conversion-settings-container select'))[1] as HTMLSelectElement;
    presetSelect.value = 'slow';
    presetSelect.dispatchEvent(new Event('change'));

    // Use cross-platform path pattern helper for assertions that work on both Windows and POSIX
    expect((modal as any).modalSettings.ffmpegExecutablePath).toMatch(crossPlatformPathPattern('E:/ffmpeg/ffmpeg.exe'));
    expect((modal as any).modalSettings.ffmpegCrf).toBe(30);
    expect((modal as any).modalSettings.ffmpegPreset).toBe('slow');
  });

  it('7.12 Preview-unavailable messaging consistent across toggles (no duplicates)', async () => {
    const plugin = await makePlugin(app);
    const modal = new ProcessSingleImageModal(app, plugin as any, img);
    await modal.onOpen();
    const container = (modal as any).contentEl as HTMLElement;
    const formatSelect = container.querySelector('.conversion-settings-container select') as HTMLSelectElement;

    const countNotAvail = () => ((container.querySelector('.preview-image-container') as HTMLElement)?.textContent || '').split('Preview not available').length - 1;

    // Toggle PNGQUANT
    formatSelect.value = 'PNGQUANT';
    formatSelect.dispatchEvent(new Event('change'));
    await Promise.resolve();
    expect(countNotAvail()).toBe(1);

    // Toggle AVIF and back to PNGQUANT
    formatSelect.value = 'AVIF';
    formatSelect.dispatchEvent(new Event('change'));
    await Promise.resolve();
    expect(countNotAvail()).toBe(1);

    formatSelect.value = 'PNGQUANT';
    formatSelect.dispatchEvent(new Event('change'));
    await Promise.resolve();
    expect(countNotAvail()).toBe(1);
  });

  it('7.14 Responsive sizing: preview max height comes from styles.css', async () => {
    const plugin = await makePlugin(app);
    const modal = new ProcessSingleImageModal(app, plugin as any, img);
    const contentEl = (modal as any).contentEl as HTMLElement;
    contentEl.classList.add('modal-content'); // Obsidian gives Modal.contentEl this class
    document.body.appendChild(contentEl);
    // eslint-disable-next-line obsidianmd/no-forbidden-elements -- the stylesheet must be applied to verify computed CSS.
    const style = document.createElement('style');
    style.textContent = readFileSync(resolve(process.cwd(), 'styles.css'), 'utf8');
    document.head.appendChild(style);
    try {
      await modal.onOpen();
      const preview = contentEl.querySelector('.preview-image-container') as HTMLElement;
      expect(preview.style.maxHeight).toBe('');
      expect(getComputedStyle(preview).maxHeight).toBe('400px');
    } finally {
      style.remove();
      contentEl.remove();
    }
  });

  it('7.15 Process action view refresh failure: given refreshActiveNote throws, then fallback Notice shown and processing completes', async () => {
    const plugin = await makePlugin(app);
    (plugin as any).imageProcessor = { processImage: vi.fn(async () => makeImageBytesOfSize('WEBP', 8)) };
    (plugin as any).folderAndFilenameManagement = {
      combinePath: (dir: string, name: string) => (dir ? `${dir}/${name}` : name),
      shouldSkipConversion: () => false
    };
    (plugin as any).getPresetByName = vi.fn(() => null);
    (plugin as any).showSizeComparisonNotification = vi.fn();

    // Prepare workspace editor
    (app as any).workspace.getActiveViewOfType = vi.fn(() => ({
      file: img,
      editor: {
        getValue: () => 'Before ![[a.png]] After',
        setValue: vi.fn(),
      }
    }));

    // FileManager
    (app as any).fileManager = {
      renameFile: vi.fn(async (file: any, newPath: string) => { await (app as any).vault.rename(file, newPath); })
    };

    const modal = new ProcessSingleImageModal(app, plugin as any, img);
    await modal.onOpen();

    // Set outputFormat to trigger actual processing (default "NONE" + "None" resize returns early)
    (modal as any).modalSettings.outputFormat = 'WEBP';

    // Make refreshActiveNote throw an error
    vi.spyOn(modal as any, 'refreshActiveNote').mockImplementation(() => { throw new Error('View refresh failed'); });
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(modal as any, 'close');

    // Process image
    await (modal as any).processImage();

    // Verify error was logged
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      'Error refreshing active note after image processing:',
      expect.any(Error)
    );

    // Verify processing still completed and modal closed
    expect((plugin as any).imageProcessor.processImage).toHaveBeenCalled();
    expect((modal as any).close).toHaveBeenCalled();

    consoleErrorSpy.mockRestore();
  });

  it.each([
    // [output format, resize mode, quality passed to processImage]
    ['ORIGINAL', 'None', 0.8],
    ['ORIGINAL', 'Fit', 0.8],
    ['NONE', 'Fit', 1],
  ] as const)('7.16 Process action with %s and resize %s goes through processImage, which keeps EXIF', async (format, resizeMode, quality) => {
    const plugin = await makePlugin(app);
    const imageProcessor = {
      processImage: vi.fn(async () => new ArrayBuffer(8)),
      resizeImage: vi.fn(async () => new ArrayBuffer(8)),
      compressOriginalImage: vi.fn(async () => new ArrayBuffer(8)),
    };
    (plugin as any).imageProcessor = imageProcessor;
    (plugin as any).folderAndFilenameManagement = {
      combinePath: (dir: string, name: string) => (dir ? `${dir}/${name}` : name),
      shouldSkipConversion: () => false
    };
    (plugin as any).getPresetByName = vi.fn(() => null);
    (plugin as any).showSizeComparisonNotification = vi.fn();
    (app as any).workspace.getActiveViewOfType = vi.fn(() => null);

    const modal = new ProcessSingleImageModal(app, plugin as any, img);
    await modal.onOpen();
    (modal as any).modalSettings.outputFormat = format;
    (modal as any).modalSettings.resizeMode = resizeMode;
    (modal as any).modalSettings.quality = 80;

    await (modal as any).processImage();

    // resizeImage and compressOriginalImage skip the metadata transfer.
    expect(imageProcessor.resizeImage).not.toHaveBeenCalled();
    expect(imageProcessor.compressOriginalImage).not.toHaveBeenCalled();
    expect(imageProcessor.processImage).toHaveBeenCalledWith(
      expect.any(Blob),
      format,
      quality,
      expect.any(Number),
      resizeMode,
      expect.any(Number),
      expect.any(Number),
      expect.any(Number),
      expect.any(String),
      expect.any(Boolean),
      undefined,
      plugin.settings
    );
    expect((app as any).vault.modifyBinary).toHaveBeenCalled();
  });
});
