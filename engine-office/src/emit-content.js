// The content of a page: from a display list (see layout.js) to the operators of a PDF. In a PDF y counts from the bottom.
import { GlyphRun, LONGEST_TEXT, slant } from './emit-font.js';
import { f2, finite, opacityOf, rgb } from './emit-values.js';
import { graphemes } from './graphemes.js';

/** A jump in a line that is wider than this gets a new position instead of a number between the glyphs. */
const WIDEST_JUMP = 200;
/** Heights that differ by less are the same line. */
const SAME_LINE = 0.005;

const SIGNS = { M: ' m', L: ' l', C: ' c', Z: 'h' };

/** Cuts a text into parts of at most `most` UTF-16 units, but never inside of a character. */
function partsOf(text, most) {
  const parts = [''];
  for (const character of graphemes(text))
    if (parts.at(-1) && parts.at(-1).length + character.length > most) parts.push(character);
    else parts[parts.length - 1] += character;
  return parts;
}

export class PageContent {
  /**
   * tools: { fonts: gives a PdfFont for a face and a number of glyphs, images: the embedded picture of every picture on the page,
   * opacities: see emit-values.js }.
   */
  constructor({ w, h, bg, items }, tools) {
    this.height = h;
    Object.assign(this, tools);
    this.operators = '';
    this.usedFonts = new Set();
    this.used = { XObject: new Map(), ExtGState: new Map() };
    this.links = [];
    this.headings = [];
    this.places = new Map();
    this.fill = null; // the colour that is set
    this.text = null; // the text object that is open: { font, size, lean, y, start, pen, run }
    this.depth = 0; // how many brackets are open
    if (bg) this.fillRect({ x: 0, y: 0, w, h, fill: bg });
    for (const item of items) this.add(item);
    while (this.depth) this.close();
    this.endText();
  }

  add(item) {
    if (item.k === 't') return item.t.raster ? this.drawRaster(item) : this.drawText(item);
    if (item.k === 'link') return this.addLink(item);
    if (item.k === 'anchor') return this.headings.push({ ...item, y: this.height - item.y });
    if (item.k === 'place') return this.addPlace(item);
    this.endText();
    if (item.k === 'rect') return this.fillRect(item);
    if (item.k === 'path') return this.drawPath(item);
    if (item.k === 'img') return this.drawPicture(item);
    if (item.k === 'clip') return this.clip(item);
    if (item.k === 'turn') return this.turn(item);
    if (item.k === 'end' && this.depth) return this.close();
  }

  /** Begins a bracket: until its end other rules apply. A PDF forgets them there, and the colour as well. */
  open(operators) {
    this.operators += `q ${operators}\n`;
    this.depth++;
  }

  close() {
    this.endText();
    this.operators += 'Q\n';
    this.fill = null;
    this.depth--;
  }

  /** The name of a shared object in this content. kind: its part of the resources. */
  nameOf(kind, { name, ref }) {
    this.used[kind].set(name, ref);
    return name;
  }

  /* ---------- text ---------- */

  setFill(color) {
    const value = rgb(color);
    if (value === this.fill) return;
    this.endRun();
    this.operators += value + ' rg\n';
    this.fill = value;
  }

  drawText({ t: token, x, y }) {
    this.setFill(token.s.color);
    const { gl: units, fs: size, s: style } = token;
    const font = this.fonts.fontFor(token.font, units.length);
    this.showGlyphs(font, units, { size, x, y, spacing: style.spacing || 0, lean: slant(token) });
  }

  showGlyphs(font, units, { size, x, y: fromTop, spacing = 0, lean = 0 }) {
    const y = this.height - fromTop;
    if (!this.text) {
      this.operators += 'BT\n';
      this.text = { run: new GlyphRun() };
    }
    const { text } = this;
    if (text.font !== font || text.size !== size) {
      this.endRun();
      this.usedFonts.add(font);
      this.operators += `/${font.res} ${f2(size)} Tf\n`;
      Object.assign(text, { font, size, y: null });
    }
    const goesOn =
      text.y !== null &&
      text.lean === lean &&
      Math.abs(text.y - y) <= SAME_LINE &&
      x >= text.start &&
      Math.abs(x - text.pen) <= WIDEST_JUMP;
    if (!goesOn) {
      this.endRun();
      this.operators += `1 0 ${lean} 1 ${f2(x)} ${f2(y)} Tm\n`;
      Object.assign(text, { pen: x, y, start: x, lean });
    }
    text.pen = text.run.add(font, units, size, { x, pen: text.pen, spacing });
  }

  /** Writes the glyphs that were collected. */
  endRun() {
    if (!this.text) return;
    const operands = this.text.run.toString();
    if (operands) this.operators += `[${operands}] TJ\n`;
    this.text.run = new GlyphRun();
  }

  endText() {
    if (!this.text) return;
    this.endRun();
    this.operators += 'ET\n';
    this.text = null;
  }

