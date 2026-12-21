/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument -- fakes of Obsidian's classes, as the other tests here use */
import { describe, it, expect, vi } from 'vitest';
import { FileSystemAdapter } from 'obsidian';
import ImageConverterPlugin from '../../../src/main';
import { ImageAlignmentManager } from '../../../src/ImageAlignmentManager';
import { SupportedImageFormats } from '../../../src/SupportedImageFormats';
import { fakeApp, fakeMetadataCache, fakeTFile, fakeVault, makeObsidianAppResourcePath } from '../../factories/obsidian';

/** Which image an alignment is saved for: the one aligned, renamed or shown, whatever its path is like. */

const NOTE = 'Notes/n1.md';
const BASE = '/home/me/Vault';

const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/');
// The address each app gives a file, from its name on disk
const desktop = (diskPath: string) => makeObsidianAppResourcePath(diskPath, { basePath: BASE });
const android = (diskPath: string) => `http://localhost/_capacitor_file_/storage/emulated/0/Documents/Vault/${encodePath(diskPath)}`;
const ios = (diskPath: string) => `capacitor://localhost/_capacitor_file_/private/var/mobile/Documents/Vault/${encodePath(diskPath)}`;

/**
 * A manager in a vault with these images, in the order Obsidian lists them, and a note showing them all.
 * onDisk: the names on disk that differ from the vault path, by vault path.
 */
async function setup(images: string[], { onDisk = {}, addressOf = desktop }: { onDisk?: Record<string, string>; addressOf?: (diskPath: string) => string } = {}) {
  const note = fakeTFile({ path: NOTE });
  const files = [note, ...images.map((path) => fakeTFile({ path }))];
  const text = images.map((path) => `![[${path}]]\n`).join('');
  const vault: any = fakeVault({ files });
  vault.cachedRead = vi.fn(async (file: { path: string }) => (file.path === NOTE ? text : ''));
  // Only the desktop's adapter is a FileSystemAdapter
  vault.adapter = Object.assign(addressOf === desktop ? Object.create(FileSystemAdapter.prototype) : {}, vault.adapter, {
    getBasePath: () => BASE,
    getResourcePath: (path: string) => addressOf(onDisk[path] ?? path),
  });
  const metadataCache: any = fakeMetadataCache({
    resolvedLinks: new Map([[NOTE, Object.fromEntries(images.map((path) => [path, 1]))]]),
  });
  metadataCache.getFirstLinkpathDest = (linkpath: string) => files.find((file) => file.path === linkpath) ?? null;
  const app: any = fakeApp({ vault, metadataCache });
  app.workspace.getActiveFile = vi.fn(() => note);
  const plugin: any = new ImageConverterPlugin(app, { id: 'image-converter', dir: '/plugins/image-converter' } as any);
  plugin.manifest = { id: 'image-converter', dir: '/plugins/image-converter' };
  plugin.settings = {
    isImageAlignmentEnabled: true,
    imageAlignmentDefaultAlignment: 'none',
    imageAlignmentCacheLocation: 'config',
    imageAlignmentCacheCleanupInterval: 0,
  };
  const manager = new ImageAlignmentManager(app, plugin, new SupportedImageFormats(app));
  plugin.ImageAlignmentManager = manager;
  await manager.initialize();

  const srcOf = (path: string) => String(vault.adapter.getResourcePath(path));
  return {
    manager,
    text,
    srcOf,
    /** The alignment an image shown at its address gets */
    shown: (path: string) => manager.getImageAlignment(NOTE, srcOf(path))?.position ?? 'none',
    /** What the right-click menu's Align does */
    align: async (path: string, align: 'left' | 'center' | 'right') => {
      const img = document.body.createEl('img', { attr: { src: srcOf(path) } });
      await (manager as any).imageAlignment.updateImageAlignment(img, { align, wrap: false });
    },
    /** What Obsidian does as an image is renamed: the vault has the new path when the event comes */
    rename: async (path: string, newPath: string) => {
      const file: any = files.find((item) => item.path === path);
      file.path = newPath;
      file.name = newPath.split('/').pop();
      const [, handler] = vault.on.mock.calls.find((call: any[]) => call[0] === 'rename');
      await handler(file, path);
    },
  };
}

