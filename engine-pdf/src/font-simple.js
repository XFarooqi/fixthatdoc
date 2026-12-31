// Fonts with one byte for each letter, apart from Type 3: Type 1, CFF and TrueType, embedded or not. Reads what a
// code shows, and builds the entries of a new font from some of the letters.
import { N, PDFString, nameOf, numbers } from './doc.js';
import { CannotRebuild } from './font-bytes.js';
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
  typeface,
} from './font-dict.js';
import { Encoding, isPublicName, meaningOf, namesOfStandardFont } from './font-encoding.js';
import { writeTrueType } from './font-truetype-write.js';
import { glyphFinder } from './font-truetype-codes.js';
import { writeType1 } from './font-type1-write.js';
import { STANDARD, nameFor, textOf } from './glyph-names.js';

const SPACE = 32; // the only code that becomes wider with the spaces
const DIFFERENT_LOOKS = 'programs do not agree about the look of some letters';
const SYMBOLIC = 4;
const NONSYMBOLIC = 32;
/** Characters that go by one name, although Unicode has two of them. */
const TWINS = [
  ['\u0020', '\u00a0'],
  ['\u002d', '\u00ad'],
  ['\u00b5', '\u03bc'],
  ['\u00af', '\u02c9'],
  ['\u00b7', '\u2219'],
  ['\u2126', '\u03a9'],
  ['\u2206', '\u0394'],
  ['\u2044', '\u2215'],
];

export class SimpleFont {
  /** Bytes for each code. */
  size = 1;

  constructor(dict) {
    this.dict = dict;
    this.isTrueType = nameOf(dict.lookup(N('Subtype'))) === 'TrueType';
    this.descriptor = dictIn(dict, 'FontDescriptor');
    this.flags = numberIn(this.descriptor, 'Flags', 0);
    this.encoding = new Encoding(dict.lookup(N('Encoding')));
    this.toUnicode = toUnicodeOf(dict);
    this.widths = numbers(dict.lookup(N('Widths')));
    this.first = numberIn(dict, 'FirstChar', 0);
    this.file = readProgram(this.descriptor);
    if (this.file && (this.file.kind === 'truetype') !== this.isTrueType) throw new CannotRebuild();
    this.program = this.file?.program;
    if (this.isTrueType && this.program) this.glyphOf = glyphFinder(this);
  }

  codesIn = bytes => Array.from(bytes);
  bytesOf = codes => Uint8Array.from(codes);
  isSpace = code => code === SPACE;

  widthOf(code) {
    if (!this.widths.length) return null;
    const width = this.widths[code - this.first];
    return Number.isFinite(width) ? width : numberIn(this.descriptor, 'MissingWidth', 0);
  }

  /**
   * { code, name, text, meaning, width, glyph, shape }. text comes from the table for searching, meaning also from
   * the name. glyph is null when nothing is drawn. Two letters with the same shape look the same.
   */
  letter(code) {
    const name = this.nameOf(code);
    const text = this.toUnicode?.(code) ?? null;
    const letter = { code, name, text, meaning: this.meaningOf(code), width: this.widthOf(code) };
    return { ...letter, ...this.#drawingOf(letter) };
  }

  meaningOf(code) {
    const text = this.toUnicode?.(code);
    const name = this.nameOf(code);
    if (typeof text === 'string' || !name) return text ?? null;
    return meaningOf(name, { isDingbats: /dingbats/i.test(typeface(this.dict)) });
  }

  nameOf(code) {
    const name = this.encoding.nameOf(code);
    if (name !== undefined || this.isTrueType) return name;
    if (this.file?.hasTwoTables) throw new CannotRebuild(DIFFERENT_LOOKS);
    this.builtin ??= this.program?.encoding() ?? namesOfStandardFont(typeface(this.dict));
    const own = this.builtin[code];
    const usual = STANDARD[code];
    // When the PDF says nothing, some programs ask the font and others take the standard encoding.
    if (this.flags & SYMBOLIC || !this.program || own === usual || !usual) return own;
    const [first, second] = [own, usual].map(entry => this.#glyphNamed(entry));
    if (own && first !== second && second !== -1) throw new CannotRebuild(DIFFERENT_LOOKS);
    return own ?? usual;
  }

  #glyphNamed(name) {
    if (!name) return -1;
    const glyph = this.program.glyphOfName(name);
    if (glyph !== -1) return glyph;
    const usual = nameFor(textOf(name) ?? ''); // "nbspace" is a space
    return usual ? this.program.glyphOfName(usual) : -1;
  }

  #drawingOf({ code, name }) {
    if (!this.program) return { shape: name ?? 'code ' + code };
    if (this.isTrueType) {
      const glyph = this.glyphOf(code);
      if (glyph) return { glyph, shape: this.program.shape(glyph) };
      const hasInk = !!this.program.box(0); // most programs draw this sign for missing letters
      return { glyph: null, shape: hasInk ? this.program.shape(0) : '', isMissing: true };
    }
    const glyph = this.#glyphNamed(name);
    if (glyph !== -1) return { glyph, shape: this.program.shape(glyph) };
    // Programs draw the sign for missing letters, which often is empty.
    const missing = this.program.glyphOfName('.notdef');
    return {
      glyph: null,
      shape: missing === -1 ? '' : this.program.shape(missing),
      isMissing: true,
    };
  }

