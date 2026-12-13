import { App, TFile } from "obsidian";
import { SupportedImageFormats } from "../SupportedImageFormats";

/**
 * The images a note links to, as Obsidian resolves its links: wikilinks, and Markdown links however
 * their path is written, with brackets, in <…>, relative to the note or percent-encoded (#565). The
 * batch windows count these images and Process processes them, so both find the same ones.
 *
 * A note Obsidian has not indexed yet links to none.
 */
export function linkedImageFiles(app: App, note: TFile, supportedImageFormats: SupportedImageFormats): TFile[] {
	const links = app.metadataCache.resolvedLinks[note.path] ?? {};
	return Object.keys(links)
		.map((path) => app.vault.getAbstractFileByPath(path))
		.filter((file): file is TFile => file instanceof TFile && supportedImageFormats.isSupported(undefined, file.name));
}
