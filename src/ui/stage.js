'use strict';
// A picture or a page with boxes on it, which can be drawn, moved and resized with a mouse, a finger
// or the keyboard. All coordinates are fractions (0 to 1) of the picture, from its top left corner.
const DC = window.DC;
const { el } = DC;

const CORNERS = ['nw', 'ne', 'sw', 'se'];
const SIDES = ['n', 's', 'e', 'w'];
const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const RELEASED = ['pointerup', 'pointercancel', 'lostpointercapture'];
const ONLY_A_CLICK = 6; // a pointer that moved less than this, in screen pixels, did not mean to draw a box
const MOUSE_REACH = 2; // screen pixels outside of a box where the mouse still takes its handle, see 3-stage.css
const SHORT_SIDE = 40; // screen pixels. A side that is shorter has no room for a handle in its middle

/** Is a pointer on an element, or at most `reach` screen pixels beside it? */
function isIn(node, { clientX, clientY }, reach) {
  const { left, top, right, bottom } = node.getBoundingClientRect();
  const isAcross = clientX >= left - reach && clientX <= right + reach;
  return isAcross && clientY >= top - reach && clientY <= bottom + reach;
}

const isAt = (a, b) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

DC.Stage = class {
  /**
   * options:
   *   draw      pressing on an empty place draws a new box (default true)
   *   max       how many boxes there may be
   *   aspect    width / height that boxes keep, in picture pixels, or null. A box can have its own.
   *   minPx     the smallest side a box can be dragged to, in screen pixels
   *   label     (item, index) => what a screen reader calls the box
   *   content   (item, stage) => an element to show inside the box
   *   onchange  (items) => called during and after every change
   *   onselect  (item or null) => called when another box is chosen
   *   oncommit  (item) => called when a drag that changed something has ended
   */
  constructor(host, options = {}) {
    this.options = { draw: true, max: Infinity, aspect: null, minPx: 8, ...options };
    this.items = []; // { x, y, w, h, aspect?, cls? }
    this.elements = new Map(); // item -> { node, hole }, see box()
    this.sel = null; // the chosen item
    this.drag = null; // { id, end } while a pointer is down
    this.W = 1; // size of the picture in its own pixels
    this.H = 1;
    this.hasAreas = this.options.draw && this.options.max > 1; // many boxes, which can lie close to each other
    const kind = this.hasAreas ? 'st-layer st-areas' : 'st-layer';
    this.layer = el('div', { class: kind, tabIndex: -1 });
    this.frame = el('div', { class: 'st-frame' }, this.layer);
    this.root = el('div', { class: 'stage' }, this.frame);
    host.append(this.root);
    this.layer.addEventListener('pointerdown', event => this.press(event));
    this.layer.addEventListener('keydown', event => this.pressKey(event));
  }

  destroy() {
    this.root.remove();
  }

  setPicture(node, width, height) {
    this.pic?.remove();
    this.pic = node;
    this.W = width;
    this.H = height;
    node.classList.add('st-pic');
    node.draggable = false;
    this.frame.style.aspectRatio = width + ' / ' + height;
    this.frame.style.setProperty('--ar', width / height);
    this.frame.prepend(node);
    this.render();
  }

  setAspect(aspect) {
    this.options.aspect = aspect;
  }

  /** Width / height that a box must keep, in picture pixels, or null. */
  aspectOf(item) {
    return item.aspect || this.options.aspect;
  }

  /** The same in fractions of the picture. */
  shapeOf(item) {
    const aspect = this.aspectOf(item);
    return aspect ? (aspect * this.H) / this.W : null;
  }

  /* ---------- the boxes ---------- */

  /** The element that shows a box. It is replaced whenever something else is chosen, so do not keep it. */
  nodeOf(item) {
    return this.elements.get(item)?.node;
  }

  setItems(items) {
    this.items = items;
    if (!items.includes(this.sel)) this.sel = (this.options.max === 1 && items[0]) || null;
    this.render();
  }

  add(item) {
    this.items.push(item);
    this.sel = item;
    this.render();
    this.changed();
    return item;
  }

  remove(item) {
    const index = this.items.indexOf(item);
    const hadFocus = this.nodeOf(item)?.contains(document.activeElement);
    this.items = this.items.filter(other => other !== item);
    if (this.sel === item) this.sel = null;
    this.render();
    if (hadFocus) this.focus(this.items[index] || this.items.at(-1));
    this.changed();
  }

  /** Gives a box the keyboard focus, or the picture when there is none. */
  focus(item) {
    (item ? this.nodeOf(item) : this.layer).focus({ preventScroll: true });
  }

  select(item) {
    if (this.sel === item) return;
    this.sel = item;
    this.render();
    this.options.onselect?.(item);
  }

  changed() {
    this.options.onchange?.(this.items);
  }

  render() {
    this.elements.clear();
    this.layer.replaceChildren(...this.items.flatMap((item, index) => this.box(item, index)));
  }

  /** The elements of a box. Around a "crop" box the rest of the picture gets darker. */
  box(item, index) {
    const { max, label, content } = this.options;
    const chosen = item === this.sel;
    const name = label ? label(item, index) : 'Area ' + (index + 1);
    const node = el(
      'div',
      {
        class: ['st-box', chosen && 'on', item.cls].filter(Boolean).join(' '),
        tabIndex: 0,
        role: 'application', // so that a screen reader leaves the arrow keys to us
        'aria-label': name + '. Arrow keys move it, Shift with arrows resizes it.',
      },
      content?.(item, this),
    );
    if (chosen || max === 1) {
      const handles = this.aspectOf(item) ? CORNERS : [...CORNERS, ...SIDES];
      node.append(...handles.map(side => el('i', { class: 'st-h ' + side, 'data-h': side })));
    }
    if (chosen && max !== 1) node.append(this.removeButton(item));
    const hole = item.cls === 'crop' ? el('div') : null;
    this.elements.set(item, { node, hole });
    this.place(item);
    return hole ? [el('div', { class: 'st-shade' }, hole), node] : [node];
  }

  removeButton(item) {
    return el(
      'button',
      {
        type: 'button',
        class: 'st-x',
        'aria-label': 'Remove',
        onpointerdown: event => event.stopPropagation(),
        onclick: () => this.remove(item),
      },
      '×',
    );
  }

  /** Puts the elements of a box where its item says. */
  place(item) {
    const percent = fraction => fraction * 100 + '%';
    const position = {
      left: percent(item.x),
      top: percent(item.y),
      width: percent(item.w),
      height: percent(item.h),
    };
    const { node, hole } = this.elements.get(item) || {};
    for (const element of [node, hole]) if (element) Object.assign(element.style, position);
    const { clientWidth, clientHeight } = this.layer;
    node?.classList.toggle('narrow', item.w * clientWidth < SHORT_SIDE);
    node?.classList.toggle('low', item.h * clientHeight < SHORT_SIDE);
  }

  /* ---------- mouse and finger ---------- */

  press(event) {
    if (event.button > 0) return;
    if (this.drag) {
      if (this.drag.id !== event.pointerId) return;
      this.drag.end(); // its release never arrived, for example because it happened outside the window
    }
    const start = this.pointAt(event);
    const { item: old, handle } = this.pressed(event);
    let item = old;
    const isNew = !item;
    if (isNew) {
      if (!this.options.draw || this.items.length >= this.options.max) {
        if (this.options.max !== 1) this.select(null);
        return;
      }
      item = { x: DC.clamp(start.x, 0, 1), y: DC.clamp(start.y, 0, 1), w: 0, h: 0 };
      this.items.push(item);
    }
    event.preventDefault();
    if (this.sel !== item) {
      this.sel = item;
      this.render();
      this.options.onselect?.(item);
    }
    this.focus(item);
    this.follow(event.pointerId, { start, item, handle, isNew });
  }

  /** { item, handle }: what is under a pointer. handle is undefined when the box itself was pressed. */
  pressed(event) {
    const node = event.target.closest('.st-box');
    const item = this.items.find(other => this.nodeOf(other) === node);
    const handle = event.target.dataset?.h;
    if (!item || !handle || !this.hasAreas || event.pointerType !== 'mouse')
      return { item, handle };
    // The next line of a text is so close that its box starts on a handle of this one. A finger needs that room.
    if (isIn(node, event, MOUSE_REACH)) return { item, handle };
    return { item: [...this.items].reverse().find(other => isIn(this.nodeOf(other), event, 0)) };
  }

  /** Where a pointer is on the picture. Read anew each time, because the page can scroll during a drag. */
  pointAt({ clientX, clientY }) {
    const { left, top, width, height } = this.layer.getBoundingClientRect();
    return { x: (clientX - left) / width, y: (clientY - top) / height };
  }

  /** Moves or resizes a box until the pointer is released. */
  follow(pointerId, { start, item, handle, isNew }) {
    const { layer } = this;
    const { clientWidth, clientHeight } = layer;
    const before = { x: item.x, y: item.y, w: item.w, h: item.h };
    const smallest = [this.options.minPx / clientWidth, this.options.minPx / clientHeight];
    let farthest = 0;

    const move = event => {
      if (event.pointerId !== pointerId) return;
      if (event.pointerType === 'mouse' && !event.buttons) {
        end(); // the button was released while the browser was not telling us
        return;
      }
      const point = this.pointAt(event);
      const dx = point.x - start.x;
      const dy = point.y - start.y;
      farthest = Math.max(farthest, Math.abs(dx) * clientWidth, Math.abs(dy) * clientHeight);
      const side = isNew ? (dy < 0 ? 'n' : 's') + (dx < 0 ? 'w' : 'e') : handle;
      const after = side
        ? DC.Stage.resize(before, side, dx, dy, this.shapeOf(item), ...smallest)
        : DC.Stage.move(before, dx, dy);
      this.moveTo(item, after);
    };
    const release = event => {
      if (event.pointerId === pointerId) end();
    };
    const end = () => {
      if (!this.drag) return;
      this.drag = null;
      layer.removeEventListener('pointermove', move);
      for (const type of RELEASED) layer.removeEventListener(type, release);
      try {
        layer.releasePointerCapture(pointerId); // otherwise the next click elsewhere lands here
      } catch {
        // The browser has already let go.
      }
      if (isNew && farthest < ONLY_A_CLICK) {
        this.remove(item);
        return;
      }
      if (isAt(item, before)) return; // only a click
      this.changed();
      this.options.oncommit?.(item);
    };

    this.drag = { id: pointerId, end };
    try {
      layer.setPointerCapture(pointerId);
    } catch {
      // The pointer is gone already. The next event ends the drag.
    }
    layer.addEventListener('pointermove', move);
    for (const type of RELEASED) layer.addEventListener(type, release);
  }

  moveTo(item, position) {
    if (isAt(item, position)) return;
    Object.assign(item, position);
    this.place(item);
    this.changed();
  }

  /* ---------- keyboard ---------- */

  pressKey(event) {
    // Not from a button or a field inside a box.
    const item = this.items.find(other => this.nodeOf(other) === event.target);
    if (!item) return;
    const arrow = ARROWS[event.key];
    if (arrow) {
      event.preventDefault();
      const step = event.altKey ? 0.001 : 0.01;
      const [dx, dy] = arrow.map(direction => direction * step);
      const shape = this.shapeOf(item);
      const corner = shape ? (dx ? 'e' : 's') : 'se';
      const after = event.shiftKey
        ? DC.Stage.resize(item, corner, dx, dy, shape)
        : DC.Stage.move(item, dx, dy);
      this.moveTo(item, after);
    } else if (['Enter', ' '].includes(event.key)) {
      event.preventDefault();
      this.select(item);
      this.focus(item);
    } else if (['Delete', 'Backspace'].includes(event.key) && this.options.max !== 1) {
      event.preventDefault();
      this.remove(item);
    }
  }

  /* ---------- geometry ---------- */

  /** The box moved by dx, dy. It stays inside the picture. */
  static move({ x, y, w, h }, dx, dy) {
    return {
      x: DC.clamp(x + dx, 0, Math.max(0, 1 - w)),
      y: DC.clamp(y + dy, 0, Math.max(0, 1 - h)),
      w,
      h,
    };
  }

  /**
   * The box resized by dragging a handle ("n", "se" and so on) by dx, dy. The opposite side stays
   * where it is and the box stays inside the picture. shape is width / height in fractions, or null.
   */
  static resize(box, handle, dx, dy, shape, minWidth = 0.01, minHeight = 0.01) {
    const [north, south, east, west] = [...'nsew'].map(side => handle.includes(side));
    let left = box.x;
    let top = box.y;
    let right = box.x + box.w;
    let bottom = box.y + box.h;
    if (!shape) {
      if (east) right = DC.clamp(right + dx, left + minWidth, 1);
      if (west) left = Math.max(0, Math.min(left + dx, right - minWidth));
      if (south) bottom = DC.clamp(bottom + dy, top + minHeight, 1);
      if (north) top = Math.max(0, Math.min(top + dy, bottom - minHeight));
      return { x: left, y: top, w: right - left, h: bottom - top };
    }
    const wider = east ? dx : west ? -dx : 0;
    const taller = (south ? dy : north ? -dy : 0) * shape; // as the width that belongs to it
    const wanted = box.w + (Math.abs(wider) >= Math.abs(taller) ? wider : taller);
    const room = Math.min(west ? right : 1 - left, (north ? bottom : 1 - top) * shape);
    const w = Math.min(room, Math.max(wanted, minWidth, minHeight * shape));
    const h = w / shape;
    return { x: west ? right - w : left, y: north ? bottom - h : top, w, h };
  }

  /** The largest centred box of a shape (width / height in picture pixels), scaled down by `scale`. */
  static fit(width, height, aspect, scale = 1) {
    const pictureAspect = width / height;
    const w = scale * Math.min(1, aspect / pictureAspect);
    const h = scale * Math.min(1, pictureAspect / aspect);
    return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
  }
};