  /** Text that no font has is a picture. The same text stands invisibly behind it, so that it can be found and copied. */
  drawRaster({ t: token, x, y }) {
    const { raster, font: face, text, w: width, fs: size } = token;
    const image = this.images.get(raster);
    this.endText();
    if (image) this.drawImage(image, x, this.height - y - raster.d, raster.w, raster.h);
    const parts = partsOf(text, LONGEST_TEXT);
    const share = width / parts.length;
    const space = face.shape(' ', false)[0].g;
    const units = parts.map(part => ({
      parts: [{ g: space, x: 0, y: 0 }],
      simple: false,
      key: 'r' + share,
      ax: Math.round((share * face.upem) / size),
      t: part,
    }));
    this.operators += '3 Tr\n';
    this.showGlyphs(this.fonts.fontFor(face, units.length), units, { size, x, y });
    this.endText();
    this.operators += '0 Tr\n';
  }

  /* ---------- pictures and shapes ---------- */

  /** Draws an embedded picture into a box with its lower left corner at x, y in the PDF. */
  drawImage({ ref }, x, y, w, h) {
    const name = this.nameOf('XObject', { name: 'I' + ref.objectNumber, ref });
    this.operators += `q ${f2(w)} 0 0 ${f2(h)} ${f2(x)} ${f2(y)} cm /${name} Do Q\n`;
  }

  drawPicture({ img, x, y, w, h }) {
    const image = this.images.get(img);
    if (image) this.drawImage(image, x, this.height - y - h, w, h);
    // A grey frame stands for a picture that cannot be shown.
    else this.operators += `q 0.8 0.8 0.8 RG ${this.rectangle(x, y, w, h)} S Q\n`;
  }

  fillRect({ x, y, w, h, fill }) {
    if (!fill) return;
    this.setFill(fill);
    this.operators += `${this.rectangle(x, y, w, h)} f\n`;
  }

  rectangle(x, y, w, h) {
    return `${f2(x)} ${f2(this.height - y - h)} ${f2(w)} ${f2(h)} re`;
  }

  /**
   * Draws an outline. steps: ['M', x, y] to begin, ['L', x, y] for a line, ['C', x1, y1, x2, y2, x, y] for a curve and ['Z'] to close
   * it. stroke: the colour of the line. isHollow: areas inside of areas are holes. opacity and strokeOpacity: from 0 to 1.
   */
  drawPath(path) {
    const { steps, lineWidth, isHollow } = path;
    const opacity = opacityOf(path.opacity);
    const strokeOpacity = opacityOf(path.strokeOpacity);
    const fill = opacity > 0 ? path.fill : null;
    const stroke = strokeOpacity > 0 ? path.stroke : null;
    if (!fill && !stroke) return;
    // The colour is set outside of the bracket, so that it is still known after it.
    if (fill) this.setFill(fill);
    const state = this.opacities.stateFor(fill ? opacity : 1, stroke ? strokeOpacity : 1);
    if (state) this.operators += `q /${this.nameOf('ExtGState', state)} gs\n`;
    if (stroke) this.operators += `${rgb(stroke)} RG ${f2(lineWidth || 1)} w\n`;
    let paint = 'S';
    if (fill) paint = (stroke ? 'B' : 'f') + (isHollow ? '*' : '');
    this.operators += `${this.outline(steps)} ${paint}\n`;
    if (state) this.operators += 'Q\n';
  }

  outline(steps) {
    const number = (value, at) => {
      const rounded = finite(value).toFixed(2);
      return at % 2 ? f2(this.height - Number(rounded)) : rounded;
    };
    return steps.map(([step, ...values]) => values.map(number).join(' ') + SIGNS[step]).join(' ');
  }

  /** Only what lies in the rectangle is drawn. */
  clip({ x, y, w, h }) {
    this.open(`${this.rectangle(x, y, w, h)} W n`);
  }

  /** Turns everything by `angle` degrees clockwise around a point. */
  turn({ angle, x, y }) {
    const radians = (-angle * Math.PI) / 180;
    const [cos, sin] = [Math.cos(radians), Math.sin(radians)];
    const up = this.height - y;
    const turned = [cos, sin, -sin, cos].map(value => value.toFixed(5)).join(' ');
    this.open(`${turned} ${f2(x - cos * x + sin * up)} ${f2(up - sin * x - cos * up)} cm`);
  }

  /* ---------- places ---------- */

  /** The parts of a link that stand side by side become one area. */
  addLink(link) {
    const last = this.links.at(-1);
    const goesOn =
      last?.href === link.href &&
      Math.abs(last.y - link.y) < 0.1 &&
      Math.abs(last.x + last.w - link.x) < 1;
    if (goesOn) last.w += link.w;
    else this.links.push({ ...link });
  }

  addPlace({ names, y }) {
    for (const name of names) if (!this.places.has(name)) this.places.set(name, this.height - y);
  }
}
