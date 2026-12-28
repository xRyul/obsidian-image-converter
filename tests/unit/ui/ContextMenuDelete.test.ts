/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ContextMenu } from '../../../src/ContextMenu';
import { DEFAULT_SETTINGS } from '../../../src/settings/defaults';
import { fakeApp, fakeTFile, fakeVault } from '../../factories/obsidian';

function makeEditor(text: string) {
  let doc = text;
  const lines = () => doc.split('\n');
  const dispatch = vi.fn((spec: any) => {
    const changes = ([] as any[]).concat(spec.changes).sort((a: any, b: any) => b.from - a.from);
    for (const change of changes) doc = `${doc.slice(0, change.from)}${change.insert}${doc.slice(change.to)}`;
  });

  return {
    lineCount: () => lines().length,
    getLine: (line: number) => lines()[line],
    getValue: () => doc,
    posToOffset: ({ line, ch }: { line: number; ch: number }) =>
      line >= lines().length ? doc.length : lines().slice(0, line).reduce((sum, value) => sum + value.length + 1, 0) + ch,
    cm: { dispatch },
    text: () => doc,
  };
}

describe('ContextMenu Delete image and link with percent characters (#572)', () => {
  let app: any;
  const note = fakeTFile({ path: 'Notes/Note.md', name: 'Note.md', basename: 'Note', extension: 'md' });

  beforeEach(() => {
    app = undefined;
  });

  function menuFor(imagePath: string, text: string, otherImagePaths: string[] = []) {
    const imageName = imagePath.split('/').pop() ?? imagePath;
    const image = fakeTFile({
      path: imagePath,
      name: imageName,
      basename: imageName.replace(/\.[^.]+$/, ''),
      extension: imageName.split('.').pop() ?? '',
    });
    const otherImages = otherImagePaths.map((path) => {
      const name = path.split('/').pop() ?? path;
      return fakeTFile({
        path,
        name,
        basename: name.replace(/\.[^.]+$/, ''),
        extension: name.split('.').pop() ?? '',
      });
    });
    app = fakeApp({ vault: fakeVault({ files: [note, image, ...otherImages] }) });
    app.fileManager.trashFile = vi.fn(async () => undefined);
    const editor = makeEditor(text);
    app.workspace.getActiveFile = vi.fn(() => note);
    app.workspace.getActiveViewOfType = vi.fn(() => ({ editor, getMode: () => 'source', file: note }));

    const settings = { ...DEFAULT_SETTINGS } as any;
    const menu = new ContextMenu(
      app,
      { settings } as any,
      { getImagePath: () => imagePath } as any,
      {} as any,
    );
    const img = document.createElement('img');
    img.setAttribute('src', imagePath);

    return { editor, image, menu, event: { target: img } as any };
  }

  it.each([
    ['a literal percent', 'images/50%.png', '![[images/50%.png]]'],
    ['an encoded space', 'images/my image.png', '![](images/my%20image.png)'],
    ['an encoded Unicode name', 'images/café.png', '![](images/caf%C3%A9.png)'],
    ['an encoded percent', 'images/50%.png', '![](images/50%25.png)'],
    ['a name with %20 in it', 'images/my%20image.png', '![](images/my%2520image.png)'],
    ['a name with %25 in it', 'images/50%25.png', '![](images/50%2525.png)'],
  ])('matches and deletes %s', async (_case, imagePath, link) => {
    const { editor, event, image, menu } = menuFor(imagePath, `${link}\nKept`);

    await menu.deleteImageAndLinkFromNote(event);

    expect(editor.text()).toBe('Kept');
    expect(app.fileManager.trashFile).toHaveBeenCalledWith(image);
    menu.onunload();
  });

  it.each([
    ['images/50%.png', 'images/50%25.png', '![[images/50%25.png]]'],
    ['images/50%25.png', 'images/50%.png', '![[images/50%.png]]'],
  ])('does not conflate literal wiki-link paths when deleting %s', async (imagePath, otherPath, keptLink) => {
    const text = '![[images/50%.png]]\n![[images/50%25.png]]\nKept';
    const { editor, event, image, menu } = menuFor(imagePath, text, [otherPath]);

    await menu.deleteImageAndLinkFromNote(event);

    expect(editor.text()).toBe(`${keptLink}\nKept`);
    expect(app.fileManager.trashFile).toHaveBeenCalledWith(image);
    menu.onunload();
  });

  // Obsidian never decodes a wikilink's path: it shows no image for ![[my%20image.png]] unless a file has that name
  it.each([
    ['images/my image.png', 'images/my%20image.png', '![[images/my%20image.png]]'],
    ['images/my%20image.png', 'images/my image.png', '![[images/my image.png]]'],
    ['images/café.png', 'images/caf%C3%A9.png', '![[images/caf%C3%A9.png]]'],
  ])('takes a wikilink as it is written when deleting %s', async (imagePath, otherPath, keptLink) => {
    const { editor, event, image, menu } = menuFor(imagePath, `![[${imagePath}]]\n${keptLink}\nKept`, [otherPath]);

    await menu.deleteImageAndLinkFromNote(event);

    expect(editor.text()).toBe(`${keptLink}\nKept`);
    expect(app.fileManager.trashFile).toHaveBeenCalledWith(image);
    menu.onunload();
  });

  it('compares a literal name with "%20" as written, not as a space', async () => {
    const text = '![[images/50%20%.png]]\n![[images/50 %.png]]\nKept';
    const { editor, event, image, menu } = menuFor('images/50%20%.png', text, ['images/50 %.png']);

    await menu.deleteImageAndLinkFromNote(event);

    expect(editor.text()).toBe('![[images/50 %.png]]\nKept');
    expect(app.fileManager.trashFile).toHaveBeenCalledWith(image);
    menu.onunload();
  });

  it.each([
    ['images/50%20%.png', 'images/50 %.png', '![](images/50%20%25.png)'],
    ['images/50 %.png', 'images/50%20%.png', '![](images/50%2520%25.png)'],
  ])('compares a decoded Markdown target with a literal name as written when deleting %s', async (imagePath, otherPath, keptLink) => {
    const text = '![](images/50%2520%25.png)\n![](images/50%20%25.png)\nKept';
    const { editor, event, image, menu } = menuFor(imagePath, text, [otherPath]);

    await menu.deleteImageAndLinkFromNote(event);

    expect(editor.text()).toBe(`${keptLink}\nKept`);
    expect(app.fileManager.trashFile).toHaveBeenCalledWith(image);
    menu.onunload();
  });

  it('ignores a malformed percent in another link while deleting a normal image', async () => {
    const { editor, event, image, menu } = menuFor(
      'images/target.png',
      '![[images/other%.png]]\n![[images/target.png]]\nKept',
    );

    await menu.deleteImageAndLinkFromNote(event);

    expect(editor.text()).toBe('![[images/other%.png]]\nKept');
    expect(app.fileManager.trashFile).toHaveBeenCalledWith(image);
    menu.onunload();
  });
});
