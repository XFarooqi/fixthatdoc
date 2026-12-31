// Writes a new CFF font program from some letters of another one. Every table is made from its parts, so nothing
// of the other letters can stay behind.
import { boxesOfText, newBox } from './font-box.js';
import { CannotRebuild, Writer, latinBytes } from './font-bytes.js';
import { OP } from './font-cff.js';
import { CFF_STRINGS } from './glyph-names.js';

/** Hints that all letters share. They are copied as they are. The other entries are about widths and pieces. */
const NOT_COPIED = [OP.pieces, OP.usualWidth, OP.nominalWidth];
const NOTHING = { width: 0, code: Uint8Array.of(14), box: null }; // a letter without ink
const HEADER = [1, 0, 4, 4];
const EMPTY_INDEX = [0, 0];

/**
 * letters: [{ glyph, name, codes }] in their new order. The first one is drawn for missing letters. glyph is the
 * number in `font`, or null for a letter without ink. isCid: the letters have numbers (cid) instead of names; without
 * one they are simply counted.
 */
export function writeCff(font, { fontName, letters, isCid }) {
  const list = isCid ? letters : withParts(font, letters);
  const strings = new Strings();
  const drawn = list.map(({ glyph }) => (glyph === null ? NOTHING : font.letter(glyph)));
  if (isCid && drawn.some(({ accents }) => accents)) throw new CannotRebuild();

  const usedFonts = [
    ...new Set(list.map(({ glyph }) => (glyph === null ? null : font.fontOf(glyph)))),
  ];
  const fonts = usedFonts.filter(number => number !== null).map(number => font.fonts[number]);
  if (!fonts.length) fonts.push(font.fonts[0]);
  const numberOf = glyph => (glyph === null ? 0 : fonts.indexOf(font.fonts[font.fontOf(glyph)]));

  const collection = [strings.add('Adobe'), strings.add('Identity'), 0];
  const nameNumber = strings.add(fontName);
  const parts = {
    charset: isCid ? numberedCharset(list) : namedCharset(list, strings),
    encoding: isCid ? null : encodingTable(list, strings),
    fontSelect: isCid ? fontSelect(list.map(({ glyph }) => numberOf(glyph))) : null,
    charstrings: index(drawn.map(charstring)),
  };
  const box = newBox(
    font.ownBox?.map(Math.round),
    boxesOfText(font),
    drawn.flatMap(letter => (letter.box ? [letter.box] : [])),
  );
  const privates = fonts.map(({ hints }) => privateDict(hints));

  // The dictionaries hold positions of tables that come after them. Positions have a fixed length, so the first
  // round measures and the second one writes.
  let places = {};
  let bytes;
  for (let round = 0; round < 2; round++) {
    const place = name => places[name] ?? 0;
    const out = new Writer().add(HEADER).add(index([latinBytes(fontName)]));
    const top = new Writer();
    if (isCid) top.add(entry(OP.collection, collection));
    copyEntry(top, font.top, OP.matrix);
    top.add(entry(OP.box, box));
    if (isCid) top.add(entry(OP.cidCount, [(list[list.length - 1].cid ?? list.length - 1) + 1]));
    for (const [name, table] of Object.entries(parts))
      if (table) top.add(position(OP[name], [place(name)]));
    if (isCid) top.add(position(OP.fontList, [place('fontList')]));
    else top.add(position(OP.private, [privates[0].length, place('private0')]));
    out
      .add(index([top.done()]))
      .add(strings.index())
      .add(EMPTY_INDEX);
    const now = {};
    const put = (name, table) => {
      now[name] = out.length;
      out.add(table);
    };
    for (const [name, table] of Object.entries(parts)) if (table) put(name, table);
    privates.forEach((table, i) => put('private' + i, table));
    if (isCid) {
      const dicts = fonts.map(({ dict }, i) => {
        const own = new Writer().add(entry(OP.fontName, [nameNumber]));
        if (font.isCid) copyEntry(own, dict, OP.matrix);
        return own.add(position(OP.private, [privates[i].length, place('private' + i)])).done();
      });
      put('fontList', index(dicts));
    }
    places = now;
    bytes = out.done();
  }
  return bytes;
}