  /** Can the letters get other codes? Not when only a font outside of the file knows what the codes mean. */
  canRenumber = letters => !!this.program || letters.every(({ name }) => name && textOf(name));

  /**
   * The entries of the new dictionary. letters: those that stay, each with its new code as `to`, in the order of
   * these codes. name: of the new font.
   */
  rebuilt(letters, { isRenumbered, name }) {
    const { dict } = this;
    const { context } = dict;
    const names = letters.map(letter => letter.name);
    const made = this.program
      ? this.#newProgram(letters, isRenumbered, name)
      : { names, isNamed: true };
    const { isNamed } = made;
    const texts = letters.map(({ to, text, meaning }) => [to, text ?? (isNamed ? null : meaning)]);
    const codes = letters.map(({ to }) => to);
    const [first, last] = [codes[0], codes[codes.length - 1]];
    const widths = Array(last - first + 1).fill(0);
    for (const { to, width } of letters) widths[to - first] = width;
    return {
      Subtype: dict.get(N('Subtype')),
      BaseFont: N(name),
      ...(this.widths.length && {
        FirstChar: context.obj(first),
        LastChar: context.obj(last),
        Widths: context.register(arrayOf(context, widths)),
      }),
      FontDescriptor: this.descriptor && this.#newDescriptor(name, made),
      Encoding: isNamed ? this.#newEncoding(codes, made.names, isRenumbered) : null,
      ToUnicode: newToUnicode(context, texts, this.size),
    };
  }

