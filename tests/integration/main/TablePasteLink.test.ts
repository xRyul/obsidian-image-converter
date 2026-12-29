/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call */
import { describe, it, expect, vi } from 'vitest';
import ImageConverterPlugin from '../../../src/main';
import { fakeApp, fakeVault, fakeTFile, fakePluginManifest } from '../../factories/obsidian';

// A pasted or dropped image's link, with a resize preset's size after a "|", put in a table row (#568)
async function insertInto(markdown: string, cursor: { line: number; ch: number }, link: string) {
  const note = fakeTFile({ path: 'Notes/n.md', name: 'n.md', extension: 'md' });
  const vault = fakeVault({ files: [note] }) as any;
  const app = fakeApp({ vault, metadataCache: { resolvedLinks: { [note.path]: {} } as any } }) as any;
  (app.workspace.getActiveFile as any) = vi.fn(() => note);
  const plugin = new ImageConverterPlugin(app as any, fakePluginManifest({ id: 'image-converter' }));
  vi.spyOn(plugin as any, 'loadData').mockResolvedValue(undefined);
  await plugin.loadSettings();
  (plugin as any).linkFormatter = { formatLink: vi.fn(async () => link) };

  const lines = markdown.split('\n');
  const editor = {
    getLine: vi.fn((index: number) => lines[index] ?? ''),
    lineCount: () => lines.length,
    getCursor: () => cursor,
    replaceRange: vi.fn(),
    setCursor: vi.fn(),
  } as any;
  await (plugin as any).insertLinks([{ path: 'assets/image.webp' }], (plugin as any).linkTarget(editor, cursor, note));
  return editor;
}

const TABLE = '| 1 | 2 |\n| --- | --- |\n|  |  |\n|  |  |';

describe('A pasted image link in a table (#568)', () => {
  it('Given a Markdown link with a size, When it goes into a table cell, Then its "|" is escaped', async () => {
    const editor = await insertInto(TABLE, { line: 3, ch: 5 }, '![|300x179](./assets/image.webp)');
    expect(editor.replaceRange).toHaveBeenCalledWith('![\\|300x179](./assets/image.webp)', { line: 3, ch: 5 });
  });

  it('Given a wikilink with a size, When it goes into a table cell, Then its "|" is escaped', async () => {
    const editor = await insertInto(TABLE, { line: 3, ch: 5 }, '![[image.webp|300x179]]');
    expect(editor.replaceRange).toHaveBeenCalledWith('![[image.webp\\|300x179]]', { line: 3, ch: 5 });
  });

  it('Given a table in a callout, When the link goes into a cell, Then its "|" is escaped', async () => {
    const callout = `> [!note]\n${TABLE.split('\n').map((row) => `> ${row}`).join('\n')}`;
    const editor = await insertInto(callout, { line: 4, ch: 7 }, '![[image.webp|300]]');
    expect(editor.replaceRange).toHaveBeenCalledWith('![[image.webp\\|300]]', { line: 4, ch: 7 });
  });

  it('Given a wikilink with a caption and a size, When it goes into a table cell, Then both "|" are escaped', async () => {
    const editor = await insertInto(TABLE, { line: 3, ch: 5 }, '![[image.webp|A red fox|300]]');
    expect(editor.replaceRange).toHaveBeenCalledWith('![[image.webp\\|A red fox\\|300]]', { line: 3, ch: 5 });
  });

  it('Given the cursor is outside a table, When the link goes in, Then it is written as it is', async () => {
    const editor = await insertInto(`Text\n\n${TABLE}\n\nAfter | the table`, { line: 7, ch: 5 }, '![|300x179](./assets/image.webp)');
    expect(editor.replaceRange).toHaveBeenCalledWith('![|300x179](./assets/image.webp)', { line: 7, ch: 5 });
  });

  it('Given a link with no size, When it goes into a table cell, Then the note\'s lines are not read', async () => {
    const editor = await insertInto(TABLE, { line: 3, ch: 5 }, '![](./assets/image.webp)');
    expect(editor.replaceRange).toHaveBeenCalledWith('![](./assets/image.webp)', { line: 3, ch: 5 });
    expect(editor.getLine).not.toHaveBeenCalled();
  });

  it('Given the cursor goes after the link, When it goes into a table cell, Then the cursor is after the escaped link', async () => {
    const editor = await insertInto(TABLE, { line: 3, ch: 5 }, '![[image.webp|300]]');
    expect(editor.setCursor).toHaveBeenCalledWith({ line: 3, ch: 5 + '![[image.webp\\|300]]'.length });
  });
});
