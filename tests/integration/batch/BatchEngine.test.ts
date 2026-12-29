/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-return */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Notice, TFile } from 'obsidian';
import { BatchImageProcessor } from '../../../src/BatchImageProcessor';
import { BatchScope, findBatchImages, selectBatchImages } from '../../../src/batch/batchImages';
import { readLegacyBatchSettings } from '../../../src/settings/legacyBatchSettings';
import { FolderAndFilenameManagement } from '../../../src/FolderAndFilenameManagement';
import { DEFAULT_SETTINGS } from '../../../src/settings/defaults';
import type { ConversionOptions, ImageConverterSettings } from '../../../src/settings/types';
import { fakeApp, fakeVault, fakeTFile, fakeTFolder } from '../../factories/obsidian';
import { makeImageBytesOfSize } from '../../factories/image';
import { runNote, runFolder, runLinkedInFolder, runVault } from '../../helpers/batch-runs';

const NOTE = 'images/n.md';
const BOARD = 'images/board.canvas';

function setup(imagePaths: string[], settings: Partial<ImageConverterSettings> = {}) {
  const note = fakeTFile({ path: NOTE });
  const board = fakeTFile({ path: BOARD, extension: 'canvas', name: 'board.canvas' });
  const images = imagePaths.map((path) => fakeTFile({ path }));
  const files = [note, board, ...images];
  const folders = ['images', 'images/shot.png files', 'other'].map((path) => fakeTFolder({ path }));
  const binaryContents = new Map(imagePaths.map((path) => [path, makeImageBytesOfSize(path.endsWith('.jpg') ? 'JPEG' : 'PNG', 100)]));
  const fileContents = new Map([
    [NOTE, imagePaths.map((path) => `![[${path}]]`).join('\n')],
    [BOARD, JSON.stringify({ nodes: imagePaths.map((file) => ({ type: 'file', file })) })]
  ]);
  const vault = fakeVault({ files, folders, binaryContents, fileContents }) as any;
  const app = fakeApp({ vault, metadataCache: { resolvedLinks: { [NOTE]: Object.fromEntries(imagePaths.map((path) => [path, 1])) } } as any }) as any;
  app.fileManager = {
    renameFile: vi.fn(async (file: TFile, newPath: string) => {
      if (vault.getAbstractFileByPath(newPath)) throw new Error('Destination file already exists!');
      await vault.rename(file, newPath);
    })
  };
  const plugin = {
    settings: { ...DEFAULT_SETTINGS, ProcessCurrentNoteSkipFormats: '', ...settings },
    supportedImageFormats: { isSupported: (_mime?: string, name?: string) => /\.(png|jpe?g|webp|gif)$/i.test(name || '') },
    addStatusBarItem: () => ({ setText: vi.fn(), remove: vi.fn() })
  } as any;
  const imageProcessor = { processImage: vi.fn(async (_blob: Blob, format: string) => makeImageBytesOfSize(format, 20)) };
  const management = new FolderAndFilenameManagement(app, plugin.settings, plugin.supportedImageFormats, {} as any);
  const batch = new BatchImageProcessor(app, plugin, imageProcessor as any, management);
  const paths = () => vault.getFiles().map((file: TFile) => file.path).filter((path: string) => ![NOTE, BOARD].includes(path)).sort();
  return { app, vault, plugin, imageProcessor, management, batch, note, board, binaryContents, fileContents, paths };
}

const runs = {
  note: ({ batch, note }: ReturnType<typeof setup>) => runNote(batch, note),
  canvas: ({ batch, board }: ReturnType<typeof setup>) => runNote(batch, board),
  folder: ({ batch }: ReturnType<typeof setup>) => runFolder(batch, 'images', true),
  linkedInFolder: ({ batch }: ReturnType<typeof setup>) => runLinkedInFolder(batch, 'images', true),
  vault: ({ batch }: ReturnType<typeof setup>) => runVault(batch)
};
type RunName = keyof typeof runs;
const runNames = Object.keys(runs) as RunName[];
const TO_WEBP = { ProcessCurrentNoteconvertTo: 'webp', ProcessAllVaultconvertTo: 'webp' };
const notices = () => ((Notice as any).instances as { message: string }[]).map((notice) => notice.message);

beforeEach(() => { (Notice as any).instances.length = 0; });

