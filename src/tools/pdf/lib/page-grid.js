'use strict';
// All pages of a file as small pictures, which can be chosen and moved with the mouse, a finger or the keyboard.
const DC = window.DC;
const { el, icon } = DC;
const P = (DC.pdf ||= {});

const DRAG_AFTER = 7; // pixels, less than that is a click
const SCROLL_ZONE = 70; // pixels from the edge of the window, where a dragged page scrolls it
const SCROLL_STEP = 14; // pixels

/** One card that is pulled to another place. */
class CardDrag {
  constructor(grid, card, event) {
    Object.assign(this, { grid, card, start: event, last: event, ghost: null, target: null });
    this.isAfter = false; // behind the target, not in front of it
    this.onMove = moved => this.move(moved);
    this.onEnd = ended => this.end(ended);
    addEventListener('pointermove', this.onMove, { passive: false });
    addEventListener('pointerup', this.onEnd);
    addEventListener('pointercancel', this.onEnd);
  }

  move(event) {
    if (event.pointerId !== this.start.pointerId) return;
    this.last = event;
    if (!this.ghost) {
      const { clientX, clientY } = this.start;
      if (Math.hypot(event.clientX - clientX, event.clientY - clientY) < DRAG_AFTER) return;
      this.lift();
    }
    event.preventDefault();
    this.ghost.style.left = `${event.clientX}px`;
    this.ghost.style.top = `${event.clientY}px`;
    this.aim();
  }

  /** A copy of the picture follows the pointer from now on. */
  lift() {
    this.grid.drag = this;
    this.card.classList.add('drag');
    const picture = this.card.querySelector('.pic canvas');
    if (picture) {
      const { width, height } = picture;
      this.ghost = el('canvas', { width, height, class: 'pdf-ghost' });
      this.ghost.getContext('2d').drawImage(picture, 0, 0);
      this.ghost.style.maxHeight = '130px';
    } else this.ghost = el('div', { class: 'pdf-ghost blank' });
    document.body.append(this.ghost);
    this.scrolling = setInterval(() => this.scroll(), 16);
  }

  scroll() {
    const { clientY } = this.last;
    if (clientY < SCROLL_ZONE) scrollBy(0, -SCROLL_STEP);
    else if (clientY > innerHeight - SCROLL_ZONE) scrollBy(0, SCROLL_STEP);
    else return;
    this.aim();
  }

  /** Marks the card under the pointer. */
  aim() {
    const { clientX, clientY } = this.last;
    const card = document.elementFromPoint(clientX, clientY)?.closest('.pg');
    this.clear();
    if (!card || card === this.card || !this.grid.root.contains(card)) return;
    const { left, width } = card.getBoundingClientRect();
    this.target = card;
    this.isAfter = clientX > left + width / 2;
    card.classList.add('into');
  }

  clear() {
    this.target?.classList.remove('into');
    this.target = null;
  }

  end(event) {
    if (event.pointerId !== this.start.pointerId) return;
    removeEventListener('pointermove', this.onMove);
    removeEventListener('pointerup', this.onEnd);
    removeEventListener('pointercancel', this.onEnd);
    clearInterval(this.scrolling);
    this.ghost?.remove();
    this.card.classList.remove('drag');
    const { target, grid } = this;
    this.clear();
    setTimeout(() => (grid.drag = null)); // after the click that follows
    if (target && event.type === 'pointerup') grid.moveCard(this.card, target, this.isAfter);
  }
}

class PageGrid {
  constructor(host, options) {
    this.options = options;
    this.cards = new Map(); // item -> its card
    this.visible = new Set(); // cards in or near the window
    this.drag = null;
    this.isClosed = false;
    this.root = el('div', { class: `pages${options.onmove ? ' big' : ''}`, role: 'list' });
    this.watcher = new IntersectionObserver(entries => this.scrolled(entries), {
      rootMargin: '500px 0px',
    });
    host.append(this.root);
    this.draw();
  }

  get items() {
    return this.options.items;
  }

  /* ---------- pictures ---------- */

  /** Only pages near the window have a picture, or a long file would fill the memory. */
  scrolled(entries) {
    for (const { target: card, isIntersecting } of entries)
      if (isIntersecting) {
        this.visible.add(card);
        this.paint(card);
      } else {
        this.visible.delete(card);
        this.release(card);
      }
  }

  async paint(card) {
    const { key: keyOf, paint } = this.options;
    const place = card.querySelector('.pic');
    const key = keyOf ? keyOf(card.item) : '';
    card.key = key;
    await P.queue(async () => {
      const isOld = () => this.isClosed || card.key !== key;
      if (isOld() || !this.visible.has(card) || card.isPainted) return;
      let picture;
      try {
        picture = await paint(card.item);
      } catch (error) {
        if (this.isClosed) return;
        console.warn(error);
        picture = el('small', {}, 'No preview');
      }
      if (isOld()) {
        P.free(picture);
        return;
      }
      card.isPainted = true;
      place.replaceChildren(picture);
    });
  }

  release(card) {
    if (!card.isPainted) return;
    card.isPainted = false;
    const place = card.querySelector('.pic');
    place.querySelectorAll('canvas').forEach(P.free);
    place.replaceChildren();
  }

  /* ---------- cards ---------- */

  cardOf(item) {
    if (!this.cards.has(item)) this.cards.set(item, this.newCard(item));
    return this.cards.get(item);
  }

