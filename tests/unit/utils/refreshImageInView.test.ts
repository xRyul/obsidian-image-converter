/**
 * Unit tests for the helper that loads a saved image again in the open note
 * without reloading the note.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { MarkdownView, type App, type Vault } from 'obsidian';

import { forgetSavedImageAddresses, refreshImageInView } from '../../../src/utils/refreshImageInView';
import { fakeApp, fakeAppWithResourcePath, fakeTFile, fakeVault, fakeWorkspace, makeObsidianAppResourcePath } from '../../factories/obsidian';

const NOW = 1800000000000;

/**
 * The address Obsidian's mobile apps give a vault file, as their adapter's
 * getResourcePath() makes it: each part of the path encoded, and no "?" part.
 */
function mobileAddress(path: string): string {
  return `http://localhost/_capacitor_file_/storage/emulated/0/Documents/Vault/${path.split('/').map(encodeURIComponent).join('/')}`;
}

/** The mobile apps' adapter: getResourcePath() on its prototype, as in Obsidian. */
class MobileAdapter {
  getResourcePath(normalizedPath: string): string {
    return mobileAddress(normalizedPath);
  }
}

/** The desktop app's adapter, whose addresses end in ?<modified time>. */
class DesktopAdapter {
  getResourcePath(normalizedPath: string): string {
    return makeObsidianAppResourcePath(normalizedPath);
  }
}

/** An active note view that shows an `<img>` for each address. */
function makeView(addresses: string[]): MarkdownView {
  const view = new MarkdownView({} as any);
  const containerEl = document.createElement('div');
  for (const address of addresses) {
    const img = document.createElement('img');
    img.src = address;
    containerEl.appendChild(img);
  }
  (view as any).containerEl = containerEl;
  return view;
}

function imageAddresses(view: MarkdownView): string[] {
  return Array.from(view.containerEl.querySelectorAll('img')).map((img) => img.src);
}

function setup(addresses: string[], activeView?: MarkdownView | null) {
  const view = makeView(addresses);
  const workspace = fakeWorkspace({ activeView: activeView === undefined ? view : activeView });
  if (activeView === null) {
    (workspace.getActiveViewOfType as any) = vi.fn(() => null);
  }
  const { app } = fakeAppWithResourcePath({ workspace });
  return { app: app as App, view };
}

/**
 * An app whose vault gives the mobile apps' addresses, through its adapter as
 * Obsidian's vault does, with an active note showing an `<img>` for each address.
 */
function setupWithAdapter<A extends MobileAdapter | DesktopAdapter>(adapter: A, addresses: string[], activeView?: MarkdownView | null) {
  const view = makeView(addresses);
  const workspace = fakeWorkspace({ activeView: activeView === undefined ? view : activeView });
  if (activeView === null) {
    Object.assign(workspace, { getActiveViewOfType: vi.fn(() => null) });
  }
  const vault = {
    ...fakeVault(),
    adapter,
    getResourcePath: (file: { path: string }) => vault.adapter.getResourcePath(file.path),
  };
  const app = fakeApp({ vault: vault as unknown as Vault, workspace }) as App;
  return { app, view, adapter };
}

const setupMobile = (addresses: string[], activeView?: MarkdownView | null) => setupWithAdapter(new MobileAdapter(), addresses, activeView);

