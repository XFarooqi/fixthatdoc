// What the dictionaries of all kinds of fonts have in common: the font program, the names, the widths and the
// description of the typeface.
import {
  N,
  PDFArray,
  PDFDict,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFStream,
  nameOf,
  numbers,
  streamBytes,
} from './doc.js';
import { boxesOf, boxesOfText, newBox } from './font-box.js';
import { CannotRebuild, Reader } from './font-bytes.js';
import { Cff } from './font-cff.js';
import { readToUnicode, writeToUnicode } from './font-cmap.js';
import { TRUETYPE, TrueType, readTables } from './font-truetype.js';
import { Type1 } from './font-type1.js';

const OPENTYPE = 0x4f54544f; // "OTTO"
const TAG = /^([A-Z]{6}\+)+/; // the mark of a font that holds only some letters: "ABCDEF+Name"

export const dictIn = (dict, key) => {
  const value = dict?.lookup(N(key));
  return value instanceof PDFDict ? value : null;
};

export const numberIn = (dict, key, otherwise = null) => {
  const value = dict?.lookup(N(key));
  return value instanceof PDFNumber ? value.asNumber() : otherwise;
};

/* ---------- names ---------- */

/** The name of a font, or ''. Those with several bytes for each letter can add something to it: the inner one counts. */
export function fullName(font) {
  const list = font.lookup(N('DescendantFonts'));
  const inner = list instanceof PDFArray ? list.lookup(0) : null;
  const holder = inner instanceof PDFDict ? inner : font;
  const names = [
    holder.lookup(N('BaseFont')),
    font.lookup(N('BaseFont')),
    dictIn(holder, 'FontDescriptor')?.lookup(N('FontName')),
  ];
  return names.map(nameOf).find(Boolean) ?? '';
}

/** The name of the typeface, also for the user. */
export const typeface = font => fullName(font).replace(TAG, '');

export const isPartOfFont = font => TAG.test(fullName(font));

/**
 * New tags for the names of fonts. Some programs compute them from the letters in the font, so an old one can be
 * used to check a guess. These are only counted.
 */
export class Tags {
  #number = 0;

  constructor(names) {
    this.used = new Set(names.map(name => name.slice(0, 6)));
  }

