// How wide the letters of a font are, and which bytes of a string make up one letter. That is all one needs to
// follow where the text of a page stands.
import { StandardFontEmbedder } from '@cantoo/pdf-lib';
import { N, PDFArray, PDFDict, PDFNumber, PDFStream, nameOf, numbers, streamBytes } from './doc.js';
import { operands, scan } from './content.js';

/** The content is of a kind that cannot be cut exactly. The page can still be turned into a picture. */
export class CannotCut extends Error {
  constructor(message) {
    super(message);
    this.name = 'CannotCut';
  }
}

/**
 * Returns a function that splits a string into its letters: [{ from, to, width, isSpace }]. The width is in
 * units of the font size. isSpace tells that word spacing counts.
 */
export function readFont(font) {
  const type = nameOf(font.lookup(N('Subtype')));
  return type === 'Type0' ? compositeFont(font) : simpleFont(font, type);
}

/* ---------- one byte for each letter ---------- */

function simpleFont(font, type) {
  const widthOf = simpleWidths(font, type);
  return bytes =>
    Array.from(bytes, (code, at) => ({
      from: at,
      to: at + 1,
      width: widthOf(code),
      isSpace: code === 32,
    }));
}

function simpleWidths(font, type) {
  const widths = numbers(font.lookup(N('Widths')));
  if (!widths.length) return standardWidths(font);
  const first = numberIn(font, 'FirstChar', 0);
  const missing = numberIn(font.lookup(N('FontDescriptor')), 'MissingWidth', 0);
  const unit = type === 'Type3' ? (numbers(font.lookup(N('FontMatrix')))[0] ?? 0.001) : 0.001;
  return code => (Number.isFinite(widths[code - first]) ? widths[code - first] : missing) * unit;
}

const numberIn = (dictionary, key, otherwise) => {
  const value = dictionary instanceof PDFDict ? dictionary.lookup(N(key)) : null;
  return value instanceof PDFNumber ? value.asNumber() : otherwise;
};

/** The 14 fonts every PDF program knows may come without widths. */
function standardWidths(font) {
  const name = standardName(nameOf(font.lookup(N('BaseFont'))) || '');
  if (!name) throw new CannotCut('a font does not say how wide its letters are');
  const { font: metrics, encoding } = StandardFontEmbedder.for(name);
  const glyphOf = glyphNames(font.lookup(N('Encoding')), encoding);
  return code => {
    const width = metrics.getWidthOfGlyph(glyphOf(code) || '');
    if (width === undefined) throw new CannotCut('a letter has no known width');
    return width / 1000;
  };
}

function standardName(baseFont) {
  const name = baseFont.replace(/^[A-Z]{6}\+/, '');
  if (/^(Symbol|ZapfDingbats)$/.test(name)) return name;
  const family = [
    [/^(helvetica|arial)/i, 'Helvetica'],
    [/^times/i, 'Times'],
    [/^courier/i, 'Courier'],
  ].find(([pattern]) => pattern.test(name))?.[1];
  if (!family) return null;
  const slanted = family === 'Times' ? 'Italic' : 'Oblique';
  const style = (/bold/i.test(name) ? 'Bold' : '') + (/ital|obli/i.test(name) ? slanted : '');
  if (style) return family + '-' + style;
  return family === 'Times' ? 'Times-Roman' : family;
}

/** From a code to the name of its glyph. */
function glyphNames(encoding, table) {
  const names = new Map();
  for (const point of table.supportedCodePoints) {
    const { code, name } = table.encodeUnicodeCodePoint(point);
    names.set(code, name);
  }
  const base =
    encoding instanceof PDFDict ? nameOf(encoding.lookup(N('BaseEncoding'))) : nameOf(encoding);
  // Above 126 the other encodings differ. Those codes stay without a name unless the file names them itself.
  if (table.name === 'WinAnsi' && base !== 'WinAnsiEncoding')
    for (const code of [...names.keys()]) if (code > 126) names.delete(code);
  const changes = encoding instanceof PDFDict ? encoding.lookup(N('Differences')) : null;
  let code = 0;
  if (changes instanceof PDFArray)
    for (let i = 0; i < changes.size(); i++) {
      const value = changes.lookup(i);
      if (value instanceof PDFNumber) code = value.asNumber();
      else names.set(code++, nameOf(value));
    }
  return code => names.get(code);
}

/* ---------- one or more bytes for each letter ---------- */

