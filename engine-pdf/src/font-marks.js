// Marks the fonts that have to be rebuilt at the end of a redaction. That is only known at the beginning, before
// words are taken out. A mark is an entry in the dictionary of the font, so it survives when the file is written
// and read again between the steps.
import {
  N,
  PDFArray,
  PDFDict,
  PDFName,
  PDFRef,
  PDFStream,
  inherited,
  nameOf,
  streamBytes,
} from './doc.js';
import { commentsOf } from './comments.js';
import { fullName, isPartOfFont } from './font-dict.js';
import { isPrivate } from './font-encoding.js';
import { FontUse } from './font-use.js';
import { Readers, attempt, followFile, isFont, objectsOf } from './font-walk.js';

const MARK = 'DcLetters';
/** What may follow the text: nothing, the numbers of the letters, or also the characters that they stand for. */
const LEVELS = ['Nothing', 'Numbers', 'Characters'];

/**
 * pages: numbers of the pages where something will be taken out. comments: those that will be removed anywhere.
 * Marks every font that shows text there, and those that share a table with one of them.
 */
export function markFonts(doc, pages, comments) {
  const readers = new Readers();
  const { value: used } = attempt(() => usedFonts(doc, pages, comments, readers));
  const all = [...objectsOf(doc.context)].filter(isFont);
  // When the drawings cannot be followed, every font may be one of them.
  const fonts = used ? withRelatives(all, [...used.keys()]) : new Set(all);
  const { value: levels } = attempt(() => levelsOf(doc, fonts, used ?? new Map(), readers));
  for (const font of fonts) font.set(N(MARK), N(LEVELS[levels?.get(font) ?? 1]));
}

/** Takes the marks away. Returns a Map: font -> { isNumbered, isScrambled }, which say what may follow the text. */
export function takeMarks(doc) {
  const marked = new Map();
  for (const object of objectsOf(doc.context)) {
    const mark = object instanceof PDFDict ? object.get(N(MARK)) : undefined;
    if (!(mark instanceof PDFName)) continue;
    object.delete(N(MARK));
    const level = LEVELS.indexOf(nameOf(mark));
    marked.set(object, { isNumbered: level > 0, isScrambled: level > 1 });
  }
  return marked;
}

/** Font -> its codes that are shown there, in the order of their first use. */
function usedFonts(doc, numbers, comments, readers) {
  const use = new FontUse({ isWanted: () => true, drawingOf: readers.drawingOf });
  const pages = doc.getPages();
  for (const page of numbers) {
    const { node } = pages[page];
    use.page(node, page);
    const resources = inherited(node, 'Resources');
    for (const comment of commentsOf({ node })) use.comment(comment, { page, resources });
  }
  for (const comment of comments) use.comment(comment);
  const orders = codesInOrder(use, readers);
  for (const font of use.problems.keys()) if (!orders.has(font)) orders.set(font, []);
  return orders;
}

function codesInOrder({ units }, readers) {
  const orders = new Map();
  for (const { shows } of units.values())
    for (const { font, texts } of shows.values()) {
      if (!orders.has(font)) orders.set(font, new Set());
      const codes = orders.get(font);
      attempt(() => {
        const reader = readers.of(font);
        for (const { bytes } of texts)
          for (const code of reader.codesIn(bytes)) codes.add(code % 2 ** 32); // without its length
      });
    }
  return new Map([...orders].map(([font, codes]) => [font, [...codes]]));
}

/* ---------- fonts that belong together ---------- */

const SHARED_BY_ALL = /^\/(Resources|CIDSystemInfo)$/; // entries that say nothing about letters

/**
 * Several fonts can hold their letters in one table, or be copies of each other. Then a font on another page would
 * still tell what was removed from this one.
 */
function withRelatives(all, fonts) {
  const files = new Map();
  const parts = new Map(all.map(font => [font, partsOf(font, files)]));
  const result = new Set(fonts);
  const known = new Set();
  const waiting = [...fonts];
  while (waiting.length) {
    for (const part of parts.get(waiting.pop()) ?? []) {
      if (known.has(part)) continue;
      known.add(part);
      for (const font of all)
        if (!result.has(font) && parts.get(font).has(part)) {
          result.add(font);
          waiting.push(font);
        }
    }
  }
  return result;
}

