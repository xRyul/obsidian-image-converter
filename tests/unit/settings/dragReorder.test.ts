import { describe, it, expect, vi, afterEach } from 'vitest';
import { makeDragReorderable } from '../../../src/settings/presets/dragReorder';

const COLUMNS = 3;
const WIDTH = 200;
const HEIGHT = 150;

/**
 * A grid of cards named a, b, c…, three to a row, each 200×150 with a header that drags it and a
 * button in the header, laid out as a browser would. happy-dom does no layout.
 */
function makeGrid(names: string[]) {
  const grid = document.createElement('div');
  for (const name of names) {
    const card = grid.createDiv({ cls: 'card' });
    card.dataset.name = name;
    const header = card.createDiv({ cls: 'header' });
    header.createEl('button');
    const place = () => Array.from(grid.children).indexOf(card);
    Object.defineProperties(card, {
      offsetLeft: { configurable: true, get: () => (place() % COLUMNS) * WIDTH },
      offsetTop: { configurable: true, get: () => Math.floor(place() / COLUMNS) * HEIGHT },
      offsetWidth: { configurable: true, get: () => WIDTH },
      offsetHeight: { configurable: true, get: () => HEIGHT },
    });
  }
  vi.spyOn(grid, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0 } as DOMRect);
  document.body.appendChild(grid);

  const onMove = vi.fn();
  makeDragReorderable(grid, { itemSelector: '.card', handleSelector: '.header', ignoreSelector: 'button', onMove });
  const card = (name: string) => grid.querySelector<HTMLElement>(`.card[data-name="${name}"]`)!;
  const order = () => Array.from(grid.querySelectorAll<HTMLElement>('.card')).map(item => item.dataset.name);
  return { grid, onMove, card, order, header: (name: string) => card(name).querySelector('.header')! };
}

/** The middle of the cell at a place in the grid. */
function middleOf(place: number) {
  return { x: (place % COLUMNS) * WIDTH + WIDTH / 2, y: Math.floor(place / COLUMNS) * HEIGHT + HEIGHT / 2 };
}

function pointer(target: Element, type: string, at: { x: number; y: number }, button = 0) {
  target.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: at.x, clientY: at.y, pointerId: 1, button }));
}

describe('makeDragReorderable', () => {
  afterEach(async () => {
    document.body.empty();
    // A drag swallows the next click until the next task; let that pass before the next test clicks
    await new Promise(resolve => setTimeout(resolve, 0));
  });

  it('moves a card to the place of the card whose middle the pointer is over, across rows, and reports it once', () => {
    const { grid, onMove, order, header } = makeGrid(['a', 'b', 'c', 'd', 'e']);

    pointer(header('a'), 'pointerdown', { x: 100, y: 10 });
    pointer(header('a'), 'pointermove', { x: 110, y: 20 });
    expect(grid.classList.contains('is-reordering')).toBe(true);
    pointer(header('a'), 'pointermove', middleOf(4));
    expect(order()).toEqual(['b', 'c', 'd', 'e', 'a']);
    pointer(header('a'), 'pointerup', middleOf(4));

    expect(onMove).toHaveBeenCalledTimes(1);
    expect(onMove).toHaveBeenCalledWith(0, 4);
    expect(grid.classList.contains('is-reordering')).toBe(false);
  });

  it('keeps its place while the pointer is over another card\'s edge, not its middle', () => {
    const { onMove, order, header } = makeGrid(['a', 'b', 'c']);

    pointer(header('a'), 'pointerdown', { x: 100, y: 10 });
    pointer(header('a'), 'pointermove', { x: 205, y: 10 });
    pointer(header('a'), 'pointerup', { x: 205, y: 10 });

    expect(order()).toEqual(['a', 'b', 'c']);
    expect(onMove).not.toHaveBeenCalled();
  });

  it('treats a press that barely moves as a click, not a drag', () => {
    const { onMove, card, header } = makeGrid(['a', 'b']);
    const clicked = vi.fn();
    card('b').addEventListener('click', clicked);

    pointer(header('b'), 'pointerdown', { x: 300, y: 10 });
    pointer(header('b'), 'pointermove', { x: 302, y: 11 });
    pointer(header('b'), 'pointerup', { x: 302, y: 11 });
    card('b').click();

    expect(onMove).not.toHaveBeenCalled();
    expect(clicked).toHaveBeenCalledTimes(1);
  });

  it('swallows the click that follows a drag, and only that one', async () => {
    const { card, header } = makeGrid(['a', 'b']);
    const clicked = vi.fn();
    card('a').addEventListener('click', clicked);

    pointer(header('a'), 'pointerdown', { x: 100, y: 10 });
    pointer(header('a'), 'pointermove', middleOf(1));
    pointer(header('a'), 'pointerup', middleOf(1));
    card('a').click();
    expect(clicked).not.toHaveBeenCalled();

    await new Promise(resolve => setTimeout(resolve, 0));
    card('a').click();
    expect(clicked).toHaveBeenCalledTimes(1);
  });

  it('puts the card back when the drag is cancelled', () => {
    const { onMove, card, order, header } = makeGrid(['a', 'b', 'c', 'd']);

    pointer(header('b'), 'pointerdown', { x: 300, y: 10 });
    pointer(header('b'), 'pointermove', middleOf(3));
    expect(order()).toEqual(['a', 'c', 'd', 'b']);
    pointer(header('b'), 'pointercancel', middleOf(3));

    expect(order()).toEqual(['a', 'b', 'c', 'd']);
    expect(onMove).not.toHaveBeenCalled();
    expect(card('b').style.transform).toBe('');
  });

  it('ignores other mouse buttons, the header\'s buttons, and presses outside a header', () => {
    const { onMove, card, order, header } = makeGrid(['a', 'b']);
    const drag = (target: Element, button = 0) => {
      pointer(target, 'pointerdown', { x: 300, y: 10 }, button);
      pointer(target, 'pointermove', middleOf(0));
      pointer(target, 'pointerup', middleOf(0));
    };

    drag(header('b'), 2);
    drag(header('b').querySelector('button')!);
    drag(card('b'));

    expect(order()).toEqual(['a', 'b']);
    expect(onMove).not.toHaveBeenCalled();
  });
});
