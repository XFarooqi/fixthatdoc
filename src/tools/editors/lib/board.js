'use strict';
// The page with movable items that Edit PDF and Sign PDF share: selection, keyboard, zoom, undo, and the buttons for them.
// How the items look is in item-looks.js. For the format of an item see items.js. On the page it also has an id.
const DC = window.DC;
const { el } = DC;
const P = (DC.pdf ||= {});
const E = (DC.pdfEdit ||= {});

const LARGEST_ZOOM = 3;
const SAVE_AFTER = 350; // milliseconds without a change
const COPY_OFFSET = 0.03; // of the page, so that a copy does not hide the original

const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const TYPING =
  'textarea,input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color])';

/** An item as plain data. `cls` belongs to the box on the page. */
function plain(item) {
  const { cls, ...data } = item;
  return data;
}

class Board {
  /**
   * sizes: of the pages, from P.info. events, all optional: { onselect() another item or page, oninfo() a text was drawn,
   * onescape() -> true when Escape was used, describe(item) -> its name for screen readers }
   */
  constructor(host, doc, sizes, api, events) {
    Object.assign(this, { host, doc, sizes, api, events });
    this.root = el('div', { class: 'pe-stage' });
    this.looks = new E.ItemLooks(this);
    this.zoomLevel = 1;
    this.lastId = 0;
    this.lastSelected = null;
    this.topNumber = 0;
    this.isClosed = false;
    this.onKey = event => this.pressed(event);
    host.append(this.root);
  }

  async start() {
    this.sheet = await P.pageStage(this.root, this.doc, {
      draw: false,
      minPx: 6,
      label: item => this.describe(item),
      content: item => this.looks.contentOf(item),
      onselect: () => this.selectionChanged(),
      oncommit: () => this.save(),
      onchange: () => this.boxChanged(),
      onpage: page => this.sheet && this.pageTurned(page),
    });
    this.addButtons();
    this.top = el('canvas', { class: 'pe-top', hidden: true });
    this.stage.frame.append(this.top);
    this.stage.layer.addEventListener('focusin', event => this.focused(event));
    this.stage.layer.addEventListener('keydown', event => this.pullByKey(event), true);
    document.addEventListener('keydown', this.onKey); // works also when nothing has the focus, as after an undo
    this.history = new E.History(this.state());
    this.showButtons();
    this.showTop(0);
  }

  /* ---------- what is there ---------- */

  get stage() {
    return this.sheet?.stage;
  }

  /** The number of the page that is shown, from 0. */
  get page() {
    return this.sheet?.page ?? 0;
  }

  get sizeNow() {
    return this.sizes[this.page];
  }

  get selected() {
    return this.stage?.sel || null;
  }

  /** The items of every page. */
  get itemsByPage() {
    return this.sheet.boxes;
  }

  describe(item) {
    const own = this.events.describe?.(item);
    if (own) return own;
    return (
      E.TYPES[item.type] + (E.isText(item) ? `: ${String(item.text).trim().slice(0, 40)}` : '')
    );
  }

  /** Everything on all pages as plain data for the run. */
  items() {
    const isEmpty = ({ type, text }) => type === 'text' && !String(text || '').trim();
    return this.itemsByPage.flatMap((items, page) =>
      items
        .filter(item => !isEmpty(item))
        .map(item => {
          const { id, aspect, group, ...data } = plain(item);
          const { x, y, w, h = 0 } = item;
          return { ...data, page, ...P.box({ x, y, w, h: h || 0 }) };
        }),
    );
  }

  settled() {
    return this.looks.settled();
  }

  /* ---------- changes ---------- */

  /** Puts a new item on a page (default: the one shown) and selects it. */
  add(data, { at = this.page, focus = false } = {}) {
    const item = { ...data, id: ++this.lastId, cls: `t-${data.type}` };
    if (at !== this.page) {
      this.itemsByPage[at].push(item);
      this.touch();
      return item;
    }
    this.stage.add(item);
    this.selectionChanged(true);
    this.save();
    if (focus) this.stage.focus(item);
    return item;
  }

  set(changes, item = this.selected) {
    if (!item) return;
    Object.assign(item, changes);
    if (this.stage.items.includes(item)) {
      this.moved(item);
      this.looks.markTiny(item);
      if ('text' in changes) this.rename(item);
      return;
    }
    this.touch();
  }

  /** An item has another place, size or look. */
  moved(item) {
    this.stage.place(item);
    this.looks.paint(item);
    this.touch();
  }

  /** Gives a box its new name for screen readers. The name ends with help for the keyboard, which stays. */
  rename(item) {
    const node = this.stage.nodeOf(item);
    const name = node
      ?.getAttribute('aria-label')
      .replace(/^.*(?=\. Arrow keys)/s, () => this.describe(item));
    node?.setAttribute('aria-label', name);
  }