describe('batch runs', () => {
  it.each(runNames)('%s chooses a free name when the target exists', async (name) => {
    const env = setup(['images/a.png', 'images/a.webp'], { ...TO_WEBP, ProcessCurrentNoteskipImagesInTargetFormat: true, ProcessAllVaultskipImagesInTargetFormat: true });

    await runs[name](env);

    expect(env.paths()).toEqual(['images/a-1.webp', 'images/a.webp']);
    expect(env.binaryContents.get('images/a.webp')?.byteLength).toBe(100);
    expect(env.binaryContents.get('images/a-1.webp')?.byteLength).toBe(20);
  });

  it.each(runNames)('%s renames, then writes each image before it starts the next', async (name) => {
    const env = setup(['images/a.png', 'images/b.png'], TO_WEBP);
    const steps: string[] = [];
    const record = (target: any, method: string, describe: (...args: any[]) => string) => {
      const original = target[method];
      target[method] = vi.fn(async (...args: any[]) => {
        steps.push(describe(...args));
        return original.apply(target, args);
      });
    };
    record(env.vault, 'readBinary', (file) => `read ${file.path}`);
    record(env.vault, 'modifyBinary', (file) => `write ${file.path}`);
    record(env.app.fileManager, 'renameFile', (_file, path) => `rename to ${path}`);

    await runs[name](env);

    expect(steps).toEqual([
      'read images/a.png', 'rename to images/a.webp', 'write images/a.webp',
      'read images/b.png', 'rename to images/b.webp', 'write images/b.webp'
    ]);
  });

  it('leaves link updates to Obsidian', async () => {
    const env = setup(['images/a.png'], TO_WEBP);

    await runs.note(env);

    expect(env.app.fileManager.renameFile).toHaveBeenCalledTimes(1);
    expect(env.vault.modify).not.toHaveBeenCalled();
  });

  it('renames an image inside a folder named like the image', async () => {
    const env = setup(['images/shot.png files/shot.png'], TO_WEBP);

    await runs.folder(env);

    expect(env.paths()).toEqual(['images/shot.png files/shot.webp']);
  });

  it('restores the old name after a failed write and continues', async () => {
    const env = setup(['images/a.png', 'images/b.png'], TO_WEBP);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    env.vault.modifyBinary.mockRejectedValueOnce(new Error('disk full'));

    await runs.vault(env);

    expect(env.app.fileManager.renameFile.mock.calls.map((args: any[]) => args[1])).toEqual(['images/a.webp', 'images/a.png', 'images/b.webp']);
    expect(env.paths()).toEqual(['images/a.png', 'images/b.webp']);
    expect(notices().some((message) => message.includes('a.png') && message.includes('disk full'))).toBe(true);
  });

  it.each(runNames)('%s leaves an image that cannot be renamed as it was, and continues', async (name) => {
    const env = setup(['images/a.png', 'images/b.png'], TO_WEBP);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    env.app.fileManager.renameFile.mockRejectedValueOnce(new Error('in use'));

    await runs[name](env);

    expect(env.paths()).toEqual(['images/a.png', 'images/b.webp']);
    expect(env.binaryContents.get('images/a.png')).toEqual(makeImageBytesOfSize('PNG', 100));
    expect(notices()).toEqual(['Error processing image "a.png": in use']);
  });

  it('restores the old name when the links of a renamed image cannot be updated', async () => {
    const env = setup(['images/a.png'], TO_WEBP);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    env.app.fileManager.renameFile.mockImplementationOnce(async (file: TFile, newPath: string) => {
      await env.vault.rename(file, newPath);
      throw new Error('links not updated');
    });

    await runs.note(env);

    expect(env.paths()).toEqual(['images/a.png']);
    expect(env.vault.modifyBinary).not.toHaveBeenCalled();
  });

  it('does not write an image whose rename had no effect', async () => {
    const env = setup(['images/a.png'], TO_WEBP);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    env.app.fileManager.renameFile.mockResolvedValueOnce(undefined);

    await runs.note(env);

    expect(env.paths()).toEqual(['images/a.png']);
    expect(env.vault.modifyBinary).not.toHaveBeenCalled();
  });

  it('names the file that holds the original when its old name cannot be restored', async () => {
    const env = setup(['images/a.png'], TO_WEBP);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    env.vault.modifyBinary.mockRejectedValueOnce(new Error('disk full'));
    const rename = env.app.fileManager.renameFile.getMockImplementation();
    env.app.fileManager.renameFile.mockImplementationOnce(rename).mockRejectedValueOnce(new Error('in use'));

    await runs.note(env);

    expect(notices()).toEqual(['Error processing image "a.png": disk full. It is now named "images/a.webp", and could not be renamed back to "images/a.png"']);
  });
});

