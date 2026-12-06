/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unused-vars */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import ImageConverterPlugin from '../../../src/main';
import { ImageCaptionManager, IMAGE_LOADED_CLASS, NO_CAPTION_CLASS } from '../../../src/ImageCaptionManager';
import { fakeApp, fakePluginManifest } from '../../factories/obsidian';

function setupEmbed(alt: string, src: string, inCallout = false, presetEmbedAlt = !inCallout) {
  document.body.innerHTML = '';
  const container = document.createElement('div');
  container.className = 'markdown-preview-view';
  const parent = inCallout ? (container as any).createDiv('callout') : container;
  const embed = document.createElement('div');
  embed.className = 'internal-embed image-embed';
  embed.setAttribute('src', src);
  if (presetEmbedAlt) {
    // In Obsidian, the embed element often carries the caption via alt for non-callout renders.
    embed.setAttribute('alt', alt);
  }
  const img = document.createElement('img');
  img.setAttribute('alt', alt);
  embed.appendChild(img);
  parent.appendChild(embed);
  document.body.appendChild(container);
  return { container, parent, embed, img };
}

/**
 * Consolidated ImageCaptionManager integration tests (15.1–15.10)
 * Phases belong in the plan; filenames reflect behavior-centric structure.
 */

describe('ImageCaptionManager (integration)', () => {
  let plugin: any;

  // Each manager a test makes is cleaned up after it. One left behind keeps observing document.body,
  // where the active view's content is in these tests, and processes the next tests' embeds too
  const managers: ImageCaptionManager[] = [];
  const makeManager = () => {
    const manager = new ImageCaptionManager(plugin);
    managers.push(manager);
    return manager;
  };
  afterEach(() => {
    managers.splice(0).forEach((manager) => manager.cleanup());
  });

  beforeEach(() => {
    const app = fakeApp();
    plugin = new ImageConverterPlugin(app as any, fakePluginManifest());
    plugin.settings = {
      enableImageCaptions: true,
      skipCaptionExtensions: '',
      captionFontSize: '12px',
      captionColor: '#000',
      captionFontStyle: 'italic',
      captionBackgroundColor: 'transparent',
      captionPadding: '2px 4px',
      captionBorderRadius: '0',
      captionOpacity: '1',
      captionFontWeight: 'normal',
      captionTextTransform: 'none',
      captionLetterSpacing: 'normal',
      captionBorder: 'none',
      captionMarginTop: '4px',
      captionAlignment: 'center'
    } as any;
  });

  it('15.1 Caption from alt text: given captions enabled and image has alt, when refreshed, then body marked and alt appears as caption', () => {
    const { embed } = setupEmbed('My Caption', 'imgs/pic.png', true);

    const manager = makeManager();
    manager.refresh();

    expect(document.body.classList.contains('image-captions-enabled')).toBe(true);
    expect(embed.getAttribute('alt')).toBe('My Caption');
  });

  it('15.2 Caption from wikilink: given wikilink alt/caption in callout, when refreshed, then embed alt matches caption', () => {
    const { embed } = setupEmbed('Wikilink Caption', 'imgs/pic.png', true);

    const manager = makeManager();
    manager.refresh();

    expect(embed.getAttribute('alt')).toBe('Wikilink Caption');
  });

  it('15.3 Caption visibility: given non-empty alt, when DOM processed, then visible caption appears below image', () => {
    const { container, embed, img } = setupEmbed('Visible', 'imgs/pic.png');

    const manager = makeManager();
    manager.refresh();

    expect(document.body.classList.contains('image-captions-enabled')).toBe(true);
    expect(embed.getAttribute('alt')).toBe('Visible');
    expect(img.getAttribute('alt')).toBe('Visible');
    expect(container.contains(img)).toBe(true);
  });

  it('15.4 Multiple images: given multiple images with different alt texts, when refreshed, then each shows its own caption', () => {
    document.body.innerHTML = '';
    const container = document.createElement('div');
    container.className = 'markdown-preview-view';

    const e1 = document.createElement('div');
    e1.className = 'internal-embed image-embed';
    e1.setAttribute('src', 'imgs/a.png');
    e1.setAttribute('alt', 'A');
    const i1 = document.createElement('img');
    i1.setAttribute('alt', 'A');
    e1.appendChild(i1);

    const e2 = document.createElement('div');
    e2.className = 'internal-embed image-embed';
    e2.setAttribute('src', 'imgs/b.png');
    e2.setAttribute('alt', 'B');
    const i2 = document.createElement('img');
    i2.setAttribute('alt', 'B');
    e2.appendChild(i2);

    container.appendChild(e1);
    container.appendChild(e2);
    document.body.appendChild(container);

    const manager = makeManager();
    manager.refresh();

    expect(e1.getAttribute('alt')).toBe('A');
    expect(e2.getAttribute('alt')).toBe('B');
  });

  it('15.5 Styling: given configured font size and alignment, when styles applied, then caption reflects configuration', () => {
    const { embed } = setupEmbed('Styled', 'imgs/pic.png');
    const manager = makeManager();
    manager.refresh();
    expect(document.body.classList.contains('image-captions-enabled')).toBe(true);
    // Verify old style element approach is not used
    expect(document.getElementById('image-caption-styles')).toBeNull();
    // Verify CSS variables are set on document.body
    expect(document.body.style.getPropertyValue('--image-converter-caption-font-size')).toBe(plugin.settings.captionFontSize);
    expect(document.body.style.getPropertyValue('--image-converter-caption-text-align')).toBe(plugin.settings.captionAlignment);
    // Confirm embed would be styled via attribute selector
    expect(embed.matches('.image-embed')).toBe(true);
  });

  it('15.5b Styling falsy values: given falsy caption settings, when refreshed, then CSS properties are removed not set to "null"', () => {
    plugin.settings.captionFontSize = '';
    plugin.settings.captionColor = '';
    plugin.settings.captionBorder = '';

    setupEmbed('Test', 'imgs/pic.png');
    const manager = makeManager();
    manager.refresh();

    // Falsy values should result in empty string (property removed), not 'null'
    expect(document.body.style.getPropertyValue('--image-converter-caption-font-size')).toBe('');
    expect(document.body.style.getPropertyValue('--image-converter-caption-color')).toBe('');
    expect(document.body.style.getPropertyValue('--image-converter-caption-border')).toBe('');
    // align-items is derived from captionAlignment, which remains at its default ('center') here
    expect(document.body.style.getPropertyValue('--image-converter-caption-align-items')).toBe('center');
  });

  it('15.6 Supported formats: given png/jpg/jpeg/webp/svg, when rendered with captions enabled, then captions shown', () => {
    const formats = ['png', 'jpg', 'jpeg', 'webp', 'svg'];
    const manager = makeManager();

    for (const ext of formats) {
      const { embed } = setupEmbed(`Caption for ${ext}`, `imgs/pic.${ext}`);
      manager.refresh();

      expect(document.body.classList.contains('image-captions-enabled')).toBe(true);
      expect(embed.getAttribute('alt')).toBe(`Caption for ${ext}`);
    }
  });

  it('15.7 Skip extensions: given skipCaptionExtensions includes jpg, when refreshed, then jpg captions are hidden and the alt text kept', () => {
    // Arrange
    plugin.settings.skipCaptionExtensions = 'jpg';
    const { embed, img } = setupEmbed('Skip me', 'imgs/pic.jpg');

    const manager = makeManager();

    // Act
    manager.refresh();

    // Assert: hidden by a class. The alt is the image's alt text, which screen readers read and
    // CSS snippets select on, such as a banner snippet's img[alt="banner"] (#230)
    expect(embed.classList.contains(NO_CAPTION_CLASS)).toBe(true);
    expect(embed.getAttribute('alt')).toBe('Skip me');
    expect(img.getAttribute('alt')).toBe('Skip me');

    // Other formats not in the skip list show their caption
    const { embed: e2 } = setupEmbed('Yes', 'imgs/pic.png');
    manager.refresh();
    expect(e2.getAttribute('alt')).toBe('Yes');
    expect(e2.classList.contains(NO_CAPTION_CLASS)).toBe(false);
  });

  it('15.7b Skip extensions: given a hidden caption, when its extension leaves the list, then the caption shows again', () => {
    plugin.settings.skipCaptionExtensions = 'jpg';
    const { embed } = setupEmbed('Back again', 'imgs/pic.jpg');
    const manager = makeManager();
    manager.refresh();
    expect(embed.classList.contains(NO_CAPTION_CLASS)).toBe(true);

    plugin.settings.skipCaptionExtensions = 'icns';
    manager.refresh();

    expect(embed.classList.contains(NO_CAPTION_CLASS)).toBe(false);
    expect(embed.getAttribute('alt')).toBe('Back again');
  });

  it('15.7c Cleanup: given hidden captions, when the manager is cleaned up, then no embed keeps the class', () => {
    plugin.settings.skipCaptionExtensions = 'jpg';
    const { embed, img } = setupEmbed('Skip me', 'imgs/pic.jpg');
    const manager = makeManager();
    manager.refresh();

    manager.cleanup();

    expect(embed.classList.contains(NO_CAPTION_CLASS)).toBe(false);
    expect(img.getAttribute('alt')).toBe('Skip me');
  });

  it('15.8 Mode coverage: given reading and live preview simulated, when refreshed twice, then captions shown in both modes', () => {
    setupEmbed('Cap', 'imgs/pic.png');
    const manager = makeManager();
    manager.refresh(); // reading
    manager.refresh(); // simulate live preview
    expect(document.body.classList.contains('image-captions-enabled')).toBe(true);
  });

  it('15.9 Updates on change: given existing caption, when alt text changes, then caption updates after debounce', () => {
    document.body.innerHTML = '';
    const container = document.createElement('div');
    container.className = 'markdown-preview-view';
    const callout = (container as any).createDiv('callout');
    const embed = document.createElement('div');
    embed.className = 'internal-embed image-embed';
    embed.setAttribute('src', 'imgs/pic.png');
    const img = document.createElement('img');
    img.setAttribute('alt', 'Old');
    embed.appendChild(img);
    callout.appendChild(embed);
    document.body.appendChild(container);

    const manager = makeManager();
    manager.refresh();

    img.setAttribute('alt', 'New');
    manager.refresh();

    expect(embed.getAttribute('alt')).toBe('New');
  });

  it('15.10 DOM mutations: given images added/removed, when DOM mutates, then captions added/removed accordingly', () => {
    vi.useFakeTimers();

    // Arrange fresh container
    document.body.innerHTML = '';
    const container = document.createElement('div');
    container.className = 'markdown-preview-view';
    document.body.appendChild(container);

    const manager = makeManager();

    // Initially no embeds
    expect(document.querySelectorAll('.image-embed').length).toBe(0);

    // Add an image
    const embed = document.createElement('div');
    embed.className = 'internal-embed image-embed';
    embed.setAttribute('src', 'imgs/pic.png');
    const img = document.createElement('img');
    img.setAttribute('alt', 'Hello');
    embed.appendChild(img);
    container.appendChild(embed);

    // Trigger a mutation and advance debounce window
    (embed as HTMLElement).setAttribute('data-test', '1');
    vi.advanceTimersByTime(150);

    // Refresh to apply latest
    manager.refresh();

    expect(document.body.classList.contains('image-captions-enabled')).toBe(true);
    expect(img.getAttribute('alt')).toBe('Hello');

    // Remove node and advance debounce
    embed.remove();
    vi.advanceTimersByTime(150);
    manager.refresh();

    expect(document.querySelectorAll('.image-embed').length).toBe(0);

    vi.useRealTimers();
  });

  it('15.11 Table backslash: given image in table with alt ending in backslash (Obsidian escape), when refreshed, then trailing backslash removed from caption', () => {
    // Arrange: simulate Obsidian's behavior where pipe escape results in trailing backslash
    document.body.innerHTML = '';
    const container = document.createElement('div');
    container.className = 'markdown-preview-view';
    const table = document.createElement('table');
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    const embed = document.createElement('div');
    embed.className = 'internal-embed image-embed';
    embed.setAttribute('src', 'imgs/pic.png');
    embed.setAttribute('alt', 'sample\\'); // Obsidian sets alt with trailing backslash
    const img = document.createElement('img');
    img.setAttribute('alt', 'sample\\');
    embed.appendChild(img);
    td.appendChild(embed);
    tr.appendChild(td);
    table.appendChild(tr);
    container.appendChild(table);
    document.body.appendChild(container);

    // Act
    const manager = makeManager();
    manager.refresh();

    // Assert: trailing backslash stripped
    expect(img.getAttribute('alt')).toBe('sample');
    expect(embed.getAttribute('alt')).toBe('sample');
  });

  it('15.12 Table backslash non-table: given image NOT in table with alt ending in backslash, when refreshed, then backslash preserved', () => {
    // Arrange: outside table, trailing backslash should remain (intentional content)
    const { embed, img } = setupEmbed('caption\\', 'imgs/pic.png');

    // Act
    const manager = makeManager();
    manager.refresh();

    // Assert: not in table, so backslash preserved
    expect(img.getAttribute('alt')).toBe('caption\\');
  });

  describe('15.13 Embeds drawn after the note opened, without a refresh', () => {
    // MutationObserver callbacks run as microtasks
    const mutationsDelivered = () => new Promise((resolve) => setTimeout(resolve, 0));

    /** An embed as Obsidian draws it: its alt is the link's display text, or the file path without one */
    function drawEmbed(tag: 'span' | 'div', src: string, alt: string, withImage = true) {
      const embed = document.createElement(tag);
      embed.className = 'internal-embed media-embed image-embed';
      embed.setAttribute('src', src);
      embed.setAttribute('alt', alt);
      const img = document.createElement('img');
      img.setAttribute('alt', alt);
      if (withImage) embed.appendChild(img);
      return { embed, img };
    }

    let view: HTMLElement;
    let manager: ImageCaptionManager;
    beforeEach(() => {
      document.body.innerHTML = '';
      view = document.createElement('div');
      view.className = 'markdown-preview-view';
      document.body.appendChild(view);
      manager = makeManager();
    });

    it('hides the file path of a Reading view embed (a span), so it shows no caption', async () => {
      const section = document.createElement('div');
      const paragraph = section.appendChild(document.createElement('p'));
      const { embed, img } = drawEmbed('span', 'imgs/pic.png', 'imgs/pic.png');
      paragraph.appendChild(embed);
      view.appendChild(section);
      await mutationsDelivered();

      expect(embed.classList.contains(NO_CAPTION_CLASS)).toBe(true);
      // the image keeps the alt text Obsidian gave it
      expect(img.getAttribute('alt')).toBe('imgs/pic.png');
      manager.cleanup();
    });

    it('keeps a caption the link gives', async () => {
      const { embed } = drawEmbed('span', 'imgs/pic.png', 'A caption');
      view.appendChild(embed);
      await mutationsDelivered();

      expect(embed.getAttribute('alt')).toBe('A caption');
      manager.cleanup();
    });

    it('processes a Live Preview embed when its image loads into it', async () => {
      const { embed, img } = drawEmbed('div', 'imgs/pic.png', 'imgs/pic.png', false);
      view.appendChild(embed);
      await mutationsDelivered();
      embed.setAttribute('alt', 'imgs/pic.png');
      embed.appendChild(img);
      await mutationsDelivered();

      expect(embed.classList.contains(NO_CAPTION_CLASS)).toBe(true);
      manager.cleanup();
    });

    it('processes every embed of batches that arrive in quick succession', async () => {
      const first = drawEmbed('span', 'imgs/a.png', 'imgs/a.png');
      view.appendChild(first.embed);
      await Promise.resolve();
      const second = drawEmbed('span', 'imgs/b.png', 'imgs/b.png');
      view.appendChild(second.embed);
      await mutationsDelivered();

      expect(first.embed.classList.contains(NO_CAPTION_CLASS)).toBe(true);
      expect(second.embed.classList.contains(NO_CAPTION_CLASS)).toBe(true);
      manager.cleanup();
    });

    it('settles when processing sets the alt itself, as for an image in a callout', async () => {
      const callout = view.appendChild(document.createElement('div'));
      callout.className = 'callout';
      const { embed } = drawEmbed('div', 'imgs/pic.png', 'Callout caption');
      const process = vi.spyOn(manager as any, 'processImageEmbed');
      callout.appendChild(embed);
      await mutationsDelivered();
      await mutationsDelivered();

      expect(embed.getAttribute('alt')).toBe('Callout caption');
      expect(embed.getAttribute('data-in-callout')).toBe('true');
      expect(process).toHaveBeenCalledTimes(1);
      manager.cleanup();
    });
  });

  describe('15.14 Caption width (#372): the caption follows the image once it has loaded', () => {
    const mutationsDelivered = () => new Promise((resolve) => setTimeout(resolve, 0));

    /** A captioned embed whose image has loaded, or not yet: `state.loaded` says which */
    function captionedEmbed(loaded: boolean) {
      const embed = document.createElement('div');
      embed.className = 'internal-embed media-embed image-embed';
      embed.setAttribute('src', 'imgs/wide.png');
      embed.setAttribute('alt', 'A caption');
      const img = document.createElement('img');
      img.setAttribute('alt', 'A caption');
      const state = { loaded };
      Object.defineProperty(img, 'complete', { configurable: true, get: () => state.loaded });
      Object.defineProperty(img, 'naturalWidth', { configurable: true, get: () => (state.loaded ? 2400 : 0) });
      embed.appendChild(img);
      return { embed, img, state };
    }
    const load = (img: HTMLImageElement, state: { loaded: boolean }) => {
      state.loaded = true;
      img.dispatchEvent(new Event('load'));
    };

    let view: HTMLElement;
    let manager: ImageCaptionManager;
    beforeEach(() => {
      document.body.innerHTML = '';
      view = document.createElement('div');
      view.className = 'markdown-source-view';
      document.body.appendChild(view);
      manager = makeManager();
    });

    it('marks an embed whose image has loaded', async () => {
      const { embed } = captionedEmbed(true);
      view.appendChild(embed);
      await mutationsDelivered();

      expect(embed.classList.contains(IMAGE_LOADED_CLASS)).toBe(true);
      manager.cleanup();
    });

    it('marks an embed when its image loads, and not before: the caption keeps its own width meanwhile', async () => {
      const { embed, img, state } = captionedEmbed(false);
      view.appendChild(embed);
      await mutationsDelivered();
      expect(embed.classList.contains(IMAGE_LOADED_CLASS)).toBe(false);

      load(img, state);

      expect(embed.classList.contains(IMAGE_LOADED_CLASS)).toBe(true);
      manager.cleanup();
    });

    it('takes the mark away while another image loads into the embed', async () => {
      const { embed, img, state } = captionedEmbed(true);
      view.appendChild(embed);
      await mutationsDelivered();
      expect(embed.classList.contains(IMAGE_LOADED_CLASS)).toBe(true);

      state.loaded = false;
      img.setAttribute('src', 'app://local/imgs/other.png');
      await mutationsDelivered();
      expect(embed.classList.contains(IMAGE_LOADED_CLASS)).toBe(false);

      load(img, state);
      expect(embed.classList.contains(IMAGE_LOADED_CLASS)).toBe(true);
      manager.cleanup();
    });

    it('gives the caption no width of its own, even from an image in a hidden view', async () => {
      // Obsidian keeps the view it leaves, hidden. A hidden image's width is its file's whole width,
      // which the caption once took, and the image then stretched to it
      const hidden = document.createElement('div');
      hidden.className = 'markdown-reading-view';
      hidden.style.display = 'none';
      document.body.appendChild(hidden);
      const { embed, img } = captionedEmbed(true);
      Object.defineProperty(img, 'width', { configurable: true, get: () => 2400 });
      hidden.appendChild(embed);
      await mutationsDelivered();
      manager.refresh();

      expect(embed.style.getPropertyValue('--img-width')).toBe('');
      expect(embed.getAttribute('style') ?? '').toBe('');
      manager.cleanup();
    });

    it('cleanup takes the mark away, and an image that loads afterwards leaves none', async () => {
      const loadedOne = captionedEmbed(true);
      const loadingOne = captionedEmbed(false);
      view.append(loadedOne.embed, loadingOne.embed);
      await mutationsDelivered();

      manager.cleanup();
      load(loadingOne.img, loadingOne.state);

      expect(loadedOne.embed.classList.contains(IMAGE_LOADED_CLASS)).toBe(false);
      expect(loadingOne.embed.classList.contains(IMAGE_LOADED_CLASS)).toBe(false);
    });
  });
});
