import { getLanguage } from "obsidian";
import en from "./locales/en.json";
import zh from "./locales/zh.json";

/** Every string the plugin can translate, as the English source file lists it. */
export type TranslationKey = keyof typeof en;

/**
 * The strings for each language, by ISO code.
 *
 * A language may leave keys out: a missing string falls back to English, so a
 * translation can be filled in one entry at a time without breaking the build.
 */
const dictionaries: Record<string, Partial<Record<TranslationKey, string>>> = {
	en,
	zh,
};

/** The strings for the language Obsidian is set to, or English when none match. */
function activeDictionary(): Partial<Record<TranslationKey, string>> {
	return dictionaries[getLanguage().toLowerCase()] ?? en;
}

/**
 * The text for `key` in the language Obsidian is set to.
 *
 * Placeholders written as `{name}` are replaced from `params`. Anything else
 * between braces is left as it is, because some strings quote the plugin's own
 * `{notename}` style variables and those have to reach the user unchanged.
 */
export function t(key: TranslationKey, params?: Record<string, string | number>): string {
	const template = activeDictionary()[key] ?? en[key] ?? key;
	if (!params) {
		return template;
	}
	return template.replace(/\{(\w+)\}/g, (match: string, name: string) =>
		name in params ? String(params[name]) : match);
}
