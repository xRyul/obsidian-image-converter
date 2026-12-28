import type { CanvasData } from "../canvas-types";

export const isCanvas = (path: string) => /\.canvas$/i.test(path);

/** What a canvas's cards show: the Markdown of its text cards, and the notes, or parts of notes, of its note cards */
export interface CanvasCards {
	texts: string[];
	notes: Array<{ path: string; subpath: string }>;
}

/**
 * Reads a canvas's cards from its file, which is JSON: read as Markdown, a quote in a card is a \" and the
 * cards are one text, so a link in a card's code was taken for an image, and a web image's title for a part of
 * its address. Throws when the file is no JSON; an empty file is a canvas with no cards.
 */
export function canvasCards(json: string): CanvasCards {
	const cards: CanvasCards = { texts: [], notes: [] };
	if (!json.trim()) return cards;
	for (const { type, text, file, subpath } of (JSON.parse(json) as CanvasData).nodes ?? []) {
		if (type === "text" && text) cards.texts.push(text);
		// An image's card has no text beside it, and no alignment
		else if (type === "file" && file?.endsWith(".md")) cards.notes.push({ path: file, subpath: subpath ?? "" });
	}
	return cards;
}
