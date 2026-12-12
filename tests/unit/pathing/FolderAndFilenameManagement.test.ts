/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unnecessary-type-assertion */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { FileSystemAdapter, type TFile } from 'obsidian';
import { FolderAndFilenameManagement } from '../../../src/FolderAndFilenameManagement';
import { VariableProcessor } from '../../../src/VariableProcessor';
import { SupportedImageFormats } from '../../../src/SupportedImageFormats';
import { DEFAULT_SETTINGS } from '../../../src/settings/defaults';
import type { FolderPreset, FilenamePreset, ConversionPreset } from '../../../src/settings/types';
import {
  fakeApp,
  fakeVault,
  fakeTFile,
  fakeTFolder,
  makeObsidianAppResourcePath,
} from '../../factories/obsidian';

// Consolidated suite bringing together destination, conflicts, sanitization, validation,
// getImagePath, and ensureFolderExists case-sensitivity tests for FolderAndFilenameManagement.

function installMomentStub() {
  (globalThis as any).moment = ((input?: any) => {
    const api: any = {
      format: (fmt: string) => '2025-01-02',
      add: () => api,
      subtract: () => api,
      startOf: () => api,
      endOf: () => api,
      daysInMonth: () => 31,
      week: () => 1,
      quarter: () => 1,
      calendar: () => '2025-01-02 12:00',
      fromNow: () => 'in a few seconds'
    };
    return api;
  }) as any;
}

// -------------------- Destination resolution helpers --------------------
function makeDepsDest(opts?: { attachmentFolderPath?: string }) {
  const vault = fakeVault({ attachmentFolderPath: opts?.attachmentFolderPath ?? 'attachments' });
  const app = fakeApp({ vault }) as any;
  const supported = new SupportedImageFormats(app);
  const settings = { ...DEFAULT_SETTINGS } as any;
  const vp = new VariableProcessor(app, settings);
  const ffm = new FolderAndFilenameManagement(app, settings, supported, vp);
  return { app, supported, settings, vp, ffm };
}

// -------------------- getImagePath helpers --------------------
function makeSutImagePath(opts?: { basePath?: string; withUnicode?: boolean; extraFiles?: TFile[] }) {
  const basePath = opts?.basePath ?? 'C:/Vault';
  // Seed vault with files and folders
  const image = fakeTFile({ path: 'Assets/image with spaces.png', name: 'image with spaces.png', extension: 'png' });
  const unicode = fakeTFile({ path: 'Assets/中文-汉字-測試.png', name: '中文-汉字-測試.png', extension: 'png' });
  const files = [image, ...(opts?.withUnicode ? [unicode] : []), ...(opts?.extraFiles ?? [])];
  const vault = fakeVault({ files });
  const app = fakeApp({ vault }) as any;

  // Install a FileSystemAdapter to exercise getBasePath branch
  const adapter = new FileSystemAdapter();
  (adapter as any).getBasePath = () => basePath;
  (app.vault as any).adapter = adapter;

  const settings = { ...DEFAULT_SETTINGS } as any;
  const supported = new SupportedImageFormats(app);
  const vp = new VariableProcessor(app, settings);
  const ffm = new FolderAndFilenameManagement(app, settings, supported, vp);
  return { app, ffm, image, unicode };
}
function makeImg(src: string): HTMLImageElement {
  const img = document.createElement('img');
  img.setAttribute('src', src);
  return img;
}

function makeRuntimeAppUrl(vaultPath: string, basePath: string, mtime = 1700000000000): string {
  return makeObsidianAppResourcePath(vaultPath, { basePath, mtime });
}

async function withPlatform<T>(platform: NodeJS.Platform, run: () => T | Promise<T>): Promise<T> {
  const originalDescriptor = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { value: platform, configurable: true });

  try {
    return await run();
  } finally {
    if (originalDescriptor) {
      Object.defineProperty(process, 'platform', originalDescriptor);
    }
  }
}

describe('makeObsidianAppResourcePath', () => {
  it('builds POSIX-style Obsidian resource URLs', () => {
    expect(
      makeObsidianAppResourcePath('Assets/image with spaces.png', {
        basePath: '/home/user/Vault',
        hash: 'abc123',
        mtime: 123,
      })
    ).toBe('app://abc123/home/user/Vault/Assets/image%20with%20spaces.png?123');
  });

  it('builds Windows drive-letter Obsidian resource URLs independent of host platform', () => {
    expect(
      makeObsidianAppResourcePath('Assets/image with spaces.png', {
        basePath: 'C:/Vault',
        hash: 'abc123',
        mtime: 123,
      })
    ).toBe('app://abc123/C:/Vault/Assets/image%20with%20spaces.png?123');
  });

  it('builds UNC Obsidian resource URLs independent of host platform', () => {
    expect(
      makeObsidianAppResourcePath('Assets/image with spaces.png', {
        basePath: '//server/share/Vault',
        hash: 'abc123',
        mtime: 123,
      })
    ).toBe('app://abc123/%5C%5Cserver/share/Vault/Assets/image%20with%20spaces.png?123');
  });
});


// -------------------- Generic FFM helper --------------------
function makeFFMGeneric() {
  const app = fakeApp({ vault: fakeVault() }) as any;
  const supported = new SupportedImageFormats(app);
  const vp = new VariableProcessor(app, { ...DEFAULT_SETTINGS } as any);
  const ffm = new FolderAndFilenameManagement(app, { ...DEFAULT_SETTINGS } as any, supported, vp);
  return { app, ffm };
}

// -------------------- ensureFolderExists (case sensitivity) helpers --------------------
function makeFFMWithFoldersCase(folderPaths: string[]) {
  const folders = folderPaths.map((pathStr) => fakeTFolder({ path: pathStr }));
  const app = fakeApp({ vault: fakeVault({ folders }) }) as any;
  const supported = new SupportedImageFormats(app);
  const vp = new VariableProcessor(app, { ...DEFAULT_SETTINGS } as any);
  const ffm = new FolderAndFilenameManagement(app, { ...DEFAULT_SETTINGS } as any, supported, vp);
  return { app, ffm };
}