describe('image selection', () => {
  const scopes: Record<RunName, (env: ReturnType<typeof setup>) => BatchScope> = {
    note: ({ note }) => ({ type: 'note', file: note }),
    canvas: ({ board }) => ({ type: 'note', file: board }),
    folder: () => ({ type: 'folder', path: 'images', recursive: true, source: 'direct' }),
    linkedInFolder: () => ({ type: 'folder', path: 'images', recursive: true, source: 'linked' }),
    vault: () => ({ type: 'vault' })
  };

  it.each(runNames)('uses the same selection for %s counts and runs', async (name) => {
    const env = setup(['images/a.png', 'images/b.jpg', 'images/c.webp', 'images/d.gif'], {
      ...TO_WEBP,
      ProcessCurrentNoteskipImagesInTargetFormat: true,
      ProcessAllVaultskipImagesInTargetFormat: true,
      ProcessCurrentNoteSkipFormats: 'GIF',
      ProcessAllVaultSkipFormats: ' gif ,'
    });
    const { options, skip } = readLegacyBatchSettings(env.plugin.settings, name === 'vault' ? 'vault' : 'noteOrFolder');
    const found = await findBatchImages(env.app, env.plugin.supportedImageFormats, scopes[name](env));
    const counted = selectBatchImages(found, options, skip, env.management, 'keep-all').length;

    await runs[name](env);

    expect(found).toHaveLength(4);
    expect(counted).toBe(2);
    expect(env.imageProcessor.processImage).toHaveBeenCalledTimes(counted);
  });

  it.each(['note', 'folder', 'vault'] as const)('skips every %s image when original format and skip target format are selected', async (name) => {
    const env = setup(['images/a.png', 'images/b.jpg', 'images/c.webp', 'images/d.gif'], {
      ProcessCurrentNoteconvertTo: 'disabled',
      ProcessAllVaultconvertTo: 'disabled',
      ProcessCurrentNoteskipImagesInTargetFormat: true,
      ProcessAllVaultskipImagesInTargetFormat: true
    });
    const { options, skip } = readLegacyBatchSettings(env.plugin.settings, name === 'vault' ? 'vault' : 'noteOrFolder');
    const found = await findBatchImages(env.app, env.plugin.supportedImageFormats, scopes[name](env));

    expect(found).toHaveLength(4);
    expect(selectBatchImages(found, options, skip, env.management, 'keep-all')).toHaveLength(0);

    await runs[name](env);
    expect(env.imageProcessor.processImage).not.toHaveBeenCalled();
  });

  it('counts an image once when several notes and canvases link it', async () => {
    const env = setup(['images/a.png']);
    const getFile = env.app.vault.getAbstractFileByPath;
    let firstImageLookup = true;
    env.app.vault.getAbstractFileByPath = vi.fn((path: string) => {
      const file = getFile(path);
      if (path === 'images/a.png' && firstImageLookup) {
        firstImageLookup = false;
        return fakeTFile({ path });
      }
      return file;
    });

    expect(await findBatchImages(env.app, env.plugin.supportedImageFormats, scopes.linkedInFolder(env))).toHaveLength(1);
  });

  it('ignores an unreadable canvas without stopping a linked folder run', async () => {
    const env = setup(['images/a.png', 'images/b.png'], TO_WEBP);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    env.fileContents.set(BOARD, '{ not json');

    expect(await findBatchImages(env.app, env.plugin.supportedImageFormats, scopes.canvas(env))).toEqual([]);
    await runs.linkedInFolder(env);

    expect(env.paths()).toEqual(['images/a.webp', 'images/b.webp']);
    expect(warn).toHaveBeenCalledWith(`Failed to parse canvas file: ${BOARD}`, expect.any(Error));
  });

  it('ignores malformed canvas node collections', async () => {
    const env = setup(['images/a.png'], TO_WEBP);
    env.fileContents.set(BOARD, JSON.stringify({ nodes: [null, { type: 'file', file: 'images/a.png', children: {} }] }));

    const images = await findBatchImages(env.app, env.plugin.supportedImageFormats, scopes.canvas(env));

    expect(images.map((image) => image.path)).toEqual(['images/a.png']);
  });

  it('leaves out images whose conversion would change nothing', async () => {
    const env = setup(['images/a.png', 'images/b.webp'], { ...TO_WEBP, ProcessCurrentNotequality: 1 });

    await runs.note(env);

    expect(env.imageProcessor.processImage).toHaveBeenCalledTimes(1);
    expect(env.paths()).toEqual(['images/a.webp', 'images/b.webp']);
  });
});