/** Letters such as "é" are put together from others. These stand at the end when no page shows them. */
function withParts(font, letters) {
  const list = [...letters];
  for (const { glyph } of list) {
    if (glyph === null) continue;
    for (const part of font.partsOf(glyph)) {
      const name = font.nameOf(part);
      const known = list.find(letter => letter.name === name);
      if (known && known.glyph !== part) throw new CannotRebuild();
      if (!known) list.push({ glyph: part, name, codes: [] });
    }
  }
  return list;
}

/* ---------- tables ---------- */

class Strings {
  #own = [];

  add(text) {
    const known = CFF_STRINGS.indexOf(text);
    if (known >= 0) return known;
    if (!this.#own.includes(text)) this.#own.push(text);
    return CFF_STRINGS.length + this.#own.indexOf(text);
  }

  index = () => index(this.#own.map(latinBytes));
}

function index(items) {
  if (!items.length) return EMPTY_INDEX;
  const out = new Writer().u16(items.length).u8(4);
  let at = 1;
  out.u32(at);
  for (const { length } of items) out.u32((at += length));
  for (const item of items) out.add(item);
  return out.done();
}

/** Runs of numbers that follow each other, as the first one and how many more there are. */
function numberedCharset(list) {
  const out = new Writer().u8(2);
  const runs = [];
  for (const [i, { cid = i }] of list.entries()) {
    const run = runs[runs.length - 1];
    if (run && run.first + run.more + 1 === cid) run.more++;
    else if (i) runs.push({ first: cid, more: 0 });
  }
  for (const { first, more } of runs) out.u16(first, more);
  return out.done();
}

const namedCharset = (list, strings) =>
  new Writer()
    .u8(0)
    .u16(...list.slice(1).map(({ name }) => strings.add(name)))
    .done();

/** The code of each letter, then further codes of the same letters. */
function encodingTable(list, strings) {
  const letters = list.slice(1);
  const coded = letters.filter(({ codes }) => codes.length);
  // Letters without a code can only stand at the end, because the table has no gaps.
  if (coded.some((letter, i) => letter !== letters[i])) throw new CannotRebuild();
  const more = coded.flatMap(({ codes, name }) => codes.slice(1).map(code => [code, name]));
  const out = new Writer().u8(more.length ? 128 : 0).u8(coded.length);
  out.add(coded.map(({ codes }) => codes[0]));
  if (more.length) out.u8(more.length);
  for (const [code, name] of more) out.u8(code).u16(strings.add(name));
  return out.done();
}

function fontSelect(numbers) {
  const ranges = numbers.flatMap((font, glyph) =>
    glyph && numbers[glyph - 1] === font ? [] : [[glyph, font]],
  );
  const out = new Writer().u8(3).u16(ranges.length);
  for (const [first, font] of ranges) out.u16(first).u8(font);
  return out.u16(numbers.length).done();
}

/** Widths are counted from 0, because the usual width of the old font may be that of a removed letter. */
const charstring = ({ width, code }) =>
  new Writer()
    .add(width ? numberInCharstring(width) : [])
    .add(code)
    .done();

function privateDict(hints) {
  const out = new Writer();
  for (const operator of hints.keys())
    if (!NOT_COPIED.includes(operator)) copyEntry(out, hints, operator);
  return out.done();
}

/* ---------- numbers and dictionaries ---------- */

const operatorBytes = operator => (operator >= 1200 ? [12, operator - 1200] : [operator]);

const entry = (operator, values) => [...values.flatMap(numberInDict), ...operatorBytes(operator)];

const position = (operator, values) => [
  ...values.flatMap(value => new Writer().u8(29).u32(value).bytes),
  ...operatorBytes(operator),
];

function copyEntry(out, dict, operator) {
  if (dict.has(operator)) out.add(dict.get(operator).bytes).add(operatorBytes(operator));
}

function smallNumber(value) {
  if (!Number.isInteger(value)) return null;
  if (value >= -107 && value <= 107) return [value + 139];
  if (value >= 108 && value <= 1131) return [247 + ((value - 108) >> 8), (value - 108) & 255];
  if (value >= -1131 && value <= -108) return [251 + ((-value - 108) >> 8), (-value - 108) & 255];
  return value >= -32768 && value <= 32767 ? new Writer().u8(28).u16(value).bytes : null;
}

const numberInDict = value => smallNumber(value) ?? new Writer().u8(29).u32(value).bytes;

const numberInCharstring = value =>
  smallNumber(value) ?? new Writer().u8(255).u32(Math.round(value * 65536)).bytes;