function compositeFont(font) {
  const descendant = font.lookup(N('DescendantFonts'))?.lookup?.(0);
  if (!(descendant instanceof PDFDict)) throw new CannotCut('a font is incomplete');
  const split = readCMap(font.lookup(N('Encoding')));
  const widths = glyphWidths(descendant.lookup(N('W')));
  const usual = numberIn(descendant, 'DW', 1000);
  return bytes =>
    split(bytes).map(({ from, to, glyph }) => ({
      from,
      to,
      width: (widths.get(glyph) ?? usual) / 1000,
      isSpace: to - from === 1 && bytes[from] === 32,
    }));
}

/** W holds "first [w w w]" and "first last w" in any mix. */
export function glyphWidths(list) {
  const widths = new Map();
  if (!(list instanceof PDFArray)) return widths;
  for (let i = 0; i + 1 < list.size();) {
    const first = list.lookup(i).asNumber();
    const next = list.lookup(i + 1);
    if (next instanceof PDFArray) {
      numbers(next).forEach((width, k) => widths.set(first + k, width));
      i += 2;
      continue;
    }
    const last = Math.min(next.asNumber(), 0xffff);
    const width = list.lookup(i + 2)?.asNumber?.() ?? 0;
    for (let glyph = first; glyph <= last; glyph++) widths.set(glyph, width);
    i += 3;
  }
  return widths;
}

const valueOf = bytes => bytes.reduce((value, byte) => value * 256 + byte, 0);

const twoBytes = bytes => {
  const letters = [];
  for (let at = 0; at < bytes.length; at += 2)
    letters.push({
      from: at,
      to: Math.min(at + 2, bytes.length),
      glyph: valueOf(bytes.subarray(at, at + 2)),
    });
  return letters;
};

/** Returns a function that splits a string into codes and gives the glyph of each. */
export function readCMap(encoding, { canBeVertical = false } = {}) {
  const name = nameOf(encoding);
  if (name === 'Identity-H' || (canBeVertical && name === 'Identity-V')) return twoBytes;
  if (!(encoding instanceof PDFStream))
    throw new CannotCut('the character table ' + name + ' is not known');
  if (!canBeVertical && numberIn(encoding.dict, 'WMode', 0))
    throw new CannotCut('the text runs from top to bottom');
  const parent = encoding.dict.lookup(N('UseCMap'));
  if (parent && nameOf(parent) !== 'Identity-H')
    throw new CannotCut('a character table builds on another one');
  const { spaces, ranges } = cmapRanges(streamBytes(encoding) || new Uint8Array());
  if (!spaces.length) return twoBytes;
  const glyphs = new Map(); // code -> glyph, filled as codes turn up
  const glyphOf = (code, length) => {
    const key = length + ':' + code;
    if (!glyphs.has(key)) {
      const range = ranges.find(r => r.length === length && code >= r.first && code <= r.last);
      glyphs.set(key, range ? range.glyph + code - range.first : parent ? code : 0);
    }
    return glyphs.get(key);
  };
  const shortest = Math.min(...spaces.map(([low]) => low.length));
  return bytes => {
    const letters = [];
    for (let at = 0; at < bytes.length;) {
      const fits = ([low, high]) =>
        at + low.length <= bytes.length &&
        low.every((byte, i) => bytes[at + i] >= byte && bytes[at + i] <= high[i]);
      const length = spaces.find(fits)?.[0].length ?? shortest;
      const to = Math.min(bytes.length, at + length);
      letters.push({ from: at, to, glyph: glyphOf(valueOf(bytes.subarray(at, to)), length) });
      at = to;
    }
    return letters;
  };
}

function cmapRanges(bytes) {
  const spaces = []; // [low, high] in bytes: which first bytes start a code of which length
  const ranges = [];
  const add = (first, last, glyph) =>
    ranges.push({ length: first.length, first: valueOf(first), last: valueOf(last), glyph });
  for (const [operator, , start, end] of scan(bytes)) {
    if (!/^end(codespacerange|cidrange|cidchar)$/.test(operator)) continue;
    const values = operands(bytes, start, end);
    if (operator === 'endcodespacerange')
      for (let i = 0; i + 1 < values.length; i += 2) spaces.push([values[i], values[i + 1]]);
    if (operator === 'endcidrange')
      for (let i = 0; i + 2 < values.length; i += 3) add(values[i], values[i + 1], values[i + 2]);
    if (operator === 'endcidchar')
      for (let i = 0; i + 1 < values.length; i += 2) add(values[i], values[i], values[i + 1]);
  }
  return { spaces, ranges };
}
