/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AlignableImages, isInNoteContent } from '../../../src/AlignableImages';

type Mode = 'source' | 'preview';

/**
 * A tab showing a note: its container, and a view that gives the note's text as Obsidian's does, from
 * the editor's document in Live Preview and from its data in Reading view
 */
function noteTab(path: string, text: string, mode: Mode) {
  const containerEl = document.createElement('div');
  containerEl.className = 'workspace-leaf-content';
  containerEl.setAttribute('data-type', 'markdown');
  document.body.appendChild(containerEl);
  const makeDoc = (value: string) => ({ toString: () => value });
  const view: any = {
    containerEl,
    file: { path },
    getMode: () => mode,
    data: text,
    editor: { cm: { state: { doc: makeDoc(text) } } },
  };
  // Changes the note's text: a new document in the editor, new data in Reading view
  const setText = (value: string) => {
    view.data = value;
    view.editor.cm.state.doc = makeDoc(value);
  };
  return { containerEl, view, setText };
}

function appWith(...views: any[]) {
  return { workspace: { iterateAllLeaves: (callback: (leaf: any) => void) => views.forEach((view) => callback({ view })) } } as any;
}

/**
 * Notes in the vault that others embed: an app whose links resolve to them by name, from the note
 * given in its own folder first, and whose vault reads their text
 */
function vaultNotes(app: any, notes: Record<string, string>) {
  const files = new Map<string, any>();
  for (const [path, text] of Object.entries(notes)) files.set(path, { path, extension: 'md', stat: { mtime: 1 }, text });
  const resolve = vi.fn((linkpath: string, sourcePath: string) => {
    const folder = sourcePath.includes('/') ? sourcePath.slice(0, sourcePath.lastIndexOf('/') + 1) : '';
    return files.get(`${folder}${linkpath}.md`) ?? files.get(`${linkpath}.md`) ?? null;
  });
  const read = vi.fn(async (file: any) => file.text as string);
  app.metadataCache = { getFirstLinkpathDest: resolve };
  app.vault = { cachedRead: read };
  // Changes a note's text, as saving it does
  const edit = (path: string, text: string) => {
    const file = files.get(path);
    file.text = text;
    file.stat = { mtime: file.stat.mtime + 1 };
  };
  return { resolve, read, edit };
}

// Lets the vault's reads finish
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

// Adds HTML inside an element and returns the element added
function add(parent: Element, html: string): HTMLElement {
  parent.insertAdjacentHTML('beforeend', html);
  return parent.lastElementChild as HTMLElement;
}

const img = (parent: Element) => parent.querySelector('img') as HTMLImageElement;

const NOTE_TEXT = [
  '- High priority ⏫',
  '',
  'e1: ![|120](https://example.com/web.png) beside its text',
  '',
  '<img src="https://example.com/tag.png" width="120">',
  '',
  '<img src="pics/local.png">',
  '',
  '![](data:image/png;base64,AAAA)',
  '',
  '![](https://example.com/a%20b.png)',
  '',
  '![🔥](https://example.com/fire.png)',
  '',
  '```diagram',
  'https://diagram.example.com/d.png',
  '```',
].join('\n');

