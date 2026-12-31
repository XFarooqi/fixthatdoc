// Characters that only mean something in their own font: signs of symbol fonts, and letters and digits with private codes.
// Without that font they show as empty boxes or not at all, and an amount would be gone.
import { isSymbolFont, readSigns } from '../symbol-fonts.js';

const HAS_PRIVATE_CODE = /\p{Co}/u;

/** The glyph list of Adobe gives private codes to old-style digits and small capitals: \uf731 is "1" and \uf761 is "a". */
const SECOND_FORM = /[\uf720-\uf7ff]/g;
const usualForm = letter => String.fromCharCode(letter.charCodeAt(0) & 0xff);

/** `signs` for the codes that begin with `first`. */
const codesFrom = (first, signs) =>
  signs.split(' ').map((sign, place) => [String.fromCharCode(first + place), sign]);

/** Other private codes of that list. */
const ADOBE_SIGNS = new Map([
  ...codesFrom(0xf6be, 'ȷ LL ll'),
  ...codesFrom(
    0xf6d9,
    '© ® ™ 1 Rp — ¢ ¢ , , $ $ - - . . a b d e i l m o r s t ˘ ˇ ˆ ˙ ˝ ł œ ˛ ˚ š ˜ ž',
  ),
  // marks of Thai in other places above the letter
  ...codesFrom(
    0xf884,
    '\u0e31 \u0e34 \u0e35 \u0e36 \u0e37 \u0e47 \u0e48 \u0e48 \u0e48 \u0e49 \u0e49 \u0e49 \u0e4a \u0e4a \u0e4a \u0e4b \u0e4b \u0e4b \u0e4c \u0e4c \u0e4c \u0e4d',
  ),
  ...codesFrom(0xf8e5, '‾ ⏐ ⎯ ® © ™ ⎛ ⎜ ⎝ ⎡ ⎢ ⎣ ⎧ ⎨ ⎩ ⎪ ⎮ ⎞ ⎟ ⎠ ⎤ ⎥ ⎦ ⎫ ⎬ ⎭'),
  // ligatures of old Mac fonts
  ['\uf0de', 'fi'],
  ['\uf0df', 'fl'],
]);
/** The apple in the fonts of Apple. It has no other code. */
const APPLE = '\uf8ff';

/**
 * The bullets, arrows, boxes and ticks that Word offers for lists. "Microsoft Print to PDF" writes them without the name of the
 * font. In such a font only these codes count as signs.
 */
const SIGNS_OF_LISTS =
  /^[\uf02d\uf04a\uf06c\uf06e\uf06f\uf071\uf076\uf09f\uf0a7\uf0a8\uf0b7\uf0d8\uf0e0\uf0e8\uf0f0\uf0fb-\uf0fe]$/;

/** Fonts that take the place of Symbol and ZapfDingbats in files of Ghostscript. */
const SAME_SIGNS = [
  [/^(?:[A-Z]{6}\+)?StandardSym/, 'Symbol'],
  [/^(?:[A-Z]{6}\+)?(?:D050000L|URWDingbats)/, 'ZapfDingbats'],
];
const symbolFontOf = name => {
  const usual = SAME_SIGNS.find(([pattern]) => pattern.test(name))?.[1] ?? name;
  return isSymbolFont(usual) ? usual : undefined;
};

const FIRST_CODE = 0x20;
const LAST_CODE = 0xff;
const signsOfFont = new Map();
/** All signs of a symbol font. */
function signsOf(name) {
  if (!signsOfFont.has(name)) {
    const signs = new Set();
    for (let code = FIRST_CODE; code <= LAST_CODE; code++)
      signs.add(readSigns(String.fromCharCode(code), name).text);
    signsOfFont.set(name, signs);
  }
  return signsOfFont.get(name);
}

/** The name of a font of which the file only holds the glyphs that it uses. Their codes may have been counted up anew. */
const IS_PART_OF_FONT = /^[A-Z]{6}\+/;

/** Do the codes of this font only count its glyphs? Then they say nothing about the signs. */
function countsItsGlyphs(font) {
  if (font.composite) return true;
  const first = Number(Object.keys(font.widths ?? {})[0]);
  return IS_PART_OF_FONT.test(font.name) && (first <= 1 || first === FIRST_CODE + 1);
}

/** What a PDF says of a sign can be its character, or only the code that it has in the symbol font: "3" for a tick. */
function readSign(glyph, symbolFont, font, isCounted) {
  const u = ADOBE_SIGNS.get(glyph.u) ?? glyph.u;
  // Some tables of characters only repeat the codes.
  const isBareCode = glyph.unmapped || u === String.fromCharCode(glyph.glyph.originalCharCode);
  if (!isBareCode && signsOf(symbolFont).has(u)) return { ...glyph, u };
  if (isBareCode && isCounted) return { ...glyph, unmapped: true };
  const { text, unknown } = readSigns(u, symbolFont);
  if (unknown) return { ...glyph, unmapped: true };
  const isGuessed = glyph.unmapped && IS_PART_OF_FONT.test(font.name);
  return { ...glyph, u: text, sp: !text.trim(), unmapped: false, isGuessed };
}

/** A glyph of a font with normal letters. What nobody can name counts as unmapped. */
function readLetter(glyph, hasOnlyListSigns) {
  const u = glyph.u.replace(SECOND_FORM, usualForm);
  if (!HAS_PRIVATE_CODE.test(u)) return { ...glyph, u };
  if (hasOnlyListSigns) return { ...glyph, u: readSigns(u).text };
  const text = [...u].map(letter => ADOBE_SIGNS.get(letter) ?? letter).join('');
  if (!HAS_PRIVATE_CODE.test(text.replaceAll(APPLE, ''))) return { ...glyph, u: text };
  // \uf041 mostly stands for the code 0x41 of a font without a table of characters, so it says no more than this code.
  const isCode = /^[\uf020-\uf0ff]$/.test(text);
  return { ...glyph, u: isCode ? usualForm(text) : text, unmapped: true };
}

/**
 * The glyphs with characters that are right without their font. `unmapped` is set on glyphs that nobody can name, and
 * `isGuessed` on signs that were found by a code alone.
 */
export function withoutPrivateCodes(glyphs, fontOf) {
  const byFont = new Map();
  for (const glyph of glyphs) {
    if (!byFont.has(glyph.f)) byFont.set(glyph.f, []);
    byFont.get(glyph.f).push(glyph);
  }
  const readers = new Map();
  for (const [id, list] of byFont) {
    const font = fontOf(id);
    const symbolFont = symbolFontOf(font?.name ?? '');
    if (symbolFont) {
      const isCounted = countsItsGlyphs(font);
      readers.set(id, glyph => readSign(glyph, symbolFont, font, isCounted));
      continue;
    }
    const isPrivate = glyph => !glyph.unmapped && HAS_PRIVATE_CODE.test(glyph.u);
    const letters = list.filter(isPrivate);
    if (!letters.length) continue;
    const hasOnlyListSigns = letters.every(({ u }) => SIGNS_OF_LISTS.test(u));
    readers.set(id, glyph => (isPrivate(glyph) ? readLetter(glyph, hasOnlyListSigns) : glyph));
  }
  return readers.size ? glyphs.map(glyph => readers.get(glyph.f)?.(glyph) ?? glyph) : glyphs;
}
