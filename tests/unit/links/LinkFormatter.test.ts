import { describe, it, expect, beforeEach, vi } from 'vitest';
import { MarkdownView, type App, type Workspace, type WorkspaceLeaf, type TFile } from 'obsidian';
import { LinkFormatter } from '../../../src/LinkFormatter';
import type { LinkFormat, PathFormat } from '../../../src/settings/LinkFormatSettings';
import type { NonDestructiveResizePreset } from '../../../src/settings/NonDestructiveResizeSettings';
import { fakeAppWithResourcePath, fakeApp, fakeTFile } from '../../factories/obsidian';
import { setMockImageSize } from '../../helpers/test-setup';
import { IMAGE_FILENAMES } from '../../helpers/filename-corpus';

function makeFormatterWithFiles(paths: string[]): { app: ReturnType<typeof fakeAppWithResourcePath>['app']; files: TFile[]; formatter: LinkFormatter } {
  const files = paths.map((pathStr) => fakeTFile({ path: pathStr, name: pathStr.split('/').pop()! }));
  const { app } = fakeAppWithResourcePath({ files }) as { app: App };
  const workspace: Workspace = {
    ...(fakeApp().workspace as Workspace),
    getActiveFile: vi.fn(() => null)
  } as unknown as Workspace;
  app.workspace = workspace;
  return { app, files, formatter: new LinkFormatter(app) };
}

function encodeSpacesAndPercent(inputPath: string): string {
  // Mirror encodeMarkdownPath(): a "%" to %25, as Obsidian decodes the path (#572), and spaces to %20
  return inputPath.replace(/%/g, '%25').replace(/\s/g, '%20');
}

// -----------------------------------------------------------------------------
// Core behaviors (merged from formatting and path/encoding)
// -----------------------------------------------------------------------------

