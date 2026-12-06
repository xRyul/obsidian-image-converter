import { describe, it, expect } from 'vitest';
import { findMarkdownImageLinks, parseMarkdownImageLink } from '../../../src/utils/markdownImageLinks';

// The paths Obsidian 1.15 reads from these links (its metadata cache's embed links), before it decodes
// %20. Obsidian writes a link to "shot (1).png" as ![](shot%20(1).png).
const OBSIDIAN_READS: [string, string][] = [
	['![](shot%20(1).png)', 'shot%20(1).png'],
	['![](<shot (1).png>)', 'shot (1).png'],
	['![](<My image.png>)', 'My image.png'],
	['![alt|300](shot%20(1).png "title")', 'shot%20(1).png'],
	["![](shot%20(1).png 'title')", 'shot%20(1).png'],
	['![](shot%20(1).png (title))', 'shot%20(1).png'],
	['![](shot%20\\(1\\).png)', 'shot%20(1).png'],
	['![](<a(b.png>)', 'a(b.png'],
	['![](<x)y.png>)', 'x)y.png'],
	['![](shot%20((1)).png)', 'shot%20((1)).png'],
	['![](<shot (1).png> "t")', 'shot (1).png'],
	['![]( <pad.png> )', 'pad.png'],
	['![](x.png"t")', 'x.png"t"'],
	['![](<a\\>b.png>)', 'a>b.png'],
	['![](folder\\image.png)', 'folder\\image.png'],
	['![](https://example.com/a_(b).png)', 'https://example.com/a_(b).png'],
];

describe('markdownImageLinks', () => {
	describe.each(OBSIDIAN_READS)('Given %s', (link, path) => {
		it('Then its path is the one Obsidian reads, and the link is all of it', () => {
			const found = findMarkdownImageLinks(`before ${link} after`);
			expect(found).toHaveLength(1);
			expect(found[0]).toMatchObject({ fullMatch: link, index: 7, path });
		});
	});

	it('Given a link, Then its alt and its target are what is between its brackets, as written', () => {
		const [link] = findMarkdownImageLinks('![A caption|400](<img/Shot (1).png> "A title")');
		expect(link.alt).toBe('A caption|400');
		expect(link.target).toBe('<img/Shot (1).png> "A title"');
		expect(link.path).toBe('img/Shot (1).png');
	});

	describe('Given a link Obsidian does not read, Then its path ends at the first ")", as before', () => {
		it.each([
			// Live Preview draws this one, with a "(" never closed
			['![](a(b.png)', 'a(b.png', '![](a(b.png)'],
			['![](a(b.png) more', 'a(b.png', '![](a(b.png)'],
			// a space in a path not in <…>: Obsidian draws no image
			['![](My image.png)', 'My image.png', '![](My image.png)'],
			['![](<unclosed.png)', '<unclosed.png', '![](<unclosed.png)'],
		])('%s', (text, path, fullMatch) => {
			const [link] = findMarkdownImageLinks(text);
			expect(link).toMatchObject({ path, fullMatch, index: 0 });
		});
	});

	it('Given a ")" in a path whose brackets do not match, Then the link ends there, as Obsidian reads it', () => {
		const [link] = findMarkdownImageLinks('![](x)y.png)');
		expect(link).toMatchObject({ fullMatch: '![](x)', path: 'x' });
	});

	it('Given two links on a line, each with brackets in its path, Then both are found, each whole', () => {
		const text = '![|200](a%20(1).png) and ![cap|300](<b (2).png>)!';
		const links = findMarkdownImageLinks(text);
		expect(links.map((link) => [link.fullMatch, link.index, link.path])).toEqual([
			['![|200](a%20(1).png)', 0, 'a%20(1).png'],
			['![cap|300](<b (2).png>)', 25, 'b (2).png'],
		]);
	});

	it('Given two links with no space between them, Then both are found', () => {
		const links = findMarkdownImageLinks('![](a%20(1).png)![](b%20(2).png)');
		expect(links.map((link) => link.path)).toEqual(['a%20(1).png', 'b%20(2).png']);
	});

	it.each([
		['a wikilink', '![[shot (1).png|300]]'],
		['a link with no path', '![]()'],
		['a link with only spaces', '![](  )'],
		['a link that is never closed', '![](shot.png'],
		['an alt that is never closed', '![alt(shot.png)'],
		['a "](" that does not follow the alt', '![alt] (shot.png)'],
		['no link', 'plain text (with brackets)'],
	])('Given %s, Then no link is found', (_what, text) => {
		expect(findMarkdownImageLinks(text)).toEqual([]);
	});

	it('Given a wikilink before a Markdown link, Then only the Markdown link is found', () => {
		const links = findMarkdownImageLinks('![[a (1).png]] ![](b%20(2).png)');
		expect(links.map((link) => link.fullMatch)).toEqual(['![](b%20(2).png)']);
	});

	describe('parseMarkdownImageLink', () => {
		it('Given text that starts with a link, Then it is that link', () => {
			expect(parseMarkdownImageLink('![|300](shot%20(1).png)')).toMatchObject({
				fullMatch: '![|300](shot%20(1).png)',
				alt: '|300',
				path: 'shot%20(1).png',
			});
		});

		it('Given text that does not start with a link, Then it is null', () => {
			expect(parseMarkdownImageLink('x ![](a.png)')).toBeNull();
			expect(parseMarkdownImageLink('![[a.png]]')).toBeNull();
		});
	});
});
