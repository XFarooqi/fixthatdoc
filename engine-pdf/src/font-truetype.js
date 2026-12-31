// Reads single letters of a TrueType font program. font-truetype-write.js puts them into a new one. The names of
// tables and fields are those of the OpenType specification.
import { CannotRebuild, Reader, latin } from './font-bytes.js';
import { MAC_ORDER } from './glyph-names.js';

export const TRUETYPE = [0x00010000, 0x74727565]; // how such a file begins. The second one says "true"
const DEEPEST = 6; // letters inside letters
const EMPTY = { bytes: new Uint8Array(0), parts: [], contours: 0, points: 0, depth: 0 };

// Bits in the flags of a point
const X_IS_SHORT = 2;
const Y_IS_SHORT = 4;
const REPEATS = 8;
const X_IS_SAME = 16;
const Y_IS_SAME = 32;

// Bits in the flags of a part
const ARGUMENTS_ARE_WORDS = 1;
const HAS_SCALE = 8;
const MORE_PARTS = 32;
const HAS_TWO_SCALES = 64;
const HAS_MATRIX = 128;
const HAS_INSTRUCTIONS = 256;

export class TrueType {
  isPart = false; // Does the name of the font say that it holds only some letters?
  #glyphs = new Map();

  constructor(bytes) {
    this.tables = readTables(bytes, TRUETYPE);
    const head = new Reader(this.table('head'), 18);
    this.unitsPerEm = head.u16();
    this.hasLongOffsets = new Reader(this.table('head'), 50).u16() === 1;
    this.count = new Reader(this.table('maxp'), 4).u16();
    this.metricCount = new Reader(this.table('hhea'), 34).u16();
    if (!this.unitsPerEm || !this.count || !this.metricCount) throw new CannotRebuild();
  }

  /** The tables are looked up when they are needed, so a fault in one that nobody needs does no harm. */
  table(tag) {
    const bytes = this.tables.get(tag);
    if (!bytes) throw new CannotRebuild();
    return bytes;
  }

  has = glyph => glyph >= 0 && glyph < this.count;
  glyphs = () => Array.from({ length: this.count }, (_, glyph) => glyph);

  /** { bytes, parts, contours, points }. parts: [{ glyph, at }], the letters it is put together from. */
  glyph(number) {
    if (!this.#glyphs.has(number)) this.#glyphs.set(number, readGlyph(this.#dataOf(number)));
    return this.#glyphs.get(number);
  }

  #dataOf(number) {
    if (!this.has(number)) throw new CannotRebuild();
    const size = this.hasLongOffsets ? 4 : 2;
    const reader = new Reader(this.table('loca'), number * size);
    const [from, to] = reader.list(2, () => reader.number(size) * (size === 4 ? 1 : 2));
    if (to === from) return EMPTY.bytes;
    return new Reader(this.table('glyf'), from).take(to - from);
  }

  /** How far the next letter is away, and where the shape begins. */
  metrics(number) {
    if (!this.has(number)) throw new CannotRebuild();
    const table = this.table('hmtx');
    const { metricCount } = this;
    const last = Math.min(number, metricCount - 1);
    const advance = new Reader(table, last * 4).u16();
    const at = number < metricCount ? number * 4 + 2 : metricCount * 4 + (number - metricCount) * 2;
    return { advance, bearing: new Reader(table, at).i16() };
  }

  /** Everything that decides about the look of a letter as one text: two letters with the same text look the same. */
  shape(number) {
    const { advance, bearing } = this.metrics(number);
    return [this.unitsPerEm, advance, bearing, this.#outline(number, 0)].join(' ');
  }

  #outline(number, depth) {
    if (depth > DEEPEST) throw new CannotRebuild();
    const { bytes, parts } = this.glyph(number);
    let at = 0;
    let text = '';
    for (const part of parts) {
      text += latin(bytes.subarray(at, part.at)) + '{' + this.shapeOfPart(part.glyph, depth) + '}';
      at = part.at + 2;
    }
    return text + latin(bytes.subarray(at));
  }

