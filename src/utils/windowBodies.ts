import type { App } from "obsidian";

/**
 * The <body> of each of Obsidian's windows: the main window's first, then each popout window's.
 *
 * The plugin's body classes, such as image-captions-enabled, go on the main window's body, which
 * Obsidian copies into a popout window when it opens. activeDocument is the window that had the focus
 * last, which may be a popout window, even one closed since: a class taken off there stayed on the
 * main window, so captions turned off still showed.
 */
export function windowBodies(app: App): HTMLElement[] {
	const bodies = new Set<HTMLElement>([document.body]);
	app.workspace.iterateAllLeaves?.((leaf) => {
		const body = leaf.view?.containerEl?.ownerDocument?.body;
		if (body) bodies.add(body);
	});
	return [...bodies];
}

/** Puts a class on the body of every window, or takes it off each one */
export function toggleBodyClass(app: App, className: string, on: boolean): void {
	for (const body of windowBodies(app)) body.classList.toggle(className, on);
}