describe('refreshImageInView', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('gives each <img> of the saved file a new time after the "?"', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const file = fakeTFile({ path: 'attachments/photo.png' });
    const address = makeObsidianAppResourcePath(file.path);
    const { app, view } = setup([address, address]);

    refreshImageInView(app, file);

    const expected = makeObsidianAppResourcePath(file.path, { mtime: NOW });
    expect(imageAddresses(view)).toEqual([expected, expected]);
  });

  it('finds a file whose name has a space, "#" or "%"', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const file = fakeTFile({ path: 'notes/Pasted image #1 100%.png' });
    const { app, view } = setup([makeObsidianAppResourcePath(file.path)]);

    refreshImageInView(app, file);

    expect(imageAddresses(view)).toEqual([makeObsidianAppResourcePath(file.path, { mtime: NOW })]);
  });

  it('leaves other images alone, also when their path ends with the same name', () => {
    const file = fakeTFile({ path: 'photo.png' });
    const others = [
      makeObsidianAppResourcePath('sub/photo.png'),
      makeObsidianAppResourcePath('my photo.png'),
      'https://example.com/photo.png',
      'data:image/png;base64,iVBORw0KGgo=',
    ];
    const { app, view } = setup(others);
    const before = imageAddresses(view);

    refreshImageInView(app, file);

    expect(imageAddresses(view)).toEqual(before);
  });

  it('changes no <img> when no note is active', () => {
    const file = fakeTFile({ path: 'photo.png' });
    const { app } = setup([], null);

    expect(() => refreshImageInView(app, file)).not.toThrow();
  });

  it("leaves the desktop's addresses, which end in ?<modified time>, as Obsidian gives them", () => {
    const file = fakeTFile({ path: 'photo.png' });
    const { app, adapter } = setupWithAdapter(new DesktopAdapter(), [makeObsidianAppResourcePath(file.path)]);

    refreshImageInView(app, file);

    expect(Object.hasOwn(adapter, 'getResourcePath')).toBe(false);
    expect(app.vault.getResourcePath(file)).toBe(makeObsidianAppResourcePath(file.path));
  });

  describe("on the mobile apps, whose addresses have no '?' part (#384)", () => {
    it('gives the <img> shown the address with the time of the save', () => {
      vi.useFakeTimers();
      vi.setSystemTime(NOW);
      const file = fakeTFile({ path: 'attachments/Pasted image 1.png' });
      const { app, view } = setupMobile([mobileAddress(file.path)]);

      refreshImageInView(app, file);

      expect(imageAddresses(view)).toEqual([`${mobileAddress(file.path)}?${NOW}`]);
      forgetSavedImageAddresses(app);
    });

    it('gives the file that address for the <img> elements Obsidian draws later, as the one shown has', () => {
      vi.useFakeTimers();
      vi.setSystemTime(NOW);
      const file = fakeTFile({ path: 'attachments/photo.png' });
      const { app, view } = setupMobile([mobileAddress(file.path)]);

      refreshImageInView(app, file);

      expect(app.vault.getResourcePath(file)).toBe(`${mobileAddress(file.path)}?${NOW}`);
      expect(app.vault.adapter.getResourcePath(file.path)).toBe(imageAddresses(view)[0]);
      forgetSavedImageAddresses(app);
    });

    it('also when no note is active', () => {
      vi.useFakeTimers();
      vi.setSystemTime(NOW);
      const file = fakeTFile({ path: 'photo.png' });
      const { app } = setupMobile([], null);

      refreshImageInView(app, file);

      expect(app.vault.getResourcePath(file)).toBe(`${mobileAddress(file.path)}?${NOW}`);
      forgetSavedImageAddresses(app);
    });

    it('gives the file a new address at each save, and the <img> shown the same', () => {
      vi.useFakeTimers();
      vi.setSystemTime(NOW);
      const file = fakeTFile({ path: 'photo.png' });
      const { app, view } = setupMobile([mobileAddress(file.path)]);

      refreshImageInView(app, file);
      vi.setSystemTime(NOW + 5000);
      refreshImageInView(app, file);

      const expected = `${mobileAddress(file.path)}?${NOW + 5000}`;
      expect(app.vault.getResourcePath(file)).toBe(expected);
      expect(imageAddresses(view)).toEqual([expected]);
      forgetSavedImageAddresses(app);
    });

    it("leaves other files' addresses as they were, also when their path ends with the same name", () => {
      const file = fakeTFile({ path: 'photo.png' });
      const { app, view } = setupMobile([mobileAddress('sub/photo.png'), mobileAddress('my photo.png')]);
      const before = imageAddresses(view);

      refreshImageInView(app, file);

      expect(imageAddresses(view)).toEqual(before);
      expect(app.vault.adapter.getResourcePath('sub/photo.png')).toBe(mobileAddress('sub/photo.png'));
      expect(app.vault.adapter.getResourcePath('my photo.png')).toBe(mobileAddress('my photo.png'));
      forgetSavedImageAddresses(app);
    });

    it("gives the adapter its own getResourcePath() back when the plugin unloads, and the file's address loses the '?'", () => {
      const file = fakeTFile({ path: 'photo.png' });
      const { app, adapter } = setupMobile([mobileAddress(file.path)]);

      refreshImageInView(app, file);
      expect(Object.hasOwn(adapter, 'getResourcePath')).toBe(true);
      forgetSavedImageAddresses(app);

      expect(Object.hasOwn(adapter, 'getResourcePath')).toBe(false);
      expect(app.vault.getResourcePath(file)).toBe(mobileAddress(file.path));
    });

    it("leaves another plugin's wrapper, made after the save, when the plugin unloads, and adds no '?' through it", () => {
      const file = fakeTFile({ path: 'photo.png' });
      const { app, adapter } = setupMobile([mobileAddress(file.path)]);
      refreshImageInView(app, file);
      const ours = adapter.getResourcePath.bind(adapter);
      const theirs = vi.fn((normalizedPath: string): string => ours(normalizedPath));
      adapter.getResourcePath = theirs;

      forgetSavedImageAddresses(app);

      expect(app.vault.getResourcePath(file)).toBe(mobileAddress(file.path));
      expect(theirs).toHaveBeenCalledWith(file.path);
    });

    it('wraps getResourcePath() again after the plugin loads again', () => {
      vi.useFakeTimers();
      vi.setSystemTime(NOW);
      const file = fakeTFile({ path: 'photo.png' });
      const { app } = setupMobile([mobileAddress(file.path)]);
      refreshImageInView(app, file);
      forgetSavedImageAddresses(app);

      refreshImageInView(app, file);

      expect(app.vault.getResourcePath(file)).toBe(`${mobileAddress(file.path)}?${NOW}`);
      forgetSavedImageAddresses(app);
    });
  });
});
