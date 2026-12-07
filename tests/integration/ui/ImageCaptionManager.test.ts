/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unused-vars */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { MarkdownView, Platform } from 'obsidian';
import ImageConverterPlugin from '../../../src/main';
import { ImageCaptionManager, IMAGE_LOADED_CLASS, NO_CAPTION_CLASS, WEB_EMBED_CLASS, WEB_WRAPPER_ATTR, webImageCaption, withoutCode } from '../../../src/ImageCaptionManager';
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

    describe('withoutCode: <img> tags written as code are text, not tags', () => {
      const tag = '<img src="https://example.com/a.png" alt="A">';

      it('leaves out a code block, and keeps the lines around it', () => {
        expect(withoutCode(['before', '```html', tag, '```', 'after'].join('\n'))).toBe('before\nafter');
      });

      it('leaves out a ~~~ code block, and one in a callout', () => {
        expect(withoutCode(['~~~', tag, '~~~', 'after'].join('\n'))).toBe('after');
        expect(withoutCode(['> [!note]', '> ```', `> ${tag}`, '> ```', '> after'].join('\n'))).toBe('> [!note]\n> after');
      });

      it('ends a code block only at a fence as long as its own, or longer, of the same character', () => {
        expect(withoutCode(['````', '```', tag, '~~~~', '`````', 'after'].join('\n'))).toBe('after');
      });

      it('leaves out inline code and %% comments', () => {
        expect(withoutCode(`a \`${tag}\` b \`\`${tag}\`\` c %%${tag}%% d`)).toBe('a  b  c  d');
      });

      it('keeps a tag that is not code', () => {
        expect(withoutCode(`text ${tag}`)).toBe(`text ${tag}`);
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

      it('leaves one of a Markdown image and an HTML <img> tag with the same address and alt text, and captions the other', () => {
        const markdown = '![Same](https://example.com/a.png) <img src="https://example.com/a.png" alt="Same">';
        const { section, imgs } = renderedSection(
          { src: 'https://example.com/a.png', alt: 'Same' },
          { src: 'https://example.com/a.png', alt: 'Same' },
        );

        makeManager().wrapWebImages(section, contextFor(markdown));

        expect(imgs.filter((img) => img.parentElement!.classList.contains(WEB_EMBED_CLASS))).toHaveLength(1);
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
