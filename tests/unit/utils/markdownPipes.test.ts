import { describe, it, expect } from 'vitest';
import { escapeUnescapedPipes, hasUnescapedPipe, splitOnUnescapedPipes } from '../../../src/utils/markdownPipes';

// The lookbehind regex these helpers replace, as the reference behaviour.
// Node supports lookbehind; iOS before 16.4 does not, which is why src avoids it.
const UNESCAPED_PIPE = new RegExp('(?<!\\\\)\\|');
const UNESCAPED_PIPE_GLOBAL = new RegExp('(?<!\\\\)\\|', 'g');

const SAMPLES = [
	'',
	'|',
	'\\|',
	'||',
	'\\||',
	'|\\|',
	'a|b',
	'a\\|b',
	'a||b',
	'a\\\\|b',
	'|a|',
	'path/to/image.png|caption|300',
	'path/to/image.png\\|caption\\|300x200',
	'image.png|cap\\|tion|300',
	'no pipes here',
	'trailing\\',
	'\\',
];

describe('markdownPipes', () => {
	describe.each(SAMPLES)('Given %j', (text) => {
		it('hasUnescapedPipe matches the lookbehind regex test', () => {
			expect(hasUnescapedPipe(text)).toBe(UNESCAPED_PIPE.test(text));
		});

		it('splitOnUnescapedPipes matches the lookbehind regex split', () => {
			expect(splitOnUnescapedPipes(text)).toEqual(text.split(UNESCAPED_PIPE));
		});

		it('escapeUnescapedPipes matches the lookbehind regex replace', () => {
			expect(escapeUnescapedPipes(text)).toBe(text.replace(UNESCAPED_PIPE_GLOBAL, '\\|'));
		});
	});

	it('Given a wikilink with an escaped caption pipe, When split, Then the escaped pipe stays in its part', () => {
		expect(splitOnUnescapedPipes('image.png|cap\\|tion|300')).toEqual(['image.png', 'cap\\|tion', '300']);
	});

	it('Given consecutive pipes, When escaped, Then each one is escaped', () => {
		expect(escapeUnescapedPipes('a||b')).toBe('a\\|\\|b');
	});
});
