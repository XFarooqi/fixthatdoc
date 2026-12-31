// Reads single letters of a CFF font program, see Adobe's Technical Note 5176. font-cff-write.js puts them into a
// new one. Such a font calls its letters by names, or by numbers (CIDs) when it has very many.
import { boxWithAccent } from './font-box.js';
import { CannotRebuild, Reader, latin } from './font-bytes.js';
import { flatten } from './font-charstrings.js';
import { CFF_STRINGS, STANDARD } from './glyph-names.js';

/** Instructions of the dictionaries. Those after an escape byte have 1200 added. */
export const OP = {
  box: 5,
  charset: 15,
  encoding: 16,
  charstrings: 17,
  private: 18,
  pieces: 19,
  usualWidth: 20,
  nominalWidth: 21,
  matrix: 1207,
  charstringType: 1206,
  collection: 1230,
  cidCount: 1234,
  fontList: 1236,
  fontSelect: 1237,
  fontName: 1238,
};

export class Cff {
  isPart = false; // Does the name of the font say that it holds only some letters?
  #letters = new Map();

  constructor(bytes) {
    this.bytes = bytes;
    const reader = new Reader(bytes);
    if (reader.u8() !== 1) throw new CannotRebuild();
    reader.take(1);
    const names = new Index(bytes, reader.u8());
    const tops = new Index(bytes, names.end);
    this.strings = new Index(bytes, tops.end);
    this.globals = new Index(bytes, this.strings.end);
    if (names.count !== 1 || tops.count !== 1) throw new CannotRebuild();
    this.top = readDict(tops.at(0));
    this.isCid = this.top.has(OP.collection);
    if (this.number(this.top, OP.charstringType, 2) !== 2) throw new CannotRebuild();
    this.charstrings = new Index(bytes, this.number(this.top, OP.charstrings, 0));
    this.count = this.charstrings.count;
    this.ids = this.#readCharset(); // for each glyph the number of its name, or its CID
    this.fonts = this.isCid ? this.#readFonts() : [this.#readPrivate(this.top)];
    this.fontOf = this.isCid ? this.#readFontSelect() : () => 0;
  }

  number(dict, operator, otherwise) {
    const value = dict.get(operator)?.values[0];
    return Number.isFinite(value) ? value : otherwise;
  }

  /* ---------- finding a glyph ---------- */

  has = glyph => glyph >= 0 && glyph < this.count;

  nameOf(glyph) {
    return this.text(this.ids[glyph]);
  }

  text(number) {
    return CFF_STRINGS[number] ?? latin(this.strings.at(number - CFF_STRINGS.length));
  }

  /** -1 when there is none. */
  glyphOfName(name) {
    this.names ??= new Map(this.ids.map((id, glyph) => [this.text(id), glyph]).reverse());
    return this.names.get(name) ?? -1;
  }

  /** The glyph with a CID. A font with names has no CIDs, there the glyphs are simply counted. */
  glyphOfCid(cid) {
    if (!this.isCid) return this.has(cid) ? cid : -1;
    this.cids ??= new Map(this.ids.map((id, glyph) => [id, glyph]).reverse());
    return this.cids.get(cid) ?? -1;
  }

  /** The names that the font itself gives to the codes 0 to 255. */
  encoding() {
    const at = this.number(this.top, OP.encoding, 0);
    if (at === 0) return STANDARD.map(name => (this.glyphOfName(name) >= 0 ? name : undefined));
    if (at === 1) throw new CannotRebuild(); // an encoding for old-style figures that hardly any font uses
    return this.#readEncoding(at);
  }

  /* ---------- letters ---------- */

  /** See flatten(). */
  letter(glyph) {
    if (!this.has(glyph)) throw new CannotRebuild();
    if (!this.#letters.has(glyph)) {
      const font = this.fonts[this.fontOf(glyph)];
      if (!font) throw new CannotRebuild();
      const letter = flatten(this.charstrings.at(glyph), { globals: this.globals, ...font });
      this.#letters.set(glyph, letter);
    }
    return this.#letters.get(glyph);
  }

  /** The glyphs that an accented letter is put together from. */
  partsOf(glyph) {
    const { accents } = this.letter(glyph);
    if (!accents) return [];
    const parts = accents.map(code => this.glyphOfName(STANDARD[code]));
    if (this.isCid || parts.includes(-1)) throw new CannotRebuild();
    return parts;
  }

  /** Everything that decides about the look of a letter as one text. */
  shape(glyph) {
    const { width, code } = this.letter(glyph);
    const parts = this.partsOf(glyph).map(part => latin(this.letter(part).code));
    const font = this.fonts[this.fontOf(glyph)];
    const dicts = [this.top, this.isCid ? font.dict : new Map()];
    const matrices = dicts.map(dict => dict.get(OP.matrix)?.values.join(' '));
    return [...matrices, width, latin(code), ...parts].join('|');
  }

  box(glyph) {
    const { box, accents, shift } = this.letter(glyph);
    if (!accents) return box;
    const [letter, accent] = this.partsOf(glyph).map(part => this.letter(part).box);
    return boxWithAccent(letter, accent, shift);
  }

  glyphs = () => this.ids.map((_, glyph) => glyph);

  /** The box that the font names for all its letters. */
  get ownBox() {
    return this.top.get(OP.box)?.values;
  }

