// Fonts with several bytes for each letter (Type 0). Codes lead to numbers of letters (CIDs), and these to the
// drawings in the font program. Reads what a code shows, and builds the entries of a new font.
import {
  N,
  PDFArray,
  PDFDict,
  PDFNumber,
  PDFRawStream,
  PDFStream,
  PDFString,
  nameOf,
  numbers,
  streamBytes,
} from './doc.js';
import { CannotRebuild, Writer } from './font-bytes.js';
import { writeCff } from './font-cff-write.js';
import {
  arrayOf,
  dictIn,
  newDescriptor,
  newToUnicode,
  numberIn,
  programEntry,
  programIn,
  programName,
  readProgram,
  toUnicodeOf,
} from './font-dict.js';
import { BLANK } from './font-encoding.js';
import { writeTrueType } from './font-truetype-write.js';
import { scan } from './content.js';
import { CannotCut, glyphWidths, readCMap } from './fonts.js';

/** Lists of Asian letters with numbers that Adobe has published. */
const PUBLIC_LISTS = /^(Japan1|GB1|CNS1|Korea1|KR)$/;
const ONE_BYTE = 2 ** 32; // the length of a code counts too: <20> is not <0020>
const SPACE = 32;

export class CompositeFont {
  size = 2;
  #cids = new Map(); // code -> number of the letter

  constructor(dict) {
    this.dict = dict;
    const list = dict.lookup(N('DescendantFonts'));
    this.descendant = list instanceof PDFArray ? list.lookup(0) : null;
    if (!(this.descendant instanceof PDFDict)) throw new CannotRebuild();
    this.descriptor = dictIn(this.descendant, 'FontDescriptor');
    this.collection = dictIn(this.descendant, 'CIDSystemInfo');
    this.encoding = dict.lookup(N('Encoding'));
    this.split = splitter(this.encoding);
    this.isVertical =
      nameOf(this.encoding) === 'Identity-V' || numberIn(this.encoding?.dict, 'WMode') === 1;
    this.toUnicode = toUnicodeOf(dict);
    this.widths = glyphWidths(this.descendant.lookup(N('W')));
    this.usualWidth = numberIn(this.descendant, 'DW', 1000);
    this.uprights = this.isVertical ? uprightMetrics(this.descendant.lookup(N('W2'))) : new Map();
    this.file = readProgram(this.descriptor);
    this.program = this.file?.program;
    const isTrueType = nameOf(this.descendant.lookup(N('Subtype'))) === 'CIDFontType2';
    if (this.file && this.file.kind !== (isTrueType ? 'truetype' : 'cff'))
      throw new CannotRebuild();
    this.isTrueType = isTrueType;
    this.map = isTrueType ? glyphMap(this.descendant.lookup(N('CIDToGIDMap'))) : null;
  }

  /** Codes as numbers that also tell their length. */
  codesIn(bytes) {
    if (nameOf(this.encoding) && bytes.length % 2) throw new CannotRebuild('a text is damaged');
    return this.split(bytes).map(({ from, to, glyph }) => {
      let code = 0;
      for (const byte of bytes.subarray(from, to)) code = code * 256 + byte;
      code += (to - from) * ONE_BYTE;
      this.#cids.set(code, glyph);
      return code;
    });
  }

  bytesOf = codes => new Writer().u16(...codes).done();

  meaningOf = code => this.toUnicode?.(code % ONE_BYTE) ?? null;

  letter(code) {
    const cid = this.#cids.get(code);
    const text = this.meaningOf(code);
    const width = this.widths.get(cid) ?? this.usualWidth;
    const upright = this.uprights.get(cid) ?? null;
    const letter = { code, cid, text, meaning: text, width, upright };
    return { ...letter, ...this.#drawingOf(cid, text) };
  }

  /** Wider spaces only work with codes of one byte. */
  isSpace = code => code === ONE_BYTE + SPACE;

  #drawingOf(cid, text) {
    if (!this.program) return { shape: 'letter ' + cid };
    const glyph = this.isTrueType ? (this.map ? this.map(cid) : cid) : this.program.glyphOfCid(cid);
    if (this.program.has(glyph)) return { glyph, shape: this.program.shape(glyph) };
    // Some programs draw the sign for missing letters, others draw nothing.
    if (this.program.box(0) && !BLANK.test(text ?? ''))
      throw new CannotRebuild('some letters that the text uses are missing');
    return { glyph: null, shape: '' };
  }

  /** Can the letters get other numbers? Not when only a font outside of the file knows what they mean. */
  canRenumber = () => !!this.program;

  hasPublicNumbers = () =>
    PUBLIC_LISTS.test(this.collection?.lookup(N('Ordering'))?.decodeText?.());

  /** The codes that the letters have when their numbers stay: the numbers themselves, in two bytes. */
  codeThatStays = ({ cid }) => cid;

  /** The entries of the new dictionary, see SimpleFont.rebuilt(). */
  rebuilt(letters, { isRenumbered, name }) {
    const { context } = this.dict;
    const direction = this.isVertical ? 'Identity-V' : 'Identity-H';
    const isNameLonger = /-Identity-[HV]$/.test(nameOf(this.dict.lookup(N('BaseFont'))));
    const descendant = this.#newDescendant(letters, { isRenumbered, name });
    return {
      Subtype: N('Type0'),
      BaseFont: N(isNameLonger ? name + '-' + direction : name),
      Encoding: N(direction),
      DescendantFonts: context.obj([context.register(descendant)]),
      ToUnicode: newToUnicode(
        context,
        letters.map(({ to, text }) => [to, text]),
        this.size,
      ),
    };
  }

