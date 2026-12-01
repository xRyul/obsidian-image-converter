import { describe, it, expect } from 'vitest';
import * as path from 'path';
import { joinVaultPath, parseVaultPath, vaultBasename, vaultDirname } from '../../../src/utils/vaultPath';

// Node's path.posix is the reference: the helpers replace it in code that must
// also run on mobile, where Node's path module does not exist.
const PATHS = [
	'',
	'.',
	'..',
	'...',
	'/',
	'//',
	'//a',
	'a',
	'a/',
	'a//',
	'a//b',
	'/a',
	'/a/',
	'image.png',
	'.png',
	'..png',
	'file.',
	'archive.tar.gz',
	'folder/image.png',
	'folder/sub/image.png',
	'folder/sub/image.png/',
	'folder/.hidden',
	'folder/.hidden.png',
	'Attachments/My Image (1).png',
	'notes/2024-01-01.md',
	'./image.png',
	'../image.png',
	'a/./b/../c.png',
	'/abs/folder/image.png',
];

const JOINS: string[][] = [
	[],
	[''],
	['', 'image.png'],
	['/', 'image.png'],
	['folder', 'image.png'],
	['folder/', 'image.png'],
	['folder', '/image.png'],
	['folder//sub', 'image.png'],
	['notes/sub', '../img/a.png'],
	['notes/sub', '../../../img/a.png'],
	['notes', './img/a.png'],
	['notes', 'img/./a.png'],
	['.', '../x.png'],
	['/', '../x.png'],
	['folder', ''],
	['folder', '.'],
	['folder', '..'],
	['a', 'b', 'c.png'],
	['Attachments', 'temp-1700000000000-My Image.png'],
	['folder/sub/', '/'],
];

describe('vaultPath', () => {
	describe.each(PATHS)('Given %j', (value) => {
		it('vaultDirname matches path.posix.dirname', () => {
			expect(vaultDirname(value)).toBe(path.posix.dirname(value));
		});

		it('vaultBasename matches path.posix.basename', () => {
			expect(vaultBasename(value)).toBe(path.posix.basename(value));
		});

		it('parseVaultPath matches path.posix.parse', () => {
			const { dir, name, ext } = path.posix.parse(value);
			expect(parseVaultPath(value)).toEqual({ dir, name, ext });
		});
	});

	describe.each(JOINS)('Given join parts %j', (...parts: string[]) => {
		it('joinVaultPath matches path.posix.join', () => {
			expect(joinVaultPath(...parts)).toBe(path.posix.join(...parts));
		});
	});

	it('Given backslashes, When joined, Then they count as "/" like path.win32 does', () => {
		const expected = path.win32.join('notes\\sub', '..\\img\\a.png').replace(/\\/g, '/');
		expect(joinVaultPath('notes\\sub', '..\\img\\a.png')).toBe(expected);
		expect(expected).toBe('notes/img/a.png');
	});

	it('Given backslashes, When parsed, Then folder, name and extension match path.win32', () => {
		const { dir, name, ext } = path.win32.parse('folder\\sub\\image.png');
		expect(parseVaultPath('folder\\sub\\image.png')).toEqual({ dir: dir.replace(/\\/g, '/'), name, ext });
		expect(vaultDirname('folder\\sub\\image.png')).toBe('folder/sub');
		expect(vaultBasename('folder\\sub\\image.png')).toBe('image.png');
	});
});
