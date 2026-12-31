// One line of a paragraph: how high it is, where its parts stand, and how it is drawn.

const DEFAULT_COLOR = '000000';
/** Justified lines whose spaces would grow by more than this stay as they are. */
const WIDEST_STRETCH = 40;
/** Shading and side borders reach a little into the next line, so that no hairline shows between two lines. */
const OVERLAP = 0.3;

export const totalWidth = tokens => tokens.reduce((sum, token) => sum + token.w, 0);
const countSpaces = tokens => tokens.filter(token => token.kind === 'space').length;

/** How far these tokens reach above and below their baseline. */
function extentOf(tokens) {
  let ascent = 0;
  let descent = 0;
  for (const token of tokens) {
    if (token.kind === 'img') ascent = Math.max(ascent, token.img.h);
    else if (token.font) {
      const scale = token.size / token.font.upem;
      const halfLead = (token.font.lineGap * scale) / 2;
      ascent = Math.max(ascent, token.font.ascent * scale + halfLead);
      descent = Math.max(descent, -token.font.descent * scale + halfLead);
    }
  }
  return { ascent, descent };
}

/** The height of a line, and how far below its top the baseline is, with the line spacing of the paragraph. */
function spaceLine({ ascent, descent }, spacing, hasPicture) {
  const height = ascent + descent;
  const { exact, atLeast, mult } = spacing || {};
  if (atLeast > height) return { height: atLeast, ascent: ascent + (atLeast - height) };
  // A fixed height or a multiple is meant for text. The one would let a picture cover the lines above it, the other would put a
  // wide empty strip there.
  if (hasPicture || !height) return { height, ascent };
  if (exact > 0) return { height: exact, ascent: exact - descent * (exact / height) };
  if (atLeast > 0 || !(mult > 0)) return { height, ascent };
  const spaced = height * mult;
  return { height: spaced, ascent: ascent + (spaced - height) };
}

/** A token `factor` times as large as before. */
function scaled(token, factor) {
  const { w, img, raster, size, fs, rise, s: style } = token;
  const copy = { ...token, w: w * factor };
  if (img) copy.img = { ...img, w: img.w * factor, h: img.h * factor };
  if (size) copy.size = size * factor;
  if (fs) copy.fs = fs * factor;
  if (rise) copy.rise = rise * factor;
  if (style?.spacing) copy.s = { ...style, spacing: style.spacing * factor };
  if (raster) {
    const [width, height, depth] = [raster.w, raster.h, raster.d].map(length => length * factor);
    copy.raster = { ...raster, w: width, h: height, d: depth };
  }
  return copy;
}

/** Makes tabs narrower until the line is at most `most` points wide, beginning with the last one. */
function narrowTabs(tokens, most) {
  let excess = totalWidth(tokens) - most;
  const result = [...tokens];
  for (let index = result.length - 1; index >= 0 && excess > 0; index--) {
    const token = result[index];
    if (token.kind !== 'tab') continue;
    const cut = Math.min(excess, token.w);
    result[index] = { ...token, w: token.w - cut };
    excess -= cut;
  }
  return result;
}

/** The tokens of a line that is at most `most` points wide. Tabs get narrower first, then everything gets smaller. */
export function fitTokens(tokens, most) {
  if (totalWidth(tokens) <= most) return tokens;
  const narrowed = narrowTabs(tokens, most);
  const width = totalWidth(narrowed);
  return width <= most ? narrowed : narrowed.map(token => scaled(token, most / width));
}

export class Line {
  /**
   * text: what all lines of a paragraph have in common, { engine, width: of the column, rtl, align: 'start', 'end', 'center' or
   * 'justify', spacing, spills: true when a line can be wider than its column }.
   * The line itself: tokens in the order of the text; start: where it begins, measured from the side where the text begins; room: how
   * wide it can be; marker: { tokens, x } of a list item; emptyLine: tokens with the height of a line without text.
   */
  constructor(text, { tokens, start, room, isJustified, marker, emptyLine }) {
    Object.assign(this, { text, tokens, start, room, isJustified, marker, emptyLine });
    this.box = null;
    this.marks = null;
    this.above = 0; // the space for a border
    this.below = 0;
    this.measure();
  }

  extent() {
    const { tokens, marker, emptyLine } = this;
    if (!tokens.length) return extentOf(emptyLine);
    return extentOf(marker ? [...tokens, ...marker.tokens] : tokens);
  }

  measure() {
    const hasPicture = this.tokens.some(token => token.kind === 'img');
    const { height, ascent } = spaceLine(this.extent(), this.text.spacing, hasPicture);
    this.ascent = ascent;
    this.height = this.above + height + this.below;
  }

  /** Shading and borders: { shade, borders, x, width, outset, isFirst, isLast }. above, below: the space that the borders need. */
  setBox(box, above, below) {
    this.box = box;
    this.above = above;
    this.below = below;
    this.measure();
  }

  /**
   * Makes the line fit into `room` points, for a line that is higher than a page. A wide line spacing gives way first. When that is
   * not enough, everything gets smaller.
   */
  shrink(room) {
    if (this.height <= room) return;
    const { ascent, descent } = this.extent();
    const needed = this.above + ascent + descent + this.below;
    if (needed > room) {
      const factor = room / needed;
      const smaller = tokens => tokens.map(token => scaled(token, factor));
      this.tokens = smaller(this.tokens);
      this.emptyLine = smaller(this.emptyLine);
      if (this.marker) this.marker = { ...this.marker, tokens: smaller(this.marker.tokens) };
      this.above *= factor;
      this.below *= factor;
      this.ascent = ascent * factor;
    } else this.ascent = ascent + room - needed;
    this.height = room;
  }

