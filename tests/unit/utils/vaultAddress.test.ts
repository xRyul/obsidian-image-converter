import { describe, it, expect } from 'vitest';
import type { DataAdapter } from 'obsidian';
import { diskPathInAddress, vaultAddressPrefix, vaultPathOfMobileAddress } from '../../../src/utils/vaultAddress';

const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/');
const ANDROID = 'http://localhost/_capacitor_file_/storage/emulated/0/Documents/Vault/';
const IOS = 'capacitor://localhost/_capacitor_file_/private/var/mobile/Documents/Vault/';
const DESKTOP = 'app://0123abcd/C:/Vault/';

/** An adapter whose addresses for vault files are the prefix, the path encoded, and the query */
const adapterAt = (prefix: string, query = '') =>
  ({ getResourcePath: (path: string) => `${prefix}${encodePath(path)}${query}` }) as unknown as DataAdapter;

describe('vaultAddressPrefix', () => {
  it.each([
    ['Android', ANDROID, ''],
    ['iOS', IOS, ''],
    ['the desktop', DESKTOP, '?1700000000000'],
  ])('gives what %s puts before the vault path, without the "?" part', (_name, prefix, query) => {
    expect(vaultAddressPrefix(adapterAt(prefix, query))).toBe(prefix);
  });

  it('is worked out again when the adapter gets another getResourcePath()', () => {
    const adapter = adapterAt(ANDROID);
    expect(vaultAddressPrefix(adapter)).toBe(ANDROID);
    adapter.getResourcePath = (path) => `${IOS}${encodePath(path)}`;
    expect(vaultAddressPrefix(adapter)).toBe(IOS);
  });

  it('is null for an adapter that gives no address', () => {
    expect(vaultAddressPrefix({} as DataAdapter)).toBeNull();
  });
});

describe('diskPathInAddress', () => {
  it.each([
    ['Android', ANDROID],
    ['iOS', IOS],
    ['the desktop', DESKTOP],
  ])('gives the path in an address of %s, decoded, with a "?" part or not', (_name, prefix) => {
    const adapter = adapterAt(prefix);
    const address = `${prefix}${encodePath('imgs/My photo #1 (é).png')}`;
    expect(diskPathInAddress(adapter, address)).toBe('imgs/My photo #1 (é).png');
    expect(diskPathInAddress(adapter, `${address}?1797000000000`)).toBe('imgs/My photo #1 (é).png');
  });

  it.each([
    'https://example.com/pic.png?w=1',
    'http://localhost:8080/pic.png',
    'http://localhost/_capacitor_file_/storage/emulated/0/Documents/Other/pic.png',
    'imgs/pic.png',
    'data:image/png;base64,AAAA',
    ANDROID,
  ])('is null for %s, which names no file of this vault', (src) => {
    expect(diskPathInAddress(adapterAt(ANDROID), src)).toBeNull();
  });
});

describe('vaultPathOfMobileAddress', () => {
  it('gives the vault path on the mobile apps, and leaves the desktop\'s addresses to its callers', () => {
    expect(vaultPathOfMobileAddress(adapterAt(ANDROID), `${ANDROID}imgs/pic.png?1797000000000`)).toBe('imgs/pic.png');
    expect(vaultPathOfMobileAddress(adapterAt(IOS), `${IOS}imgs/pic.png`)).toBe('imgs/pic.png');
    expect(vaultPathOfMobileAddress(adapterAt(DESKTOP), `${DESKTOP}imgs/pic.png`)).toBeNull();
  });
});