  remove(item = this.selected) {
    if (!item) return;
    this.stage.remove(item);
    this.selectionChanged(true);
    this.save();
  }

  duplicate() {
    const item = this.selected;
    if (!item) return;
    const place = DC.Stage.move(item, COPY_OFFSET, COPY_OFFSET);
    this.add({ ...plain(item), ...place }, { focus: true });
  }

  /** Above or below all others. */
  arrange(isToFront) {
    const item = this.selected;
    const { items } = this.stage;
    if (!item) return;
    items.splice(items.indexOf(item), 1);
    if (isToFront) items.push(item);
    else items.unshift(item);
    this.sheet.refresh();
    this.showButtons();
    this.api.changed();
    this.save();
  }

  /** The user has moved or resized a box. */
  boxChanged() {
    const item = this.selected;
    if (item) {
      this.looks.paint(item);
      this.looks.markTiny(item);
    }
    this.selectionChanged();
    this.touch();
  }

  /* ---------- undo ---------- */

  state() {
    return {
      pages: this.itemsByPage.map(items => items.map(plain)),
      selected: this.selected?.id ?? null,
    };
  }

  /** Something has changed. It becomes a step for Undo after a short rest. */
  touch() {
    this.api.changed();
    clearTimeout(this.saving);
    this.saving = setTimeout(() => {
      if (this.stage.drag) this.touch();
      else this.save();
    }, SAVE_AFTER);
  }

  save() {
    clearTimeout(this.saving);
    if (this.isClosed || !this.history) return;
    this.history.add(this.state());
    this.showButtons();
  }

  undo() {
    this.save();
    return this.restore(this.history.undo());
  }

  redo() {
    this.save();
    return this.restore(this.history.redo());
  }

  /** Shows a state of the history, on the page where something is different. */
  async restore(step) {
    if (!step) return;
    const hadFocus = this.stage.layer.contains(document.activeElement);
    this.itemsByPage.forEach((items, page) => {
      items.splice(0, items.length, ...step.pages[page].map(item => ({ ...item })));
    });
    this.api.changed();
    this.showButtons();
    if (step.changedPage >= 0 && step.changedPage !== this.page) await this.go(step.changedPage);
    else this.sheet.refresh();
    const item = this.stage.items.find(({ id }) => id === step.selected);
    if (item) {
      this.stage.select(item);
      if (hadFocus) this.stage.focus(item);
    }
    this.selectionChanged(true);
  }

  /* ---------- selection ---------- */

  select(item) {
    this.stage.select(item);
    this.selectionChanged();
  }

  selectionChanged(isForced = false) {
    if (!this.sheet || (!isForced && this.lastSelected === this.selected)) return;
    this.lastSelected = this.selected;
    this.looks.paintLines(); // only a selected line shows its ends
    this.showButtons();
    this.events.onselect?.();
  }

  /** The keyboard has reached a box. */
  focused({ target }) {
    const item = this.stage.items.find(other => this.stage.nodeOf(other) === target);
    if (!item || item === this.selected || this.stage.drag) return;
    this.stage.select(item);
    this.stage.focus(item);
  }

  /* ---------- pages and zoom ---------- */

  go(page) {
    return this.sheet.go(page);
  }

  /** Resolves when no page is being turned any more. */
  turned() {
    return this.sheet.turned();
  }

  pageTurned(page) {
    this.selectionChanged(true);
    return this.showTop(page);
  }

  /** Shows fields and comments above the items. */
  async showTop(page) {
    const number = ++this.topNumber;
    this.top.hidden = true;
    try {
      const pixels = await E.onTop(this.doc, page, this.stage.pic);
      if (!pixels || number !== this.topNumber || this.isClosed) return;
      this.top.width = pixels.width;
      this.top.height = pixels.height;
      this.top.getContext('2d').putImageData(pixels, 0, 0);
      this.top.hidden = false;
    } catch (error) {
      console.warn(error); // the page can be edited without them
    }
  }

  zoom(level) {
    this.zoomLevel = DC.clamp(level, 1, LARGEST_ZOOM);
    this.stage.frame.style.setProperty('--z', this.zoomLevel);
    this.looks.redraw();
    this.showButtons();
  }

  /** Brings the page into sight once the view is in place. */
  shown() {
    const view = this.host.closest('.pe');
    if (!view || view.getBoundingClientRect().bottom <= innerHeight) return;
    const isCalm = matchMedia('(prefers-reduced-motion:reduce)').matches;
    view.scrollIntoView({ block: 'start', behavior: isCalm ? 'auto' : 'smooth' });
  }

  /* ---------- keyboard ---------- */