/** The key of a path as it is written, from a vault with no images, so no file is found for it */
async function keyOf(path: string): Promise<string> {
  const { manager } = await setup([]);
  return manager.getImageHash(NOTE, path);
}

// The plugin looked an image's vault path up among the vault's files again, and took the first file whose path
// ends with it. Obsidian lists the last top-level folder's files first, so "notes/imgs/a.png" came before
// "imgs/a.png". A match needed no "/", so "11.png" was taken for "1.png".
describe.each([
  ['the same folders inside another folder', 'imgs/a.png', 'notes/imgs/a.png'],
  ['a name the other name ends with', '1.png', '11.png'],
  ['a name in the vault\'s root, and the same name in a folder', 'a.png', 'imgs/a.png'],
])('two images, one\'s path ending with the other\'s: %s', (_label, short, long) => {
  it('saves an alignment set from the menu for the image it was set on', async () => {
    const { align, shown } = await setup([long, short]);
    await align(short, 'left');
    expect([shown(short), shown(long)]).toEqual(['left', 'none']);
    await align(long, 'right');
    expect([shown(short), shown(long)]).toEqual(['left', 'right']);
  });

  it('saves the default alignment for the image that gets it, drawn or pasted', async () => {
    const drawn = await setup([long, short]);
    await drawn.manager.ensureDefaultAlignment(NOTE, drawn.srcOf(short), 'center');
    expect([drawn.shown(short), drawn.shown(long)]).toEqual(['center', 'none']);
    // A paste gives the saved image's vault path
    const pasted = await setup([long, short]);
    await pasted.manager.ensureDefaultAlignment(NOTE, short, 'center');
    expect([pasted.shown(short), pasted.shown(long)]).toEqual(['center', 'none']);
  });

  it('removes the alignment of the image asked for', async () => {
    const { manager, align, shown, srcOf } = await setup([long, short]);
    await align(short, 'left');
    await align(long, 'right');
    await manager.removeImageFromCache(NOTE, srcOf(short));
    expect([shown(short), shown(long)]).toEqual(['none', 'right']);
  });

  it.each([
    ['listed after the other', [long, short]],
    ['listed before the other', [short, long]],
  ])('keeps each one\'s own alignment when the first is renamed, %s', async (_order, images) => {
    const { manager, rename, shown } = await setup(images);
    // Put under each one's own key, so this checks the rename alone, not the save
    manager.cache = {
      [NOTE]: {
        [await keyOf(short)]: { position: 'left', wrap: false },
        [await keyOf(long)]: { position: 'right', wrap: false },
      },
    };
    expect([shown(short), shown(long)]).toEqual(['left', 'right']);
    await rename(short, 'renamed.png');
    expect([shown('renamed.png'), shown(long)]).toEqual(['left', 'right']);
  });

  it('leaves the other image\'s alignment alone when the renamed image has none', async () => {
    const { manager, rename, shown } = await setup([long, short]);
    manager.cache = { [NOTE]: { [await keyOf(long)]: { position: 'right', wrap: false } } };
    await rename(short, 'renamed.png');
    expect([shown('renamed.png'), shown(long)]).toEqual(['none', 'right']);
  });
});

describe('an image given by its name or the end of its path, as the resizer gives it', () => {
  it('is the file of that name, not one whose name ends with it', async () => {
    const { manager } = await setup(['imgs/11.png', 'imgs/1.png']);
    expect(manager.getRelativePath('1.png')).toBe('imgs/1.png');
    expect(manager.getRelativePath('imgs/1.png')).toBe('imgs/1.png');
  });

  it('is left as it is when no file has it', async () => {
    const { manager } = await setup(['imgs/11.png']);
    expect(manager.getRelativePath('1.png')).toBe('1.png');
  });
});

