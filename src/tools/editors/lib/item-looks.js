'use strict';
// How items look inside their boxes on the page. Shapes are SVG from E.shape. Text is drawn by the PDF text engine and shown
// as a picture, so its shape, place and line breaks are those of the saved file. Lengths are in points of the page. On the
// screen they are parts of its width (cqw), so nothing has to be drawn again when the window changes.
const DC = window.DC;
const { el } = DC;
const P = (DC.pdf ||= {});
const E = (DC.pdfEdit ||= {});

const MOST_TEXTS = 80; // drawn texts that are kept
const LARGEST_TEXT = 5000; // pixels
const TINY = 40; // pixels on the screen, below which the handles would cover the item

const isLine = ({ type }) => type === 'line' || type === 'arrow';
const canHaveText = ({ type }) => type === 'text' || type === 'cover';

/** Both ends of a line, in points from the corner of the page. */
E.endsOnPage = (item, { w: width, h: height }) =>
  E.ends(item, item.w * width, item.h * height).map(([x, y]) => [
    x + item.x * width,
    y + item.y * height,
  ]);

E.ItemLooks = class {
  /** board: the page that shows the items, see board.js. */
  constructor(board) {
    this.board = board;
    this.parts = new WeakMap(); // item -> { node, key, info, pulled }
    this.urls = new Map(); // picture -> address
    this.texts = new Map(); // key -> drawn text
    this.queue = new Set(); // items whose text has to be drawn
    this.isDrawing = false;
    this.waiting = [];
    this.isClosed = false;
  }

  partOf(item) {
    if (!this.parts.has(item)) this.parts.set(item, { node: el('div', { class: 'pe-art' }) });
    return this.parts.get(item);
  }

  /** What a box shows. */
  contentOf(item) {
    item.cls = `t-${item.type}`;
    this.paint(item);
    queueMicrotask(() => this.markTiny(item));
    return this.partOf(item).node;
  }

  /** What is known about a drawn text: { missing, over, error }, or undefined. */
  infoOf(item) {
    return this.parts.get(item)?.info;
  }

  markTiny(item) {
    const { stage } = this.board;
    const node = stage?.nodeOf(item);
    if (!node || !stage.items.includes(item)) return;
    const { width, height } = stage.frame.getBoundingClientRect();
    const isLow = item.type !== 'text' && item.h * height < TINY;
    node.classList.add(`t-${item.type}`);
    node.classList.toggle('tiny', item.w * width < TINY || isLow);
  }

  paint(item) {
    if (item.type === 'image') this.paintPicture(item);
    else if (item.type !== 'text') this.paintShape(item);
    if (isLine(item)) this.placeEnds(item);
    if (canHaveText(item)) this.paintText(item);
  }

  paintLines() {
    for (const item of this.board.stage.items) if (isLine(item)) this.paint(item);
  }

  paintPicture(item) {
    const { image, opacity = 1 } = item;
    const { node } = this.partOf(item);
    if (!node.firstChild)
      node.append(el('img', { src: this.addressOf(image), alt: '', draggable: 'false' }));
    node.firstChild.style.opacity = opacity;
  }

  addressOf(picture) {
    if (!this.urls.has(picture)) {
      const blob = new Blob([picture.bytes], { type: `image/${picture.kind}` });
      this.urls.set(picture, URL.createObjectURL(blob));
    }
    return this.urls.get(picture);
  }

  /** The drawing is no larger than the item, or the page would start to scroll. */
  paintShape(item) {
    const { node } = this.partOf(item);
    const page = this.board.sizeNow;
    const width = item.w * page.w;
    const height = item.h * page.h;
    const [w, h] = [Math.max(1, width), Math.max(1, height)];
    const svg = E.svgEl('svg', {
      viewBox: `0 0 ${w} ${h}`,
      preserveAspectRatio: 'none',
      style: `width:${(100 * w) / page.w}cqw;height:${(100 * h) / page.w}cqw`,
    });
    svg.append(...E.svgParts(E.shape(item, width, height), item.opacity ?? 1));
    node.querySelector('svg')?.remove();
    node.prepend(svg);
  }

  /* ---------- the ends of a line ---------- */

  /** Handles at the ends of the selected line. The one that is being pulled has to stay, or the pull would end. */
  placeEnds(item) {
    const { node, pulled } = this.partOf(item);
    const page = this.board.sizeNow;
    for (const grip of node.querySelectorAll('.pe-end')) if (grip !== pulled?.grip) grip.remove();
    if (item !== this.board.selected) return;
    E.ends(item, item.w * page.w, item.h * page.h).forEach(([x, y], end) => {
      const style = { left: `${(x * 100) / page.w}cqw`, top: `${(y * 100) / page.w}cqw` };
      if (pulled?.end === end) Object.assign(pulled.grip.style, style);
      else
        node.append(
          el('i', {
            class: 'st-h pe-end',
            style,
            onpointerdown: event => this.pull(event, item, end),
          }),
        );
    });
  }

  /** Moves one end of a line. Shift, or being nearly level or upright, straightens it. */
  pull(event, item, end) {
    event.stopPropagation();
    const { board } = this;
    const part = this.partOf(item);
    const page = board.sizeNow;
    const frame = board.stage.frame.getBoundingClientRect();
    const fixed = E.endsOnPage(item, page)[1 - end];
    const grip = event.currentTarget;
    part.pulled = { grip, end };
    E.track(grip, event, {
      move: (_, { clientX, clientY, shiftKey }) => {
        const x = DC.clamp((clientX - frame.left) / frame.width, 0, 1) * page.w;
        const y = DC.clamp((clientY - frame.top) / frame.height, 0, 1) * page.h;
        const moved = E.straight(fixed, [x, y], shiftKey);
        const [from, to] = end ? [fixed, moved] : [moved, fixed];
        E.setEnds(item, from, to, page.w, page.h);
        board.moved(item);
      },
      end: () => {
        part.pulled = null;
        this.paint(item);
        board.save();
      },
    });
  }

  /* ---------- text ---------- */

  /** Everything that a drawn text depends on. '' when there is nothing to draw. */
  keyOf(item) {
    if (!E.isText(item)) return '';
    const page = this.board.sizeNow;
    const isFree = item.type === 'text' && !item.fit; // as high as its lines
    return JSON.stringify([
      item.type,
      item.text,
      item.size,
      !!item.bold,
      !!item.italic,
      item.color,
      item.align,
      item.line,
      !!item.fit,
      (item.w * page.w).toFixed(1),
      isFree ? 0 : (item.h * page.h).toFixed(1),
      item.opacity ?? 1,
      page.w,
      this.board.zoomLevel,
    ]);
  }

  paintText(item) {
    const part = this.partOf(item);
    const key = this.keyOf(item);
    if (part.key === key) return;
    if (!key) this.showText(item, null, key);
    else if (this.texts.has(key)) this.showText(item, this.texts.get(key), key);
    else {
      this.queue.add(item);
      this.drawQueue();
    }
  }

  showText(item, drawn, key) {
    const { board } = this;
    const page = board.sizeNow;
    const part = this.partOf(item);
    Object.assign(part, { key, info: drawn });
    for (const old of part.node.querySelectorAll('canvas')) old.remove();
    if (drawn?.canvas) part.node.append(copyOf(drawn, page.w));
    if (item.type === 'text' && !item.fit && drawn?.height) {
      item.h = drawn.height / page.h;
      if (board.stage.nodeOf(item)?.isConnected) {
        board.stage.place(item);
        this.markTiny(item);
      }
    }
    if (drawn && item === board.selected) board.events.oninfo?.();
  }

  async drawQueue() {
    if (this.isDrawing) return;
    this.isDrawing = true;
    try {
      while (this.queue.size && !this.isClosed) {
        const [item] = this.queue;
        this.queue.delete(item);
        if (this.isShown(item) && E.isText(item)) await this.drawNext(item);
      }
    } finally {
      this.isDrawing = false;
      for (const resolve of this.waiting.splice(0)) resolve();
    }
  }

  isShown(item) {
    return !this.isClosed && !!this.board.stage?.items.includes(item);
  }

  async drawNext(item) {
    const key = this.keyOf(item);
    if (!this.texts.has(key)) this.keep(key, await this.drawText(item));
    if (!this.isShown(item)) return;
    if (this.keyOf(item) !== key) this.queue.add(item); // changed meanwhile
    this.showText(item, this.texts.get(key), key);
  }

  keep(key, drawn) {
    if (this.isClosed) {
      P.free(drawn.canvas);
      return;
    }
    this.texts.set(key, drawn);
    if (this.texts.size <= MOST_TEXTS) return;
    const [oldest] = this.texts.keys();
    P.free(this.texts.get(oldest).canvas);
    this.texts.delete(oldest);
  }

  async drawText(item) {
    const { sizeNow: page, zoomLevel, stage } = this.board;
    const dpi = (stage.pic.width / page.w) * 72 * Math.min(2, zoomLevel);
    try {
      return await drawnText(item, item.w * page.w, item.h * page.h, dpi);
    } catch (error) {
      return { error: P.reason(error, 'This text could not be drawn'), missing: [] };
    }
  }

  /** Resolves when all texts are drawn. */
  async settled() {
    while (this.isDrawing || this.queue.size)
      await new Promise(resolve => this.waiting.push(resolve));
  }

  /** Draws all texts again, for another zoom. */
  redraw() {
    this.forgetTexts();
    for (const item of this.board.stage.items) {
      this.paint(item);
      this.markTiny(item);
    }
  }

  forgetTexts() {
    for (const { canvas } of this.texts.values()) P.free(canvas);
    this.texts.clear();
  }

  destroy() {
    this.isClosed = true;
    for (const url of this.urls.values()) URL.revokeObjectURL(url);
    this.forgetTexts();
  }
};

