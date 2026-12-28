import { describe, expect, it } from 'vitest';
import { canvasCards } from '../../../src/utils/canvasCards';

describe('canvasCards', () => {
  it('gives each text card\'s Markdown as written, and the notes other cards show', () => {
    const texts = ['A "quoted" word\n![x](https://example.com/a.png "T")', '```\n![[a.png]]\n```'];
    const json = JSON.stringify({
      nodes: [
        { type: 'text', text: texts[0] },
        { type: 'file', file: 'Notes/a.md' },
        { type: 'file', file: 'Notes/a.md', subpath: '#Two' },
        { type: 'file', file: 'imgs/a.png' },
        { type: 'link', url: 'https://example.com' },
        { type: 'group', label: 'A group' },
        { type: 'text', text: '' },
        { type: 'text', text: texts[1] },
      ],
      edges: [],
    });
    expect(canvasCards(json)).toEqual({ texts, notes: [{ path: 'Notes/a.md', subpath: '' }, { path: 'Notes/a.md', subpath: '#Two' }] });
  });

  it.each(['', '\n', '{}', '{"nodes":[]}'])('gives no cards for an empty canvas: %j', (json) => {
    expect(canvasCards(json)).toEqual({ texts: [], notes: [] });
  });

  it('throws for a file that is no JSON', () => {
    expect(() => canvasCards('{"nodes":[')).toThrow(SyntaxError);
  });
});
