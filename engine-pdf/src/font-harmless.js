// Fonts that say nothing about a text, so that they can stay as they are: those that are not in the file, when the
// PDF names no letters or all of them.
import { N, PDFArray, PDFDict, PDFStream, numbers } from './doc.js';
import { dictIn, numberIn } from './font-dict.js';
import { Encoding } from './font-encoding.js';

const LISTS_OF_LETTERS = ['FontFile', 'FontFile2', 'FontFile3', 'CIDSet', 'CharSet'];
const SPACE = 32;
const USUAL_ENDS = [126, 127, 255]; // the last codes of the public tables

export function tellsNothing(font) {
  if (font.get(N('CharProcs')) || font.lookup(N('ToUnicode')) instanceof PDFStream) return false;
  const list = font.lookup(N('DescendantFonts'));
  const inner = list instanceof PDFArray ? list.lookup(0) : null;
  const holder = inner instanceof PDFDict ? inner : font;
  const descriptor = dictIn(holder, 'FontDescriptor');
  if (LISTS_OF_LETTERS.some(key => descriptor?.get(N(key)))) return false;
  return holder === font ? hasUsualWidths(font) : hasNoTables(font, inner);
}

/** The widths of all letters that the codes stand for, or none. */
function hasUsualWidths(font) {
  const widths = numbers(font.lookup(N('Widths')));
  const encoding = new Encoding(font.lookup(N('Encoding')));
  if (encoding.changes.size) return false;
  if (!widths.length) return true;
  const first = numberIn(font, 'FirstChar', 0);
  if (first > SPACE || !USUAL_ENDS.includes(first + widths.length - 1)) return false;
  return widths.every((width, i) => width > 0 || !encoding.nameOf(first + i));
}

const hasNoTables = (font, inner) =>
  !(font.lookup(N('Encoding')) instanceof PDFStream) &&
  ['W', 'W2'].every(key => !inner.get(N(key))) &&
  !(inner.lookup(N('CIDToGIDMap')) instanceof PDFStream);
