/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unused-vars */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { MarkdownView, Platform } from 'obsidian';
import ImageConverterPlugin from '../../../src/main';
import { ImageCaptionManager, IMAGE_LOADED_CLASS, NO_CAPTION_CLASS, WEB_EMBED_CLASS, WEB_WRAPPER_ATTR, webImageCaption } from '../../../src/ImageCaptionManager';
import { fakeApp, fakePluginManifest, makeObsidianAppResourcePath } from '../../factories/obsidian';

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

  // The alts Obsidian gives a link with a #… and no caption. The link's #… is no part of the file's name
  const HASH_LINKS = [
    { what: 'the path before " > "', src: 'imgs/pic.png#invert', alt: 'imgs/pic.png > invert', skip: 'icns', hidden: true },
    { what: 'more than one #', src: 'pic.png#one#two', alt: 'pic.png > one > two', skip: 'icns', hidden: true },
    { what: 'a # with nothing after it, which Obsidian leaves out', src: 'pic.png#', alt: 'pic.png', skip: 'icns', hidden: true },
    { what: 'two #s together, one of which Obsidian leaves out', src: 'pic.png##invert', alt: 'pic.png > invert', skip: 'icns', hidden: true },
    { what: 'the link as written, as Reading view gives one with a size', src: 'pic.png#invert', alt: 'pic.png#invert', skip: 'icns', hidden: true },
    { what: 'a type in Skip caption extensions', src: 'pic.png#invert', alt: 'A caption', skip: 'icns, png', hidden: true },
    { what: 'a caption', src: 'pic.png#invert', alt: 'Figure #1 > details', skip: 'icns', hidden: false },
    { what: 'no #, a name with " > " of its own', src: 'a > b.png', alt: 'a > b.png', skip: 'icns', hidden: true },
  ];

  it.each(HASH_LINKS)('15.7d Links with a #…: $what, when refreshed, then its caption is hidden: $hidden', ({ src, alt, skip, hidden }) => {
    plugin.settings.skipCaptionExtensions = skip;
    const { embed, img } = setupEmbed(alt, src);

    makeManager().refresh();

    expect(embed.classList.contains(NO_CAPTION_CLASS)).toBe(hidden);
    expect(img.getAttribute('alt')).toBe(alt);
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

    it.each(HASH_LINKS)('a link with a #…: $what, its caption is hidden: $hidden', async ({ src, alt, skip, hidden }) => {
      plugin.settings.skipCaptionExtensions = skip;
      const { embed } = drawEmbed('span', src, alt);
      view.appendChild(embed);
      await mutationsDelivered();

      expect(embed.classList.contains(NO_CAPTION_CLASS)).toBe(hidden);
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

  describe('15.15 Web images (#321): their links\' captions', () => {
    const mutationsDelivered = () => new Promise((resolve) => setTimeout(resolve, 0));

    /** A web image as Live Preview draws it: a div.image-embed without an alt or src, in the editor's lines */
    function livePreviewWebImage(src: string, alt: string) {
      const content = document.createElement('div');
      content.className = 'cm-content';
      const line = content.appendChild(document.createElement('div'));
      line.className = 'cm-line';
      const embed = line.appendChild(document.createElement('div'));
      embed.className = 'image-embed';
      const img = embed.appendChild(document.createElement('div')).appendChild(document.createElement('img'));
      img.parentElement!.className = 'image-wrapper';
      img.setAttribute('src', src);
      img.setAttribute('alt', alt);
      return { content, embed, img };
    }

    /** Rendered Markdown, as a post-processor gets it: a section whose paragraph holds the given images */
    function renderedSection(...images: Array<{ src: string; alt?: string; cls?: string }>) {
      const section = document.createElement('div');
      const paragraph = section.appendChild(document.createElement('p'));
      const imgs = images.map(({ src, alt, cls }) => {
        const img = paragraph.appendChild(document.createElement('img'));
        img.setAttribute('src', src);
        if (alt !== undefined) img.setAttribute('alt', alt);
        if (cls) img.className = cls;
        return img;
      });
      return { section, paragraph, imgs };
    }
    /**
     * A post-processor's context, whose section holds the given Markdown, or none, as for a callout or a
     * table Live Preview renders
     */
    const contextFor = (markdown: string | null) => ({
      sourcePath: 'Notes/note.md',
      getSectionInfo: () => (markdown === null ? null : { text: markdown, lineStart: 0, lineEnd: markdown.split('\n').length - 1 }),
    }) as any;
    // A section of Markdown images, without HTML tags
    const markdownSection = () => contextFor('![A](https://example.com/a.png) ![B](https://example.com/b.png)');
    /** The note open in an editor, as when Live Preview renders a callout or a table of it */
    const openInEditor = (path: string, text: string) => {
      const view = new (MarkdownView as any)();
      view.file = { path };
      view.getViewData = () => text;
      plugin.app.workspace.getLeavesOfType = vi.fn((type: string) => (type === 'markdown' ? [{ view }] : []));
    };

    beforeEach(() => {
      document.body.innerHTML = '';
    });

    describe('webImageCaption', () => {
      const img = (src: string, alt: string | null) => {
        const el = document.createElement('img');
        el.setAttribute('src', src);
        if (alt !== null) el.setAttribute('alt', alt);
        return el;
      };

      it('gives the alt a link gives', () => {
        expect(webImageCaption(img('https://example.com/a.png', 'A diagram'))).toBe('A diagram');
      });

      it('gives none for no alt, an empty one, or only spaces', () => {
        expect(webImageCaption(img('https://example.com/a.png', null))).toBe('');
        expect(webImageCaption(img('https://example.com/a.png', ''))).toBe('');
        expect(webImageCaption(img('https://example.com/a.png', '  '))).toBe('');
      });

      it('gives none for the end of the address, which Live Preview gives a link without a caption', () => {
        expect(webImageCaption(img('https://example.com/img/a.png', 'a.png'))).toBe('');
        expect(webImageCaption(img('https://example.com/a.png?w=2', 'a.png?w=2'))).toBe('');
        expect(webImageCaption(img('https://example.com/my%20photo.png', 'my photo.png'))).toBe('');
        expect(webImageCaption(img('https://example.com/A.PNG', 'a.png'))).toBe('');
      });

      it('gives none for the whole address', () => {
        expect(webImageCaption(img('https://example.com/a.png', 'https://example.com/a.png'))).toBe('');
      });

      it('reads an address that is not percent-encoded as it is', () => {
        expect(webImageCaption(img('https://example.com/100%.png', 'A caption'))).toBe('A caption');
        expect(webImageCaption(img('https://example.com/100%.png', '100%.png'))).toBe('');
      });
    });

    describe('Live Preview', () => {
      it('gives the embed the caption as its alt, and leaves the image its own', () => {
        const { content, embed, img } = livePreviewWebImage('https://example.com/a.png', 'Web caption');
        document.body.appendChild(content);

        makeManager().refresh();

        expect(embed.getAttribute('alt')).toBe('Web caption');
        expect(embed.classList.contains(WEB_EMBED_CLASS)).toBe(true);
        expect(embed.classList.contains(NO_CAPTION_CLASS)).toBe(false);
        expect(img.getAttribute('alt')).toBe('Web caption');
        expect(embed.hasAttribute('src')).toBe(false);
      });

      it('gives no alt to the embed of a link without a caption, whose image has the end of its address as its alt', () => {
        const { content, embed, img } = livePreviewWebImage('https://example.com/photo.png', 'photo.png');
        document.body.appendChild(content);

        makeManager().refresh();

        expect(embed.hasAttribute('alt')).toBe(false);
        expect(img.getAttribute('alt')).toBe('photo.png');
      });

      it('processes a web image drawn after the note opened, and its caption when it changes', async () => {
        const manager = makeManager();
        const { content, embed, img } = livePreviewWebImage('https://example.com/a.png', 'First');
        document.body.appendChild(content);
        await mutationsDelivered();
        expect(embed.getAttribute('alt')).toBe('First');

        img.setAttribute('alt', 'Second');
        await mutationsDelivered();
        expect(embed.getAttribute('alt')).toBe('Second');

        // the link's caption taken out: Live Preview gives the image the end of its address
        img.setAttribute('alt', 'a.png');
        await mutationsDelivered();
        expect(embed.hasAttribute('alt')).toBe(false);
        manager.cleanup();
      });

      it('hides the caption of a type in Skip caption extensions, also with a query, and keeps the alt', () => {
        plugin.settings.skipCaptionExtensions = 'gif, png';
        const { content, embed } = livePreviewWebImage('https://example.com/a.png?v=2', 'Web caption');
        document.body.appendChild(content);

        makeManager().refresh();

        expect(embed.classList.contains(NO_CAPTION_CLASS)).toBe(true);
        expect(embed.getAttribute('alt')).toBe('Web caption');
      });

      it('leaves an image embed without a src outside a note\'s lines, such as a canvas card\'s image', () => {
        const card = document.createElement('div');
        card.className = 'canvas-node-content media-embed image-embed';
        const img = card.appendChild(document.createElement('img'));
        img.setAttribute('src', 'app://local/vault/pic.png?123');
        img.setAttribute('alt', 'pic.png');
        document.body.appendChild(card);

        makeManager().refresh();

        expect(card.hasAttribute('alt')).toBe(false);
        expect(card.classList.contains(WEB_EMBED_CLASS)).toBe(false);
      });

      it('hides the caption of a data: URL whose image type is in Skip caption extensions', () => {
        plugin.settings.skipCaptionExtensions = 'png, jpg';
        const { content, embed } = livePreviewWebImage('data:image/png;base64,iVBORw0KGgo/AAA+BBB.CCC', 'Data caption');
        const jpeg = livePreviewWebImage('data:image/jpeg;base64,/9j/4AAQ', 'JPEG caption');
        const gif = livePreviewWebImage('data:image/gif;base64,R0lGOD', 'GIF caption');
        document.body.append(content, jpeg.content, gif.content);

        makeManager().refresh();

        expect(embed.classList.contains(NO_CAPTION_CLASS)).toBe(true);
        expect(jpeg.embed.classList.contains(NO_CAPTION_CLASS)).toBe(true);
        expect(gif.embed.classList.contains(NO_CAPTION_CLASS)).toBe(false);
        expect(embed.getAttribute('alt')).toBe('Data caption');
      });

      it('gives a data: URL whose image type is the name of an object\'s property, as "constructor", its caption', () => {
        plugin.settings.skipCaptionExtensions = 'png';
        const images = ['constructor', '__proto__', 'toString'].map((type) => livePreviewWebImage(`data:image/${type};base64,AAAA`, `${type} caption`));
        document.body.append(...images.map(({ content }) => content));

        expect(() => makeManager().refresh()).not.toThrow();

        images.forEach(({ embed }, i) => {
          expect(embed.getAttribute('alt')).toBe(`${['constructor', '__proto__', 'toString'][i]} caption`);
          expect(embed.classList.contains(NO_CAPTION_CLASS)).toBe(false);
        });
      });

      it('cleanup takes the alt and the class away', () => {
        const { content, embed, img } = livePreviewWebImage('https://example.com/a.png', 'Web caption');
        document.body.appendChild(content);
        const manager = makeManager();
        manager.refresh();

        manager.cleanup();

        expect(embed.hasAttribute('alt')).toBe(false);
        expect(embed.classList.contains(WEB_EMBED_CLASS)).toBe(false);
        expect(img.getAttribute('alt')).toBe('Web caption');
      });
    });

    describe('Reading view: the post-processor', () => {
      it('puts a captioned web image in an embed with its caption', () => {
        const { section, paragraph, imgs: [img] } = renderedSection({ src: 'https://example.com/a.png', alt: 'Web caption' });

        makeManager().wrapWebImages(section, contextFor('![Web caption](https://example.com/a.png)'));

        const embed = img.parentElement!;
        expect(embed.tagName).toBe('SPAN');
        expect(embed.parentElement).toBe(paragraph);
        expect(embed.classList.contains('image-embed')).toBe(true);
        expect(embed.classList.contains(WEB_EMBED_CLASS)).toBe(true);
        expect(embed.hasAttribute(WEB_WRAPPER_ATTR)).toBe(true);
        expect(embed.getAttribute('alt')).toBe('Web caption');
        expect(img.getAttribute('alt')).toBe('Web caption');
      });

      it('keeps two images on one line in their order, each in its own embed', () => {
        const { section, paragraph, imgs } = renderedSection(
          { src: 'https://example.com/a.png', alt: 'A' },
          { src: 'https://example.com/b.png', alt: 'B' },
        );

        makeManager().wrapWebImages(section, markdownSection());

        expect(Array.from(paragraph.children).map((el) => el.getAttribute('alt'))).toEqual(['A', 'B']);
        expect(imgs.map((img) => img.parentElement!.parentElement)).toEqual([paragraph, paragraph]);
      });

      it('leaves images without a caption, emoji and images already in an embed as they are', () => {
        const { section, paragraph, imgs } = renderedSection(
          { src: 'https://example.com/a.png', alt: '' },
          { src: 'https://example.com/b.png' },
          { src: 'https://example.com/c.png', alt: 'c.png' },
          { src: 'https://example.com/smile.svg', alt: '🙂', cls: 'emoji' },
        );
        const vaultEmbed = paragraph.appendChild(document.createElement('span'));
        vaultEmbed.className = 'internal-embed media-embed image-embed';
        const vaultImg = vaultEmbed.appendChild(document.createElement('img'));
        vaultImg.setAttribute('alt', 'Vault caption');

        makeManager().wrapWebImages(section, markdownSection());

        imgs.forEach((img) => expect(img.parentElement).toBe(paragraph));
        expect(vaultImg.parentElement).toBe(vaultEmbed);
        expect(section.querySelectorAll(`.${WEB_EMBED_CLASS}`)).toHaveLength(0);
      });

      it('leaves an HTML <img> tag as it is, which Live Preview gives no caption either', () => {
        const markdown = [
          '<img src="https://example.com/h.png?a=1&amp;b=2" alt="HTML alt">',
          '![Markdown caption](https://example.com/m.png)',
        ].join('\n');
        const { section, imgs: [html, md] } = renderedSection(
          { src: 'https://example.com/h.png?a=1&b=2', alt: 'HTML alt' },
          { src: 'https://example.com/m.png', alt: 'Markdown caption' },
        );

        makeManager().wrapWebImages(section, contextFor(markdown));

        expect(html.parentElement!.tagName).toBe('P');
        expect(md.parentElement!.classList.contains(WEB_EMBED_CLASS)).toBe(true);
      });

      it('leaves an HTML <img> tag with a vault path, which Reading view has given the file\'s app:// address', () => {
        const { section, paragraph, imgs: [img] } = renderedSection({ src: makeObsidianAppResourcePath('attachments/a.png'), alt: 'Diagram' });

        makeManager().wrapWebImages(section, contextFor('<img src="attachments/a.png" alt="Diagram">'));

        expect(img.parentElement).toBe(paragraph);
      });

      it('leaves an image of a vault file on a phone, whose address is the vault\'s own, and captions a web image', () => {
        const vaultAddress = 'http://localhost/_capacitor_file_/storage/emulated/0/Vault';
        plugin.app.vault.adapter.getResourcePath = vi.fn((path: string) => `${vaultAddress}/${path}?1700000000000`);
        const platform = Platform as any;
        const desktopPrefix = platform.resourcePathPrefix;
        platform.resourcePathPrefix = 'file:///';
        const { section, paragraph, imgs: [vaultImg, webImg] } = renderedSection(
          { src: `${vaultAddress}/attachments/a.png?1700000000000`, alt: 'Diagram' },
          { src: 'http://localhost:8080/b.png', alt: 'Web caption' },
        );

        try {
          makeManager().wrapWebImages(section, contextFor('<img src="attachments/a.png" alt="Diagram"> ![Web caption](http://localhost:8080/b.png)'));
        } finally {
          platform.resourcePathPrefix = desktopPrefix;
        }

        expect(vaultImg.parentElement).toBe(paragraph);
        expect(webImg.parentElement!.classList.contains(WEB_EMBED_CLASS)).toBe(true);
      });

      it('gives a Markdown image a caption beside an HTML <img> tag with the same address', () => {
        const markdown = '![Caption](https://example.com/a.png) <img src="https://example.com/a.png" alt="HTML alt">';
        const { section, paragraph, imgs: [md, html] } = renderedSection(
          { src: 'https://example.com/a.png', alt: 'Caption' },
          { src: 'https://example.com/a.png', alt: 'HTML alt' },
        );

        makeManager().wrapWebImages(section, contextFor(markdown));

        expect(md.parentElement!.getAttribute('alt')).toBe('Caption');
        expect(html.parentElement).toBe(paragraph);
      });

      it('captions the Markdown image of a Markdown image and an HTML <img> tag with the same address and alt text, in either order', () => {
        const md = '![Same](https://example.com/a.png)';
        const html = '<img src="https://example.com/a.png" alt="Same">';
        for (const [markdown, captioned] of [[`${md} ${html}`, 0], [`${html} ${md}`, 1]] as const) {
          const { section, paragraph, imgs } = renderedSection(
            { src: 'https://example.com/a.png', alt: 'Same' },
            { src: 'https://example.com/a.png', alt: 'Same' },
          );

          makeManager().wrapWebImages(section, contextFor(markdown));

          expect(imgs[captioned]!.parentElement!.classList.contains(WEB_EMBED_CLASS)).toBe(true);
          expect(imgs[1 - captioned]!.parentElement).toBe(paragraph);
        }
      });

      it('captions the Markdown image after an image another plugin draws with its address and other alt text', () => {
        const markdown = ['> [!example]', '> ```diagram', '> https://example.com/plot.png', '> ```', '> ![Plot](https://example.com/plot.png)'].join('\n');
        const { section, paragraph, imgs: [diagram, md] } = renderedSection(
          { src: 'https://example.com/plot.png', alt: 'Diagram' },
          { src: 'https://example.com/plot.png', alt: 'Plot' },
        );

        makeManager().wrapWebImages(section, contextFor(markdown));

        expect(diagram.parentElement).toBe(paragraph);
        expect(md.parentElement!.getAttribute('alt')).toBe('Plot');
      });

      it('matches an image whose alt text differs from the Markdown\'s with the image of its address left', () => {
        const markdown = '![A](https://example.com/a.png) ![B](https://example.com/a.png)';
        const { section, imgs: [first, second] } = renderedSection(
          { src: 'https://example.com/a.png', alt: 'Other' },
          { src: 'https://example.com/a.png', alt: 'A' },
        );

        makeManager().wrapWebImages(section, contextFor(markdown));

        expect(second.parentElement!.getAttribute('alt')).toBe('A');
        expect(first.parentElement!.getAttribute('alt')).toBe('Other');
      });

      it('matches many images of one address, and of many addresses, in their order', () => {
        const count = 300;
        const markdown = Array.from({ length: count }, (_, n) => `| ![Row ${n}](https://example.com/${n % 2 ? 'same' : n}.png) |`).join('\n');
        const { section, imgs } = renderedSection(...Array.from({ length: count }, (_, n) => ({ src: `https://example.com/${n % 2 ? 'same' : n}.png`, alt: `Row ${n}` })));

        makeManager().wrapWebImages(section, contextFor(markdown));

        expect(imgs.map((img) => img.parentElement!.getAttribute('alt'))).toEqual(Array.from({ length: count }, (_, n) => `Row ${n}`));
      });

      it('leaves an image the Markdown does not write, such as one another plugin draws for a code block', () => {
        const markdown = ['```kroki', 'graph { a -- b }', '```'].join('\n');
        const { section, paragraph, imgs: [img] } = renderedSection({ src: 'https://kroki.io/graphviz/svg/eNpLL', alt: 'Diagram' });

        makeManager().wrapWebImages(section, contextFor(markdown));

        expect(img.parentElement).toBe(paragraph);
      });

      it('captions an image of a file on this device outside the vault, which Reading view gives an app:// address, and leaves its HTML <img> tag', () => {
        const markdown = '![Holiday](file:///C:/Users/Me/Pictures/pic%201.jpg) <img src="file:///C:/Users/Me/Pictures/pic%202.jpg" alt="HTML device">';
        const { section, paragraph, imgs: [md, html] } = renderedSection(
          { src: 'app://0123abcd/C:/Users/Me/Pictures/pic%201.jpg', alt: 'Holiday' },
          { src: 'app://0123abcd/C:/Users/Me/Pictures/pic%202.jpg', alt: 'HTML device' },
        );

        makeManager().wrapWebImages(section, contextFor(markdown));

        expect(md.parentElement!.getAttribute('alt')).toBe('Holiday');
        expect(html.parentElement).toBe(paragraph);
      });

      it('leaves an HTML <img> tag written on two lines of a callout, and one in a list item a code block ends before', () => {
        const markdown = [
          '> [!note]',
          '> <img src="https://example.com/a.png"',
          '> alt="Split">',
          '',
          '- item',
          '  ```',
          '  code',
          '- <img src="https://example.com/b.png" alt="After">',
        ].join('\n');
        const { section, paragraph, imgs } = renderedSection(
          { src: 'https://example.com/a.png', alt: 'Split' },
          { src: 'https://example.com/b.png', alt: 'After' },
        );

        makeManager().wrapWebImages(section, contextFor(markdown));

        imgs.forEach((img) => expect(img.parentElement).toBe(paragraph));
      });

      it('reads the whole note for the footnotes section, whose lines are not where its footnotes are written', () => {
        const note = ['Text^[![Inline](https://example.com/i.png)] and[^1].', '', '[^1]: ![Defined](https://example.com/d.png) <img src="https://example.com/h.png" alt="HTML">', ''].join('\n');
        const section = document.createElement('div');
        const footnotes = section.appendChild(document.createElement('section'));
        footnotes.className = 'footnotes';
        const imgs = [['i.png', 'Inline'], ['d.png', 'Defined'], ['h.png', 'HTML']].map(([file, alt]) => {
          const img = footnotes.appendChild(document.createElement('p')).appendChild(document.createElement('img'));
          img.setAttribute('src', `https://example.com/${file}`);
          img.setAttribute('alt', alt!);
          return img;
        });

        makeManager().wrapWebImages(section, { sourcePath: 'Notes/note.md', getSectionInfo: () => ({ text: note, lineStart: 3, lineEnd: 3 }) } as any);

        expect(imgs.map((img) => img.parentElement!.classList.contains(WEB_EMBED_CLASS))).toEqual([true, true, false]);
      });

      it('reads only the section\'s own lines, not the whole note again for each section or each edit', () => {
        const note = ['<img src="https://example.com/a.png" alt="A">', '', '![A](https://example.com/a.png)', '', '<img src="https://example.com/c.png" alt="C">'].join('\n');
        const section = (lineStart: number) => ({ sourcePath: 'Notes/note.md', getSectionInfo: () => ({ text: note, lineStart, lineEnd: lineStart }) }) as any;
        const parse = vi.spyOn(DOMParser.prototype, 'parseFromString');
        const manager = makeManager();
        const html = renderedSection({ src: 'https://example.com/a.png', alt: 'A' });
        const md = renderedSection({ src: 'https://example.com/a.png', alt: 'A' });

        try {
          manager.wrapWebImages(html.section, section(0));
          manager.wrapWebImages(md.section, section(2));
          expect(parse.mock.calls.map(([markup]) => (String(markup).match(/<img/g) ?? []).length)).toEqual([1, 1]);
        } finally {
          parse.mockRestore();
        }
        expect(html.imgs[0]!.parentElement).toBe(html.paragraph);
        expect(md.imgs[0]!.parentElement!.classList.contains(WEB_EMBED_CLASS)).toBe(true);
      });

      it('reads a section drawn again only once for each version of the note', () => {
        const note = ['Text', '', '![A](https://example.com/a.png) <img src="https://example.com/b.png" alt="B">'].join('\n');
        const ctx = (text: string) => ({ sourcePath: 'Notes/note.md', getSectionInfo: () => ({ text, lineStart: 2, lineEnd: 2 }) }) as any;
        const parse = vi.spyOn(DOMParser.prototype, 'parseFromString');
        const manager = makeManager();
        const drawn = () => renderedSection({ src: 'https://example.com/a.png', alt: 'A' }, { src: 'https://example.com/b.png', alt: 'B' });
        const [first, again, edited] = [drawn(), drawn(), drawn()];

        try {
          manager.wrapWebImages(first.section, ctx(note));
          manager.wrapWebImages(again.section, ctx(note));
          expect(parse).toHaveBeenCalledTimes(1);
          // An edit elsewhere: another version of the note, whose section is read again
          manager.wrapWebImages(edited.section, ctx(`${note}\n`));
          expect(parse).toHaveBeenCalledTimes(2);
        } finally {
          parse.mockRestore();
        }
        for (const { imgs: [md, html], paragraph } of [first, again, edited]) {
          expect(md!.parentElement!.classList.contains(WEB_EMBED_CLASS)).toBe(true);
          expect(html!.parentElement).toBe(paragraph);
        }
      });

      it('keeps only the latest version of a note edited again and again, not its text for each edit', () => {
        const manager = makeManager();
        for (let edit = 1; edit <= 50; edit++) {
          const note = ['Text', '', `![A](https://example.com/a.png) typed ${edit}`].join('\n');
          const { section } = renderedSection({ src: 'https://example.com/a.png', alt: 'A' });
          manager.wrapWebImages(section, { sourcePath: 'Notes/note.md', getSectionInfo: () => ({ text: note, lineStart: 2, lineEnd: 2 }) } as any);
        }

        // Each section read was once kept by its text, a slice of the note, which keeps the note's whole text
        const notes = (manager as any).notes as Map<string, { text: string; sections: Map<string, unknown> }>;
        expect([...notes.values()].map(({ text, sections }) => [text.endsWith('typed 50'), sections.size])).toEqual([[true, 1]]);
      });

      it('gives a section\'s reference-style image the address of its definition in each version of the note', () => {
        const note = (file: string) => ['![Logo][logo]', '', `[logo]: https://example.com/${file}`].join('\n');
        const manager = makeManager();
        const before = renderedSection({ src: 'https://example.com/old.png', alt: 'Logo' });
        const after = renderedSection({ src: 'https://example.com/new.png', alt: 'Logo' });

        manager.wrapWebImages(before.section, { sourcePath: 'Notes/note.md', getSectionInfo: () => ({ text: note('old.png'), lineStart: 0, lineEnd: 0 }) } as any);
        manager.wrapWebImages(after.section, { sourcePath: 'Notes/note.md', getSectionInfo: () => ({ text: note('new.png'), lineStart: 0, lineEnd: 0 }) } as any);

        expect([before, after].map(({ imgs: [img] }) => img!.parentElement!.getAttribute('alt'))).toEqual(['Logo', 'Logo']);
      });

      it('gives a section\'s reference-style image the address its definition elsewhere in the note gives', () => {
        const note = ['![Logo][logo]', '', '[logo]: https://example.com/logo.png'].join('\n');
        const { section, imgs: [img] } = renderedSection({ src: 'https://example.com/logo.png', alt: 'Logo' });

        makeManager().wrapWebImages(section, { sourcePath: 'Notes/note.md', getSectionInfo: () => ({ text: note, lineStart: 0, lineEnd: 0 }) } as any);

        expect(img.parentElement!.getAttribute('alt')).toBe('Logo');
      });

      it('gives a Markdown image its caption beside the same <img> tag written as inline code', () => {
        const markdown = 'Write `<img src="https://example.com/a.png" alt="Logo">` or ![Logo](https://example.com/a.png)';
        const { section, imgs: [img] } = renderedSection({ src: 'https://example.com/a.png', alt: 'Logo' });

        makeManager().wrapWebImages(section, contextFor(markdown));

        expect(img.parentElement!.getAttribute('alt')).toBe('Logo');
      });

      describe('without its section, as for a callout or a table Live Preview renders', () => {
        it('reads past an <img> tag in a code block elsewhere in the note', () => {
          openInEditor('Notes/note.md', [
            '```html',
            '<img src="https://example.com/md.png" alt="Callout caption">',
            '```',
            '',
            '> [!note]',
            '> ![Callout caption](https://example.com/md.png)',
          ].join('\n'));
          const { section, imgs: [img] } = renderedSection({ src: 'https://example.com/md.png', alt: 'Callout caption' });

          makeManager().wrapWebImages(section, contextFor(null));

          expect(img.parentElement!.getAttribute('alt')).toBe('Callout caption');
        });

        it('reads the note from the editor it is open in: the HTML <img> tag is left, the Markdown image gets a caption', () => {
          openInEditor('Notes/note.md', [
            '> [!note]',
            '> ![Callout caption](https://example.com/md.png)',
            '> <img src="https://example.com/html.png" alt="Callout HTML alt">',
          ].join('\n'));
          const { section, paragraph, imgs: [md, html] } = renderedSection(
            { src: 'https://example.com/md.png', alt: 'Callout caption' },
            { src: 'https://example.com/html.png', alt: 'Callout HTML alt' },
          );

          makeManager().wrapWebImages(section, contextFor(null));

          expect(md.parentElement!.getAttribute('alt')).toBe('Callout caption');
          expect(html.parentElement).toBe(paragraph);
        });

        it('reads past a backtick with no partner elsewhere in the note: the HTML <img> tag after it is left', () => {
          openInEditor('Notes/note.md', [
            'Press the ` key.',
            '',
            '> [!note]',
            '> <img src="https://example.com/html.png" alt="Callout HTML alt">',
            '',
            'Run `npm test`.',
          ].join('\n'));
          const { section, paragraph, imgs: [img] } = renderedSection({ src: 'https://example.com/html.png', alt: 'Callout HTML alt' });

          makeManager().wrapWebImages(section, contextFor(null));

          expect(img.parentElement).toBe(paragraph);
        });

        it('reads the note from its editor for a first line\'s section that comes without the note\'s text', () => {
          openInEditor('Notes/note.md', ['![Caption](https://example.com/md.png)', '', '<img src="https://example.com/html.png" alt="HTML">'].join('\n'));
          const md = renderedSection({ src: 'https://example.com/md.png', alt: 'Caption' });
          const html = renderedSection({ src: 'https://example.com/html.png', alt: 'HTML' });
          const manager = makeManager();

          manager.wrapWebImages(md.section, { sourcePath: 'Notes/note.md', getSectionInfo: () => ({ text: '', lineStart: 0, lineEnd: 0 }) } as any);
          manager.wrapWebImages(html.section, { sourcePath: 'Notes/note.md', getSectionInfo: () => ({ text: '', lineStart: 2, lineEnd: 2 }) } as any);

          expect(md.imgs[0]!.parentElement!.getAttribute('alt')).toBe('Caption');
          expect(html.imgs[0]!.parentElement).toBe(html.paragraph);
        });

        it('reads the note from its editor when the section comes without the note\'s text, as once a plugin is turned on', () => {
          openInEditor('Notes/note.md', ['# Note', '', '![Caption](https://example.com/md.png)', '', '<img src="https://example.com/html.png" alt="HTML">'].join('\n'));
          const ctx = { sourcePath: 'Notes/note.md', getSectionInfo: () => ({ text: '', lineStart: 2, lineEnd: 2 }) } as any;
          const md = renderedSection({ src: 'https://example.com/md.png', alt: 'Caption' });
          const html = renderedSection({ src: 'https://example.com/html.png', alt: 'HTML' });
          const manager = makeManager();

          manager.wrapWebImages(md.section, ctx);
          manager.wrapWebImages(html.section, { ...ctx, getSectionInfo: () => ({ text: '', lineStart: 4, lineEnd: 4 }) });

          expect(md.imgs[0]!.parentElement!.getAttribute('alt')).toBe('Caption');
          expect(html.imgs[0]!.parentElement).toBe(html.paragraph);
        });

        it('reads the note again only once the editor\'s document has changed', () => {
          const text = ['> [!note]', '> ![Callout caption](https://example.com/md.png)'].join('\n');
          openInEditor('Notes/note.md', text);
          const view = (plugin.app.workspace.getLeavesOfType('markdown')[0] as any).view;
          view.editor = { cm: { state: { doc: { version: 1 } } } };
          const parse = vi.spyOn(DOMParser.prototype, 'parseFromString');
          const manager = makeManager();
          const render = () => manager.wrapWebImages(renderedSection({ src: 'https://example.com/md.png', alt: 'Callout caption' }).section, contextFor(null));

          try {
            render();
            render();
            expect(parse).toHaveBeenCalledTimes(1);
            view.editor = { cm: { state: { doc: { version: 2 } } } };
            render();
            expect(parse).toHaveBeenCalledTimes(2);
          } finally {
            parse.mockRestore();
          }
        });

        it('reads past an indented code block, and a code block a callout closes, elsewhere in the note', () => {
          openInEditor('Notes/note.md', [
            '    <img src="https://example.com/md.png" alt="Callout caption">',
            '',
            '> [!note]',
            '> ```',
            '> code',
            '',
            '> [!note]',
            '> ![Callout caption](https://example.com/md.png) <img src="https://example.com/html.png" alt="HTML alt">',
          ].join('\n'));
          const { section, paragraph, imgs: [md, html] } = renderedSection(
            { src: 'https://example.com/md.png', alt: 'Callout caption' },
            { src: 'https://example.com/html.png', alt: 'HTML alt' },
          );

          makeManager().wrapWebImages(section, contextFor(null));

          expect(md.parentElement!.getAttribute('alt')).toBe('Callout caption');
          expect(html.parentElement).toBe(paragraph);
        });

        /**
         * The note open in a Live Preview editor whose CodeMirror view places the rendered block at
         * `blockLine`, and an element of that editor to put the rendered block in
         */
        function openInLivePreview(text: string, blockLine: number) {
          openInEditor('Notes/note.md', text);
          const view = (plugin.app.workspace.getLeavesOfType('markdown')[0] as any).view;
          const lines = text.split('\n');
          const starts = lines.map((_, i) => lines.slice(0, i).reduce((sum, line) => sum + line.length + 1, 0));
          const doc = {
            lines: lines.length,
            line: (n: number) => ({ number: n, text: lines[n - 1] }),
            lineAt: (pos: number) => {
              let i = starts.length - 1;
              while (starts[i]! > pos) i--;
              return { number: i + 1, text: lines[i] };
            },
          };
          view.editor = { cm: { state: { doc }, posAtDOM: () => starts[blockLine] } };
          view.contentEl = document.body.appendChild(document.createElement('div'));
          const block = view.contentEl.appendChild(document.createElement('div'));
          block.className = 'cm-embed-block cm-callout';
          return { view, block };
        }
        const LOGO = 'https://example.com/logo.png';
        const SAME_IMAGE = [
          `![Logo](${LOGO})`,
          '',
          '> [!note]',
          `> <img src="${LOGO}" alt="Logo">`,
          '',
          `<img src="${LOGO}" alt="Logo">`,
          '',
          '> [!note]',
          `> ![Logo](${LOGO})`,
        ].join('\n');

        it('matches a block\'s images with those written on its lines, where the editor has the block', () => {
          for (const [blockLine, captioned] of [[2, false], [7, true]] as const) {
            const { block } = openInLivePreview(SAME_IMAGE, blockLine);
            const { section, paragraph, imgs: [img] } = renderedSection({ src: LOGO, alt: 'Logo' });
            block.appendChild(section);

            makeManager().wrapWebImages(section, contextFor(null));

            expect(img!.parentElement === paragraph).toBe(!captioned);
          }
        });

        it('waits for Live Preview to put the block in the editor, which tells its lines', () => {
          const { block } = openInLivePreview(SAME_IMAGE, 2);
          const { section, paragraph, imgs: [img] } = renderedSection({ src: LOGO, alt: 'Logo' });
          const frames: FrameRequestCallback[] = [];
          const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => frames.push(callback));

          try {
            makeManager().wrapWebImages(section, contextFor(null));
            block.appendChild(section);
            frames.splice(0).forEach((callback) => callback(0));
          } finally {
            raf.mockRestore();
          }

          expect(img!.parentElement).toBe(paragraph);
        });

        it('leaves an image both a Markdown image and an HTML tag of the note could be, when where the block is cannot be told', () => {
          openInEditor('Notes/note.md', SAME_IMAGE);
          const html = renderedSection({ src: LOGO, alt: 'Logo' });
          const other = renderedSection({ src: 'https://example.com/md.png', alt: 'Callout caption' });
          openInEditor('Notes/note.md', `${SAME_IMAGE}\n\n> ![Callout caption](https://example.com/md.png)`);

          makeManager().wrapWebImages(html.section, contextFor(null));
          makeManager().wrapWebImages(other.section, contextFor(null));

          expect(html.imgs[0]!.parentElement).toBe(html.paragraph);
          expect(other.imgs[0]!.parentElement!.getAttribute('alt')).toBe('Callout caption');
        });

        it('wraps nothing when no editor has the note open: an HTML tag could not be told from a Markdown image', () => {
          openInEditor('Notes/another note.md', '![Callout caption](https://example.com/md.png)');
          const { section, paragraph, imgs: [img] } = renderedSection({ src: 'https://example.com/md.png', alt: 'Callout caption' });

          makeManager().wrapWebImages(section, contextFor(null));

          expect(img.parentElement).toBe(paragraph);
        });
      });

      it('gives the embed an alignment the image already has', () => {
        const { section, imgs: [img] } = renderedSection({ src: 'https://example.com/a.png', alt: 'Web caption' });
        img.classList.add('image-converter-aligned', 'image-position-right', 'image-wrap');

        makeManager().wrapWebImages(section, markdownSection());

        const embed = img.parentElement!;
        expect(['image-converter-aligned', 'image-position-right', 'image-wrap'].every((c) => embed.classList.contains(c))).toBe(true);
        expect(embed.classList.contains('image-no-wrap')).toBe(false);
      });

      it('hides the caption of a type in Skip caption extensions', () => {
        plugin.settings.skipCaptionExtensions = 'png';
        const { section, imgs: [img] } = renderedSection({ src: 'https://example.com/a.png', alt: 'Web caption' });

        makeManager().wrapWebImages(section, markdownSection());

        expect(img.parentElement!.classList.contains(NO_CAPTION_CLASS)).toBe(true);
        expect(img.getAttribute('alt')).toBe('Web caption');
      });

      it('marks the embed once its image has loaded', () => {
        const { section, imgs: [img] } = renderedSection({ src: 'https://example.com/a.png', alt: 'Web caption' });
        let loaded = false;
        Object.defineProperty(img, 'complete', { configurable: true, get: () => loaded });
        Object.defineProperty(img, 'naturalWidth', { configurable: true, get: () => (loaded ? 800 : 0) });
        document.body.appendChild(section);

        makeManager().wrapWebImages(section, markdownSection());
        expect(img.parentElement!.classList.contains(IMAGE_LOADED_CLASS)).toBe(false);
        loaded = true;
        img.dispatchEvent(new Event('load'));

        expect(img.parentElement!.classList.contains(IMAGE_LOADED_CLASS)).toBe(true);
      });

      it('does nothing with captions off', () => {
        plugin.settings.enableImageCaptions = false;
        const { section, paragraph, imgs: [img] } = renderedSection({ src: 'https://example.com/a.png', alt: 'Web caption' });

        makeManager().wrapWebImages(section, markdownSection());

        expect(img.parentElement).toBe(paragraph);
      });

      it('cleanup takes the embed away and puts the image back where it was', () => {
        const { section, paragraph, imgs: [img] } = renderedSection(
          { src: 'https://example.com/a.png', alt: 'Web caption' },
        );
        const after = paragraph.appendChild(document.createTextNode(' text after'));
        document.body.appendChild(section);
        const manager = makeManager();
        manager.wrapWebImages(section, markdownSection());

        manager.cleanup();

        expect(img.parentElement).toBe(paragraph);
        expect(img.nextSibling).toBe(after);
        expect(section.querySelectorAll(`[${WEB_WRAPPER_ATTR}], .${WEB_EMBED_CLASS}`)).toHaveLength(0);
      });
    });
  });
});
