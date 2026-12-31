// A font in a PDF, with only those glyphs that are used.
//
// Every pair of a glyph and its text gets a number of its own, the CID. So the text that somebody copies out of the PDF is exact, even
// when one glyph stands for several letters, as in Arabic ligatures, or when several letters share a glyph, as in Nastaliq, where the
// dots are glyphs of their own.
//
// The glyphs come as units from the text engine: { t: the text, ax: the width, simple, g: the glyph of a simple unit, parts: the glyphs
// { g, x, y } of any other one, key: the same for units that look the same }. Lengths are in the units of the font.
import { f2 } from './emit-values.js';
import { appendComposites, glyphCount } from './ttf.js';

/** Glyphs and CIDs have numbers of 16 bits. */
const MOST_GLYPHS = 65535;
/** The longest text of one glyph, in UTF-16 units: the strings of a CMap have at most 512 bytes. */
export const LONGEST_TEXT = 256;
/** The entries of a bfchar block, at most. */
const BLOCK = 100;
/** A smaller difference than this part of the text size cannot be seen, and does not get a number of its own. */
const LEAST_MOVE = 0.0004;

const STYLES = { r: 'Regular', b: 'Bold', i: 'Italic', bi: 'BoldItalic' };

const hex4 = number => number.toString(16).toUpperCase().padStart(4, '0');
const utf16 = text =>
  Array.from({ length: text.length }, (_, at) => hex4(text.charCodeAt(at))).join('');

export class PdfFont {
  /** face: a font of the text engine. res: the name under which the pages know this font. */
  constructor(face, res) {
    this.face = face;
    this.res = res;
    this.numbers = new Map();
    this.list = []; // the units by CID, which begins at 1
  }

  cid(unit) {
    const key = unit.key + '|' + unit.t;
    let number = this.numbers.get(key);
    if (number === undefined) {
      number = this.list.length + 1;
      this.numbers.set(key, number);
      this.list.push(unit);
    }
    return number;
  }

  advance(unit) {
    return unit.simple ? this.face.advance(unit.g) : unit.ax;
  }

  /** Whether the font can take so many more units. Each could need a glyph of its own. */
  hasRoomFor(count) {
    this.most ??= MOST_GLYPHS - glyphCount(this.face.bytes);
    return this.list.length + count <= this.most;
  }

  /** The font file with the glyphs that are used, and the glyph of every unit in it. */
  outlines(subset) {
    const { bytes, pin } = this.face;
    const glyphs = new Set([0]);
    const composites = [];
    const places = new Map();
    for (const { simple, key, parts, ax } of this.list) {
      for (const { g } of parts) glyphs.add(g);
      if (simple || places.has(key)) continue;
      places.set(key, composites.length);
      composites.push({ parts, adv: ax });
    }
    const reduced = subset(bytes, { glyphs, pin });
    const first = glyphCount(reduced);
    return {
      file: composites.length ? appendComposites(reduced, composites) : reduced,
      glyphOf: this.list.map(({ simple, key, g }) => (simple ? g : first + places.get(key))),
    };
  }