describe('LinkFormatter — core behaviors', () => {
  beforeEach(() => {
    setMockImageSize(100, 100);
  });

  it('wikilink with absolute path: ![[/{path}]]', async () => {
    const { files, formatter } = makeFormatterWithFiles(['images/pic.png']);
    const result = await formatter.formatLink(
      files[0].path,
      'wikilink',
      'absolute',
      null,
      null
    );
    expect(result).toBe('![[/images/pic.png]]');
  });

  it('markdown with absolute path encodes spaces only', async () => {
    const { files, formatter } = makeFormatterWithFiles(['folder/My Image 1.png']);
    const res = await formatter.formatLink(
      files[0].path,
      'markdown',
      'absolute',
      null,
      null
    );
    expect(res).toBe('![](/folder/My%20Image%201.png)');
  });

  it('absolute path starts with a leading slash', async () => {
    const { formatter, files } = makeFormatterWithFiles(['a/b/photo.png']);
    const out = await formatter.formatLink(files[0].path, 'wikilink', 'absolute', null, null);
    expect(out).toBe('![[/a/b/photo.png]]');
  });

  it('relative path with same folder uses ./filename (wikilink)', async () => {
    const note = fakeTFile({ path: 'a/note.md' });
    const { files, formatter } = makeFormatterWithFiles(['a/image.png']);
    const out = await formatter.formatLink(files[0].path, 'wikilink', 'relative', note, null);
    expect(out).toBe('![[./image.png]]');
  });

  it('relative path with parent folder uses ../ (markdown)', async () => {
    const note = fakeTFile({ path: 'notes/n.md' });
    const { formatter, files } = makeFormatterWithFiles(['images/pic.png']);
    const out = await formatter.formatLink(files[0].path, 'markdown', 'relative', note, null);
    expect(out).toBe('![](../images/pic.png)');
  });

  it('relative wikilink with multi-level traversal uses ../../', async () => {
    const note = fakeTFile({ path: 'Notes/Sub/Note.md' });
    const { formatter, files } = makeFormatterWithFiles(['Assets/image with spaces.png']);
    const out = await formatter.formatLink(files[0].path, 'wikilink', 'relative', note, null);
    expect(out).toBe('![[../../Assets/image with spaces.png]]');
  });

  it('shortest path uses only the filename (wikilink)', async () => {
    const { formatter, files } = makeFormatterWithFiles(['deep/path/photo.png']);
    const out = await formatter.formatLink(files[0].path, 'wikilink', 'shortest', null, null);
    expect(out).toBe('![[photo.png]]');
  });

  it('shortest path uses the whole path when another file has the same name, as Obsidian does', async () => {
    const { formatter, files } = makeFormatterWithFiles(['gaming/game1/images/cover.png', 'gaming/game2/images/Cover.PNG', 'gaming/game1/images/my map.png']);
    expect(await formatter.formatLink(files[0].path, 'wikilink', 'shortest', null, null)).toBe('![[gaming/game1/images/cover.png]]');
    expect(await formatter.formatLink(files[1].path, 'markdown', 'shortest', null, null)).toBe('![](gaming/game2/images/Cover.PNG)');
    // A name no other file has stays short
    expect(await formatter.formatLink(files[2].path, 'markdown', 'shortest', null, null)).toBe('![](my%20map.png)');
  });

  it('encodes spaces in markdown (absolute)', async () => {
    const { formatter, files } = makeFormatterWithFiles(['img/My Pic.png']);
    const out = await formatter.formatLink(files[0].path, 'markdown', 'absolute', null, null);
    expect(out).toBe('![](/img/My%20Pic.png)');
  });

  it('encodes a % in markdown and not in a wikilink, as Obsidian decodes only the first (#572)', async () => {
    const { formatter, files } = makeFormatterWithFiles(['img/sale 50% off.png']);
    expect(await formatter.formatLink(files[0].path, 'markdown', 'shortest', null, null)).toBe('![](sale%2050%25%20off.png)');
    expect(await formatter.formatLink(files[0].path, 'wikilink', 'shortest', null, null)).toBe('![[sale 50% off.png]]');
  });

  it('preserves spaces in wikilink (absolute)', async () => {
    const { formatter, files } = makeFormatterWithFiles(['img/My Pic.png']);
    const out = await formatter.formatLink(files[0].path, 'wikilink', 'absolute', null, null);
    expect(out).toBe('![[/img/My Pic.png]]');
  });

  it('special characters (non-space) are not encoded in markdown', async () => {
    const { formatter, files } = makeFormatterWithFiles(['img/p#ic(1).png']);
    const out = await formatter.formatLink(files[0].path, 'markdown', 'absolute', null, null);
    expect(out).toBe('![](/img/p#ic(1).png)');
  });

  it('a resize preset adds |width to a wikilink', async () => {
    const { formatter, files } = makeFormatterWithFiles(['img/pic.png']);
    const preset: NonDestructiveResizePreset = {
      name: 'Width 50',
      resizeDimension: 'width',
      width: 50,
      resizeScaleMode: 'auto',
      respectEditorMaxWidth: false,
      maintainAspectRatio: true,
      resizeUnits: 'pixels',
    };
    setMockImageSize(100, 100);
    const out = await formatter.formatLink(files[0].path, 'wikilink', 'absolute', null, preset);
    expect(out).toBe('![[/img/pic.png|50]]');
  });

  it('a resize preset gives a Markdown link |width as its alt text', async () => {
    const { formatter, files } = makeFormatterWithFiles(['img/pic.png']);
    const preset: NonDestructiveResizePreset = {
      name: 'Width 40',
      resizeDimension: 'width',
      width: 40,
      resizeScaleMode: 'auto',
      respectEditorMaxWidth: false,
      maintainAspectRatio: true,
      resizeUnits: 'pixels',
    };
    setMockImageSize(100, 100);
    const out = await formatter.formatLink(files[0].path, 'markdown', 'absolute', null, preset);
    expect(out).toBe('![|40](/img/pic.png)');
  });

  it('no resize => empty alt for markdown', async () => {
    const { formatter, files } = makeFormatterWithFiles(['img/pic.png']);
    const out = await formatter.formatLink(files[0].path, 'markdown', 'absolute', null, null);
    expect(out).toBe('![](/img/pic.png)');
  });

  it('output paths use forward slashes (wikilink absolute)', async () => {
    const { formatter, files } = makeFormatterWithFiles(['folder/sub/p.png']);
    const out = await formatter.formatLink(files[0].path, 'wikilink', 'absolute', null, null);
    expect(out.startsWith('![[/')).toBe(true);
    expect(out.includes('\\')).toBe(false);
  });

  it('Unicode in markdown absolute is preserved (no encoding)', async () => {
    const { formatter, files } = makeFormatterWithFiles(['Assets/中文-汉字-測試.png']);
    const link = await formatter.formatLink(files[0].path, 'markdown', 'absolute', null);
    expect(link).toBe('![](/Assets/中文-汉字-測試.png)');
  });

  it('encodes spaces as %20 in markdown shortest', async () => {
    const { formatter, files } = makeFormatterWithFiles(['Assets/image with spaces.png']);
    const link = await formatter.formatLink(files[0].path, 'markdown', 'shortest', null);
    expect(link).toBe('![](image%20with%20spaces.png)');
  });
});

