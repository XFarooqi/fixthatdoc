'use strict';
// Writes text on the pages of a pdf-lib document: DC.text.engine(doc). Arabic and Urdu letters are joined, mixed lines get the
// right order, and only the letters that are used are embedded.
const DC = window.DC;
const T = (DC.text ||= {});

const LTR_MARK = '\u200e';
const RTL_MARK = '\u200f';
const BLACK = '#000000';
const FACES = ['arial-r', 'arial-b', 'arial-i', 'arial-bi', 'naskh-r', 'naskh-b', 'symbols-r'].map(
  face => face.split('-'),
);

const isColor = text => /^#?[0-9a-f]{6}$/i.test(text);
const widthOf = tokens => tokens.reduce((sum, token) => sum + token.w, 0);
const oneLine = text =>
  String(text ?? '')
    .replace(/[\r\n\u2028\u2029]+/g, ' ')
    .replace(/\t/g, '    ');

/** A number for a content stream, with at most six decimals. */
const decimal = value => {
  const isZero = Math.abs(value) < 5e-7;
  return (isZero ? 0 : value).toFixed(6).replace(/\.?0+$/, '');
};

/** Where the text begins, seen from the point that the caller has given. */
function startOf(align, width) {
  if (align === 'center') return -width / 2;
  return align === 'right' ? -width : 0;
}

/** The options of every method: { size, bold, italic }. */
class TextWriter {
  constructor(PDFLib, doc, { E, subset }, shaper) {
    Object.assign(this, { PDFLib, doc, E, subset, shaper });
    this.missing = shaper.missing; // the characters that no built-in font has. They are left out.
    this.fonts = new Map();
    this.embedded = new Map(); // font => how many of its letters are in the document
    this.opacities = new Map();
  }

  /** The words of a line with their sizes and letter shapes: { tokens, rtl, text }. */
  lineOf(text, { size = 12, bold, italic }) {
    return this.shaper.tokenize([{ x: oneLine(text), size, b: !!bold, i: !!italic }]);
  }

  measure(text, options = {}) {
    const { size = 12, bold, italic } = options;
    const { tokens } = this.lineOf(text, options);
    const standard = this.shaper.font('arial', { b: !!bold, i: !!italic });
    const fonts = [standard, ...tokens.map(token => token.font)];
    return {
      width: widthOf(tokens),
      ascent: Math.max(...fonts.map(font => font.ascent / font.upem)) * size,
      descent: Math.max(...fonts.map(font => -font.descent / font.upem)) * size,
    };
  }

  /** Breaks a text into lines that fit into a width. */
  wrap(text, width, options = {}) {
    const paragraphs = String(text ?? '').split(/\r\n?|\n/);
    return paragraphs.flatMap(paragraph => this.wrapParagraph(paragraph, width, options));
  }

  wrapParagraph(paragraph, width, options) {
    const { tokens, rtl, text } = this.lineOf(paragraph, options);
    if (!tokens.length) return [''];
    const room = () => Math.max(1, width);
    const starts = this.shaper
      .breakLines(tokens, room, null, () => 0)
      .filter(line => line.tokens.length)
      .map((line, index) => (index ? line.tokens[0].at : 0));
    return starts.map((start, index) =>
      this.withDirection(text.slice(start, starts[index + 1]).trimEnd(), rtl),
    );
  }

  /** A line that begins with the other script than its paragraph gets a mark, so that it keeps the direction. */
  withDirection(line, rtl) {
    if (!line || this.E.baseDirection(line) === rtl) return line;
    return (rtl ? RTL_MARK : LTR_MARK) + line;
  }

  /** Draws one line and returns its width. x and y are on the baseline, `angle` turns the line around this point. */
  draw(page, text, options = {}) {
    const { x = 0, y = 0, color = BLACK, opacity = 1, angle = 0, align = 'left' } = options;
    const { tokens, rtl } = this.lineOf(text, options);
    if (!tokens.some(token => token.kind === 'word')) return 0;
    const width = widthOf(tokens);
    const content = ['BT', this.E.rgb(isColor(color) ? color : BLACK), 'rg'];
    if (opacity < 1) content.unshift(`/${this.opacityOn(page, opacity)}`, 'gs');
    const radians = (angle * Math.PI) / 180;
    const place = { x, y, cos: Math.cos(radians), sin: Math.sin(radians) };
    let distance = startOf(align, width);
    let lastFont = '';
    for (const token of this.shaper.reorder(tokens, rtl)) {
      if (token.kind === 'word' || token.kind === 'space') {
        const font = this.fontOn(page, token.font);
        const choice = `/${font.res} ${this.E.f2(token.fs)} Tf`;
        if (choice !== lastFont) content.push(choice);
        lastFont = choice;
        content.push(this.matrix(place, distance, this.E.slant(token)), 'Tm');
        content.push(`[${this.E.tj(font, token.gl, token.fs)}] TJ`);
      }
      distance += token.w;
    }
    const operator = text => this.PDFLib.PDFOperator.of(text);
    page.pushOperators(operator('q'), operator([...content, 'ET'].join(' ')), operator('Q'));
    return width;
  }

  /** The text matrix for a word that begins `distance` after the start of its line. */
  matrix({ x, y, cos, sin }, distance, slant) {
    const numbers = [
      cos,
      sin,
      slant * cos - sin,
      slant * sin + cos,
      x + distance * cos,
      y + distance * sin,
    ];
    return numbers.map(decimal).join(' ');
  }

  /** The font as the pages know it. */
  fontOn(page, face) {
    if (!this.fonts.has(face.id)) {
      const font = new this.E.PdfFont(face, `DcT${this.fonts.size + 1}`);
      font.ref = this.doc.context.nextRef();
      this.fonts.set(face.id, font);
    }
    const font = this.fonts.get(face.id);
    page.node.setFontDictionary(this.PDFLib.PDFName.of(font.res), font.ref);
    return font;
  }

  /** The name under which the page knows this opacity. */
  opacityOn(page, opacity) {
    const share = Number(Math.max(0, opacity).toFixed(3));
    if (!this.opacities.has(share)) {
      const { context } = this.doc;
      const state = context.obj({ Type: 'ExtGState', ca: share, CA: share });
      const name = `DcG${this.opacities.size + 1}`;
      this.opacities.set(share, { name, ref: context.register(state) });
    }
    const { name, ref } = this.opacities.get(share);
    page.node.setExtGState(this.PDFLib.PDFName.of(name), ref);
    return name;
  }

  /** Puts the fonts into the document. It can be called again after more text was drawn. */
  async finish() {
    for (const [index, font] of [...this.fonts.values()].entries()) {
      if (this.embedded.get(font) === font.list.length) continue;
      font.embed(this.PDFLib, this.doc, this.subset, index);
      this.embedded.set(font, font.list.length);
    }
  }
}

async function createWriter(doc) {
  const PDFLib = await DC.pdf.lib();
  const engine = await T.env();
  const shaper = await T.shaper({ base: 'arial', defaultFont: 'Arial', dropMissing: true });
  await Promise.all(FACES.map(([family, style]) => shaper.load(family, style)));
  return new TextWriter(PDFLib, doc, engine, shaper);
}

const writers = new WeakMap();

/** The writer of a pdf-lib document, always the same one for the same document. */
T.engine = doc => {
  if (!writers.has(doc)) {
    const starting = createWriter(doc).catch(error => {
      writers.delete(doc);
      throw error;
    });
    writers.set(doc, starting);
  }
  return writers.get(doc);
};
