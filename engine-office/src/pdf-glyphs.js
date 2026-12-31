// Which characters stand behind the glyphs of a PDF page. A PDF can draw a glyph without saying which character it is.
// Such a glyph must never just disappear: "0300-123 567" still looks like a phone number.
import { isSymbolFont, UNKNOWN_SIGN } from './symbol-fonts.js';
import { withoutPrivateCodes } from './pdf/signs.js';

const digitsOf = text => text.replace(/\P{Nd}/gu, '');
const lettersOnly = text => text.normalize('NFKC').replace(/\s+/g, '');

function onOneLine(group) {
  const heights = group.map(g => g.y);
  return Math.max(...heights) - Math.min(...heights) < group[0].size * 1.5;
}

/**
 * Some programs write the real letters of a group of glyphs next to it (ActualText). Chrome and LibreOffice do so for
 * Urdu, Arabic, Thai and ligatures. The glyphs from index `first` on become one glyph with these letters.
 */
export function useActualText(glyphs, first, letters) {
  const group = glyphs.slice(first);
  if (!group.length || !onOneLine(group)) return;
  if (/^[\0-\x1f]+$/.test(letters)) return; // InDesign marks its indents this way
  if (!group.some(g => g.unmapped)) {
    const shown = group.map(g => g.u).join('');
    if (lettersOnly(shown) === lettersOnly(letters)) return;
    // Digits on the page win, so that a hidden text cannot turn one amount into another.
    if (digitsOf(shown) && digitsOf(shown) !== digitsOf(letters)) return;
  }
  glyphs.length = first;
  if (!letters) return;
  const left = Math.min(...group.map(g => g.x));
  const right = Math.max(...group.map(g => g.x + g.w));
  const widest = group.reduce((a, g) => (g.w > a.w ? g : a));
  glyphs.push({
    ...widest,
    u: letters,
    unmapped: false,
    x: left,
    w: right - left,
    sp: !letters.trim(),
  });
}

/** Fonts without a character table often use the plain code of each letter. Codes that were just counted up do not read like text. */
function readsLikeText(glyphs, composite) {
  const share = pattern => glyphs.filter(g => pattern.test(g.u)).length / glyphs.length;
  if (share(/[A-Za-z0-9 .,:;()/-]/) < 0.85) return false;
  // In a composite font the codes are mostly glyph numbers, and those can look like letters too. Then no space has number 32.
  return !composite || (share(/ /) > 0.04 && !share(/[\0-\x1f]/));
}

function fontsToGuess(glyphs, fontOf) {
  const byFont = new Map();
  for (const g of glyphs) {
    if (!byFont.has(g.f)) byFont.set(g.f, []);
    byFont.get(g.f).push(g);
  }
  const found = new Set();
  for (const [id, list] of byFont) {
    const font = fontOf(id);
    if (isSymbolFont(font?.name)) continue; // its codes are signs, never letters
    if (list.every(g => g.unmapped) && readsLikeText(list, font?.composite)) found.add(id);
  }
  return found;
}

let context;

/** Has this glyph lines at all? It is only measured, because privacy settings change pixels that a page reads. */
function leavesInk(font, glyph) {
  if (font.isType3Font) {
    // The first instruction of a Type 3 glyph sets its width. A space has no other.
    const drawing = font.charProcOperatorList?.get(glyph.operatorListId);
    return !drawing || drawing.fnArray.length > 1;
  }
  context ??= document.createElement('canvas').getContext('2d');
  context.font = `100px "${font.loadedName}"`;
  // Not the width: Safari gives a blank the width of its place.
  const { actualBoundingBoxAscent: above, actualBoundingBoxDescent: below } = context.measureText(
    glyph.fontChar,
  );
  return above + below > 0;
}

/** False for a space, whatever its code is. */
function isVisible({ f, glyph }, font, known) {
  if (!font) return true;
  if (!glyph.isInFont && !font.missingFile) return false;
  const key = f + ' ' + glyph.fontChar;
  if (!known.has(key)) known.set(key, leavesInk(font, glyph));
  return known.get(key);
}

/**
 * The glyphs as readable text, with UNKNOWN_SIGN for each visible one that has no character.
 * Counts what the user has to be told: `unknown` are marked that way, `marks` are missing dots and accents, `guessed`
 * are letters and signs taken from the bare codes of a font without a character table.
 */
export function readGlyphs(all, fontOf) {
  const glyphs = withoutPrivateCodes(all, fontOf);
  const guess = fontsToGuess(glyphs, fontOf);
  const known = new Map();
  const found = { glyphs: [], unknown: 0, marks: 0, guessed: 0 };
  for (const g of glyphs) {
    if (g.isGuessed) found.guessed++;
    const hasWidth = g.w > g.size * 0.05;
    if (!g.unmapped) found.glyphs.push(g);
    else if (guess.has(g.f)) {
      if (!g.sp) found.guessed++;
      found.glyphs.push(g);
    } else if (!isVisible(g, fontOf(g.f), known)) {
      if (hasWidth) found.glyphs.push({ ...g, u: ' ', sp: true });
    } else if (hasWidth) {
      found.unknown++;
      found.glyphs.push({ ...g, u: UNKNOWN_SIGN, sp: false });
    } else found.marks++;
  }
  return found;
}