// -----------------------------------------------------------------------------
// The caption typed in the "Show window" window (#516)
// -----------------------------------------------------------------------------

describe('LinkFormatter — captions (#516)', () => {
  const width50: NonDestructiveResizePreset = {
    name: 'Width 50',
    resizeDimension: 'width',
    width: 50,
    resizeScaleMode: 'auto',
    respectEditorMaxWidth: false,
    maintainAspectRatio: true,
    resizeUnits: 'pixels',
  };
  beforeEach(() => setMockImageSize(640, 480));

  it.each<[string, LinkFormat, NonDestructiveResizePreset | null, string, string]>([
    ['a wikilink', 'wikilink', null, 'A red fox', '![[/img/my pic.png|A red fox]]'],
    ['a Markdown link', 'markdown', null, 'A red fox', '![A red fox](/img/my%20pic.png)'],
    ['a wikilink with a size', 'wikilink', width50, 'A red fox', '![[/img/my pic.png|A red fox|50]]'],
    ['a Markdown link with a size', 'markdown', width50, 'A red fox', '![A red fox|50](/img/my%20pic.png)'],
    ['a wikilink, none typed', 'wikilink', width50, '  ', '![[/img/my pic.png|50]]'],
    ['a Markdown link, none typed', 'markdown', null, '', '![](/img/my%20pic.png)'],
    ['a Markdown link, with what would break it', 'markdown', null, 'Figure [1] | a \\', '![Figure (1) / a](/img/my%20pic.png)'],
    // Alone, Obsidian would read these as the image's size. The image's own width after them changes nothing else
    ['a wikilink, a number alone', 'wikilink', null, '2024', '![[/img/my pic.png|2024|640]]'],
    ['a Markdown link, a number alone', 'markdown', null, '300x200', '![300x200|640](/img/my%20pic.png)'],
    ['a wikilink, a number with a size', 'wikilink', width50, '2024', '![[/img/my pic.png|2024|50]]'],
  ])('%s', async (_what, format, preset, caption, link) => {
    const { formatter, files } = makeFormatterWithFiles(['img/my pic.png']);
    expect(await formatter.formatLink(files[0].path, format, 'absolute', null, preset, caption)).toBe(link);
  });
});

// -----------------------------------------------------------------------------
// Corpus coverage (absolute and relative same-folder)
// -----------------------------------------------------------------------------