  newCard(item) {
    const { onclick, onmove, pick, tools } = this.options;
    const card = el(
      'div',
      { class: `pg${onclick ? ' can' : ''}`, role: 'listitem', tabIndex: 0 },
      el('div', { class: 'pic' }),
      pick && el('span', { class: 'tick', 'aria-hidden': 'true' }, icon('check')),
      el('span', { class: 'cap' }),
      tools && el('div', { class: 'bar' }),
    );
    card.item = item;
    card.addEventListener('click', event => {
      if (onclick && !this.drag) onclick(item, this.items.indexOf(item), event);
    });
    card.addEventListener('keydown', event => this.keyPressed(event, item));
    if (onmove) card.addEventListener('pointerdown', event => this.pressed(event, card));
    this.watcher.observe(card);
    return card;
  }

  /** Shows the items as they are now. Cards that stay keep their pictures. */
  draw() {
    const items = new Set(this.items);
    for (const [item, card] of this.cards)
      if (!items.has(item)) {
        this.watcher.unobserve(card);
        this.visible.delete(card);
        this.release(card);
        this.cards.delete(item);
      }
    const focused = document.activeElement;
    this.label();
    this.root.replaceChildren(...this.items.map(item => this.cardOf(item)));
    if (this.root.contains(focused)) focused.focus({ preventScroll: true });
  }

  /** Writes captions, states and buttons anew. */
  label() {
    this.items.forEach((item, i) => this.labelCard(this.cardOf(item), item, i));
  }

  labelCard(card, item, i) {
    const { caption, state, name, tools, key } = this.options;
    const [main, small] = caption(item, i);
    const stateNow = state?.(item, i);
    card.querySelector('.cap').replaceChildren(main, ...(small ? [el('small', {}, small)] : []));
    card.classList.toggle('sel', stateNow === 'sel');
    card.classList.toggle('out', stateNow === 'out');
    card.setAttribute('aria-label', name ? name(item, i) : main);
    if (tools) this.showTools(card, tools(item, i).filter(Boolean));
    const isOther = key && card.key !== undefined && card.key !== key(item);
    if (!isOther) return;
    this.release(card);
    if (this.visible.has(card)) this.paint(card);
  }

  /** New buttons. The one with the same name keeps the focus. */
  showTools(card, buttons) {
    const focused = document.activeElement;
    const nameOf = node => node.getAttribute('aria-label');
    const name = card.contains(focused) && nameOf(focused);
    const bar = card.querySelector('.bar');
    bar.replaceChildren(...buttons);
    if (name) [...bar.querySelectorAll('button')].find(node => nameOf(node) === name)?.focus();
  }

  /* ---------- moving ---------- */

  /** A mouse can pull the whole card. Fingers use the grip, so that the page can still scroll. */
  pressed(event, card) {
    const isMouse = event.pointerType === 'mouse';
    const isGrip = event.target.closest('.grip');
    const isButton = event.target.closest('button');
    if (event.button || (!isGrip && (isButton || !isMouse))) return;
    if (!isMouse) event.preventDefault();
    new CardDrag(this, card, event);
  }

  moveCard(card, target, isAfter) {
    const from = this.items.indexOf(card.item);
    let to = this.items.indexOf(target.item) + (isAfter ? 1 : 0);
    if (from < to) to--; // the card leaves a gap
    if (to !== from) this.options.onmove(from, to);
  }

  /* ---------- keyboard ---------- */

  keyPressed(event, item) {
    if (event.target !== this.cards.get(item)) return; // one of the buttons
    const { onclick, onkey } = this.options;
    const i = this.items.indexOf(item);
    const distance = this.distanceOf(event.key, i);
    if (distance !== undefined) {
      event.preventDefault();
      this.stepTo(event, i, i + distance);
    } else if (onclick && (event.key === ' ' || event.key === 'Enter')) {
      event.preventDefault();
      onclick(item, i, event);
    } else if (onkey?.(event, item, i)) event.preventDefault();
  }

  distanceOf(key, i) {
    switch (key) {
      case 'ArrowLeft':
        return -1;
      case 'ArrowRight':
        return 1;
      case 'ArrowUp':
        return -this.columnCount();
      case 'ArrowDown':
        return this.columnCount();
      case 'Home':
        return -i;
      case 'End':
        return this.items.length;
      default:
        return undefined;
    }
  }

  columnCount() {
    const cards = [...this.root.children];
    const inFirstRow = cards.findIndex(card => card.offsetTop !== cards[0].offsetTop);
    return inFirstRow < 0 ? cards.length : inFirstRow;
  }

  /** With Alt, Ctrl, Cmd or Shift the page moves, otherwise only the focus. */
  stepTo(event, from, wanted) {
    const isMoving = event.altKey || event.ctrlKey || event.metaKey || event.shiftKey;
    const to = DC.clamp(wanted, 0, this.items.length - 1);
    if (isMoving && this.options.onmove) {
      if (to === from) return;
      this.options.onmove(from, to);
    }
    this.focus(to);
  }

  focus(i) {
    const item = this.items[DC.clamp(i, 0, this.items.length - 1)];
    if (!item) return;
    const card = this.cardOf(item);
    card.focus({ preventScroll: true });
    card.scrollIntoView({ block: 'nearest' });
  }

  destroy() {
    this.isClosed = true;
    this.watcher.disconnect();
    for (const card of this.cards.values()) this.release(card);
    this.root.remove();
  }
}

/**
 * options: { items, pick (shows a tick on chosen pages), key(item) -> changes when the picture has to be drawn again,
 *   paint(item) -> canvas or node, caption(item, i) -> [main, small], name(item, i) for screen readers,
 *   tools(item, i) -> [nodes], state(item) -> 'sel', 'out' or '', onclick(item, i, event),
 *   onkey(event, item, i) -> true when it was used, onmove(from, to) }
 */
P.grid = (host, options) => new PageGrid(host, options);
