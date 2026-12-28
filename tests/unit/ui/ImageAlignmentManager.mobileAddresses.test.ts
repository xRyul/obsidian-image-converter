/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument -- fakes of Obsidian's classes, as the other tests here use */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import ImageConverterPlugin from '../../../src/main';
import { ImageAlignmentManager } from '../../../src/ImageAlignmentManager';
import { SupportedImageFormats } from '../../../src/SupportedImageFormats';
import { fakeApp, fakeMetadataCache, fakeTFile, fakeVault } from '../../factories/obsidian';

/**
 * Alignments with the mobile apps' image addresses. A phone draws a vault image at an address of its own,
 * each part of the path encoded: Android's http://localhost/_capacitor_file_/…, iOS's
 * capacitor://localhost/_capacitor_file_/…. The plugin saved a phone's alignments under that address: it
 * took Android's for a web image's URL, and found no vault path in iOS's. So an alignment set on a computer,
 * saved for the image's vault path, never showed on a phone, and one set on a phone matched no image at the
 * cleanup or when the open note's links were checked, which deleted it.
 */

const NOTE = 'Notes/n1.md';
const PIC = 'imgs/pic.png';
const SPACED = 'imgs/My photo é.png';
const WEB = 'https://example.com/w.png';
const TEXT = `![[${PIC}]]\n![](${encodeURI(SPACED)})\n![](${WEB})\n`;

const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/');
// The address each app gives a vault file, as its adapter's getResourcePath() makes it
const PHONES: [string, (path: string) => string][] = [
  ['Android', (path) => `http://localhost/_capacitor_file_/storage/emulated/0/Documents/Vault/${encodePath(path)}`],
  ['iOS', (path) => `capacitor://localhost/_capacitor_file_/private/var/mobile/Library/Mobile%20Documents/iCloud~md~obsidian/Documents/Vault/${encodePath(path)}`],
];

/** A manager in a vault with a note showing PIC, SPACED and a web image. addressOf: the phone's addresses */
function setup(addressOf?: (path: string) => string) {
  const files = [NOTE, PIC, SPACED].map((path) => fakeTFile({ path }));
  const vault: any = fakeVault({ files, fileContents: new Map([[NOTE, TEXT]]) });
  vault.cachedRead = vi.fn(async (file: { path: string }) => (file.path === NOTE ? TEXT : ''));
  if (addressOf) vault.adapter.getResourcePath = (path: string) => addressOf(path);
  const metadataCache: any = fakeMetadataCache({ resolvedLinks: new Map([[NOTE, { [PIC]: 1, [SPACED]: 1 }]]) });
  metadataCache.getFirstLinkpathDest = (linkpath: string) => files.find((file) => file.path === linkpath) ?? null;
  const app: any = fakeApp({ vault, metadataCache });
  // The note's tab, which is the page here
  app.workspace.iterateAllLeaves = (callback: (leaf: any) => void) => callback({ view: { containerEl: document.body, file: files[0] } });
  const plugin: any = new ImageConverterPlugin(app, { id: 'image-converter', dir: '/plugins/image-converter' } as any);
  plugin.manifest = { id: 'image-converter', dir: '/plugins/image-converter' };
  plugin.settings = {
    isImageAlignmentEnabled: true,
    imageAlignmentDefaultAlignment: 'none',
    imageAlignmentCacheLocation: 'config',
    imageAlignmentCacheCleanupInterval: 0,
  };
  return { manager: new ImageAlignmentManager(app, plugin, new SupportedImageFormats(app)), vault };
}

const saved = { position: 'right', width: '', height: '', wrap: true } as const;