describe('LinkFormatter — corpus coverage', () => {
  beforeEach(() => setMockImageSize(64, 48));

  it.each(IMAGE_FILENAMES.map((name) => `Assets/${name}`))(
    'wikilink absolute preserves characters: %s',
    async (vaultPath) => {
      const { formatter } = makeFormatterWithFiles([vaultPath]);
      const out = await formatter.formatLink(
        vaultPath,
        'wikilink' as LinkFormat,
        'absolute' as PathFormat,
        null,
        null
      );
      expect(out).toBe(`![[${`/${vaultPath}`}]]`);
    }
  );

  it.each(IMAGE_FILENAMES.map((name) => `Assets/${name}`))(
    'markdown absolute encodes spaces (and NBSP) and %% only: %s',
    async (vaultPath) => {
      const { formatter } = makeFormatterWithFiles([vaultPath]);
      const out = await formatter.formatLink(
        vaultPath,
        'markdown' as LinkFormat,
        'absolute' as PathFormat,
        null,
        null
      );
      expect(out).toBe(`![](${encodeSpacesAndPercent(`/${vaultPath}`)})`);
    }
  );

  const sameFolderNames = ['image with spaces.png', '中文-汉字-測試.png', '😀-emoji.png'];
  const paths = sameFolderNames.map((name) => `Notes/${name}`);

  it.each(paths)('wikilink relative uses ./ for same folder: %s', async (vaultPath) => {
    const note = fakeTFile({ path: 'Notes/note.md' });
    const { formatter } = makeFormatterWithFiles(paths);
    const out = await formatter.formatLink(vaultPath, 'wikilink', 'relative', note, null);
    const filename = vaultPath.split('/').pop()!;
    expect(out).toBe(`![[./${filename}]]`);
  });

  it.each(paths)('markdown relative uses ./ and encodes only spaces: %s', async (vaultPath) => {
    const note = fakeTFile({ path: 'Notes/note.md' });
    const { formatter } = makeFormatterWithFiles(paths);
    const out = await formatter.formatLink(vaultPath, 'markdown', 'relative', note, null);
    const filename = vaultPath.split('/').pop()!;
    expect(out).toBe(`![](${encodeSpacesAndPercent(`./${filename}`)})`);
  });
});

// -----------------------------------------------------------------------------
// Platform-specific (Phase 9: 25.6)
// -----------------------------------------------------------------------------

describe('LinkFormatter — Platform-specific (Phase 9)', () => {
  it('25.6 Desktop-specific: getEditorMaxWidth reads CodeMirror .cm-line width when available', () => {
    const file = fakeTFile({ path: 'img/p.png', name: 'p.png', extension: 'png' });
    const { app } = fakeAppWithResourcePath({ files: [file] }) as { app: App };

    // LinkFormatter.getEditorMaxWidth uses workspace.getMostRecentLeaf().view.editor.cm
    const leafPlaceholder = {} as WorkspaceLeaf;
    const view = new MarkdownView(leafPlaceholder);
    const cmLine = { clientWidth: 420 };
    const querySelector = vi.fn(() => cmLine);
    view.editor = { cm: { contentDOM: { querySelector } } } as unknown as MarkdownView['editor'];

    const leaf = { view } as unknown as WorkspaceLeaf;
    const workspace: Workspace = {
      ...(fakeApp().workspace as Workspace),
      getMostRecentLeaf: vi.fn(() => leaf)
    } as unknown as Workspace;

    app.workspace = workspace;

    const formatter = new LinkFormatter(app);
    const width = formatter.getEditorMaxWidth();

    expect(width).toBe(420);
    expect(querySelector).toHaveBeenCalledWith('.cm-line');
  });

  it('25.6 Desktop-specific: getEditorMaxWidth falls back to 800 when cm-line is missing', () => {
    const file = fakeTFile({ path: 'img/p.png', name: 'p.png', extension: 'png' });
    const { app } = fakeAppWithResourcePath({ files: [file] }) as { app: App };

    const leafPlaceholder = {} as WorkspaceLeaf;
    const view = new MarkdownView(leafPlaceholder);
    const querySelector = vi.fn(() => null);
    view.editor = { cm: { contentDOM: { querySelector } } } as unknown as MarkdownView['editor'];

    const leaf = { view } as unknown as WorkspaceLeaf;
    const workspace: Workspace = {
      ...(fakeApp().workspace as Workspace),
      getMostRecentLeaf: vi.fn(() => leaf)
    } as unknown as Workspace;

    app.workspace = workspace;

    const formatter = new LinkFormatter(app);
    const width = formatter.getEditorMaxWidth();

    expect(width).toBe(800);
  });
});