describe('AlignableImages (#567)', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  describe('in the editor\'s lines', () => {
    function editorLine() {
      const tab = noteTab('n.md', NOTE_TEXT, 'source');
      const line = add(add(add(tab.containerEl, '<div class="markdown-source-view"></div>'), '<div class="cm-content"></div>'), '<div class="cm-line">Text </div>');
      return { images: new AlignableImages(appWith(tab.view)), line };
    }

    it.each([
      ['a vault image embed', '<span class="internal-embed image-embed"><img src="app://x/v/a.png"></span>'],
      ['a web image embed', '<span class="image-embed"><img src="https://example.com/web.png"></span>'],
      ['an HTML <img> tag', '<span class="cm-html-embed"><img src="https://example.com/tag.png"></span>'],
    ])('%s is aligned', (_name, html) => {
      const { images, line } = editorLine();
      expect(images.isAlignable(img(add(line, html)))).toBe(true);
    });

    it.each([
      ['an emoji Iconize draws', '<span class="cm-iconize-icon"><img class="emoji" src="https://cdn.example.com/2b06.svg"></span>'],
      ['a favicon Link Favicons draws', '<span><img class="link-favicon" src="data:image/png;base64,FAV"></span>'],
      ['a highlight\'s colour dot', '<span class="cm-highlight-color-widget"><img class="highlight-swatch" src="data:image/svg+xml,<svg/>"></span>'],
    ])('%s is not', (_name, html) => {
      const { images, line } = editorLine();
      expect(images.isAlignable(img(add(line, html)))).toBe(false);
    });
  });

  describe('in Reading view', () => {
    function readingView(text = NOTE_TEXT) {
      const tab = noteTab('n.md', text, 'preview');
      const sizer = add(add(add(tab.containerEl, '<div class="markdown-reading-view"></div>'), '<div class="markdown-preview-view markdown-rendered"></div>'), '<div class="markdown-preview-sizer"></div>');
      return { images: new AlignableImages(appWith(tab.view)), sizer, tab };
    }

    it.each([
      ['a vault image embed', '<div><span class="internal-embed image-embed"><img src="app://x/v/a.png"></span></div>'],
      ['a web image the note writes, beside text', '<div><p>e1: <img src="https://example.com/web.png" width="120"> beside its text</p></div>'],
      ['an <img> tag the note writes', '<div><p>Tag <img src="https://example.com/tag.png" width="120"></p></div>'],
      ['an <img> tag of a vault file, drawn with an app:// address', '<div><p>Local <img src="app://abc/C:/vault/pics/local.png?123"></p></div>'],
      ['a data: URL the note writes', '<div><p>Data <img src="data:image/png;base64,AAAA"></p></div>'],
      ['a web image whose address the note encodes', '<div><p>Encoded <img src="https://example.com/a%20b.png"></p></div>'],
      ['a diagram a code block draws, on no line of text', '<div class="block-language-diagram"><img src="https://diagram.example.com/d.png"></div>'],
      ['an image the note writes with an emoji for its alt text, on a line of its own', '<div><p><img alt="🔥" src="https://example.com/fire.png"></p></div>'],
    ])('%s is aligned', (_name, html) => {
      const { images, sizer } = readingView();
      expect(images.isAlignable(img(add(sizer, html)))).toBe(true);
    });

    it.each([
      ['an emoji in a list item', '<div><ul><li>High priority <span><img class="emoji" src="https://cdn.example.com/2b06.svg"></span></li></ul></div>'],
      ['a favicon at the start of a link', '<div><p><a class="external-link" href="https://site.example.com"><img class="link-favicon" src="data:image/png;base64,FAV">site</a></p></div>'],
      ['an emoji in a table cell', '<div><table><tbody><tr><td>High <span><img class="emoji" src="https://cdn.example.com/2b06.svg"></span></td></tr></tbody></table></div>'],
      ['an emoji in a query\'s results, as Tasks draws them', '<div class="block-language-tasks"><ul><li>A task <span><img class="emoji" src="https://cdn.example.com/2b06.svg"></span></li></ul></div>'],
      ['an emoji in a callout\'s title', '<div><div class="callout"><div class="callout-title"><div class="callout-title-inner">Priority <span><img class="emoji" alt="⏫" src="https://cdn.example.com/23eb.svg"></span></div></div></div></div>'],
      ['a favicon in a callout\'s title', '<div><div class="callout"><div class="callout-title"><div class="callout-title-inner">See <a class="external-link" href="https://site.example.com"><img class="link-favicon" src="data:image/png;base64,FAV">site</a></div></div></div></div>'],
      ['an emoji alone in a table cell', '<div><table><tbody><tr><td><span><img class="emoji" alt="⏫" src="https://cdn.example.com/23eb.svg"></span></td></tr></tbody></table></div>'],
      ['an emoji alone in a list item', '<div><ul><li><span class="list-bullet"></span><span><img class="emoji" alt="⏫" src="https://cdn.example.com/23eb.svg"></span></li></ul></div>'],
      ['an emoji alone in a quote', '<div><blockquote><p><span><img class="emoji" alt="⏫" src="https://cdn.example.com/23eb.svg"></span></p></blockquote></div>'],
      ['a keycap emoji alone', '<div><p><img class="emoji" alt="1️⃣" src="https://cdn.example.com/31-20e3.svg"></p></div>'],
    ])('%s is not', (_name, html) => {
      const { images, sizer } = readingView();
      expect(images.isAlignable(img(add(sizer, html)))).toBe(false);
    });

    it('takes an image the note writes once its text changes', () => {
      const { images, sizer, tab } = readingView('Nothing yet.');
      const drawn = img(add(sizer, '<div><p>New <img src="https://example.com/new.png"></p></div>'));
      expect(images.isAlignable(drawn)).toBe(false);
      tab.setText('New ![](https://example.com/new.png)');
      expect(images.isAlignable(drawn)).toBe(true);
    });

    it('ignores an image written only in code', () => {
      const { images, sizer } = readingView('`![](https://example.com/code.png)`\n\nText');
      expect(images.isAlignable(img(add(sizer, '<div><p>Text <img src="https://example.com/code.png"></p></div>')))).toBe(false);
    });
  });

  describe('in what Live Preview renders as Reading view does (a callout)', () => {
    function callout(text: string) {
      const tab = noteTab('n.md', text, 'source');
      const content = add(add(tab.containerEl, '<div class="markdown-source-view"></div>'), '<div class="cm-content"></div>');
      const rendered = add(add(content, '<div class="cm-embed-block cm-callout"></div>'), '<div class="markdown-rendered"></div>');
      return { images: new AlignableImages(appWith(tab.view)), rendered, tab };
    }

    it('aligns a web image the editor\'s text writes, and not an emoji beside text', () => {
      const { images, rendered } = callout('> [!note]\n> ![](https://example.com/callout.png)\n> Priority ⏫');
      expect(images.isAlignable(img(add(rendered, '<p>Image <img src="https://example.com/callout.png"></p>')))).toBe(true);
      expect(images.isAlignable(img(add(rendered, '<p>Priority <span><img class="emoji" src="https://cdn.example.com/2b06.svg"></span></p>')))).toBe(false);
    });

    it('reads the editor\'s text again only for a new document', () => {
      const { images, rendered, tab } = callout('> [!note]\n> Text');
      const drawn = img(add(rendered, '<p>Image <img src="https://example.com/typed.png"></p>'));
      expect(images.isAlignable(drawn)).toBe(false);
      tab.setText('> [!note]\n> Image ![](https://example.com/typed.png)');
      expect(images.isAlignable(drawn)).toBe(true);
    });

    it('holds the text of only the last few notes it checked', () => {
      const tabs = Array.from({ length: 20 }, (_, i) => noteTab(`n${i}.md`, `> [!note]\n> Image ![](https://example.com/${i}.png)`, 'source'));
      const images = new AlignableImages(appWith(...tabs.map((tab) => tab.view)));
      const drawn = tabs.map((tab, i) => {
        const content = add(add(tab.containerEl, '<div class="markdown-source-view"></div>'), '<div class="cm-content"></div>');
        const rendered = add(add(content, '<div class="cm-embed-block cm-callout"></div>'), '<div class="markdown-rendered"></div>');
        return img(add(rendered, `<p>Image <img src="https://example.com/${i}.png"></p>`));
      });
      const firstRead = vi.spyOn(tabs[0].view.editor.cm.state.doc, 'toString');
      expect(images.isAlignable(drawn[0])).toBe(true);
      expect(images.isAlignable(drawn[0])).toBe(true);
      expect(firstRead).toHaveBeenCalledTimes(1);
      for (const image of drawn.slice(1)) expect(images.isAlignable(image)).toBe(true);
      // Let go of: read again
      expect(images.isAlignable(drawn[0])).toBe(true);
      expect(firstRead).toHaveBeenCalledTimes(2);
    });
  });

  describe('in a note another note embeds', () => {
    const OTHER = [
      'Its line with an icon ⏫ and a web image ![|120](https://example.com/embedded.png) in it.',
      '',
      'A tag <img src="https://example.com/embedded-tag.png"> in a sentence.',
    ].join('\n');

    // A note open in a mode that embeds "Other", drawn as Obsidian draws an embed in both modes
    function embedding(mode: Mode, notes: Record<string, string> = { 'Other.md': OTHER }) {
      const tab = noteTab('host.md', 'Host text\n\n![[Other]]', mode);
      const content = mode === 'preview'
        ? add(add(add(tab.containerEl, '<div class="markdown-reading-view"></div>'), '<div class="markdown-preview-view markdown-rendered"></div>'), '<div class="markdown-preview-sizer"></div>')
        : add(add(tab.containerEl, '<div class="markdown-source-view"></div>'), '<div class="cm-content"></div>');
      const embedded = add(add(add(content, '<span class="internal-embed markdown-embed inline-embed is-loaded" src="Other"></span>'), '<div class="markdown-embed-content"></div>'), '<div class="markdown-preview-view markdown-rendered"></div>');
      const app = appWith(tab.view);
      const vault = vaultNotes(app, notes);
      const realign = vi.fn();
      return { images: new AlignableImages(app, realign), embedded, realign, vault, app, tab };
    }

    it.each<Mode>(['preview', 'source'])('aligns a web image its text writes beside text once it is read, and checks it again then (%s)', async (mode) => {
      const { images, embedded, realign } = embedding(mode);
      const web = img(add(embedded, '<p>Its line with an icon and a web image <img src="https://example.com/embedded.png" width="120"> in it.</p>'));
      // Not known until its text is read
      expect(images.isAlignable(web)).toBeNull();
      expect(realign).not.toHaveBeenCalled();
      await flush();
      expect(realign).toHaveBeenCalledWith(web, 'host.md');
      expect(images.isAlignable(web)).toBe(true);
    });

    it('aligns an <img> tag its text writes, and not an icon beside text', async () => {
      const { images, embedded, realign } = embedding('preview');
      const tag = img(add(embedded, '<p>A tag <img src="https://example.com/embedded-tag.png"> in a sentence.</p>'));
      const emoji = img(add(embedded, '<p>Its line with an icon <span><img class="emoji" src="https://cdn.example.com/2b06.svg"></span></p>'));
      expect(images.isAlignable(tag)).toBeNull();
      expect(images.isAlignable(emoji)).toBeNull();
      await flush();
      expect(images.isAlignable(tag)).toBe(true);
      expect(images.isAlignable(emoji)).toBe(false);
      expect(realign).toHaveBeenCalledTimes(2);
    });

    it('reads its text once for all the images waiting, and again once it changes', async () => {
      const { images, embedded, realign, vault } = embedding('preview');
      const first = img(add(embedded, '<p>Its line <img src="https://example.com/embedded.png"></p>'));
      const later = img(add(embedded, '<p>Later <img src="https://example.com/later.png"></p>'));
      images.isAlignable(first);
      images.isAlignable(later);
      await flush();
      expect(vault.read).toHaveBeenCalledTimes(1);
      expect(images.isAlignable(later)).toBe(false);

      vault.edit('Other.md', `${OTHER}\n\nLater ![](https://example.com/later.png)`);
      realign.mockClear();
      // The text read before, until the note is read again
      expect(images.isAlignable(later)).toBe(false);
      expect(images.isAlignable(first)).toBe(true);
      await flush();
      expect(vault.read).toHaveBeenCalledTimes(2);
      expect(realign.mock.calls.map(([drawn]) => drawn)).toEqual([later, first]);
      expect(images.isAlignable(later)).toBe(true);
    });

    it('aligns an image on no line of text without waiting, as before', () => {
      const { images, embedded } = embedding('preview');
      expect(images.isAlignable(img(add(embedded, '<div class="block-language-diagram"><img src="https://diagram.example.com/d.png"></div>')))).toBe(true);
    });

    it('resolves a nested embed\'s link from the note it is in', async () => {
      const { images, embedded, vault } = embedding('preview', {});
      // "Other" is deep/Other.md, and "Inner" from there deep/Inner.md
      vault.resolve.mockImplementation((linkpath: string, sourcePath: string) => {
        if (linkpath === 'Other' && sourcePath === 'host.md') return { path: 'deep/Other.md', extension: 'md', stat: { mtime: 1 }, text: 'Text\n\n![[Inner]]' };
        if (linkpath === 'Inner' && sourcePath === 'deep/Other.md') return { path: 'deep/Inner.md', extension: 'md', stat: { mtime: 1 }, text: 'Inner ![](https://example.com/inner.png)' };
        return null;
      });
      const inner = add(add(add(embedded, '<span class="internal-embed markdown-embed" src="Inner#Section"></span>'), '<div class="markdown-embed-content"></div>'), '<div class="markdown-preview-view markdown-rendered"></div>');
      const web = img(add(inner, '<p>Inner <img src="https://example.com/inner.png"></p>'));
      images.isAlignable(web);
      await flush();
      expect(vault.resolve).toHaveBeenCalledWith('Inner', 'deep/Other.md');
      expect(images.isAlignable(web)).toBe(true);
    });

    it('does not align an image beside text in an embed whose link resolves to no note', () => {
      const { images, embedded, vault } = embedding('preview', {});
      expect(images.isAlignable(img(add(embedded, '<p>Text <img src="https://example.com/embedded.png"></p>')))).toBe(false);
      expect(vault.read).not.toHaveBeenCalled();
    });

    it('checks no image again that is no longer drawn', async () => {
      const { images, embedded, realign } = embedding('preview');
      const gone = img(add(embedded, '<p>Its line <img src="https://example.com/embedded.png"></p>'));
      images.isAlignable(gone);
      gone.remove();
      await flush();
      expect(realign).not.toHaveBeenCalled();
    });

    it('reads its text again after a read that failed, and checks no image again on the failure', async () => {
      const { images, embedded, realign, vault } = embedding('preview');
      vault.read.mockRejectedValueOnce(new Error('busy'));
      const web = img(add(embedded, '<p>Its line with an icon and a web image <img src="https://example.com/embedded.png"> in it.</p>'));
      expect(images.isAlignable(web)).toBeNull();
      await flush();
      // Checking it again would read again, and could fail again, over and over
      expect(realign).not.toHaveBeenCalled();
      // The next time the image is drawn
      expect(images.isAlignable(web)).toBeNull();
      await flush();
      expect(vault.read).toHaveBeenCalledTimes(2);
      expect(realign).toHaveBeenCalledWith(web, 'host.md');
      expect(images.isAlignable(web)).toBe(true);
    });

    it('holds the text of only the last few embedded notes, and lets go of none being read', async () => {
      const count = 20;
      const notes = Object.fromEntries(Array.from({ length: count }, (_, i) => [`N${i}.md`, `Text ![](https://example.com/${i}.png) in it.`]));
      const { images, embedded, realign, vault } = embedding('preview', notes);
      const drawn = Array.from({ length: count }, (_, i) => {
        const inner = add(add(add(embedded, `<span class="internal-embed markdown-embed" src="N${i}"></span>`), '<div class="markdown-embed-content"></div>'), '<div class="markdown-preview-view markdown-rendered"></div>');
        return img(add(inner, `<p>Text <img src="https://example.com/${i}.png"> in it.</p>`));
      });
      // All being read at once: each image is checked again once its note is read
      for (const image of drawn) expect(images.isAlignable(image)).toBeNull();
      await flush();
      expect(realign).toHaveBeenCalledTimes(count);
      expect(images.isAlignable(drawn[count - 1])).toBe(true);
      expect(vault.read).toHaveBeenCalledTimes(count);
      // The first note's text was let go of: read again
      expect(images.isAlignable(drawn[0])).toBeNull();
      expect(vault.read).toHaveBeenCalledTimes(count + 1);
    });

    it('checks no image again after it is cleared, as when the plugin unloads', async () => {
      const { images, embedded, realign } = embedding('preview');
      images.isAlignable(img(add(embedded, '<p>Its line <img src="https://example.com/embedded.png"></p>')));
      images.clear();
      await flush();
      expect(realign).not.toHaveBeenCalled();
    });
  });

  it.each([
    ['a banner above the text in Live Preview, which has the menu', '<div class="markdown-source-view"><div class="cm-scroller"><img src="b.png"></div></div>', true, false],
    ['a banner above the text in Reading view', '<div class="markdown-preview-view markdown-rendered"><div><img src="b.png"></div></div>', true, false],
    ['a canvas\'s image card', '<div class="canvas-node-content media-embed image-embed"><img src="b.png"></div>', false, false],
    ['an image in a tab of its own', '<div class="view-content"><img src="b.png"></div>', false, false],
    ['an image in a canvas\'s text card', '<div class="canvas-node-content"><div class="markdown-preview-view markdown-rendered"><div class="markdown-preview-sizer"><div class="image-embed"><img src="b.png"></div></div></div></div>', true, true],
  ])('tells where an image can be aligned, and get the default: %s', (_what, html, alignable, inContent) => {
    const image = img(add(document.body, html));
    expect(new AlignableImages(appWith()).isAlignable(image)).toBe(alignable);
    expect(isInNoteContent(image)).toBe(inContent);
  });

  describe('in a canvas\'s cards', () => {
    const web = 'https://example.com/web.png';
    const beside = (src: string) => `<p>Text beside it <img src="${src}"></p>`;

    // A canvas with these cards, each drawn as Obsidian draws it: a note's card has no src, as an embed has
    function canvasTab(cards: Record<string, { text?: string; file?: any }>, notes: Record<string, string> = {}) {
      const tab = noteTab('board.canvas', '', 'preview');
      const drawn: Record<string, HTMLElement> = {};
      const nodes = new Map(Object.entries(cards).map(([id, card]) => {
        const nodeEl = add(tab.containerEl, '<div class="canvas-node"></div>');
        drawn[id] = add(add(nodeEl, `<div class="canvas-node-content${card.file ? ' markdown-embed' : ''}"></div>`), '<div class="markdown-preview-view markdown-rendered"></div>');
        return [id, { id, nodeEl, ...card }];
      }));
      const view = { containerEl: tab.containerEl, file: { path: 'board.canvas' }, data: JSON.stringify({ nodes: Object.values(cards) }), canvas: { nodes } };
      const app = appWith(view);
      const vault = vaultNotes(app, notes);
      const realign = vi.fn();
      return { images: new AlignableImages(app, realign), drawn, nodes, realign, vault };
    }

    it('aligns a web image with a title a text card writes beside text, and not one only another card writes', () => {
      const { images, drawn } = canvasTab({ a: { text: `![](${web} "A title")\nText beside it` }, b: { text: 'Text beside it' } });
      expect(images.isAlignable(img(add(drawn.a, beside(web))))).toBe(true);
      expect(images.isAlignable(img(add(drawn.b, beside(web))))).toBe(false);
    });

    it('goes by a card\'s text as it is now', () => {
      const { images, drawn, nodes } = canvasTab({ a: { text: 'Text beside it' } });
      const drawnImg = img(add(drawn.a, beside(web)));
      expect(images.isAlignable(drawnImg)).toBe(false);
      (nodes.get('a') as any).text = `![](${web})\nText beside it`;
      expect(images.isAlignable(drawnImg)).toBe(true);
    });

    it('aligns a web image the note a card shows writes beside text, and not an icon there', async () => {
      const file = { path: 'Other.md', extension: 'md', stat: { mtime: 1 }, text: `![](${web})\nText beside it` };
      const { images, drawn, realign } = canvasTab({ a: { file } });
      const [own, icon] = [web, 'https://cdn.example.com/2b06.svg'].map((src) => img(add(drawn.a, beside(src))));
      expect(images.isAlignable(own)).toBeNull();
      await flush();
      expect(realign).toHaveBeenCalledWith(own, 'board.canvas');
      expect(images.isAlignable(own)).toBe(true);
      expect(images.isAlignable(icon)).toBe(false);
    });

    it('resolves an embed in the note a card shows from that note', () => {
      const file = { path: 'folder/Other.md', extension: 'md', stat: { mtime: 1 }, text: '![[Inner]]' };
      const { images, drawn, vault } = canvasTab({ a: { file } }, { 'folder/Inner.md': `![](${web}) beside text` });
      const embed = add(drawn.a, '<span class="internal-embed markdown-embed" src="Inner"><div class="markdown-rendered"></div></span>');
      images.isAlignable(img(add(embed.firstElementChild as Element, beside(web))));
      expect(vault.resolve).toHaveBeenCalledWith('Inner', 'folder/Other.md');
      expect(vault.read).toHaveBeenCalledTimes(1);
    });
  });

  it('does not align an icon beside text in rendered Markdown of no note it can read', () => {
    const images = new AlignableImages(appWith());
    const rendered = add(document.body, '<div class="markdown-rendered"></div>');
    expect(images.isAlignable(img(add(rendered, '<p>Text <img class="emoji" src="https://cdn.example.com/2b06.svg"></p>')))).toBe(false);
    expect(images.isAlignable(img(add(rendered, '<div><img src="https://example.com/alone.png"></div>')))).toBe(true);
  });
});