// Linux and macOS allow a "?" in a name. The menu saved such an image's alignment under its path up to the "?",
// and an image drawn at its address, where the "?" is encoded, was looked up under the whole path.
it('shows and keeps an alignment set on an image with a question mark in its name', async () => {
  const path = 'imgs/what?.png';
  const { manager, align, shown, srcOf, text } = await setup(['imgs/plain.png', path]);
  expect(srcOf(path)).toContain('what%3F.png?');
  await align(path, 'right');
  expect(shown(path)).toBe('right');
  await manager.cleanCache();
  await manager.validateNoteCache(NOTE, text);
  expect(shown(path)).toBe('right');
});

// Obsidian tidies vault paths: a non-breaking space becomes a space, and an accent stored as a character of its own
// joins its letter. An image's address has its name on disk. The plugin saved an alignment under the name on disk,
// and the cleanup and the check of the open note's links, which go by vault paths, deleted it.
describe.each([
  ['desktop', desktop],
  ['Android', android],
  ['iOS', ios],
])('an image whose name on disk differs from its vault path, with the %s app\'s addresses', (_app, addressOf) => {
  const shot = 'imgs/Screenshot 2026-12-21 at 3.14.50 PM.png';
  const cafe = 'imgs/caf\u00E9.png';
  const folder = 'pi\u00F1ata pics/a.png';
  const images = [shot, cafe, folder];
  const onDisk = {
    // As macOS names a screenshot: a narrow non-breaking space before "PM"
    [shot]: 'imgs/Screenshot 2026-12-21 at 3.14.50\u202FPM.png',
    // The accent stored as a character of its own
    [cafe]: 'imgs/cafe\u0301.png',
    // A non-breaking space and an accent in the folder's name
    [folder]: 'pin\u0303ata\u00A0pics/a.png',
  };

  it.each(images)('is keyed by its vault path: %s', async (path) => {
    const { manager, srcOf } = await setup(images, { onDisk, addressOf });
    expect(srcOf(path)).not.toContain(encodePath(path));
    expect(manager.getRelativePath(srcOf(path))).toBe(path);
  });

  it('keeps its alignment at the cleanup and when the open note\'s links are checked', async () => {
    const { manager, align, shown, text } = await setup(images, { onDisk, addressOf });
    for (const path of images) await align(path, 'right');
    await manager.cleanCache();
    expect(images.map(shown)).toEqual(['right', 'right', 'right']);
    await manager.validateNoteCache(NOTE, text);
    expect(images.map(shown)).toEqual(['right', 'right', 'right']);
  });

  it('keeps its alignment when it is renamed', async () => {
    const { align, rename, shown } = await setup(images, { onDisk, addressOf });
    await align(shot, 'center');
    await rename(shot, 'imgs/shot.png');
    expect(shown('imgs/shot.png')).toBe('center');
  });

  it('is found by its name on disk, as the resizer reads it from the address', async () => {
    const { manager } = await setup(images, { onDisk, addressOf });
    expect(manager.getRelativePath(onDisk[cafe].split('/')[1])).toBe(cafe);
  });

  describe.each([
    ['the name on disk', (diskPath: string) => diskPath],
    // They kept the separator after the vault folder
    ['"/" + the name on disk, as versions before 1.4.10 did on Windows', (diskPath: string) => `/${diskPath}`],
  ])('an alignment an older version saved under %s', (_key, olderKeyPath) => {
    const saved = { position: 'left', width: '', height: '', wrap: true } as const;
    const setupOlder = async () => {
      const vault = await setup(images, { onDisk, addressOf });
      vault.manager.cache = { [NOTE]: { [await keyOf(olderKeyPath(onDisk[shot]))]: { ...saved } } };
      return vault;
    };

    it('is still shown', async () => {
      const { shown } = await setupOlder();
      expect(shown(shot)).toBe('left');
    });

    it('is kept when the open note\'s links are checked, and moved to the vault path\'s key by the cleanup', async () => {
      const { manager, shown, text } = await setupOlder();
      await manager.validateNoteCache(NOTE, text);
      expect(shown(shot)).toBe('left');
      await manager.cleanCache();
      expect(manager.getCache()[NOTE]).toEqual({ [await keyOf(shot)]: saved });
    });
  });
});