  /** Writes the font into the PDF and returns its reference. index makes its name different from those of the other fonts. */
  embed({ PDFString }, { context }, subset, index) {
    const { face, list } = this;
    const [, style] = face.id.split('-');
    const isBold = style.startsWith('b');
    const isItalic = style.endsWith('i');
    const thousandths = 1000 / face.upem;
    const { file, glyphOf } = this.outlines(subset);
    const compressed = (data, entries) => context.register(context.flateStream(data, entries));

    const name = this.nameOf(index, style);
    const fontFile = compressed(file, { Length1: file.length });
    const descriptor = context.register(
      context.obj({
        Type: 'FontDescriptor',
        FontName: name,
        // Symbolic, italic, bold. See ISO 32000-1, table 123.
        Flags: 4 | (isItalic ? 64 : 0) | (isBold ? 262144 : 0),
        FontBBox: [
          -1000,
          Math.round(face.descent * thousandths),
          3000,
          Math.round(face.ascent * thousandths),
        ],
        ItalicAngle: isItalic ? -12 : 0,
        Ascent: Math.round(face.ascent * thousandths),
        Descent: Math.round(face.descent * thousandths),
        CapHeight: 700,
        StemV: isBold ? 140 : 80,
        FontFile2: fontFile,
      }),
    );
    const glyphMap = new DataView(new ArrayBuffer((list.length + 1) * 2));
    glyphOf.forEach((glyph, at) => glyphMap.setUint16((at + 1) * 2, glyph));
    const widths = list.map(unit => Math.round(this.advance(unit) * thousandths * 100) / 100);
    const descendant = context.register(
      context.obj({
        Type: 'Font',
        Subtype: 'CIDFontType2',
        BaseFont: name,
        CIDSystemInfo: context.obj({
          Registry: PDFString.of('Adobe'),
          Ordering: PDFString.of('Identity'),
          Supplement: 0,
        }),
        FontDescriptor: descriptor,
        DW: 0,
        W: [1, widths],
        CIDToGIDMap: compressed(new Uint8Array(glyphMap.buffer)),
      }),
    );
    const font = context.obj({
      Type: 'Font',
      Subtype: 'Type0',
      BaseFont: name,
      Encoding: 'Identity-H',
      DescendantFonts: [descendant],
      ToUnicode: compressed(this.unicodeMap()),
    });
    if (this.ref) context.assign(this.ref, font);
    else this.ref = context.register(font);
    return this.ref;
  }

  /** Six letters, a plus sign and the name, as ISO 32000-1, 9.6.4 asks for. */
  nameOf(index, style) {
    const letter = number => String.fromCharCode(65 + (number % 26));
    const file = (this.face.file || this.face.id)
      .replace(/(-(VF|Regular|Bold|Italic|BoldItalic))+$/, '')
      .replace(/[^A-Za-z0-9-]/g, '');
    const prefix = letter(index) + letter(Math.floor(index / 26)) + 'GHJK';
    return `${prefix}+${file}-${STYLES[style] || 'Regular'}`;
  }

  /** The CMap that says which text every CID stands for. */
  unicodeMap() {
    const entries = this.list.map(({ t }, at) => [at + 1, t]).filter(([, text]) => text);
    let map =
      '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n';
    for (let at = 0; at < entries.length; at += BLOCK) {
      const block = entries.slice(at, at + BLOCK);
      const lines = block.map(
        ([number, text]) => `<${hex4(number)}> <${utf16(text.slice(0, LONGEST_TEXT))}>`,
      );
      map += `${block.length} beginbfchar\n${lines.join('\n')}\nendbfchar\n`;
    }
    return map + 'endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend';
  }
}

/**
 * Glyphs for the operator TJ: strings of CIDs, and between them numbers that move the next glyph. The pen is where a PDF reader puts
 * the next glyph on its own.
 */
export class GlyphRun {
  constructor() {
    this.operands = '';
    this.string = '';
  }

  /** Adds units that begin at x. Returns where the pen is after them. spacing: what every unit gets in addition to its width. */
  add(font, units, size, { x, pen, spacing }) {
    const scale = size / font.face.upem;
    for (const unit of units) {
      const distance = x - pen;
      if (Math.abs(distance) > LEAST_MOVE * size) {
        this.endString();
        this.operands += f2((-distance * 1000) / size);
        pen = x;
      }
      this.string += hex4(font.cid(unit));
      pen += font.advance(unit) * scale;
      x += unit.ax * scale + spacing;
    }
    return pen;
  }

  endString() {
    if (this.string) this.operands += `<${this.string}>`;
    this.string = '';
  }

  toString() {
    this.endString();
    return this.operands;
  }
}

/** The operands of TJ for the units of one token. */
export function tj(font, units, size, spacing = 0) {
  const run = new GlyphRun();
  run.add(font, units, size, { x: 0, pen: 0, spacing });
  return run.toString();
}

/** tan 12°: how far italic text leans in a font without italic glyphs, such as the Arabic ones. */
const LEAN = 0.2126;

/** How far a token has to lean. */
export const slant = ({ s: style, font }) => (style?.i && !/-(i|bi)$/.test(font.id) ? LEAN : 0);
