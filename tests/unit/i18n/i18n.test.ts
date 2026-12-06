/**
 * Unit tests for the translation helper.
 *
 * The strings themselves live in `src/i18n/locales/`; these tests cover
 * picking a language, falling back to English, and filling placeholders.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { setLanguageForTests } from 'obsidian';
import { t } from '../../../src/i18n';
import en from '../../../src/i18n/locales/en.json';
import zh from '../../../src/i18n/locales/zh.json';

describe('i18n', () => {
	beforeEach(() => setLanguageForTests('en'));

	it('returns the English text when Obsidian is set to English', () => {
		expect(t('command.reloadPlugin')).toBe('Reload plugin');
	});

	it('returns the Chinese text when Obsidian is set to Chinese', () => {
		setLanguageForTests('zh');
		expect(t('command.reloadPlugin')).toBe('重新加载插件');
	});

	it('matches the language code whatever its case', () => {
		setLanguageForTests('ZH');
		expect(t('command.reloadPlugin')).toBe('重新加载插件');
	});

	it('falls back to English for a language it has no strings for', () => {
		setLanguageForTests('fr');
		expect(t('command.reloadPlugin')).toBe('Reload plugin');
	});

	it('treats Traditional Chinese as untranslated rather than as Simplified', () => {
		setLanguageForTests('zh-TW');
		expect(t('command.reloadPlugin')).toBe('Reload plugin');
	});

	it('fills a placeholder from the params', () => {
		expect(t('annotation.presetSaved', { number: 3 })).toBe('Preset 3 saved');

		setLanguageForTests('zh');
		expect(t('annotation.presetSaved', { number: 3 })).toBe('预设 3 已保存');
	});

	it('leaves the text alone when it is called without params', () => {
		expect(t('annotation.presetSaved')).toBe('Preset {number} saved');
	});

	it('leaves a brace it has no value for untouched', () => {
		expect(t('annotation.presetSaved', { other: 1 })).toBe('Preset {number} saved');
	});

	it('has a Chinese string for every English key', () => {
		const missing = Object.keys(en).filter((key) => !(key in zh));
		expect(missing).toEqual([]);
	});

	it('has no Chinese key the English source lacks', () => {
		const extra = Object.keys(zh).filter((key) => !(key in en));
		expect(extra).toEqual([]);
	});

	it('has no empty Chinese string', () => {
		const empty = Object.entries(zh)
			.filter(([, text]) => text.trim() === '')
			.map(([key]) => key);
		expect(empty).toEqual([]);
	});
});

describe('i18n placeholders in the migrated notices', () => {
	beforeEach(() => setLanguageForTests('en'));

	it('quotes the file name the way the old notice text did', () => {
		expect(t('main.couldNotConvert', { name: 'x.png', format: 'WEBP' }))
			.toBe('"x.png" could not be converted to WEBP. The original image is used.');
	});

	it('keeps the path-limit notice in the shape its test expects', () => {
		const text = t('main.pathTooLongForWindows', { length: 320, limit: 260, path: 'C:/long/path.png' });
		expect(text).toMatch(/image not added.*too long.*windows/is);
		expect(text).toContain('260 characters');
		expect(text).toContain('C:/long/path.png');
	});

	it('renders a preset number', () => {
		expect(t('annotation.presetSaved', { number: 2 })).toBe('Preset 2 saved');
	});
});