describe('conversion options', () => {
  const OPTIONS: ConversionOptions = readLegacyBatchSettings(DEFAULT_SETTINGS, 'vault').options;
  const NO_SKIP = { formats: '', folders: '', targetFormat: false };

  it('skips the folders and preset patterns it is given', async () => {
    const env = setup(['images/a.png', 'images/keep.png', 'other/b.png'], {});

    await env.batch.run({ type: 'vault' }, { ...OPTIONS, outputFormat: 'WEBP' }, { ...NO_SKIP, folders: 'other', patterns: 'keep*' });

    expect(env.paths()).toEqual(['images/a.webp', 'images/keep.png', 'other/b.png']);
  });

  it.each(['PNGQUANT', 'AVIF'] as const)('reports a missing %s tool and converts nothing', async (outputFormat) => {
    const env = setup(['images/a.png', 'images/b.png']);

    await env.batch.run({ type: 'vault' }, { ...OPTIONS, outputFormat }, NO_SKIP);

    expect(env.imageProcessor.processImage).not.toHaveBeenCalled();
    expect(notices()).toHaveLength(1);
    expect(notices()[0]).toContain(outputFormat === 'AVIF' ? 'FFmpeg' : 'pngquant');
  });

  it("uses the plugin's FFmpeg and encoder when the options have none", async () => {
    const env = setup(['images/a.png'], { ffmpegExecutablePath: '/bin/ffmpeg', detectedEncoder: 'libsvtav1' });

    await env.batch.run({ type: 'vault' }, { ...OPTIONS, outputFormat: 'AVIF', ffmpegCrf: 30 }, NO_SKIP);

    expect((env.imageProcessor.processImage.mock.calls[0] as unknown[])[10]).toMatchObject({ ffmpegExecutablePath: '/bin/ffmpeg', detectedEncoder: 'libsvtav1', ffmpegCrf: 30 });
    expect(env.paths()).toEqual(['images/a.avif']);
  });
});

describe('settings of older versions', () => {
  it("reads the note and folder windows' values as conversion options", () => {
    const { options, skip } = readLegacyBatchSettings({
      ...DEFAULT_SETTINGS,
      ProcessCurrentNoteconvertTo: 'jpg', ProcessCurrentNotequality: 0.29, ProcessCurrentNoteResizeModalresizeMode: 'Fit',
      ProcessCurrentNoteresizeModaldesiredWidth: 1, ProcessCurrentNoteresizeModaldesiredHeight: 2, ProcessCurrentNoteresizeModaldesiredLength: 3,
      ProcessCurrentNoteEnlargeOrReduce: 'Always', ProcessCurrentNoteRevertToOriginalIfLarger: true, ProcessCurrentNoteMinimumCompressionSavingsInKB: 4,
      ProcessCurrentNoteSkipFormats: 'gif', ProcessCurrentNoteIgnoreFolders: 'old', ProcessCurrentNoteskipImagesInTargetFormat: true
    }, 'noteOrFolder');

    expect(options).toMatchObject({
      outputFormat: 'JPEG', quality: 29, resizeMode: 'Fit', desiredWidth: 1, desiredHeight: 2, desiredLongestEdge: 3,
      enlargeOrReduce: 'Auto', revertToOriginalIfLarger: true, minimumCompressionSavingsInKB: 4
    });
    expect(skip).toEqual({ formats: 'gif', folders: 'old', targetFormat: true });
  });

  it('reads the vault window\'s "Same as original" value as ORIGINAL', () => {
    expect(readLegacyBatchSettings({ ...DEFAULT_SETTINGS, ProcessAllVaultconvertTo: 'disabled' }, 'vault').options.outputFormat).toBe('ORIGINAL');
  });
});
