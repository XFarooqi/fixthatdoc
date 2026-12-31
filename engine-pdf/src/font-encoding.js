// The Encoding entry of a font with one byte for each letter: which glyph name belongs to which code. And the
// question whether everybody knows this numbering, or only the program that made the file.
import { StandardFontEmbedder } from '@cantoo/pdf-lib';
import { N, PDFArray, PDFDict, PDFNumber, nameOf } from './doc.js';
import { CannotRebuild } from './font-bytes.js';
import { MAC_ROMAN, STANDARD, WIN_ANSI, textOf } from './glyph-names.js';

const BASES = {
  WinAnsiEncoding: WIN_ANSI,
  MacRomanEncoding: MAC_ROMAN,
  StandardEncoding: STANDARD,
};

/** Spaces, and characters that only control something. A font may lack them, nobody would see it. */
export const BLANK =
  /^[\0-\u0020\u007f-\u00a0\u00ad\u2000-\u200f\u2028-\u202f\u205f-\u2064\u3000\ufeff]*$/;

/** The two standard fonts with signs instead of letters: { names, texts }, by code and by name. */
const signs = new Map();
function signsOf(font) {
  if (!signs.has(font)) {
    const { encoding } = StandardFontEmbedder.for(font);
    const table = { names: Array(256).fill(undefined), texts: new Map() };
    for (const point of encoding.supportedCodePoints) {
      const { code, name } = encoding.encodeUnicodeCodePoint(point);
      table.names[code] ??= name;
      if (!table.texts.has(name)) table.texts.set(name, String.fromCodePoint(point));
    }
    signs.set(font, table);
  }
  return signs.get(font);
}

export class Encoding {
  constructor(value) {
    this.isThere = !!value;
    this.changes = new Map();
    this.base = value instanceof PDFDict ? nameOf(value.lookup(N('BaseEncoding'))) : nameOf(value);
    if (this.base && !BASES[this.base]) throw new CannotRebuild();
    const list = value instanceof PDFDict ? value.lookup(N('Differences')) : null;
    let code = 0;
    for (let i = 0; list instanceof PDFArray && i < list.size(); i++) {
      const item = list.lookup(i);
      if (item instanceof PDFNumber) code = item.asNumber();
      else this.changes.set(code++, nameOf(item) ?? undefined);
    }
  }

  nameOf(code) {
    return this.changes.get(code) ?? BASES[this.base]?.[code];
  }
}

/** The names that a font without an Encoding entry has when it is not embedded. */
export const namesOfStandardFont = name =>
  /^(Symbol|ZapfDingbats)$/.test(name) ? signsOf(name).names : STANDARD;

/** The text that a glyph name stands for, or null. The names of the signs "a1" to "a206" mean nothing elsewhere. */
export function meaningOf(name, { isDingbats = false } = {}) {
  const text = textOf(name) ?? signsOf('Symbol').texts.get(name);
  return text ?? (isDingbats ? signsOf('ZapfDingbats').texts.get(name) : undefined) ?? null;
}

/** One character without a public meaning. Some programs only count them, so they follow the text. */
export const isPrivate = text => /^[\ue000-\uf8ff]$/.test(text);

/** Different characters with the same look and meaning, such as the two kinds of spaces, count as one. */
const plain = text => text.normalize('NFKC').replace('\u2206', '\u0394').replace('\u00ad', '-');

const WORD = /^([A-Za-z]{4,}(\.[a-z]+)?|afii\d+)$/; // "circlecopyrt", and not "g12" or "aab"

/**
 * Does everybody understand this name of a glyph? Some programs only count: then the names follow the text. text: what
 * the file says about the letter, or null.
 */
export function isPublicName(name, text) {
  const meaning = meaningOf(name);
  if (text === null) return meaning !== null || WORD.test(name);
  return meaning !== null && plain(meaning) === plain(text) && !/\.\d+$/.test(name); // "a.1", "a.2"
}

/* ---------- numbers that everybody knows ---------- */

/** Do all letters have the code that one of the public tables gives them? letters: [{ code, meaning }] */
export function hasPublicCodes(letters) {
  const { names: symbols } = signsOf('Symbol');
  const { names: dingbats, texts } = signsOf('ZapfDingbats');
  const tables = [
    ...Object.values(BASES).map(names => code => names[code] && textOf(names[code])),
    code => symbols[code] && meaningOf(symbols[code]),
    code => texts.get(dingbats[code]),
  ];
  return tables.some(textAt =>
    letters.every(({ code, meaning }) => {
      const text = textAt(code);
      return !!text && meaning !== null && plain(text) === plain(meaning);
    }),
  );
}
