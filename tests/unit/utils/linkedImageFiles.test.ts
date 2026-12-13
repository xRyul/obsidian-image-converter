/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect } from 'vitest';
import { linkedImageFiles } from '../../../src/utils/linkedImageFiles';
import { fakeApp, fakeTFile, fakeVault } from '../../factories/obsidian';

const supported = { isSupported: (_mime?: string, name?: string) => /\.(png|jpe?g|webp)$/i.test(name ?? '') } as any;

describe('linkedImageFiles', () => {
  const note = fakeTFile({ path: 'notes/n.md' });
  const paren = fakeTFile({ path: 'img/Paren (1).png' });
  const angled = fakeTFile({ path: 'img/Angle (2).jpg' });
  const other = fakeTFile({ path: 'notes/other.md' });
  const pdf = fakeTFile({ path: 'docs/file.pdf' });
  const vault = fakeVault({ files: [note, paren, angled, other, pdf] });

  it('gives the images Obsidian resolves the note\'s links to, whatever the note\'s text', () => {
    const resolvedLinks = { [note.path]: { [paren.path]: 1, [angled.path]: 2, [other.path]: 1, [pdf.path]: 1, 'img/missing.png': 1 } };
    const app = fakeApp({ vault, metadataCache: { resolvedLinks } as any });

    expect(linkedImageFiles(app as any, note, supported).map((file) => file.path)).toEqual([paren.path, angled.path]);
  });

  it('gives none for a note Obsidian has not indexed yet', () => {
    const app = fakeApp({ vault, metadataCache: { resolvedLinks: {} } as any });

    expect(linkedImageFiles(app as any, note, supported)).toEqual([]);
  });
});