  /**
   * { file, entry, names, isNamed }: the new program, its entry in the PDF, the names of the letters, and whether the
   * PDF has to tell them.
   */
  #newProgram(letters, isRenumbered, name) {
    const { context } = this.dict;
    const made = (bytes, names, { isNamed = true, ...options }) => ({
      file: programIn(bytes),
      entry: programEntry(context, bytes, options),
      names,
      isNamed,
    });
    if (this.isTrueType) {
      const { bytes, isNamed } = this.#newTrueType(letters, isRenumbered);
      return made(
        bytes,
        letters.map(({ name: own }) => own),
        { isNamed },
      );
    }
    const { list, names } = this.#namedLetters(letters, isRenumbered);
    const options = { fontName: programName(name), letters: list };
    if (this.file.kind === 'type1') {
      const { bytes, lengths } = writeType1(this.program, options);
      return made(bytes, names, { lengths });
    }
    if (this.program.isCid) throw new CannotRebuild();
    return made(writeCff(this.program, options), names, { subtype: 'Type1C' });
  }

  /** When every letter has a known name, its table leads from characters to glyphs, otherwise from codes. */
  #newTrueType(letters, isRenumbered) {
    const drawn = letters.filter(({ isMissing }) => !isMissing);
    const isMissingShown = letters.some(({ isMissing, shape }) => isMissing && shape);
    const glyphs = [...new Set(drawn.map(({ glyph }) => glyph))];
    const numberOf = glyph => glyphs.indexOf(glyph) + 1;
    const named = this.encoding.isThere && !isRenumbered ? pointsOf(drawn) : null;
    // Names go together with the old codes. Other programs may know one that is not known here.
    if (
      !named &&
      letters.some(({ name, meaning }) => name && meaning === null && isPublicName(name, null))
    )
      throw new CannotRebuild('the text would not be the same afterwards');
    const pairs = named ?? drawn.map(({ to, glyph }) => [to, glyph]);
    const codes = pairs.map(([code, glyph]) => [code, numberOf(glyph)]);
    const list = [isMissingShown ? 0 : null, ...glyphs];
    const bytes = writeTrueType(this.program, list, { isSymbolic: !named, codes });
    return { bytes, isNamed: !!named };
  }

  /**
   * The letters for a program that calls them by names. Names that everybody knows stay. Others may be numbers in
   * the order of the text, so they are counted anew when the codes are.
   */
  #namedLetters(letters, isRenumbered) {
    const missing = this.program.glyphOfName('.notdef');
    const isMissingShown = letters.some(({ isMissing, shape }) => isMissing && shape);
    const list = [
      { glyph: isMissingShown && missing !== -1 ? missing : null, name: '.notdef', codes: [] },
    ];
    const names = letters.map(({ glyph, name, text, to }, i) => {
      const known = glyph === null ? null : list.find(letter => letter.glyph === glyph);
      if (known) {
        known.codes.push(to);
        return known.name;
      }
      const old = glyph === null ? name : this.program.nameOf(glyph);
      const isKept = !old || !isRenumbered || isPublicName(old, text);
      const next = isKept ? old : 'glyph.' + (i + 1);
      if (glyph !== null) list.push({ glyph, name: next, codes: [to] });
      return next;
    });
    return { list, names };
  }

  #newDescriptor(name, { file, entry, isNamed }) {
    const { context } = this.dict;
    const entries = { ...entry };
    if (this.descriptor.get(N('CharSet')) && file && !this.isTrueType)
      entries.CharSet = PDFString.of(
        namesIn(file)
          .filter(own => own !== '.notdef')
          .map(own => String(N(own)))
          .join(''),
      );
    if (file && this.isTrueType) {
      const [on, off] = isNamed ? [NONSYMBOLIC, SYMBOLIC] : [SYMBOLIC, NONSYMBOLIC];
      entries.Flags = context.obj((this.flags | on) & ~off);
    }
    return newDescriptor(this.descriptor, { name, before: this.file, after: file, entries });
  }

  /** A public table by its name, and the names of all codes that differ from it. */
  #newEncoding(codes, names, isRenumbered) {
    const { context } = this.dict;
    const base = isRenumbered ? null : this.encoding.base;
    const usual = new Encoding(base ? N(base) : undefined);
    const changes = codes.flatMap((code, i) =>
      names[i] === undefined || names[i] === usual.nameOf(code) ? [] : [[code, names[i]]],
    );
    if (!changes.length) return base ? N(base) : null;
    const items = changes.flatMap(([code, name], i) =>
      i && changes[i - 1][0] === code - 1 ? [N(name)] : [code, N(name)],
    );
    const encoding = context.obj({ Type: 'Encoding' });
    if (base) encoding.set(N('BaseEncoding'), N(base));
    encoding.set(N('Differences'), arrayOf(context, items));
    return encoding;
  }
}

/**
 * [[character, glyph]] with all characters under which programs look for the names of the letters. null when a name is
 * not that of one character, or when two letters share one.
 */
function pointsOf(letters) {
  const points = new Map();
  for (const { name, glyph } of letters) {
    const text = (name && textOf(name)) || '';
    const chars = TWINS.find(twins => twins.includes(text)) ?? [text];
    for (const char of chars) {
      const point = char.codePointAt(0);
      if ([...char].length !== 1 || (points.get(point) ?? glyph) !== glyph) return null;
      points.set(point, glyph);
    }
  }
  return [...points];
}

const namesIn = ({ kind, program }) =>
  kind === 'type1'
    ? [...program.charstrings.keys()]
    : program.ids.map((_, glyph) => program.nameOf(glyph));
