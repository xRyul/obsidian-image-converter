/**
 * Lets the items of a container be dragged into a new order without a drag-and-drop library. A
 * pointer (mouse, pen or touch) drags an item by its handle. Once the pointer is over the middle of
 * another item, the dragged one takes that item's place and the items between slide along, so it
 * works for a grid of cards as well as a list. The container must be its items' offset parent
 * (position: relative).
 *
 * While an item is dragged the container has the class is-reordering and the item is-dragging. An
 * item that makes way has is-settling for a moment: the stylesheet gives items a transform
 * transition while the container is reordering, except the dragged item and a settling one.
 */
export interface DragReorderOptions {
    /** Matches the items that move, in their order in the container. */
    itemSelector: string;
    /** Matches the part of an item that starts a drag. */
    handleSelector: string;
    /** Matches what never starts a drag, even inside a handle, such as its buttons. */
    ignoreSelector?: string;
    /** Saves a new order. Called once a drop has moved an item. */
    onMove: (from: number, to: number) => void;
}

/** How far a pointer moves before a press on a handle becomes a drag, in CSS pixels. */
const DRAG_THRESHOLD = 4;
/**
 * How much of another item, from its middle, the pointer must be over to take its place. Not the
 * whole item, so that when rows of different heights shift, the pointer isn't straight away over
 * yet another item.
 */
const TARGET_SHARE = 0.6;

interface Point {
    x: number;
    y: number;
}

export function makeDragReorderable(containerEl: HTMLElement, options: DragReorderOptions): void {
    const items = () => Array.from(containerEl.querySelectorAll<HTMLElement>(options.itemSelector))
        .filter(item => item.parentElement === containerEl);

    containerEl.addEventListener("pointerdown", (down) => {
        if (down.button !== 0) return;
        // instanceOf, unlike instanceof, also knows the elements of a popout window, where the settings open
        const node = down.target as Node | null;
        if (!node?.instanceOf(Element)) return;
        if (options.ignoreSelector && node.closest(options.ignoreSelector)) return;
        const handle = node.closest(options.handleSelector);
        const item = handle?.closest<HTMLElement>(options.itemSelector);
        if (!handle || !item || item.parentElement !== containerEl) return;
        // Keeps the browser from selecting text while dragging. A press that doesn't move still clicks.
        down.preventDefault();

        const doc = containerEl.ownerDocument;
        const from = items().indexOf(item);
        let dragging = false;
        try {
            handle.setPointerCapture(down.pointerId);
        } catch {
            // A pointer that has already gone up can't be captured; the document still hears it
        }

        /** Where the item's top left corner would be on screen if it weren't dragged. */
        const restingCorner = (): Point => {
            const rect = containerEl.getBoundingClientRect();
            return {
                x: rect.left + containerEl.clientLeft + item.offsetLeft,
                y: rect.top + containerEl.clientTop + item.offsetTop,
            };
        };
        // Where the pointer holds the item, so it stays there while the item moves and the page scrolls
        const startCorner = restingCorner();
        const grip: Point = { x: down.clientX - startCorner.x, y: down.clientY - startCorner.y };

        /** Whether the pointer, in the container's coordinates, is over the middle of an item. */
        const isOverMiddle = (other: HTMLElement, pointer: Point) => {
            const marginX = other.offsetWidth * (1 - TARGET_SHARE) / 2;
            const marginY = other.offsetHeight * (1 - TARGET_SHARE) / 2;
            return pointer.x >= other.offsetLeft + marginX && pointer.x <= other.offsetLeft + other.offsetWidth - marginX
                && pointer.y >= other.offsetTop + marginY && pointer.y <= other.offsetTop + other.offsetHeight - marginY;
        };

        /** Puts the item in another's place, and slides the items that move from where they were. */
        const takePlaceOf = (target: HTMLElement) => {
            const current = items();
            const others = current.filter(other => other !== item);
            const before = new Map(others.map(other => [other, { left: other.offsetLeft, top: other.offsetTop }]));
            const after = current.indexOf(target) > current.indexOf(item);
            containerEl.insertBefore(item, after ? target.nextSibling : target);
            for (const other of others) {
                const was = before.get(other);
                if (!was) continue;
                const dx = was.left - other.offsetLeft;
                const dy = was.top - other.offsetTop;
                if (dx === 0 && dy === 0) continue;
                other.addClass("is-settling");
                other.setCssProps({ transform: `translate(${dx}px, ${dy}px)` });
                // Read the layout so the browser starts the slide from the old place
                void other.offsetHeight;
                other.removeClass("is-settling");
                other.setCssProps({ transform: "" });
            }
        };

        const onPointerMove = (move: PointerEvent) => {
            if (move.pointerId !== down.pointerId) return;
            if (!dragging) {
                if (Math.hypot(move.clientX - down.clientX, move.clientY - down.clientY) < DRAG_THRESHOLD) return;
                dragging = true;
                containerEl.addClass("is-reordering");
                item.addClass("is-dragging");
            }
            const rect = containerEl.getBoundingClientRect();
            const pointer: Point = {
                x: move.clientX - rect.left - containerEl.clientLeft,
                y: move.clientY - rect.top - containerEl.clientTop,
            };
            const target = items().find(other => other !== item && isOverMiddle(other, pointer));
            if (target) takePlaceOf(target);
            // Keep the item under the pointer, wherever the move above has put it
            const corner = restingCorner();
            item.setCssProps({
                transform: `translate(${move.clientX - grip.x - corner.x}px, ${move.clientY - grip.y - corner.y}px)`,
            });
        };

        const finish = (drop: boolean) => {
            doc.removeEventListener("pointermove", onPointerMove);
            doc.removeEventListener("pointerup", onPointerUp);
            doc.removeEventListener("pointercancel", onPointerCancel);
            containerEl.removeClass("is-reordering");
            item.removeClass("is-dragging");
            item.setCssProps({ transform: "" });
            if (!dragging) return;

            // The browser clicks where the pointer went up, but a drag isn't a click on an item
            const swallowClick = (click: MouseEvent) => {
                click.stopPropagation();
                click.preventDefault();
            };
            doc.addEventListener("click", swallowClick, { capture: true, once: true });
            doc.defaultView?.setTimeout(() => doc.removeEventListener("click", swallowClick, { capture: true }), 0);

            const to = items().indexOf(item);
            if (to === from) return;
            if (drop) {
                options.onMove(from, to);
                return;
            }
            // A cancelled drag puts the item back where it started
            const others = items().filter(other => other !== item);
            containerEl.insertBefore(item, others[from] ?? others[others.length - 1]?.nextSibling ?? null);
        };
        const onPointerUp = (up: PointerEvent) => {
            if (up.pointerId === down.pointerId) finish(true);
        };
        const onPointerCancel = (cancel: PointerEvent) => {
            if (cancel.pointerId === down.pointerId) finish(false);
        };

        doc.addEventListener("pointermove", onPointerMove);
        doc.addEventListener("pointerup", onPointerUp);
        doc.addEventListener("pointercancel", onPointerCancel);
    });
}
