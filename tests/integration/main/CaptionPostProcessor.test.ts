/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import ImageConverterPlugin from '../../../src/main';
import { WEB_EMBED_CLASS } from '../../../src/ImageCaptionManager';
import { fakeApp, fakePluginManifest, fakeVault } from '../../factories/obsidian';

async function loadPlugin({ captions }: { captions: boolean }) {
  const workspace = {
    getActiveFile: vi.fn(() => null),
    getActiveViewOfType: vi.fn(() => null),
    onLayoutReady: vi.fn(),
    on: vi.fn((name: string, callback: unknown) => ({ name, callback })),
    off: vi.fn(),
    trigger: vi.fn(),
    getLeavesOfType: vi.fn(() => []),
    iterateAllLeaves: vi.fn(),
  };
  const app = fakeApp({ vault: fakeVault({ files: [] }), workspace: workspace as any });
  const plugin = new ImageConverterPlugin(app as any, fakePluginManifest({ id: 'image-converter', dir: '/plugins/image-converter' }));
  vi.spyOn(plugin as any, 'loadData').mockResolvedValue({
    enableImageCaptions: captions,
    isImageAlignmentEnabled: false,
    isImageResizeEnbaled: false,
    enableContextMenu: false,
  });
  await plugin.onload();
  return plugin as any;
}

describe('Web image captions in Reading view (#321): the Markdown post-processor', () => {
  const loaded: any[] = [];
  beforeEach(() => {
    document.body.innerHTML = '';
  });
  afterEach(() => {
    loaded.splice(0).forEach((plugin) => plugin.onunload());
  });
  const load = async (options: Parameters<typeof loadPlugin>[0]) => {
    const plugin = await loadPlugin(options);
    loaded.push(plugin);
    return plugin;
  };

  it('is registered with captions on, and puts a captioned web image in an embed', async () => {
    const plugin = await load({ captions: true });

    expect(plugin.markdownPostProcessors).toHaveLength(1);
    const section = document.createElement('div');
    const img = section.appendChild(document.createElement('p')).appendChild(document.createElement('img'));
    img.setAttribute('src', 'https://example.com/a.png');
    img.setAttribute('alt', 'Web caption');
    const markdown = '![Web caption](https://example.com/a.png)';
    plugin.markdownPostProcessors[0](section, { sourcePath: 'Notes/note.md', getSectionInfo: () => ({ text: markdown, lineStart: 0, lineEnd: 0 }) });

    expect(img.parentElement?.classList.contains(WEB_EMBED_CLASS)).toBe(true);
    expect(img.parentElement?.getAttribute('alt')).toBe('Web caption');
  });

  it('is not registered with captions off', async () => {
    const plugin = await load({ captions: false });

    expect(plugin.markdownPostProcessors).toHaveLength(0);
  });
});

describe('The image-captions-enabled class, which shows the captions', () => {
  afterEach(() => {
    document.body.classList.remove('image-captions-enabled');
  });

  it('is put on the main window with captions on, and taken off when the plugin unloads', async () => {
    const plugin = await loadPlugin({ captions: true });
    plugin.captionManager.refresh();
    expect(document.body.classList.contains('image-captions-enabled')).toBe(true);

    plugin.onunload();
    expect(document.body.classList.contains('image-captions-enabled')).toBe(false);
  });

  it('is taken off when the plugin loads with captions off, as an earlier version could leave it on', async () => {
    document.body.classList.add('image-captions-enabled');
    const plugin = await loadPlugin({ captions: false });

    expect(document.body.classList.contains('image-captions-enabled')).toBe(false);
    plugin.onunload();
  });
});