  /** The metrics of a part count too, because a letter can take over those of a part. */
  shapeOfPart(number, depth) {
    const { advance, bearing } = this.metrics(number);
    return [advance, bearing, this.#outline(number, depth + 1)].join(' ');
  }

  /** [left, bottom, right, top] in units of the font, or null for a letter without ink. */
  box(number) {
    const { bytes } = this.glyph(number);
    if (!bytes.length) return null;
    const reader = new Reader(bytes, 2);
    return reader.list(4, 'i16');
  }

  /** The box that the font names for all its letters. */
  get ownBox() {
    return new Reader(this.table('head'), 36).list(4, 'i16');
  }

  /** All tables from codes to glyphs: [{ platform, encoding, glyphOf }]. */
  charmaps() {
    const table = this.tables.get('cmap');
    if (!table) return [];
    const reader = new Reader(table, 2);
    const count = reader.u16();
    return reader
      .list(count, () => ({ platform: reader.u16(), encoding: reader.u16(), at: reader.u32() }))
      .map(({ platform, encoding, at }) => ({ platform, encoding, glyphOf: lookup(table, at) }));
  }

  /** The names of the glyphs. Many fonts have none. */
  names() {
    const table = this.tables.get('post');
    if (!table || new Reader(table).u32() !== 0x00020000) return [];
    const reader = new Reader(table, 32);
    const numbers = reader.list(reader.u16(), 'u16');
    const texts = [];
    while (reader.at < table.length) {
      const length = reader.u8();
      if (reader.at + length > table.length) break;
      texts.push(latin(reader.take(length)));
    }
    return numbers.map(number => MAC_ORDER[number] ?? texts[number - MAC_ORDER.length]);
  }
}

/** The tables of a font file by their tags. versions: the numbers it may begin with. */
export function readTables(bytes, versions) {
  const reader = new Reader(bytes);
  if (!versions.includes(reader.u32())) throw new CannotRebuild();
  const count = reader.u16();
  reader.take(6);
  const tables = new Map();
  for (let i = 0; i < count; i++) {
    const tag = latin(reader.take(4));
    reader.take(4); // a checksum, often wrong
    const [offset, length] = [reader.u32(), reader.u32()];
    if (tables.has(tag)) throw new CannotRebuild();
    // The last table is often cut short by a few bytes. What is really missing is found when it is read.
    if (offset <= bytes.length) tables.set(tag, bytes.subarray(offset, offset + length));
  }
  return tables;
}

/* ---------- glyphs ---------- */

function readGlyph(data) {
  if (!data.length) return EMPTY;
  const reader = new Reader(data);
  const contours = reader.i16();
  if (!contours) return EMPTY;
  reader.take(8); // the box around it
  const { parts = [], points = 0 } =
    contours > 0 ? skipOutline(reader, contours) : skipParts(reader);
  return { bytes: data.subarray(0, reader.at), parts, points, contours: Math.max(0, contours) };
}

/** Goes to the end of an outline. What follows there is padding, or something that nobody should find. */
function skipOutline(reader, contours) {
  const ends = reader.list(contours, 'u16');
  if (ends.some((end, i) => i && end < ends[i - 1])) throw new CannotRebuild();
  const points = ends[contours - 1] + 1;
  reader.take(reader.u16()); // instructions
  const sizeOf = (flags, isShort, isSame) => (flags & isShort ? 1 : flags & isSame ? 0 : 2);
  let size = 0;
  for (let left = points; left > 0;) {
    const flags = reader.u8();
    const times = flags & REPEATS ? reader.u8() + 1 : 1;
    if (times > left) throw new CannotRebuild();
    size += times * (sizeOf(flags, X_IS_SHORT, X_IS_SAME) + sizeOf(flags, Y_IS_SHORT, Y_IS_SAME));
    left -= times;
  }
  reader.take(size);
  return { points };
}

function skipParts(reader) {
  const parts = [];
  let flags;
  let hasInstructions = false;
  do {
    flags = reader.u16();
    parts.push({ at: reader.at, glyph: reader.u16() });
    reader.take(flags & ARGUMENTS_ARE_WORDS ? 4 : 2);
    if (flags & HAS_SCALE) reader.take(2);
    else if (flags & HAS_TWO_SCALES) reader.take(4);
    else if (flags & HAS_MATRIX) reader.take(8);
    hasInstructions ||= !!(flags & HAS_INSTRUCTIONS);
  } while (flags & MORE_PARTS);
  if (hasInstructions) reader.take(reader.u16());
  return { parts };
}

/* ---------- from codes to glyphs ---------- */

/** Returns a function from a code to a glyph, 0 when there is none. */
function lookup(table, at) {
  const reader = new Reader(table, at);
  const format = reader.u16();
  if (format === 0) return code => (code < 256 ? new Reader(table, at + 6 + code).u8() : 0);
  if (format === 4) return segments(table, at);
  if (format === 6) {
    const [first, count] = [new Reader(table, at + 6).u16(), new Reader(table, at + 8).u16()];
    return code =>
      code >= first && code < first + count
        ? new Reader(table, at + 10 + (code - first) * 2).u16()
        : 0;
  }
  if (format === 12) return groups(table, at);
  return () => {
    throw new CannotRebuild();
  };
}

function segments(table, at) {
  const count = new Reader(table, at + 6).u16() / 2;
  const column = (number, read) => {
    const reader = new Reader(table, at + 14 + number * count * 2 + (number ? 2 : 0));
    return reader.list(count, read);
  };
  const [ends, starts, deltas, offsets] = [
    column(0, 'u16'),
    column(1, 'u16'),
    column(2, 'u16'),
    column(3, 'u16'),
  ];
  const offsetsAt = at + 16 + 3 * count * 2;
  return code => {
    const i = ends.findIndex(end => code <= end);
    if (i < 0 || code < starts[i] || code === 0xffff) return 0;
    if (!offsets[i] || offsets[i] === 0xffff) return (code + deltas[i]) & 0xffff;
    const place = offsetsAt + i * 2 + offsets[i] + (code - starts[i]) * 2;
    if (place + 2 > table.length) return 0;
    const glyph = new Reader(table, place).u16();
    return glyph && (glyph + deltas[i]) & 0xffff;
  };
}

function groups(table, at) {
  const reader = new Reader(table, at + 12);
  const count = reader.u32();
  const list = reader.list(count, () => [reader.u32(), reader.u32(), reader.u32()]);
  return code => {
    const group = list.find(([first, last]) => code >= first && code <= last);
    return group ? group[2] + code - group[0] : 0;
  };
}