  pressed(event) {
    const area = this.host.closest('.pe') || this.host;
    if (!area.contains(event.target) && !event.target.contains(area)) return;
    const isTyping = event.target.closest(TYPING);
    if (event.key === 'Escape' && !document.querySelector('dialog[open]')) {
      if (this.events.onescape?.()) event.preventDefault();
      else if (!isTyping && this.selected) this.select(null);
      return;
    }
    if (isTyping || !(event.ctrlKey || event.metaKey)) return;
    const key = event.key.toLowerCase();
    if (key === 'y' || (key === 'z' && event.shiftKey)) this.redo();
    else if (key === 'z') this.undo();
    else if (key === 'd' && this.selected) this.duplicate();
    else return;
    event.preventDefault();
  }

  /** Shift and an arrow key resize a box. A line has ends instead of corners, so they move its second end. */
  pullByKey(event) {
    const item = this.selected;
    const direction = ARROWS[event.key];
    if (!item || !direction || !event.shiftKey || !['line', 'arrow'].includes(item.type)) return;
    event.preventDefault();
    event.stopPropagation();
    const { w: width, h: height } = this.sizeNow;
    const step = event.altKey ? 1 : 5; // points
    const [from, [x, y]] = E.endsOnPage(item, this.sizeNow);
    const to = [
      DC.clamp(x + direction[0] * step, 0, width),
      DC.clamp(y + direction[1] * step, 0, height),
    ];
    E.setEnds(item, from, to, width, height);
    this.moved(item);
  }

  /* ---------- buttons ---------- */

  addButtons() {
    const button = (label, icon, action, shortcut) =>
      P.ghost(label, icon, action, { 'aria-keyshortcuts': shortcut });
    this.buttons = {
      undo: button('Undo', 'undo-2', () => this.undo(), 'Control+Z'),
      redo: button('Redo', 'redo-2', () => this.redo(), 'Control+Y'),
      duplicate: button('Duplicate', 'copy', () => this.duplicate(), 'Control+D'),
      toFront: button('Bring to front', 'bring-to-front', () => this.arrange(true)),
      toBack: button('Send to back', 'send-to-back', () => this.arrange(false)),
      remove: button('Delete', 'trash-2', () => this.remove()),
      smaller: button('Zoom out', 'zoom-out', () => this.zoom(this.zoomLevel - 0.5)),
      larger: button('Zoom in', 'zoom-in', () => this.zoom(this.zoomLevel + 0.5)),
    };
    const { undo, redo, duplicate, toFront, toBack, remove, smaller, larger } = this.buttons;
    const gap = () => el('span', { class: 'sep' });
    const { nav } = this.sheet;
    nav.classList.add('pe-nav');
    this.root.prepend(
      el(
        'div',
        { class: 'pdf-bar', role: 'group', 'aria-label': 'Edit' },
        [undo, redo, gap(), duplicate, toFront, toBack, remove, gap()],
        el('span', { class: 'pe-pair' }, smaller, larger),
        this.doc.numPages > 1 && nav,
      ),
    );
  }

  /** Only what makes sense right now can be pressed. */
  showButtons() {
    if (!this.history) return;
    const { items } = this.stage;
    const place = items.indexOf(this.selected);
    const isNone = place < 0;
    const { undo, redo, duplicate, toFront, toBack, remove, smaller, larger } = this.buttons;
    undo.disabled = !this.history.past.length;
    redo.disabled = !this.history.future.length;
    duplicate.disabled = isNone;
    remove.disabled = isNone;
    toFront.disabled = isNone || place === items.length - 1;
    toBack.disabled = isNone || place === 0;
    smaller.disabled = this.zoomLevel <= 1;
    larger.disabled = this.zoomLevel >= LARGEST_ZOOM;
  }

  destroy() {
    this.isClosed = true;
    document.removeEventListener('keydown', this.onKey);
    clearTimeout(this.saving);
    this.sheet.destroy();
    this.looks.destroy();
  }
}

/** sizes: of the pages, from E.open. For the events see the class. */
E.board = async (host, doc, sizes, api, events = {}) => {
  const board = new Board(host, doc, sizes, api, events);
  await board.start();
  return board;
};

/** Opens the file for a view: { doc, sizes }, with a warning when it is signed. `what` makes the signature invalid. */
E.open = async (host, file, api, what) => {
  const bytes = await P.open(file, api);
  const { pages } = await P.info(bytes);
  if (file.signed)
    host.append(
      el(
        'div',
        { class: 'msg warn' },
        `This file already has a digital signature. ${what} makes that signature invalid, because every change does. Ask the signer to sign again afterwards, or work on a copy.`,
      ),
    );
  return { sizes: pages, doc: await P.view(bytes) };
};