  /* ---------- tables ---------- */

  #readCharset() {
    const at = this.number(this.top, OP.charset, 0);
    if (at === 0 && !this.isCid) return Array.from({ length: this.count }, (_, glyph) => glyph);
    if (at < 3) throw new CannotRebuild(); // the built-in lists for old-style figures
    const reader = new Reader(this.bytes, at);
    const format = reader.u8();
    if (format > 2) throw new CannotRebuild();
    const ids = [0];
    while (ids.length < this.count) {
      const first = reader.u16();
      const more = format === 0 ? 0 : format === 1 ? reader.u8() : reader.u16();
      for (let i = 0; i <= more; i++) ids.push(first + i);
    }
    return ids.slice(0, this.count);
  }

  #readEncoding(at) {
    const reader = new Reader(this.bytes, at);
    const names = Array(256).fill(undefined);
    const format = reader.u8();
    const count = reader.u8();
    let glyph = 1;
    const add = code => {
      if (this.has(glyph)) names[code & 255] = this.nameOf(glyph++);
    };
    for (let i = 0; i < count; i++) {
      const first = reader.u8();
      const more = (format & 127) === 1 ? reader.u8() : 0;
      for (let k = 0; k <= more; k++) add(first + k);
    }
    if (format & 128)
      for (let left = reader.u8(); left > 0; left--) {
        const code = reader.u8();
        names[code] = this.text(reader.u16());
      }
    return names;
  }

  /** The hints and shared pieces that belong to a dictionary. */
  #readPrivate(dict) {
    const [size = 0, at = 0] = dict.get(OP.private)?.values ?? [];
    const hints = readDict(new Reader(this.bytes, at).take(size));
    const pieces = this.number(hints, OP.pieces, 0);
    return {
      dict,
      hints,
      locals: pieces ? new Index(this.bytes, at + pieces) : null,
      usual: this.number(hints, OP.usualWidth, 0),
      nominal: this.number(hints, OP.nominalWidth, 0),
    };
  }

  #readFonts() {
    const list = new Index(this.bytes, this.number(this.top, OP.fontList, 0));
    if (list.count > 256) throw new CannotRebuild();
    return Array.from({ length: list.count }, (_, i) => this.#readPrivate(readDict(list.at(i))));
  }

  #readFontSelect() {
    const at = this.number(this.top, OP.fontSelect, 0);
    const reader = new Reader(this.bytes, at);
    const format = reader.u8();
    if (format === 0) {
      const list = reader.take(this.count);
      return glyph => list[glyph];
    }
    if (format !== 3) throw new CannotRebuild();
    const ranges = reader.list(reader.u16(), () => ({ first: reader.u16(), font: reader.u8() }));
    return glyph => ranges.findLast(({ first }) => first <= glyph)?.font;
  }
}

/** A list of pieces of data. They are looked up one by one, because a font can have twenty thousand letters. */
class Index {
  constructor(bytes, at) {
    if (at < 1) throw new CannotRebuild();
    this.bytes = bytes;
    const reader = new Reader(bytes, at);
    this.count = reader.u16();
    this.end = at + 2;
    if (!this.count) return;
    this.size = reader.u8();
    if (this.size < 1 || this.size > 4) throw new CannotRebuild();
    this.offsetsAt = at + 3;
    this.dataAt = this.offsetsAt + (this.count + 1) * this.size - 1;
    this.end = this.dataAt + this.#offset(this.count);
  }

  #offset(number) {
    return new Reader(this.bytes, this.offsetsAt + number * this.size).number(this.size);
  }

  at(number) {
    if (!(number >= 0 && number < this.count)) throw new CannotRebuild();
    const [from, to] = [this.#offset(number), this.#offset(number + 1)];
    if (from < 1) throw new CannotRebuild();
    return new Reader(this.bytes, this.dataAt + from).take(to - from);
  }
}

/** A dictionary: Map of operator -> { values, bytes }, where bytes are the values as they are written. */
function readDict(bytes) {
  const dict = new Map();
  const reader = new Reader(bytes);
  let values = [];
  let from = 0;
  while (reader.at < bytes.length) {
    const first = reader.u8();
    if (first > 21) {
      values.push(readValue(first, reader));
      continue;
    }
    const to = reader.at - 1;
    const operator = first === 12 ? 1200 + reader.u8() : first;
    dict.set(operator, { values, bytes: bytes.subarray(from, to) });
    values = [];
    from = reader.at;
  }
  return dict;
}

function readValue(first, reader) {
  if (first === 28) return reader.i16();
  if (first === 29) return reader.u32() | 0;
  if (first === 30) return readReal(reader);
  if (first >= 32 && first < 247) return first - 139;
  if (first >= 247 && first < 251) return (first - 247) * 256 + reader.u8() + 108;
  if (first >= 251 && first < 255) return -(first - 251) * 256 - reader.u8() - 108;
  throw new CannotRebuild();
}

const REAL_DIGITS = [...'0123456789.', 'e', 'e-', null, '-'];

function readReal(reader) {
  let text = '';
  for (;;) {
    const byte = reader.u8();
    for (const digit of [byte >> 4, byte & 15]) {
      if (digit === 15) return Number(text);
      if (!REAL_DIGITS[digit]) throw new CannotRebuild();
      text += REAL_DIGITS[digit];
    }
  }
}