// -----------------------------------------------------------------------------
// 1) Destination resolution
// -----------------------------------------------------------------------------
describe('FolderAndFilenameManagement destination resolution', () => {
  let active: any;
  beforeEach(() => {
    installMomentStub();
    active = fakeTFile({ path: 'Notes/Topic/Active.md', name: 'Active.md', basename: 'Active', parent: { path: 'Notes/Topic', name: 'Topic', parent: { path: 'Notes', name: 'Notes', parent: { path: '/', name: '/', parent: null, children: [] } as any, children: [] } as any, children: [] } as any });
  });

  it('3.1 DEFAULT uses attachmentFolderPath; resolves relative ./ under active note parent', async () => {
    const { ffm } = makeDepsDest({ attachmentFolderPath: './assets' });
    const file = new File([new Uint8Array([1])], 'img.png', { type: 'image/png' });
    const conv: ConversionPreset = { ...DEFAULT_SETTINGS.conversionPresets[0] } as any;
    const fname: FilenamePreset = { name: 'Custom', customTemplate: '{imagename}', skipRenamePatterns: '', conflictResolution: 'increment' };
    const folder: FolderPreset = { type: 'DEFAULT', name: 'Default' };
    const res = await ffm.determineDestination(file, active as any, conv, fname, folder);
    expect(res.destinationPath).toBe('Notes/Topic/assets');
  });

  it.each([
    ['/', 'img.png'],
    ['./', 'Notes/Topic/img.png'],
    ['./assets', 'Notes/Topic/assets/img.png'],
    ['Attachments', 'Attachments/img.png'],
  ])('plans an existing image from attachment setting %s without creating folders', async (setting, expected) => {
    const { ffm, app } = makeDepsDest({ attachmentFolderPath: setting });
    app.fileManager.getAvailablePathForAttachment = vi.fn(() => { throw new Error('must not be called'); });
    const file = new File([new Uint8Array([1])], 'img.png', { type: 'image/png' });
    const name: FilenamePreset = { name: 'Original', skipRenamePatterns: '', conflictResolution: 'reuse' };
    const folder: FolderPreset = { type: 'DEFAULT', name: 'Default' };
    expect(await ffm.planExistingImageDestination(file, active, name, folder, 'png')).toBe(expected);
    expect(app.fileManager.getAvailablePathForAttachment).not.toHaveBeenCalled();
    expect(app.vault.createFolder).not.toHaveBeenCalled();
  });

  it('does not reserve a new counter for an existing image', async () => {
    const { ffm } = makeDepsDest();
    const file = new File([new Uint8Array([1])], 'img.png', { type: 'image/png' });
    const name: FilenamePreset = { name: 'Counter', customTemplate: '{counter:001}', skipRenamePatterns: '', conflictResolution: 'increment' };
    await expect(ffm.planExistingImageDestination(file, active, name, { type: 'ROOT', name: 'Root' }, 'png'))
      .rejects.toThrow('Counter templates cannot safely rename an existing image.');
  });

  it('keeps the same original-name destination on repeated planning', async () => {
    const { ffm } = makeDepsDest();
    const file = new File([new Uint8Array([1])], 'img.png', { type: 'image/png' });
    const name: FilenamePreset = { name: 'Original', customTemplate: '{imagename}', skipRenamePatterns: '', conflictResolution: 'increment' };
    const folder: FolderPreset = { type: 'ROOT', name: 'Root' };
    expect(await ffm.planExistingImageDestination(file, active, name, folder, 'png')).toBe('img.png');
    expect(await ffm.planExistingImageDestination(file, active, name, folder, 'png')).toBe('img.png');
  });

  it('refuses templates that would add a prefix on every run', async () => {
    const { ffm } = makeDepsDest();
    const file = new File([new Uint8Array([1])], 'img.png', { type: 'image/png' });
    const name: FilenamePreset = { name: 'Prefix', customTemplate: 'prefix-{imagename}', skipRenamePatterns: '', conflictResolution: 'reuse' };
    await expect(ffm.planExistingImageDestination(file, active, name, { type: 'ROOT', name: 'Root' }, 'png'))
      .rejects.toThrow('cannot be safely repeated');
  });

  it('treats the source itself as available and refuses case-insensitive collisions', async () => {
    const image = fakeTFile({ path: 'images/photo.png' });
    const app = fakeApp({ vault: fakeVault({ files: [image] }) }) as any;
    const ffm = new FolderAndFilenameManagement(app, { ...DEFAULT_SETTINGS } as any,
      new SupportedImageFormats(app), new VariableProcessor(app, { ...DEFAULT_SETTINGS } as any));
    expect(await ffm.existingImageDestinationIsAvailable(image.path, image.path)).toBe(true);
    expect(await ffm.existingImageDestinationIsAvailable('other.png', 'IMAGES/PHOTO.PNG')).toBe(false);
  });

  it('3.2 ROOT resolves to vault root path', async () => {
    const { ffm } = makeDepsDest();
    const file = new File([new Uint8Array([1])], 'img.png', { type: 'image/png' });
    const conv: ConversionPreset = { ...DEFAULT_SETTINGS.conversionPresets[0] } as any;
    const fname: FilenamePreset = { name: 'Custom', customTemplate: '{imagename}', skipRenamePatterns: '', conflictResolution: 'increment' };
    const folder: FolderPreset = { type: 'ROOT', name: 'Root' };
    const res = await ffm.determineDestination(file, active as any, conv, fname, folder);
    expect(res.destinationPath).toBe('/');
  });

  it('3.3 CURRENT resolves to active note parent', async () => {
    const { ffm } = makeDepsDest();
    const file = new File([new Uint8Array([1])], 'img.png', { type: 'image/png' });
    const conv: ConversionPreset = { ...DEFAULT_SETTINGS.conversionPresets[0] } as any;
    const fname: FilenamePreset = { name: 'Custom', customTemplate: '{imagename}', skipRenamePatterns: '', conflictResolution: 'increment' };
    const folder: FolderPreset = { type: 'CURRENT', name: 'Current' };
    const res = await ffm.determineDestination(file, active as any, conv, fname, folder);
    expect(res.destinationPath).toBe('Notes/Topic');
  });

  it('3.4 SUBFOLDER processes template, sanitizes segments, and joins under active parent', async () => {
    const { ffm, settings } = makeDepsDest();
    settings.subfolderTemplate = '{notename}/pics:*?';
    const file = new File([new Uint8Array([1])], 'img.png', { type: 'image/png' });
    const conv: ConversionPreset = { ...DEFAULT_SETTINGS.conversionPresets[0] } as any;
    const fname: FilenamePreset = { name: 'Custom', customTemplate: '{imagename}', skipRenamePatterns: '', conflictResolution: 'increment' };
    const folder: FolderPreset = { type: 'SUBFOLDER', name: 'Sub' };
    const res = await ffm.determineDestination(file, active as any, conv, fname, folder);
    // Invalid characters :*? mapped to underscores and preserved (no collapsing)
    expect(res.destinationPath).toBe('Notes/Topic/Active/pics___');
  });

  it('3.5 CUSTOM without template falls back to default attachment folder', async () => {
    const { ffm } = makeDepsDest({ attachmentFolderPath: 'attachments' });
    const file = new File([new Uint8Array([1])], 'img.png', { type: 'image/png' });
    const conv: ConversionPreset = { ...DEFAULT_SETTINGS.conversionPresets[0] } as any;
    const fname: FilenamePreset = { name: 'Custom', customTemplate: '{imagename}', skipRenamePatterns: '', conflictResolution: 'increment' };
    const folder: FolderPreset = { type: 'CUSTOM', name: 'Custom (missing)' };
    const res = await ffm.determineDestination(file, active as any, conv, fname, folder);
    expect(res.destinationPath).toBe('attachments');
  });

  it('3.6 DEFAULT uses the folder of FileManager.getAvailablePathForAttachment, so attachment plugins apply', async () => {
    const { app, ffm } = makeDepsDest({ attachmentFolderPath: 'attachments' });
    const getAvailablePathForAttachment = vi.fn(async () => 'Notes/Topic/Active.assets/Pasted image 1.webp');
    app.fileManager.getAvailablePathForAttachment = getAvailablePathForAttachment;
    const file = new File([new Uint8Array([1])], 'Pasted image.png', { type: 'image/png' });
    const conv: ConversionPreset = { ...DEFAULT_SETTINGS.conversionPresets[0], outputFormat: 'WEBP' } as any;
    const fname: FilenamePreset = { name: 'Custom', customTemplate: '{imagename}', skipRenamePatterns: '', conflictResolution: 'reuse' };
    const folder: FolderPreset = { type: 'DEFAULT', name: 'Default' };
    const res = await ffm.determineDestination(file, active as any, conv, fname, folder);
    expect(getAvailablePathForAttachment).toHaveBeenCalledWith('Pasted image.webp', 'Notes/Topic/Active.md');
    expect(res.destinationPath).toBe('Notes/Topic/Active.assets');
    // The file name still comes from the filename preset, not from the API's answer
    expect(res.newFilename).toBe('Pasted image.webp');
  });

  it('3.6b Given a JPEG conversion preset, When an image is pasted, Then it is saved as .jpg, as the batch windows save JPEG (#330)', async () => {
    const { app, ffm } = makeDepsDest({ attachmentFolderPath: 'attachments' });
    const getAvailablePathForAttachment = vi.fn(async () => 'Notes/Topic/Active.assets/Pasted image 1.jpg');
    app.fileManager.getAvailablePathForAttachment = getAvailablePathForAttachment;
    const file = new File([new Uint8Array([1])], 'Pasted image.png', { type: 'image/png' });
    const conv: ConversionPreset = { ...DEFAULT_SETTINGS.conversionPresets[0], outputFormat: 'JPEG' } as any;
    const fname: FilenamePreset = { name: 'Custom', customTemplate: '{imagename}', skipRenamePatterns: '', conflictResolution: 'reuse' };
    const folder: FolderPreset = { type: 'DEFAULT', name: 'Default' };
    const res = await ffm.determineDestination(file, active as any, conv, fname, folder);
    expect(getAvailablePathForAttachment).toHaveBeenCalledWith('Pasted image.jpg', 'Notes/Topic/Active.md');
    expect(res.newFilename).toBe('Pasted image.jpg');
  });

  it('3.7 DEFAULT maps an API answer in the vault root to "/"', async () => {
    const { app, ffm } = makeDepsDest({ attachmentFolderPath: 'attachments' });
    app.fileManager.getAvailablePathForAttachment = vi.fn(async () => 'img.png');
    const file = new File([new Uint8Array([1])], 'img.png', { type: 'image/png' });
    const conv: ConversionPreset = { ...DEFAULT_SETTINGS.conversionPresets[0] } as any;
    const fname: FilenamePreset = { name: 'Custom', customTemplate: '{imagename}', skipRenamePatterns: '', conflictResolution: 'reuse' };
    const folder: FolderPreset = { type: 'DEFAULT', name: 'Default' };
    const res = await ffm.determineDestination(file, active as any, conv, fname, folder);
    expect(res.destinationPath).toBe('/');
  });

  it('3.8 DEFAULT falls back to attachmentFolderPath when the API throws', async () => {
    const { app, ffm } = makeDepsDest({ attachmentFolderPath: './assets' });
    app.fileManager.getAvailablePathForAttachment = vi.fn(async () => { throw new Error('boom'); });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const file = new File([new Uint8Array([1])], 'img.png', { type: 'image/png' });
    const conv: ConversionPreset = { ...DEFAULT_SETTINGS.conversionPresets[0] } as any;
    const fname: FilenamePreset = { name: 'Custom', customTemplate: '{imagename}', skipRenamePatterns: '', conflictResolution: 'reuse' };
    const folder: FolderPreset = { type: 'DEFAULT', name: 'Default' };
    const res = await ffm.determineDestination(file, active as any, conv, fname, folder);
    expect(res.destinationPath).toBe('Notes/Topic/assets');
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('3.10 CUSTOM {grandparentfolder}/Pictures saves every note under a topic to that topic\'s Pictures folder (#244)', async () => {
    const { ffm } = makeDepsDest();
    const root = fakeTFolder({ path: '/', name: '' });
    const topic = fakeTFolder({ path: 'Topic 1', parent: root });
    const subtopic = fakeTFolder({ path: 'Topic 1/Subtopic 1', parent: topic });
    const inSubtopic = fakeTFile({ path: 'Topic 1/Subtopic 1/Item 1.md', parent: subtopic });
    const inTopic = fakeTFile({ path: 'Topic 1/Item 3.md', parent: topic });
    const file = new File([new Uint8Array([1])], 'img.png', { type: 'image/png' });
    const conv: ConversionPreset = { ...DEFAULT_SETTINGS.conversionPresets[0] } as any;
    const fname: FilenamePreset = { name: 'Custom', customTemplate: '{imagename}', skipRenamePatterns: '', conflictResolution: 'increment' };
    const folder: FolderPreset = { type: 'CUSTOM', name: 'Pictures', customTemplate: '{grandparentfolder}/Pictures' };

    const fromSubtopic = await ffm.determineDestination(file, inSubtopic as any, conv, fname, folder);
    const fromTopic = await ffm.determineDestination(file, inTopic as any, conv, fname, folder);
    expect(fromSubtopic.destinationPath).toBe('Topic 1/Pictures');
    expect(fromTopic.destinationPath).toBe('Topic 1/Pictures');
  });

  it('3.11 CUSTOM Attachments/{directory} mirrors the note\'s folder, and is Attachments for a note in the vault root (#214, #265, #380)', async () => {
    const { ffm } = makeDepsDest();
    const root = fakeTFolder({ path: '/', name: '' });
    const vacation = fakeTFolder({ path: 'Documents/Photos/Vacation', parent: fakeTFolder({ path: 'Documents/Photos', parent: fakeTFolder({ path: 'Documents', parent: root }) }) });
    const deep = fakeTFile({ path: 'Documents/Photos/Vacation/MyNote.md', parent: vacation });
    const inRoot = fakeTFile({ path: 'MyNote.md', parent: root });
    const file = new File([new Uint8Array([1])], 'img.png', { type: 'image/png' });
    const conv: ConversionPreset = { ...DEFAULT_SETTINGS.conversionPresets[0] } as any;
    const fname: FilenamePreset = { name: 'Custom', customTemplate: '{imagename}', skipRenamePatterns: '', conflictResolution: 'increment' };
    const folder: FolderPreset = { type: 'CUSTOM', name: 'Mirror', customTemplate: 'Attachments/{directory}' };

    expect((await ffm.determineDestination(file, deep as any, conv, fname, folder)).destinationPath).toBe('Attachments/Documents/Photos/Vacation');
    expect((await ffm.determineDestination(file, inRoot as any, conv, fname, folder)).destinationPath).toBe('Attachments');
  });

  it('3.11a CUSTOM {directory:2}/images and _images/{folder:2} save every note in a project to one folder, however deep (#310)', async () => {
    const { ffm } = makeDepsDest();
    const root = fakeTFolder({ path: '/', name: '' });
    const gaming = fakeTFolder({ path: 'gaming', parent: root });
    const game1 = fakeTFolder({ path: 'gaming/game1', parent: gaming });
    const rooms = fakeTFolder({ path: 'gaming/game1/rooms', parent: game1 });
    const secret = fakeTFolder({ path: 'gaming/game1/rooms/secret', parent: rooms });
    const notes = [
      fakeTFile({ path: 'gaming/game1/Overview.md', parent: game1 }),
      fakeTFile({ path: 'gaming/game1/rooms/Room.md', parent: rooms }),
      fakeTFile({ path: 'gaming/game1/rooms/secret/Secret.md', parent: secret }),
    ];
    const file = new File([new Uint8Array([1])], 'img.png', { type: 'image/png' });
    const conv: ConversionPreset = { ...DEFAULT_SETTINGS.conversionPresets[0] } as any;
    const fname: FilenamePreset = { name: 'Custom', customTemplate: '{imagename}', skipRenamePatterns: '', conflictResolution: 'increment' };
    const inProject: FolderPreset = { type: 'CUSTOM', name: 'In project', customTemplate: '{directory:2}/images' };
    const byProject: FolderPreset = { type: 'CUSTOM', name: 'By project', customTemplate: '_images/{folder:2}' };

    for (const note of notes) {
      expect((await ffm.determineDestination(file, note as any, conv, fname, inProject)).destinationPath).toBe('gaming/game1/images');
      expect((await ffm.determineDestination(file, note as any, conv, fname, byProject)).destinationPath).toBe('_images/game1');
    }
    // A note in the vault root has no folders, so its images go to the vault root's images folder
    const inRoot = fakeTFile({ path: 'Home.md', parent: root });
    expect((await ffm.determineDestination(file, inRoot as any, conv, fname, inProject)).destinationPath).toBe('images');
    await expect(ffm.determineDestination(file, inRoot as any, conv, fname, byProject)).rejects.toThrow('{folder:2}');
  });

  it('3.11b a "." or ".." folder in a folder template is refused, not cleaned out of the path', async () => {
    const { ffm, settings } = makeDepsDest();
    const root = fakeTFolder({ path: '/', name: '' });
    const rooms = fakeTFolder({ path: 'gaming/game1/rooms', parent: fakeTFolder({ path: 'gaming/game1', parent: fakeTFolder({ path: 'gaming', parent: root }) }) });
    const note = fakeTFile({ path: 'gaming/game1/rooms/Room.md', parent: rooms });
    const file = new File([new Uint8Array([1])], 'img.png', { type: 'image/png' });
    const conv: ConversionPreset = { ...DEFAULT_SETTINGS.conversionPresets[0] } as any;
    const fname: FilenamePreset = { name: 'Custom', customTemplate: '{imagename}', skipRenamePatterns: '', conflictResolution: 'increment' };
    const custom = (customTemplate: string): FolderPreset => ({ type: 'CUSTOM', name: 'Custom', customTemplate });

    await expect(ffm.determineDestination(file, note as any, conv, fname, custom('../images'))).rejects.toThrow('Cannot use ".." in a folder template - it starts at the vault root. For a folder above the note, use {directory:N}.');
    await expect(ffm.determineDestination(file, note as any, conv, fname, custom('./images'))).rejects.toThrow('Cannot use "." in a folder template - it starts at the vault root. For the note\'s folder, use {directory}.');
    await expect(ffm.determineDestination(file, note as any, conv, fname, custom('a/ .. /b'))).rejects.toThrow('".."');
    await expect(ffm.determineDestination(file, note as any, conv, fname, custom('{notname}/images'))).rejects.toThrow('Cannot use {notname} - it is not a variable.');
    // A brace left open would otherwise make a folder named "{notename", and hide a ".." after it
    await expect(ffm.determineDestination(file, note as any, conv, fname, custom('{notename/../images'))).rejects.toThrow('Cannot use "{" without a "}" after it.');

    (settings as any).subfolderTemplate = '../images';
    const subfolder: FolderPreset = { type: 'SUBFOLDER', name: 'Sub' };
    await expect(ffm.determineDestination(file, note as any, conv, fname, subfolder)).rejects.toThrow('Cannot use ".." in a subfolder template. For a folder above the note, use a custom folder with {directory:N}.');

    // Dots inside a name, or inside a variable, are not folders of their own
    expect((await ffm.determineDestination(file, note as any, conv, fname, custom('v1.2/{date:YYYY.MM}'))).destinationPath).toMatch(/^v1\.2\/\d{4}\.\d{2}$/);
  });

  it('3.11c the folder card shows why a template is refused', async () => {
    const { ffm } = makeDepsDest();
    const root = fakeTFolder({ path: '/', name: '' });
    const note = fakeTFile({ path: 'gaming/Ideas.md', parent: fakeTFolder({ path: 'gaming', parent: root }) });
    const file = new File([new Uint8Array([1])], 'img.png', { type: 'image/png' });
    const preview = await ffm.previewDestinationDirectory({ type: 'CUSTOM', name: 'Up', customTemplate: '../images' }, file, note as any);
    expect(preview).toEqual({ error: 'Cannot use ".." in a folder template - it starts at the vault root. For a folder above the note, use {directory:N}.' });
  });

  it('3.12 combinePath normalizes and handles root base', () => {
    const { ffm } = makeDepsDest();
    expect(ffm.combinePath('/', 'file.png')).toBe('file.png');
    expect(ffm.combinePath('Folder', 'file.png')).toBe('Folder/file.png');
  });

  describe('previewDestinationDirectory, for the folder cards', () => {
    const image = () => new File([new Uint8Array([1])], 'img.png', { type: 'image/png' });
    const noteFolder = { text: 'Notes/Topic', source: "the note's folder" };

    it('3.13 DEFAULT reads the attachment setting and never asks Obsidian, which would create the folder', async () => {
      const { app, ffm } = makeDepsDest({ attachmentFolderPath: './assets' });
      app.fileManager.getAvailablePathForAttachment = vi.fn();
      const preview = await ffm.previewDestinationDirectory({ type: 'DEFAULT', name: 'Default' }, image(), active);
      expect(preview).toEqual({ parts: [noteFolder, { text: 'assets' }] });
      expect(app.fileManager.getAvailablePathForAttachment).not.toHaveBeenCalled();
    });

    it('3.14 DEFAULT with a fixed attachment folder shows it as it is', async () => {
      const { ffm } = makeDepsDest({ attachmentFolderPath: 'Attachments/Images' });
      const preview = await ffm.previewDestinationDirectory({ type: 'DEFAULT', name: 'Default' }, image(), active);
      expect(preview).toEqual({ parts: [{ text: 'Attachments/Images' }] });
    });

    it('3.15 ROOT has no pieces, and CURRENT is the note\'s folder, not a folder named after the note', async () => {
      const { ffm } = makeDepsDest();
      expect(await ffm.previewDestinationDirectory({ type: 'ROOT', name: 'Root' }, image(), active)).toEqual({ parts: [] });
      expect(await ffm.previewDestinationDirectory({ type: 'CURRENT', name: 'Current' }, image(), active)).toEqual({ parts: [noteFolder] });
    });

    it('3.16 CUSTOM marks the pieces that come from variables', async () => {
      const { ffm } = makeDepsDest();
      const preview = await ffm.previewDestinationDirectory(
        { type: 'CUSTOM', name: 'Per note', customTemplate: 'Attachments/{notename}' }, image(), active
      );
      expect(preview).toEqual({ parts: [{ text: 'Attachments' }, { text: 'Active', source: '{notename}' }] });
    });

    it('3.17 CUSTOM keeps a slash inside a variable in one piece', async () => {
      const { ffm } = makeDepsDest();
      const preview = await ffm.previewDestinationDirectory(
        { type: 'CUSTOM', name: 'Dated', customTemplate: 'Archive/{date:YYYY/MM}' }, image(), active
      ) as any;
      expect(preview.parts).toHaveLength(2);
      expect(preview.parts[1].source).toBe('{date:YYYY/MM}');
    });

    it.each([
      ['CUSTOM', { type: 'CUSTOM', name: 'Custom', customTemplate: '{notename}/pics:*?' }],
      ['SUBFOLDER', { type: 'SUBFOLDER', name: 'Sub' }],
    ] as const)('3.18 %s pieces add up to the folder that saving uses', async (_type, preset) => {
      const { ffm, settings } = makeDepsDest();
      settings.subfolderTemplate = '{notename}/pics:*?';
      const conv: ConversionPreset = { ...DEFAULT_SETTINGS.conversionPresets[0] } as any;
      const fname: FilenamePreset = { name: 'Custom', customTemplate: '{imagename}', skipRenamePatterns: '', conflictResolution: 'increment' };
      const saved = await ffm.determineDestination(image(), active, conv, fname, preset as FolderPreset);
      const preview = await ffm.previewDestinationDirectory(preset as FolderPreset, image(), active) as any;
      expect(preview.parts.map((part: any) => part.text).join('/')).toBe(saved.destinationPath);
    });

    it('3.19 a template that saving would refuse shows why, and an empty one says it is missing', async () => {
      const { ffm } = makeDepsDest();
      const rootNote = fakeTFile({ path: 'Root.md', name: 'Root.md', basename: 'Root', parent: { path: '/', name: '/', parent: null, children: [] } as any });
      const refused = await ffm.previewDestinationDirectory(
        { type: 'CUSTOM', name: 'Parent', customTemplate: '{parentfolder}/img' }, image(), rootNote
      );
      expect((refused as any).error).toContain('{parentfolder}');
      expect(await ffm.previewDestinationDirectory({ type: 'CUSTOM', name: 'Empty' }, image(), active)).toEqual({ error: 'No folder template' });
    });
  });

  describe('previewFilename, for the filename cards', () => {
    const image = () => new File([new Uint8Array([1])], 'img.png', { type: 'image/png' });
    const webp = { ...DEFAULT_SETTINGS.conversionPresets[0], outputFormat: 'WEBP' } as ConversionPreset;
    const preset = (customTemplate: string, extra: Partial<FilenamePreset> = {}): FilenamePreset => (
      { name: 'Preset', customTemplate, skipRenamePatterns: '', conflictResolution: 'increment', ...extra }
    );

    it('3.20 marks the pieces that come from variables, and adds the conversion preset\'s extension', async () => {
      const { ffm } = makeDepsDest();
      const preview = await ffm.previewFilename(preset('{notename}-{imagename}'), image(), active, webp);
      expect(preview).toEqual({
        parts: [{ text: 'Active', source: '{notename}' }, { text: '-' }, { text: 'img', source: '{imagename}' }],
        extension: '.webp',
      });
    });

    it('3.21 keeps the original extension without conversion, and the original name for a skip pattern', async () => {
      const { ffm } = makeDepsDest();
      const none = { ...DEFAULT_SETTINGS.conversionPresets[0], outputFormat: 'NONE' } as ConversionPreset;
      expect(await ffm.previewFilename(preset('{notename}', { skipRenamePatterns: '*.png' }), image(), active, none))
        .toEqual({ parts: [{ text: 'img' }], extension: '.png', keptOriginal: true });
    });

    it('3.21b shows .jpg for a JPEG conversion preset, the extension saving gives (#330)', async () => {
      const { ffm } = makeDepsDest();
      const jpeg = { ...DEFAULT_SETTINGS.conversionPresets[0], outputFormat: 'JPEG' } as ConversionPreset;
      expect(await ffm.previewFilename(preset('{imagename}'), image(), active, jpeg))
        .toEqual({ parts: [{ text: 'img', source: '{imagename}' }], extension: '.jpg' });
    });

    it('3.22 shows a name that saving makes safe whole, since its pieces no longer match', async () => {
      const { ffm } = makeDepsDest();
      const preview = await ffm.previewFilename(preset('a:b-{notename}'), image(), active, webp);
      expect(preview).toEqual({ parts: [{ text: 'a_b-Active' }], extension: '.webp' });
    });

    it.each(['{notename}-{imagename}', 'a:b-{notename}', 'shot.png'])(
      '3.23 the name for %s is the one saving gives',
      async (template) => {
        const { ffm } = makeDepsDest();
        const filenamePreset = preset(template, { conflictResolution: 'reuse' });
        const folder: FolderPreset = { type: 'ROOT', name: 'Root' };
        const saved = await ffm.determineDestination(image(), active, webp, filenamePreset, folder);
        const preview = await ffm.previewFilename(filenamePreset, image(), active, webp) as any;
        expect(preview.parts.map((part: any) => part.text).join('') + preview.extension).toBe(saved.newFilename);
      }
    );

    it('3.24 a template that saving would refuse shows why', async () => {
      const { ffm } = makeDepsDest();
      const rootNote = fakeTFile({ path: 'Root.md', name: 'Root.md', basename: 'Root', parent: { path: '/', name: '/', parent: null, children: [] } as any });
      const preview = await ffm.previewFilename(preset('{parentfolder}-img'), image(), rootNote, webp);
      expect((preview as any).error).toContain('{parentfolder}');
    });
  });
});

// -----------------------------------------------------------------------------
// 1b) {counter:N}: the next number for a name, from the files in the folder (#389, #211)
// -----------------------------------------------------------------------------
describe('FolderAndFilenameManagement {counter:N}', () => {
  const note = () => fakeTFile({ path: 'Notes/Note.md', name: 'Note.md', basename: 'Note' });
  const image = () => new File([new Uint8Array([1])], 'img.png', { type: 'image/png' });
  const none = { ...DEFAULT_SETTINGS.conversionPresets[0], outputFormat: 'NONE' } as ConversionPreset;
  const webp = { ...DEFAULT_SETTINGS.conversionPresets[0], outputFormat: 'WEBP' } as ConversionPreset;
  const counterPreset = (customTemplate = '{notename}-{counter:001}', conflictResolution: 'reuse' | 'increment' = 'reuse'): FilenamePreset => (
    { name: 'Counter', customTemplate, skipRenamePatterns: '', conflictResolution }
  );
  const imagesFolder: FolderPreset = { type: 'CUSTOM', name: 'Images', customTemplate: 'Images' };

  // A vault with these files in Images/, and the Images folder preset selected
  function makeCounterDeps(names: string[] = []) {
    const folder = fakeTFolder({ path: 'Images' });
    const files = names.map(name => fakeTFile({ path: `Images/${name}`, parent: folder }));
    (folder as any).children = [...files];
    const vault = fakeVault({ files, folders: [folder] });
    const app = fakeApp({ vault }) as any;
    const settings = { ...DEFAULT_SETTINGS, folderPresets: [imagesFolder], selectedFolderPreset: 'Images' } as any;
    const vp = new VariableProcessor(app, settings);
    const ffm = new FolderAndFilenameManagement(app, settings, new SupportedImageFormats(app), vp);
    const add = (name: string) => (folder as any).children.push(fakeTFile({ path: `Images/${name}`, parent: folder }));
    return { ffm, vp, add };
  }
  const next = (ffm: FolderAndFilenameManagement, template = '{notename}-{counter:001}') => ffm.nextCounter(template, { file: image(), activeFile: note() }, 'Images');
  const save = async (ffm: FolderAndFilenameManagement, preset = counterPreset(), conversion = none) => (
    await ffm.determineDestination(image(), note(), conversion, preset, imagesFolder)
  );

  it('3.30 an empty folder starts at 1, padded as the template says', async () => {
    const { ffm } = makeCounterDeps();
    expect(await next(ffm)).toBe(1);
    expect((await save(ffm)).newFilename).toBe('Note-001.png');
  });

  it('3.31 goes on from the highest number the name has in the folder, after a restart too', async () => {
    const { ffm } = makeCounterDeps(['Note-001.png', 'Note-002.png']);
    expect(await next(ffm)).toBe(3);
    // the next image is never given a name an image already has, whatever the conflict setting
    for (const conflict of ['reuse', 'increment'] as const) {
      const saved = await save(ffm, counterPreset(undefined, conflict));
      expect(saved.newFilename).toBe('Note-003.png');
      ffm.releaseCounterName(saved.counterName!);
    }
  });

  it('3.32 counts each name on its own, so each note numbers its own images (#211)', async () => {
    const { ffm } = makeCounterDeps(['Note-001.png', 'Other-007.png', 'Note-photo-009.png', 'Note-01.png']);
    expect(await next(ffm)).toBe(2);
    expect(await next(ffm, '{notename}-photo-{counter:001}')).toBe(10);
  });

  it('3.33 does not give a deleted image\'s number again while higher ones are there', async () => {
    const { ffm } = makeCounterDeps(['Note-001.png', 'Note-005.png']);
    expect(await next(ffm)).toBe(6);
  });

  it('3.34 compares names whatever their extension and case, and past the padding', async () => {
    const { ffm } = makeCounterDeps(['note-001.WEBP', 'Note-002.jpg', 'Note-1000.png']);
    expect(await next(ffm)).toBe(1001);
    expect((await save(ffm, counterPreset(), webp)).newFilename).toBe('Note-1001.webp');
  });

  it('3.35 showing the name takes no number: previews and nextCounter change nothing (#389)', async () => {
    const { ffm, vp } = makeCounterDeps(['Note-001.png']);
    const context = { file: image(), activeFile: note() };
    for (let i = 0; i < 3; i++) {
      expect(await next(ffm)).toBe(2);
      expect(await ffm.previewCounter('{notename}-{counter:001}', context)).toBe(2);
      const preview = await ffm.previewFilename(counterPreset(), image(), note(), none) as any;
      expect(preview.parts).toEqual([{ text: 'Note', source: '{notename}' }, { text: '-' }, { text: '002', source: '{counter:001}' }]);
      expect(await vp.processTemplate('{counter:001}', context)).toBe('001');
    }
    expect((await save(ffm)).newFilename).toBe('Note-002.png');
  });

  it('3.36 images saved at the same time each take a number, until their names are freed', async () => {
    const { ffm, add } = makeCounterDeps(['Note-001.png']);
    const [first, second] = await Promise.all([save(ffm), save(ffm)]);
    expect([first.newFilename, second.newFilename].sort()).toEqual(['Note-002.png', 'Note-003.png']);
    expect(first.counterName).toBe(`images/${first.newFilename.replace('.png', '').toLowerCase()}`);
    // one is saved, the other failed: its number is free again
    add(first.newFilename);
    ffm.releaseCounterName(first.counterName!);
    ffm.releaseCounterName(second.counterName!);
    expect(await next(ffm)).toBe(first.newFilename === 'Note-002.png' ? 3 : 2);
  });

  it('3.37 the other variables are worked out once for every number tried', async () => {
    const { ffm } = makeCounterDeps(['Note-001.png']);
    const { newFilename } = await save(ffm, counterPreset('{randomHex:6}-{counter:01}'));
    expect(newFilename).toMatch(/^[0-9a-f]{6}-01\.png$/);
  });

  it('3.38 an extension typed in the template is taken off, as for other names', async () => {
    const { ffm } = makeCounterDeps(['Note-001.png']);
    expect((await save(ffm, counterPreset('{notename}-{counter:001}.png'))).newFilename).toBe('Note-002.png');
  });

  it('3.39 a template without {counter:N} has no number and reserves nothing', async () => {
    const { ffm } = makeCounterDeps();
    expect(await next(ffm, '{notename}')).toBeUndefined();
    expect((await save(ffm, counterPreset('{notename}'))).counterName).toBeUndefined();
  });

  it('3.41 a name cut to 250 characters before its counter is used as it is, without a search that never ends', async () => {
    // sanitizeFilename cuts a name to 250 characters, and here the counter with it, so every
    // number gives the same name, which the folder has already
    const cut = 'a'.repeat(250);
    const template = `${'a'.repeat(260)}-{counter:001}`;
    const { ffm } = makeCounterDeps([`${cut}.png`]);
    expect(await next(ffm, template)).toBe(1);
    expect(await ffm.previewCounter(template, { file: image(), activeFile: note() })).toBe(1);
    // two images saved at the same time, one of them holding the name while the other looks
    const [first, second] = await Promise.all([save(ffm, counterPreset(template)), save(ffm, counterPreset(template))]);
    expect([first.newFilename, second.newFilename]).toEqual([`${cut}.png`, `${cut}.png`]);
  });

  it('3.42 a name cut to 250 characters after its first digits ends the search too, on a name that is taken', async () => {
    // 249 characters, then one digit: 1 to 9 fit, and from 10 on the cut leaves only the first
    // digit, so every number gives one of the names 1 to 9, which the folder has
    const fixed = 'b'.repeat(249);
    const template = `${fixed}{counter:1}`;
    const { ffm } = makeCounterDeps(Array.from({ length: 9 }, (_, i) => `${fixed}${i + 1}.png`));
    const counter = await next(ffm, template);
    // one more than the 9 images, then one try for each of them, at most
    expect(counter).toBeLessThanOrEqual(19);
    // saving then handles the taken name as for any other template
    expect((await save(ffm, counterPreset(template, 'increment'))).newFilename).toMatch(new RegExp(`^${fixed}\\d\\.png$`));
  });

  it('3.43 a name cut after its first digits still gets a free number while there is one', async () => {
    const fixed = 'b'.repeat(249);
    const { ffm } = makeCounterDeps(Array.from({ length: 8 }, (_, i) => `${fixed}${i + 1}.png`));
    expect(await next(ffm, `${fixed}{counter:1}`)).toBe(9);
  });

  it('3.44 a name is freed again when working out the destination fails after reserving it', async () => {
    const { ffm } = makeCounterDeps();
    // "Add number suffix" asks the vault whether the name is taken, and here that fails
    (ffm as any).app.vault.adapter.exists = vi.fn(async () => { throw new Error('disk gone'); });
    await expect(save(ffm, counterPreset(undefined, 'increment'))).rejects.toThrow('disk gone');
    expect(await next(ffm)).toBe(1);
  });

  it.each([
    ['CUSTOM', { type: 'CUSTOM', name: 'C', customTemplate: 'Images/{counter:001}' }],
    ['SUBFOLDER', { type: 'SUBFOLDER', name: 'S' }],
  ] as const)('3.40 a %s folder template with {counter:N} is refused', async (_type, folder) => {
    const { ffm } = makeCounterDeps();
    (ffm as any).settings.subfolderTemplate = 'shots-{counter:01}';
    const result = ffm.validateFolderTemplate((folder as any).customTemplate ?? 'shots-{counter:01}', { file: image(), activeFile: note() }, folder.type === 'SUBFOLDER' ? 'note' : 'vault');
    expect(result.errors.join(' ')).toMatch(/Cannot use \{counter:0*1\} in a folder template/);
    await expect(ffm.determineDestination(image(), note(), none, counterPreset('{notename}'), folder as FolderPreset)).rejects.toThrow(/validation failed/i);
  });
});

// -----------------------------------------------------------------------------
// 1c) A name that starts with a dot (#395): Google Photos names a photo in its trash
// ".trashed-…", and Obsidian hides a file whose name starts with a dot
// -----------------------------------------------------------------------------
describe('FolderAndFilenameManagement names that start with a dot (#395)', () => {
  const note = () => fakeTFile({ path: 'Notes/Note.md', name: 'Note.md', basename: 'Note' });
  const trashed = (name = '.trashed-1767225600-IMG_0001.jpg') => new File([new Uint8Array([1])], name, { type: 'image/jpeg' });
  const none = { ...DEFAULT_SETTINGS.conversionPresets[0], outputFormat: 'NONE' } as ConversionPreset;
  const webp = { ...DEFAULT_SETTINGS.conversionPresets[0], outputFormat: 'WEBP' } as ConversionPreset;
  const preset = (customTemplate: string, extra: Partial<FilenamePreset> = {}): FilenamePreset => (
    { name: 'Preset', customTemplate, skipRenamePatterns: '', conflictResolution: 'increment', ...extra }
  );
  const images: FolderPreset = { type: 'CUSTOM', name: 'Images', customTemplate: 'Images' };
  const deps = () => {
    const app = fakeApp({ vault: fakeVault() }) as any;
    const settings = { ...DEFAULT_SETTINGS, folderPresets: [images], selectedFolderPreset: 'Images' } as any;
    const vp = new VariableProcessor(app, settings);
    return new FolderAndFilenameManagement(app, settings, new SupportedImageFormats(app), vp);
  };

  beforeEach(() => installMomentStub());

  it.each([
    [webp, 'trashed-1767225600-IMG_0001.webp'],
    [none, 'trashed-1767225600-IMG_0001.jpg'],
  ])('3.50 {imagename} saves it without the dot (%#)', async (conversion, want) => {
    const saved = await deps().determineDestination(trashed(), note(), conversion, preset('{imagename}'), images);
    expect(saved).toEqual({ destinationPath: 'Images', newFilename: want });
  });

  it('3.51 the name Google Photos gives, with no number in it, as in the report', async () => {
    const saved = await deps().determineDestination(trashed('.trashed-test.jpg'), note(), webp, preset('{imagename}'), images);
    expect(saved.newFilename).toBe('trashed-test.webp');
  });

  it('3.52 "Skip rename" keeps its name without the dot', async () => {
    const saved = await deps().determineDestination(trashed(), note(), none, preset('x-{imagename}', { skipRenamePatterns: '.trashed-*' }), images);
    expect(saved.newFilename).toBe('trashed-1767225600-IMG_0001.jpg');
  });

  it('3.53 {counter:N} numbers it without the dot', async () => {
    const ffm = deps();
    const saved = await ffm.determineDestination(trashed('.trashed-test.jpg'), note(), none, preset('{imagename}-{counter:01}'), images);
    expect(saved.newFilename).toBe('trashed-test-01.jpg');
    ffm.releaseCounterName(saved.counterName!);
  });

  it('3.54 a dot inside the template keeps the name it gives', async () => {
    const saved = await deps().determineDestination(trashed(), note(), webp, preset('{notename}-{imagename}'), images);
    expect(saved.newFilename).toBe('Note-.trashed-1767225600-IMG_0001.webp');
  });

  // #305: Obsidian hides a folder whose name starts with a dot, but plugins such as Unhide show
  // it, and people save their images there on purpose: a folder keeps the dots it is given
  it.each([
    ['.image', '.image'],
    ['Attachments/.{notename}.assets', 'Attachments/.Note.assets'],
    ['..hidden/images', '..hidden/images'],
  ])('3.56 the folder %s keeps its leading dots, and the image loses its own', async (customTemplate, want) => {
    const folder: FolderPreset = { type: 'CUSTOM', name: 'Hidden', customTemplate };
    const saved = await deps().determineDestination(trashed(), note(), webp, preset('{imagename}'), folder);
    expect(saved).toEqual({ destinationPath: want, newFilename: 'trashed-1767225600-IMG_0001.webp' });
  });

  it('3.57 a subfolder template keeps its leading dot, and the folder card shows it', async () => {
    const ffm = deps();
    (ffm as any).settings.subfolderTemplate = '.assets';
    const subfolder: FolderPreset = { type: 'SUBFOLDER', name: 'Sub' };
    expect((await ffm.determineDestination(trashed(), note(), webp, preset('{imagename}'), subfolder)).destinationPath).toBe('Notes/.assets');
    const custom: FolderPreset = { type: 'CUSTOM', name: 'Hidden', customTemplate: '.image/{notename}' };
    const preview = await ffm.previewDestinationDirectory(custom, trashed(), note()) as any;
    expect(preview.parts.map((part: any) => part.text).join('/')).toBe('.image/Note');
  });

  it('3.58 in a filename template, a folder keeps its dot and the image\'s name loses it', async () => {
    const saved = await deps().determineDestination(trashed(), note(), none, preset('.shots/.{imagename}'), images);
    expect(saved.newFilename).toBe('.shots/trashed-1767225600-IMG_0001.jpg');
  });

  it('3.59 a folder of dots alone is taken out of the path, not followed', async () => {
    // followed, "sub/.." would leave no "sub" in the name
    const saved = await deps().determineDestination(trashed(), note(), none, preset('sub/../{imagename}'), images);
    expect(saved).toEqual({ destinationPath: 'Images', newFilename: 'sub/trashed-1767225600-IMG_0001.jpg' });
  });

  it.each(['{imagename}', '{notename}-{imagename}', 'x-{imagename}'])(
    '3.55 the filename card shows the name saving gives, for %s',
    async (template) => {
      const ffm = deps();
      const skip = template === 'x-{imagename}' ? { skipRenamePatterns: '.trashed-*' } : {};
      const filenamePreset = preset(template, { conflictResolution: 'reuse', ...skip });
      const saved = await ffm.determineDestination(trashed(), note(), webp, filenamePreset, images);
      const preview = await ffm.previewFilename(filenamePreset, trashed(), note(), webp) as any;
      expect(preview.parts.map((part: any) => part.text).join('') + preview.extension).toBe(saved.newFilename);
    }
  );
});

// -----------------------------------------------------------------------------
// 2) Conflicts and rename/convert skip rules
// -----------------------------------------------------------------------------
describe('FolderAndFilenameManagement conflicts and rename/convert skip rules', () => {
  function makeFFMConflicts() {
    const app = fakeApp({ vault: fakeVault() }) as any;
    const supported = new SupportedImageFormats(app);
    const vp = new VariableProcessor(app, { ...DEFAULT_SETTINGS } as any);
    const ffm = new FolderAndFilenameManagement(app, { ...DEFAULT_SETTINGS } as any, supported, vp);
    return { app, ffm };
  }

  it('3.13 increment conflict resolution appends numeric suffix', async () => {
    const { app, ffm } = makeFFMConflicts();
    // Simulate existing file "dir/name.png" and then ask for conflict resolution
    (app.vault.adapter.exists as any).mockResolvedValueOnce(true); // name.png exists
    ;(app.vault.adapter.exists as any)
      .mockResolvedValueOnce(true)   // name-1.png exists
      .mockResolvedValueOnce(false); // name-2.png available

    const final = await ffm.handleNameConflicts('dir', 'name.png', 'increment');
    expect(final).toBe('name-2.png');
  });

  it('3.14 reuse conflict mode returns base unchanged', async () => {
    const { ffm } = makeFFMConflicts();
    const final = await ffm.handleNameConflicts('dir', 'name.png', 'reuse');
    expect(final).toBe('name.png');
  });

  it('3.15 skip rename patterns respected', () => {
    const { ffm } = makeFFMConflicts();
    const preset: FilenamePreset = { name: 'x', customTemplate: '{imagename}', skipRenamePatterns: '*.png,/^keep/', conflictResolution: 'increment' } as any;
    expect(ffm.shouldSkipRename('photo.png', preset)).toBe(true);
    expect(ffm.shouldSkipRename('keep-this.jpg', preset)).toBe(true);
    expect(ffm.shouldSkipRename('other.gif', preset)).toBe(false);
  });

  it('3.16 skip conversion patterns respected', () => {
    const { ffm } = makeFFMConflicts();
    const conv: ConversionPreset = { ...DEFAULT_SETTINGS.conversionPresets[0], skipConversionPatterns: 'r/\\.png$/' } as any;
    expect(ffm.shouldSkipConversion('image.png', conv)).toBe(true);
    expect(ffm.shouldSkipConversion('image.jpg', conv)).toBe(false);
  });
});

// -----------------------------------------------------------------------------
// 2.5) Ignore folder path patterns
// -----------------------------------------------------------------------------

describe('FolderAndFilenameManagement.matchesPathPatterns', () => {
  it('handles folder glob prefixes without matching root files', () => {
    const { ffm } = makeFFMGeneric();

    expect(ffm.matchesPathPatterns('2025-12-16-1769210898077.webp', '/_attachments/**')).toBe(false);
    expect(ffm.matchesPathPatterns('_attachments/Pasted image.webp', '/_attachments/**')).toBe(true);
    expect(ffm.matchesPathPatterns('_attachments/subfolder1/Pasted image.webp', '/_attachments/**')).toBe(true);
  });

  it('accepts leading ./ in ignore patterns and paths', () => {
    const { ffm } = makeFFMGeneric();

    expect(ffm.matchesPathPatterns('./_attachments/photo.webp', './_attachments/**')).toBe(true);
    expect(ffm.matchesPathPatterns('./photo.webp', './_attachments/**')).toBe(false);
  });

  it('preserves regex-style path patterns that start with /', () => {
    const { ffm } = makeFFMGeneric();

    expect(ffm.matchesPathPatterns('_attachments/photo.webp', '/^_attachments\//')).toBe(true);
    expect(ffm.matchesPathPatterns('photo.webp', '/^_attachments\//')).toBe(false);
  });
});

// -----------------------------------------------------------------------------
// 3) getImagePath resolution
// -----------------------------------------------------------------------------
describe('FolderAndFilenameManagement.getImagePath', () => {
  it('resolves direct vault path found via vault lookup', () => {
    const { ffm, image } = makeSutImagePath();
    const img = makeImg(image.path);
    expect(ffm.getImagePath(img)).toBe(image.path);
  });

  it('resolves real Obsidian app:// resource URLs with query to vault path', () => {
    const basePath = '/home/user/Vault';
    const { ffm, image } = makeSutImagePath({ basePath });
    const img = makeImg(makeRuntimeAppUrl(image.path, basePath, 123));
    expect(ffm.getImagePath(img)).toBe(image.path);
  });

  it('resolves absolute app:// OS path under basePath on Windows', async () => {
    await withPlatform('win32', () => {
      const { ffm, image } = makeSutImagePath({ basePath: 'C:/Vault' });
      const img = makeImg('app://obsidian/C:/Vault/Assets/image%20with%20spaces.png');
      expect(ffm.getImagePath(img)).toBe(image.path);
    });
  });

  it('resolves relative path from active note', () => {
    const { app, ffm, image } = makeSutImagePath();
    // Active note in Notes/Note.md; relative ../Assets/...
    (app.workspace as any).getActiveFile = () => ({
      path: 'Notes/Note.md',
      parent: { path: 'Notes' }
    }) as any;
    const img = makeImg('../Assets/image with spaces.png');
    expect(ffm.getImagePath(img)).toBe(image.path);
  });

  it('resolves real Obsidian app:// resource URLs for root-level files', () => {
    const basePath = '/home/user/Vault';
    const rootImage = fakeTFile({
      path: 'Screenshot 2026-05-17 111424.png',
      name: 'Screenshot 2026-05-17 111424.png',
      extension: 'png'
    });
    const { ffm } = makeSutImagePath({ basePath, extraFiles: [rootImage] });
    const img = makeImg(makeRuntimeAppUrl(rootImage.path, basePath, 1779014495226));
    expect(ffm.getImagePath(img)).toBe(rootImage.path);
  });

  it('handles Unicode filenames and percent-decoding for real Obsidian app:// resource URLs', () => {
    const basePath = '/home/user/Vault';
    const { ffm, unicode } = makeSutImagePath({ basePath, withUnicode: true });
    const img = makeImg(makeRuntimeAppUrl(unicode.path, basePath, 456));
    expect(ffm.getImagePath(img)).toBe(unicode.path);
  });

  it('returns null when path cannot be resolved', () => {
    const { ffm } = makeSutImagePath();
    const img = makeImg('missing.png');
    expect(ffm.getImagePath(img)).toBeNull();
  });

  it('does not throw for Windows-reserved link-only names and returns null', () => {
    const { ffm } = makeSutImagePath();
    const img = makeImg('CON.png');
    expect(ffm.getImagePath(img)).toBeNull();
  });
});

// -----------------------------------------------------------------------------
// 4) Sanitization and ensureFolderExists (creation path)
// -----------------------------------------------------------------------------
describe('FolderAndFilenameManagement sanitization and ensureFolderExists', () => {
  it('3.9 sanitizeFilename replaces invalids, handles reserved names, preserves trailing dots/underscores, truncates', () => {
    const { ffm } = makeFFMGeneric();
    expect(ffm.sanitizeFilename('  My/File\\Name??**.txt  ')).toBe('My_File_Name____.txt');
    expect(ffm.sanitizeFilename('CON')).toMatch(/^CON_?$/);
    // Leading dots removed; internal dots preserved; trailing dots removed by base sanitization then extension is appended back by caller if present.
    expect(ffm.sanitizeFilename('..hidden..file..')).toBe('hidden..file.');
    const long = `${'A'.repeat(300)}.txt`;
    const out = ffm.sanitizeFilename(long);
    expect(out.length).toBeLessThanOrEqual(250 + '.txt'.length);
  });

  it('3.21 combinePath behavior', () => {
    const { ffm } = makeFFMGeneric();
    expect(ffm.combinePath('/', 'name.png')).toBe('name.png');
    expect(ffm.combinePath('base', 'name.png')).toBe('base/name.png');
  });

  it('3.6–3.7 ensureFolderExists creates missing nested paths', async () => {
    const { app, ffm } = makeFFMGeneric();
    await ffm.ensureFolderExists('alpha/beta/gamma');
    expect(app.vault.createFolder).toHaveBeenCalled();
  });
});

// -----------------------------------------------------------------------------
// 5) Sanitization corpus
// -----------------------------------------------------------------------------
describe('FolderAndFilenameManagement.sanitizeFilename — corpus coverage', () => {
  it.each([
    ['image with spaces.png', 'image with spaces.png'],
    [' image with spaces .png ', 'image with spaces.png'], // trims leading/trailing spaces on base
    ['brackets[123].png', 'brackets[123].png'],
    ['(parentheses) & friends!.png', '(parentheses) & friends!.png'],
    ["rock'n'roll.png", "rock'n'roll.png"],
    ['percent%25.png', 'percent%25.png'],
    ['dollar$-at@-caret^.png', 'dollar$-at@-caret^.png'],
    ['plus+equals=.png', 'plus+equals=.png'],
    ['backtick`.png', 'backtick`.png'],
    ['a:b.png', 'a_b.png'],
    ['a*b.png', 'a_b.png'],
    ['a?b.png', 'a_b.png'],
    ['quote".png', 'quote_.png'],
    ['a<b.png', 'a_b.png'],
    ['a>b.png', 'a_b.png'],
    ['a|b.png', 'a_b.png'],
    ['..hidden..file..', 'hidden..file.'],
    ['CON', 'CON_'],
    ['NUL.txt', 'NUL_.txt'],
    ['LPT9', 'LPT9_'],
    ['COM1.png', 'COM1_.png'],
    ['café.png', 'café.png'],
    ['cafe\u0301.png', 'cafe\u0301.png'], // NFD stays as-is
    ['😀-emoji.png', '😀-emoji.png'],
    ['family-👨‍👩‍👧‍👦.jpg', 'family-👨‍👩‍👧‍👦.jpg'],
    ['nb\u00A0space.png', 'nb\u00A0space.png'],
  ])('sanitizes %s -> %s', (_in, expected) => {
    const { ffm } = makeFFMGeneric();
    expect(ffm.sanitizeFilename(_in)).toBe(expected);
  });
});

// -----------------------------------------------------------------------------
// 6) Template validation
// -----------------------------------------------------------------------------
describe('FolderAndFilenameManagement.validateTemplates delegates to VariableProcessor and throws on invalid', () => {
  it('3.23 throws Error and shows Notice when validation fails', async () => {
    const app = fakeApp({ vault: fakeVault() }) as any;
    const supported = new SupportedImageFormats(app);
    const settings = { ...DEFAULT_SETTINGS } as any;
    const vp = new VariableProcessor(app, settings);
    const ffm = new FolderAndFilenameManagement(app, settings, supported, vp);

    const activeRoot = fakeTFile({ path: 'Root.md', name: 'Root.md', basename: 'Root', parent: { path: '/', name: '/', parent: null, children: [] } as any });
    const file = new File([new Uint8Array([1])], 'x.png', { type: 'image/png' });
    const fname: FilenamePreset = { name: 'Custom', customTemplate: '{imagename}', skipRenamePatterns: '', conflictResolution: 'increment' };
    const folder: FolderPreset = { type: 'CUSTOM', name: 'Custom', customTemplate: 'x/{grandparentfolder}' };

    await expect(ffm.determineDestination(file, activeRoot as any, settings.conversionPresets[0] as any, fname, folder)).rejects.toThrow(/validation failed/i);
  });
});

// -----------------------------------------------------------------------------
// 7) ensureFolderExists — case sensitivity and creation
// -----------------------------------------------------------------------------
describe('FolderAndFilenameManagement.ensureFolderExists — case sensitivity and creation', () => {
  it('reuses existing folder with different case and does not create a new one', async () => {
    const { app, ffm } = makeFFMWithFoldersCase(['images']);
    await ffm.ensureFolderExists('Images');
    // Should not attempt to create 'Images'
    expect(app.vault.createFolder).not.toHaveBeenCalledWith('Images');
  });

  it('creates multi-level folders when not present (parents first)', async () => {
    const { app, ffm } = makeFFMWithFoldersCase([]);
    await ffm.ensureFolderExists('New/Sub/Path');
    expect(app.vault.createFolder).toHaveBeenCalledWith('New');
    expect(app.vault.createFolder).toHaveBeenCalledWith('New/Sub');
    expect(app.vault.createFolder).toHaveBeenCalledWith('New/Sub/Path');
  });
});

// -----------------------------------------------------------------------------
// 8) Additional sanitization cases
// -----------------------------------------------------------------------------
describe('FolderAndFilenameManagement.sanitizeFilename additional cases', () => {
  it('allows brackets and parentheses', () => {
    const { ffm } = makeFFMGeneric();
    expect(ffm.sanitizeFilename('brackets[1](test).png')).toBe('brackets[1](test).png');
  });

  it('replaces Windows-invalid characters with underscore', () => {
    const { ffm } = makeFFMGeneric();
    expect(ffm.sanitizeFilename('a:b*c?d"e<f>g|.png')).toBe('a_b_c_d_e_f_g_.png');
  });

  it('appends underscore for Windows-reserved base names', () => {
    const { ffm } = makeFFMGeneric();
    expect(ffm.sanitizeFilename('CON.png')).toBe('CON_.png');
    expect(ffm.sanitizeFilename('LPT1.jpg')).toBe('LPT1_.jpg');
  });

  it('trims leading/trailing spaces and dots from base', () => {
    const { ffm } = makeFFMGeneric();
    expect(ffm.sanitizeFilename('  file.png  ')).toBe('file.png');
    expect(ffm.sanitizeFilename('.hiddenfile.png')).toBe('hiddenfile.png');
    // #395: a leading dot does not start an extension, so a name with no other dot loses it too
    expect(ffm.sanitizeFilename('.hiddenfile')).toBe('hiddenfile');
    expect(ffm.sanitizeFilename('.trashed-test')).toBe('trashed-test');
    expect(ffm.sanitizeFilename('..png')).toBe('png');
    // nothing is left of a name of dots
    expect(ffm.sanitizeFilename('.')).toBe('');
    expect(ffm.sanitizeFilename('..')).toBe('');
    expect(ffm.sanitizeFilename('...')).toBe('');
    expect(ffm.sanitizeFilename('file..png')).toBe('file.png'); // trailing dots in base are trimmed, resulting in file.png
  });

  it('preserves internal multiple spaces and Unicode', () => {
    const { ffm } = makeFFMGeneric();
    expect(ffm.sanitizeFilename('many   spaces   inside.jpg')).toBe('many   spaces   inside.jpg');
    expect(ffm.sanitizeFilename('café.png')).toBe('café.png');
    expect(ffm.sanitizeFilename('中文-汉字-測試.png')).toBe('中文-汉字-測試.png');
    expect(ffm.sanitizeFilename('family-👨‍👩‍👧‍👦.jpg')).toBe('family-👨‍👩‍👧‍👦.jpg');
  });

  it('keeps non-breaking space U+00A0', () => {
    const { ffm } = makeFFMGeneric();
    expect(ffm.sanitizeFilename('nb\u00A0space.png')).toBe('nb\u00A0space.png');
  });
});

// -----------------------------------------------------------------------------
// 9) Platform and security specifics (Phase 9)
// -----------------------------------------------------------------------------

describe('FolderAndFilenameManagement — Platform/Security (Phase 9)', () => {
  it('25.1 Windows-style inputs normalized via processSubfolderVariables', async () => {
    installMomentStub();
    const { ffm } = makeFFMGeneric();
    const active = fakeTFile({ path: 'notes/n.md' });
    const file = new File([new Uint8Array([1])], 'x.png', { type: 'image/png' });

    // Mixed Windows/relative path with duplicate slashes
    const raw = 'C\\\\Temp\\imgs\\..\\..\\vault/Images//Final';
    const result = await ffm.processSubfolderVariables(raw, file, active as any);

    // Structure and normalization assertions
    expect(result.startsWith('/')).toBe(false);
    expect(result.includes('\\')).toBe(false);
    expect(result.includes('//')).toBe(false);
    expect(result).toContain('Temp');
    expect(result).toContain('imgs');
    expect(result).toContain('vault');
    expect(result).toContain('Images');
    expect(result).toContain('Final');
    // Drive colon sanitized
    expect(result.startsWith('C_')).toBe(true);
  });

  it('26.5 No-extension filenames: addCorrectExtension appends conversion extension', () => {
    const { ffm } = makeFFMGeneric();
    const file = new File([new Uint8Array([1])], 'image', { type: 'image/png' });
    const preset = { outputFormat: 'PNG', skipConversionPatterns: '' } as any;
    const out = (ffm as any).addCorrectExtension('output/name', file, preset);
    expect(out).toBe('output/name.png');
  });

  it.each([
    // [converted name, original name, expected]
    ['x.webp', 'x.png', 'x.png'],
    ['note-20260101.jpeg', 'IMG_0001.PNG', 'note-20260101.png'],
    ['a.b.webp', 'photo.jpg', 'a.b.jpg'],
    ['x.jpeg', 'x.jpg', 'x.jpg'],
    ['x.png', 'x.png', 'x.png'],
    ['x.webp', 'no-extension', 'x.webp'],
  ])('Given converted name %s and original %s, When the original is saved, Then its name is %s', (converted, original, expected) => {
    const { ffm } = makeFFMGeneric();
    const file = new File([new Uint8Array([1])], original, { type: 'image/png' });
    expect(ffm.getFilenameForOriginal(converted, file)).toBe(expected);
  });

  it('26.6 Very long filenames: sanitizeFilename truncates base and preserves extension', () => {
    const { ffm } = makeFFMGeneric();
    const longBase = 'A'.repeat(400);
    const out = ffm.sanitizeFilename(`${longBase}.png`);
    expect(out.endsWith('.png')).toBe(true);
    expect(out.length).toBeLessThanOrEqual(250 + '.png'.length);
  });

  it('25.2 POSIX inputs: forward slashes preserved; leading/trailing slashes trimmed', async () => {
    installMomentStub();
    const { ffm } = makeFFMGeneric();
    const active = fakeTFile({ path: 'notes/n.md' });
    const file = new File([new Uint8Array([1])], 'x.png', { type: 'image/png' });

    const raw = '/projects/assets//images/final/';
    const result = await ffm.processSubfolderVariables(raw, file, active as any);
    expect(result.startsWith('/')).toBe(false);
    expect(result.endsWith('/')).toBe(false);
    expect(result).toBe('projects/assets/images/final');
  });

  it('25.3 Linux real Obsidian app:// absolute path under base → vault-relative with POSIX separators', () => {
    const basePath = '/home/user/Vault';
    const appImage = fakeTFile({ path: 'Assets/img x.png', name: 'img x.png', extension: 'png' });
    const { ffm } = makeSutImagePath({ basePath, extraFiles: [appImage] });
    const img = makeImg(makeRuntimeAppUrl(appImage.path, basePath, 789));
    expect(ffm.getImagePath(img)).toBe(appImage.path);
  });

  it('27.1 Path traversal prevention: .. segments and leading / are normalized away', async () => {
    installMomentStub();
    const { ffm } = makeFFMGeneric();
    const active = fakeTFile({ path: 'notes/n.md' });
    const file = new File([new Uint8Array([1])], 'x.png', { type: 'image/png' });

    const raw = '../../../../../../etc/../notes/./../images/../final';
    const result = await ffm.processSubfolderVariables(raw, file, active as any);
    expect((result as string).startsWith('/')).toBe(false);
    expect(result.includes('..')).toBe(false);
    expect(result.includes('\\')).toBe(false);
  });

  it('27.5 Windows paths outside the vault base are returned unchanged', async () => {
    await withPlatform('win32', () => {
      const { ffm } = makeSutImagePath({ basePath: 'C:/Vault' });
      const img = makeImg('app://obsidian/C:/OtherVault/Assets/x.png');
      const result = ffm.getImagePath(img);
      expect(result).toBe('C:/OtherVault/Assets/x.png');
      expect((result as string).startsWith('/')).toBe(false);
    });
  });

  it('26.8 Deeply nested folders: ensureFolderExists creates all intermediate levels', async () => {
    const { app, ffm } = makeFFMGeneric();
    const deep = 'a/b/c/d/e/f/g/h/i/j/k';
    await ffm.ensureFolderExists(deep);
    const expectedLevels = [
      'a','a/b','a/b/c','a/b/c/d','a/b/c/d/e','a/b/c/d/e/f','a/b/c/d/e/f/g','a/b/c/d/e/f/g/h','a/b/c/d/e/f/g/h/i','a/b/c/d/e/f/g/h/i/j','a/b/c/d/e/f/g/h/i/j/k'
    ];
    for (const lvl of expectedLevels) {
      expect(app.vault.createFolder).toHaveBeenCalledWith(lvl);
    }
  });
});