/** Everything that another font may share with this one: objects, and names for the rest. */
function partsOf(font, files) {
  const list = font.lookup(N('DescendantFonts'));
  const inner = list instanceof PDFArray ? list.lookup(0) : null;
  const holders = [font, inner, (inner ?? font).lookup?.(N('FontDescriptor'))];
  const parts = new Set(isPartOfFont(font) ? [fullName(font)] : []);
  for (const holder of holders)
    for (const [key, value] of holder instanceof PDFDict ? holder.entries() : []) {
      const object = holder.lookup(key);
      const isShareable = [PDFDict, PDFArray, PDFStream].some(type => object instanceof type);
      if (!(value instanceof PDFRef) || !isShareable || SHARED_BY_ALL.test(String(key))) continue;
      parts.add(object);
      if (/^\/FontFile/.test(String(key))) parts.add(fingerprint(object, files));
    }
  return parts;
}

/** The same for equal font files. */
function fingerprint(stream, files) {
  if (!files.has(stream)) {
    const bytes = streamBytes(stream) ?? stream.getContents();
    let sum = 0;
    for (const byte of bytes) sum = (Math.imul(sum, 31) + byte) | 0;
    files.set(stream, 'file ' + bytes.length + ' ' + sum);
  }
  return files.get(stream);
}

/* ---------- numbers ---------- */

const DENSE = 0.9; // of all numbers between the first and the last one are used
const FIRST_CODE = 33; // of a character with ink. Programs that count begin here, or at a smaller number
const FEW = 5; // letters. Any order of them can be by chance
const MANY = 10; // letters. With fewer of them, the order has to be perfect before it means something
const PERFECT = 0.4;
const NOT_MIXED = 0.15; // away from one half, which is the share of rising steps in a mixed order

/** Do numbers in the order of their first use say something about the text? */
export function isTelling(numbers) {
  const count = numbers.length;
  if (!count) return true;
  const sorted = [...numbers].sort((a, b) => a - b);
  const isDense = count / (sorted[count - 1] - sorted[0] + 1) > DENSE;
  if (count < FEW) return isDense && sorted[0] <= FIRST_CODE;
  const rising = numbers.filter((number, i) => i && number > numbers[i - 1]).length / (count - 1);
  return isDense || Math.abs(rising - 0.5) > (count < MANY ? PERFECT : NOT_MIXED);
}

/** Does the file say what most letters of a font mean? */
function hasKnownLetters(font, readers) {
  const { value } = attempt(() => {
    const reader = readers.of(font);
    if (reader.size > 1) return !!reader.toUnicode;
    const codes = Array.from({ length: 256 }, (_, code) => code);
    const named = codes.filter(code => reader.nameOf(code) || reader.toUnicode?.(code));
    return named.filter(code => reader.meaningOf(code) !== null).length * 2 > named.length;
  });
  return value ?? true;
}

/** Characters without a meaning can be counted like numbers. */
const privateTexts = (font, codes, readers) =>
  attempt(() => codes.map(code => readers.of(font).toUnicode?.(code)).filter(isPrivate)).value ??
  [];

/** Font -> place in LEVELS, where that is not 1. used: see usedFonts(). */
function levelsOf(doc, fonts, used, readers) {
  const unclear = new Set([...fonts].filter(font => !hasKnownLetters(font, readers)));
  const strange = [...used].filter(([font, codes]) => privateTexts(font, codes, readers).length);
  const wanted = new Set([...unclear, ...strange.map(([font]) => font)]);
  const levels = new Map();
  if (!wanted.size) return levels;
  // The whole document tells what follows the text, not only one page.
  const isWanted = font => wanted.has(font);
  const use = followFile(doc, { isWanted, isWhole: () => false, readers });
  for (const [font, codes] of codesInOrder(use, readers)) {
    const points = privateTexts(font, codes, readers).map(text => text.charCodeAt(0));
    if (points.length && isTelling(points)) levels.set(font, 2);
    else if (unclear.has(font) && !isTelling(codes)) levels.set(font, 0);
  }
  return levels;
}