  /** What every space gets in addition, so that a justified line fills its room. */
  stretch() {
    const { tokens, room, isJustified } = this;
    const spaces = countSpaces(tokens);
    if (!isJustified || !spaces || tokens.some(token => token.kind === 'tab')) return 0;
    const stretch = (room - totalWidth(tokens)) / spaces;
    return stretch < 0 || stretch > WIDEST_STRETCH ? 0 : stretch;
  }

  /** Every token from left to right: { token, x, width }, when the column begins at `left`. */
  places(left) {
    const { tokens, start, room, text } = this;
    const stretch = this.stretch();
    const lineWidth = totalWidth(tokens) + stretch * countSpaces(tokens);
    let offset = 0;
    if (text.align === 'end') offset = room - lineWidth;
    if (text.align === 'center') offset = (room - lineWidth) / 2;
    if (text.align === 'center' && !text.spills) offset = Math.max(0, offset);
    let x = left + (text.rtl ? text.width - start - offset - lineWidth : start + offset);
    return text.engine.reorder(tokens, text.rtl).map(token => {
      const width = token.w + (token.kind === 'space' ? stretch : 0);
      const place = { token, x, width };
      x += width;
      return place;
    });
  }

  draw(display, left, top) {
    if (this.marks) this.drawMarks(display, left, top);
    if (this.box?.shade) this.drawShade(display, left, top);
    const textTop = top + this.above;
    const base = textTop + this.ascent;
    const height = this.height - this.above - this.below;
    const places = this.places(left);
    for (const { token, x, width } of places)
      if (token.s?.hl && token.kind !== 'img')
        display.push({ k: 'rect', x, y: textTop, w: width, h: height, fill: token.s.hl });
    if (this.marker) this.drawMarker(display, left, base);
    for (const { token, x, width } of places) {
      this.drawToken(display, { token, x, width, base });
      const href = token.s?.href;
      if (href) display.push({ k: 'link', x, y: textTop, w: width, h: height, href });
    }
    if (this.box?.borders) this.drawBorders(display, left, top);
  }

  /** Marks places on the page: of pictures that float beside the text, of bookmarks, and of a heading. */
  drawMarks(display, x, y) {
    const { floats, bookmarks, heading, title } = this.marks;
    for (const float of floats ?? []) display.push({ k: 'float', float, x, y });
    if (bookmarks) display.push({ k: 'place', names: bookmarks, y });
    if (heading && title) display.push({ k: 'anchor', level: heading, title, y });
  }

  drawShade(display, left, y) {
    const { shade, x, width } = this.box;
    display.push({ k: 'rect', x: left + x, y, w: width, h: this.height + OVERLAP, fill: shade });
  }

  /** Every line draws its own part of the borders, because a page can end after any of them. */
  drawBorders(display, left, y) {
    const { borders, x: start, width, isFirst, isLast } = this.box;
    const { t: top, b: bottom, l: leftBorder, r: right } = borders;
    const { height } = this;
    const x = left + start;
    const flat = { k: 'rect', x, w: width };
    const upright = { k: 'rect', y, h: height + OVERLAP };
    if (top && isFirst) display.push({ ...flat, y, h: top.w, fill: top.color });
    if (bottom && isLast)
      display.push({ ...flat, y: y + height - bottom.w, h: bottom.w, fill: bottom.color });
    if (leftBorder)
      display.push({ ...upright, x: x - leftBorder.w, w: leftBorder.w, fill: leftBorder.color });
    if (right) display.push({ ...upright, x: x + width, w: right.w, fill: right.color });
  }

  drawMarker(display, left, base) {
    let x = left + this.marker.x;
    for (const token of this.marker.tokens) {
      display.push({ k: 't', x, y: base, t: token });
      x += token.w;
    }
  }

  drawToken(display, { token, x, width, base }) {
    if (token.kind === 'img') {
      const { img } = token;
      display.push({ k: 'img', x, y: base - img.h, w: img.w, h: img.h, img });
      return;
    }
    if (token.kind === 'tab') this.drawLeader(display, { token, x, width, base });
    else display.push({ k: 't', x, y: base - (token.rise || 0), t: token, w: width });
    const { s: style, size } = token;
    if (!style) return;
    const line = { k: 'rect', x, w: width, h: Math.max(0.5, size / 18) };
    const fill = style.color || DEFAULT_COLOR;
    if (style.u) display.push({ ...line, y: base + size * 0.1, fill });
    if (style.s) display.push({ ...line, y: base - size * 0.27, fill });
  }

  /**
   * The dots of a tab, as between a heading and its page number in a table of contents. They stand on places that are the same in
   * every line, so that the dots of several lines are exactly below each other.
   */
  drawLeader(display, { token, x, width, base }) {
    if (!token.leader) return;
    const { color, font } = token.s;
    const dots = text => {
      const run = { x: text, size: token.size, color, font };
      return this.text.engine.tokenize([run], false).tokens[0];
    };
    const step = dots(token.leader)?.w;
    if (!(step > 0)) return;
    const start = Math.ceil(x / step) * step;
    const count = Math.floor((x + width - start) / step + 0.001);
    if (count > 0) display.push({ k: 't', x: start, y: base, t: dots(token.leader.repeat(count)) });
  }
}