  #newDescendant(letters, { isRenumbered, name }) {
    const { context } = this.dict;
    const old = this.descendant;
    const descendant = context.obj({ Type: 'Font' });
    descendant.set(N('Subtype'), old.get(N('Subtype')));
    descendant.set(N('BaseFont'), N(name));
    descendant.set(
      N('CIDSystemInfo'),
      (!isRenumbered && old.get(N('CIDSystemInfo'))) || countedList(context),
    );
    if (this.descriptor)
      descendant.set(N('FontDescriptor'), this.#newDescriptor(letters, name, !isRenumbered));
    const widths = runs(letters, ({ width }) => [width]);
    descendant.set(N('W'), context.register(arrayOf(context, nested(context, widths))));
    if (this.isVertical) {
      if (old.get(N('DW2'))) descendant.set(N('DW2'), old.get(N('DW2')));
      const uprights = runs(
        letters.filter(({ upright }) => upright),
        ({ upright }) => upright,
      );
      if (uprights.length) descendant.set(N('W2'), arrayOf(context, nested(context, uprights)));
    }
    if (this.isTrueType)
      descendant.set(N('CIDToGIDMap'), this.#newMap(letters, isRenumbered) ?? N('Identity'));
    return descendant;
  }

  /** Letters that keep their numbers need a table to the new glyphs, which are counted. */
  #newMap(letters, isRenumbered) {
    if (!this.program) return this.descendant.get(N('CIDToGIDMap'));
    if (isRenumbered) return null;
    const table = new Uint8Array((letters[letters.length - 1].to + 1) * 2);
    letters.forEach(({ to }, i) => table.set([(i + 1) >> 8, (i + 1) & 255], to * 2));
    const { context } = this.dict;
    return context.register(PDFRawStream.of(context.obj({}), table));
  }

  #newDescriptor(letters, name, isKept) {
    const { context } = this.dict;
    const entries = {};
    let file = null;
    if (this.program) {
      const glyphs = letters.map(({ glyph }) => glyph);
      const list = letters.map(({ glyph, to }) => ({
        glyph,
        ...(isKept && { cid: to }),
        codes: [],
      }));
      const bytes = this.isTrueType
        ? writeTrueType(this.program, [null, ...glyphs], null)
        : writeCff(this.program, {
            fontName: programName(name),
            letters: [{ glyph: null, codes: [] }, ...list],
            isCid: true,
          });
      const subtype = this.isTrueType ? undefined : 'CIDFontType0C';
      Object.assign(entries, programEntry(context, bytes, { subtype }));
      file = programIn(bytes);
    }
    if (this.descriptor.get(N('CIDSet')) && file) {
      const set = new Uint8Array((letters[letters.length - 1].to >> 3) + 1);
      for (const { to } of [{ to: 0 }, ...letters]) set[to >> 3] |= 128 >> (to & 7);
      entries.CIDSet = context.register(PDFRawStream.of(context.obj({}), set));
    }
    return newDescriptor(this.descriptor, { name, before: this.file, after: file, entries });
  }
}

/** Reads a table of codes. Most of those with a name are not in the file, so their codes are unknown. */
function splitter(encoding) {
  const unknown = new CannotRebuild('a table of characters is not in the file');
  if (encoding instanceof PDFStream && !encoding.dict.get(N('UseCMap')))
    for (const [operator] of scan(streamBytes(encoding) ?? new Uint8Array()))
      if (operator === 'usecmap') throw unknown;
  try {
    return readCMap(encoding, { canBeVertical: true });
  } catch (error) {
    throw error instanceof CannotCut ? unknown : error;
  }
}

/** The entry for letters that are only counted. */
function countedList(context) {
  const list = context.obj({ Supplement: 0 });
  list.set(N('Registry'), PDFString.of('Adobe'));
  list.set(N('Ordering'), PDFString.of('Identity'));
  return list;
}

function glyphMap(table) {
  if (!(table instanceof PDFStream)) return null; // the name Identity, or nothing, which means the same
  const bytes = streamBytes(table);
  if (!bytes) throw new CannotRebuild();
  return cid => (cid * 2 + 1 < bytes.length ? bytes[cid * 2] * 256 + bytes[cid * 2 + 1] : -1);
}

/** W2 holds "first [height x y ...]" and "first last height x y" in any mix. */
function uprightMetrics(list) {
  const metrics = new Map();
  if (!(list instanceof PDFArray)) return metrics;
  for (let i = 0; i + 1 < list.size();) {
    const first = list.lookup(i).asNumber();
    const next = list.lookup(i + 1);
    if (next instanceof PDFNumber) {
      const values = [2, 3, 4].map(step => list.lookup(i + step)?.asNumber?.() ?? 0);
      for (let cid = first; cid <= Math.min(next.asNumber(), 0xffff); cid++)
        metrics.set(cid, values);
      i += 5;
      continue;
    }
    const values = numbers(next);
    for (let k = 0; k * 3 + 2 < values.length; k++)
      metrics.set(first + k, values.slice(k * 3, k * 3 + 3));
    i += 2;
  }
  return metrics;
}

/** Letters whose numbers follow each other: [{ first, values }] */
function runs(letters, valuesOf) {
  const list = [];
  for (const letter of letters) {
    const run = list[list.length - 1];
    if (run && run.next === letter.to) {
      run.values.push(...valuesOf(letter));
      run.next++;
    } else list.push({ first: letter.to, next: letter.to + 1, values: [...valuesOf(letter)] });
  }
  return list;
}

const nested = (context, list) =>
  list.flatMap(({ first, values }) => [first, arrayOf(context, values)]);