/** A drawn text at its place. It is a copy, because the same text can stand on the page twice. */
function copyOf({ canvas, x, y, w, h }, pageWidth) {
  const part = length => `${(length * 100) / pageWidth}cqw`;
  const copy = el('canvas', {
    width: canvas.width,
    height: canvas.height,
    style: { left: part(x), top: part(y), width: part(w), height: part(h) },
  });
  copy.getContext('2d').drawImage(canvas, 0, 0);
  return copy;
}

/**
 * The real thing: a PDF with only this text, drawn by the viewer. Returns { canvas, x, y, w, h, height, over, missing }.
 * x, y, w, h: its place in the box. height: of its lines. over: it is larger than its box. missing: letters without a font.
 */
async function drawnText(item, width, height, dpi) {
  const overlay = await P.overlay();
  const text = await overlay.text();
  const layout = E.layout(text, item, width, height);
  const margin = Math.ceil(layout.size * 0.5) + 3;
  const x = layout.left - margin;
  const y = layout.top - margin;
  const w = layout.right - layout.left + 2 * margin;
  const h = layout.bottom - layout.top + 2 * margin;
  E.write(text, overlay.page(w, h), layout, -x, -y);
  const bytes = await overlay.bytes();
  const missing = [...(text.missing || [])].filter(letter => letter.trim());
  const document = await P.view(bytes, { own: true });
  try {
    const canvas = await P.canvas(document, 0, {
      dpi: Math.min(dpi, (LARGEST_TEXT / Math.max(w, h)) * 72),
      background: 'transparent',
    });
    return { canvas, x, y, w, h, height: layout.height, over: layout.over, missing };
  } finally {
    P.close(document);
  }
}
