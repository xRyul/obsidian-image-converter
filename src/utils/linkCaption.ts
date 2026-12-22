/**
 * A caption as a link can hold it, in both formats, ![[image.png|caption|300]] and ![caption|300](image.png).
 *
 * - "[" and "]" become "(" and ")". In a Markdown link's caption they can end the link early, and Obsidian then
 *   shows the link's text, not the image. A wikilink's caption that ends in "]" loses it.
 * - "|" becomes "/", as it is what sets a caption apart from a size.
 * - A "\" at the end is left out: it would escape what comes after the caption.
 */
export function captionForLink(typed: string): string {
    return typed
        .replace(/\s+/g, " ")
        .replace(/\[/g, "(")
        .replace(/\]/g, ")")
        .replace(/\|/g, "/")
        .replace(/[\s\\]+$/, "")
        .trimStart();
}

/** Whether Obsidian reads a link's caption as the image's size, as in ![[image.png|2024]], when no size follows it */
export function readsAsSize(caption: string): boolean {
    return /^\d+(?:x\d+)?$/.test(caption);
}
