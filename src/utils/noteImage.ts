/**
 * Whether an <img> is an image the note shows, not part of a widget that Obsidian or another
 * plugin draws in the editor.
 *
 * In the editor (Live Preview and Source mode), Obsidian draws every image a link embeds, from
 * the vault, the web or a data URL, inside an .image-embed, and the note's own HTML, such as an
 * <img> tag, inside a .cm-html-embed: "Copy as Base64 encoded image" pastes one, and Zotero's
 * notes have them (#402). Any other <img> in the editor's lines belongs to a widget: the colour
 * dot of a highlight in Obsidian 1.14 (`==🔴text==`) is an <img class="highlight-swatch">, and
 * CodeMirror puts an <img class="cm-widgetBuffer"> beside its widgets. Resize handles around such
 * an <img> change the widget's DOM, CodeMirror draws the widget again, and the pointer still on it
 * adds them again: the line flickers, and a click on the dot opens no colour menu (#446). A
 * right-click on such an <img> gets Obsidian's editor menu, not the plugin's image menu, whose Cut
 * and "Delete image and link" are not for it.
 *
 * Content Obsidian renders as Markdown, such as Reading view, a note embedded in the editor or a
 * table in Live Preview, is inside .markdown-rendered. There a web image is a bare <img>, so any
 * <img> counts.
 */
export function isNoteImage(img: HTMLImageElement): boolean {
	const drawnIn = img.closest(".cm-content, .markdown-rendered");
	if (!drawnIn?.classList.contains("cm-content")) return true;
	return img.closest(".image-embed, .cm-html-embed") !== null;
}
