// A canvas's card is edited in an iframe, a document of its own in the page. What looks through the page finds no
// image in it, and an image in it finds neither its card nor its canvas with closest()

/** The iframes in an element, itself too, that a canvas's cards are being edited in */
export function cardEditorsIn(root: Element): HTMLIFrameElement[] {
	const iframes = root.tagName === "IFRAME" ? [root] : Array.from(root.getElementsByTagName("iframe"));
	return (iframes as HTMLIFrameElement[]).filter((iframe) => iframe.closest(".canvas-node"));
}

/** The element of the window's own page an element is in: itself, or the iframe a canvas's card is edited in */
export function inPage(element: Element): Element {
	return element.ownerDocument.defaultView?.frameElement ?? element;
}