  next() {
    for (;;) {
      const letters = Array.from(
        { length: 6 },
        (_, i) => Math.floor(this.#number / 26 ** (5 - i)) % 26,
      );
      this.#number++;
      const tag = String.fromCharCode(...letters.map(letter => 65 + letter));
      if (!this.used.has(tag)) return tag + '+';
    }
  }
}

/** A name for use inside a font program, where only simple characters are safe. */
export const programName = name => name.replace(/[^\w+.,-]/g, '-');

/* ---------- the font program ---------- */

const programs = new WeakMap(); // several fonts can share one

/** { kind, program, hasTwoTables } with the kind truetype, cff or type1, or null when the font is not in the file. */
export function readProgram(descriptor) {
  const keys = ['FontFile', 'FontFile2', 'FontFile3'];
  const stream = keys.map(key => descriptor?.lookup(N(key))).find(value => value);
  if (!stream) return null;
  if (!(stream instanceof PDFStream)) throw new CannotRebuild();
  if (!programs.has(stream)) {
    const bytes = streamBytes(stream);
    if (!bytes) throw new CannotRebuild();
    const made = programIn(bytes);
    made.program.isPart = TAG.test(nameOf(descriptor.lookup(N('FontName'))) ?? '');
    programs.set(stream, made);
  }
  return programs.get(stream);
}

/** Programs look at the data, not at what the dictionary calls it. */
export function programIn(bytes) {
  const first = new Reader(bytes).u32();
  if (first === OPENTYPE || TRUETYPE.includes(first)) {
    const tables = readTables(bytes, [OPENTYPE, ...TRUETYPE]);
    if (!tables.has('CFF ')) return { kind: 'truetype', program: new TrueType(bytes) };
    const hasTwoTables = tables.has('cmap'); // from codes to letters: one here, and one inside of the program
    return { kind: 'cff', program: new Cff(tables.get('CFF ')), hasTwoTables };
  }
  if (bytes[0] === 1) return { kind: 'cff', program: new Cff(bytes) };
  return { kind: 'type1', program: new Type1(bytes) };
}

/** Thousandths of the font size for one unit of the program. */
const scaleOf = ({ kind, program }) => {
  if (kind === 'truetype') return 1000 / program.unitsPerEm;
  const matrix = kind === 'type1' ? program.matrix : program.top.get(1207)?.values;
  return (matrix?.[0] || 0.001) * 1000;
};

/** Boxes of letters in thousandths of the font size. */
function scaled(boxes, file) {
  const scale = scaleOf(file);
  return boxes?.map(box => box.map(value => value * scale));
}

/* ---------- the description of the typeface ---------- */

/** What is said about the typeface as a whole. Everything else is left out or made again. */
const TYPEFACE = [
  'FontFamily',
  'FontStretch',
  'FontWeight',
  'Flags',
  'FontBBox',
  'ItalicAngle',
  'Ascent',
  'Descent',
  'Leading',
  'CapHeight',
  'XHeight',
  'StemV',
  'StemH',
  'Style',
  'Lang',
];
/** A new description. before, after: the old and the new program, see readProgram(), when the font is in the file. */
export function newDescriptor(old, { name, before, after, entries }) {
  const { context } = old;
  const descriptor = context.obj({ Type: 'FontDescriptor' });
  descriptor.set(N('FontName'), N(name));
  for (const key of TYPEFACE) if (old.get(N(key))) descriptor.set(N(key), old.get(N(key)));
  const box = numbers(old.lookup(N('FontBBox')));
  if (before && after && box.length === 4) {
    const next = newBox(
      box,
      scaled(boxesOfText(before.program), before),
      scaled(boxesOf(after.program), after),
    );
    descriptor.set(N('FontBBox'), context.obj(next));
    for (const key of ['Ascent', 'Descent', 'CapHeight', 'XHeight']) {
      const side = box.indexOf(numberIn(old, key));
      if (side >= 0) descriptor.set(N(key), context.obj(next[side]));
    }
  }
  for (const [key, value] of Object.entries(entries)) if (value) descriptor.set(N(key), value);
  return context.register(descriptor);
}

/** The entry for a font program. subtype: the kind of a CFF program. lengths: of the parts of a Type 1 program. */
export function programEntry(context, bytes, { subtype, lengths } = {}) {
  const dict = context.obj({});
  const key = subtype ? 'FontFile3' : lengths ? 'FontFile' : 'FontFile2';
  if (subtype) dict.set(N('Subtype'), N(subtype));
  else
    (lengths ?? [bytes.length]).forEach((length, i) =>
      dict.set(N('Length' + (i + 1)), context.obj(length)),
    );
  return { [key]: context.register(PDFRawStream.of(dict, bytes)) };
}

/* ---------- text ---------- */

/** A function from a code to its text, or null when the font has no such table. */
export function toUnicodeOf(font) {
  const table = font.lookup(N('ToUnicode'));
  if (table instanceof PDFName) return code => String.fromCharCode(code); // "Identity-H": codes are characters
  if (!(table instanceof PDFStream)) return null;
  const bytes = streamBytes(table);
  if (!bytes) throw new CannotRebuild('the table for searching is damaged');
  return readToUnicode(bytes);
}

/** texts: [[code, text]]. Returns the reference of a new table, or null when there is nothing to say. */
export function newToUnicode(context, texts, size) {
  const known = texts.filter(([, text]) => text !== null);
  if (!known.length) return null;
  return context.register(PDFRawStream.of(context.obj({}), writeToUnicode(known, size)));
}

/** Puts new entries into a font dictionary. It stays the same object, so everything that points to it does too. */
export function replaceEntries(font, entries) {
  for (const key of font.keys()) font.delete(key);
  font.set(N('Type'), N('Font'));
  for (const [key, value] of Object.entries(entries))
    if (value !== null && value !== undefined) font.set(N(key), value);
}

export const arrayOf = (context, items) => {
  const array = PDFArray.withContext(context);
  for (const item of items) array.push(typeof item === 'number' ? PDFNumber.of(item) : item);
  return array;
};