describe.each(PHONES)('alignments with the %s app\'s image addresses', (_app, addressOf) => {
  let manager: ImageAlignmentManager;

  beforeEach(() => {
    ({ manager } = setup(addressOf));
  });

  it('keys an image by its vault path, not by the address the phone draws it at', () => {
    expect(manager.getRelativePath(addressOf(PIC))).toBe(PIC);
    expect(manager.getRelativePath(addressOf(SPACED))).toBe(SPACED);
    // After a dialog saves over an image, the #384 fix gives its address a "?" part
    expect(manager.getRelativePath(`${addressOf(PIC)}?1797861442094`)).toBe(PIC);
  });

  it('keeps a web image keyed by its URL and a data: URL by itself', () => {
    expect(manager.getRelativePath(WEB)).toBe(WEB);
    expect(manager.getRelativePath('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
  });

  it('shows an alignment set on a computer', async () => {
    await manager.saveImageAlignmentToCache(NOTE, PIC, 'right', '', '', true);
    await manager.saveImageAlignmentToCache(NOTE, SPACED, 'center', '', '', false);
    expect(manager.getImageAlignment(NOTE, addressOf(PIC))).toMatchObject({ position: 'right', wrap: true });
    expect(manager.getImageAlignment(NOTE, addressOf(SPACED))).toMatchObject({ position: 'center', wrap: false });
  });

  it('saves an alignment set on the phone where a computer finds it', async () => {
    await manager.saveImageAlignmentToCache(NOTE, addressOf(SPACED), 'left', '', '', true);
    const { manager: computer } = setup();
    computer.cache = JSON.parse(JSON.stringify(manager.getCache()));
    expect(computer.getImageAlignment(NOTE, SPACED)).toMatchObject({ position: 'left', wrap: true });
  });

  it('keeps an alignment set on the phone at the cleanup and when the open note\'s links are checked', async () => {
    await manager.saveImageAlignmentToCache(NOTE, addressOf(PIC), 'left', '', '', true);
    await manager.saveImageAlignmentToCache(NOTE, addressOf(SPACED), 'center', '', '', false);
    await manager.cleanCache();
    await manager.validateNoteCache(NOTE, TEXT);
    expect(manager.getImageAlignment(NOTE, addressOf(PIC))).toMatchObject({ position: 'left', wrap: true });
    expect(manager.getImageAlignment(NOTE, addressOf(SPACED))).toMatchObject({ position: 'center', wrap: false });
  });

  it('aligns an image the phone draws, from an alignment set on a computer', async () => {
    await manager.saveImageAlignmentToCache(NOTE, PIC, 'right', '', '', true);
    document.body.innerHTML = '';
    const container = document.body.createDiv({ cls: 'markdown-preview-view' });
    const embed = container.createEl('div', { cls: 'internal-embed image-embed', attr: { src: PIC } });
    const img = embed.createEl('img', { attr: { src: addressOf(PIC) } });
    await manager.applyAlignmentsToNote(NOTE);
    expect(img.classList.contains('image-position-right')).toBe(true);
    expect(embed.classList.contains('image-wrap')).toBe(true);
  });

  describe('an alignment an older version saved on the phone, under the image\'s address', () => {
    // The key older versions gave it: a computer's getRelativePath() keys the address as they did
    const olderKey = () => setup().manager.getImageHash(NOTE, addressOf(PIC));

    beforeEach(() => {
      expect(olderKey()).not.toBe(manager.getImageHash(NOTE, PIC));
      manager.cache = { [NOTE]: { [olderKey()]: { ...saved } } };
    });

    it('is still shown on that phone', () => {
      expect(manager.getImageAlignment(NOTE, addressOf(PIC))).toMatchObject({ position: 'right', wrap: true });
    });

    it('is kept when the open note\'s links are checked, and moved to the vault path\'s key by the cleanup', async () => {
      await manager.validateNoteCache(NOTE, TEXT);
      expect(manager.getImageAlignment(NOTE, addressOf(PIC))).toMatchObject({ position: 'right', wrap: true });
      await manager.cleanCache();
      expect(manager.getCache()[NOTE]).toEqual({ [manager.getImageHash(NOTE, PIC)]: saved });
    });

    it('is found and moved with a "?" part in the address, as the #384 fix gives a saved image\'s', async () => {
      const withQuery = (path: string) => `${addressOf(path)}?1797861442094`;
      const { manager: phone } = setup(withQuery);
      phone.cache = { [NOTE]: { [setup().manager.getImageHash(NOTE, withQuery(PIC))]: { ...saved } } };
      expect(phone.getImageAlignment(NOTE, withQuery(PIC))).toMatchObject({ position: 'right', wrap: true });
      await phone.cleanCache();
      expect(phone.getCache()[NOTE]).toEqual({ [phone.getImageHash(NOTE, PIC)]: saved });
    });

    it('is replaced, not kept beside, when the image is aligned again', async () => {
      await manager.saveImageAlignmentToCache(NOTE, addressOf(PIC), 'left', '', '', false);
      expect(Object.keys(manager.getCache()[NOTE])).toEqual([manager.getImageHash(NOTE, PIC)]);
      expect(manager.getImageAlignment(NOTE, addressOf(PIC))).toMatchObject({ position: 'left', wrap: false });
    });
  });
});

describe('alignments on a computer', () => {
  it('looks for no phone address key, whose address would be a file\'s on this computer', () => {
    const { manager, vault } = setup();
    expect(vault.adapter.getResourcePath(PIC)).toMatch(/^app:\/\//);
    // Only the older Windows key: neither the image's app:// address nor a name on disk that is the vault path's
    expect((manager as any).olderKeyPaths(PIC)).toEqual([`/${PIC}`]);
  });
});
