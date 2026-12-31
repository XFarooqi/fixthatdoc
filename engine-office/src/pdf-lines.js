// Lines of a PDF page, their pieces (parts of a line with a wide gap between them) and the text of a piece.
import { readingOrder } from './pdf-bidi.js';
import { baseDirection, hasRTL } from './writing.js';

export const median = list => (list.length ? [...list].sort((a, b) => a - b)[list.length >> 1] : 0);

/** Raised or lowered small letters may stand further away from the line than letters of the same size. */
function isOnLine(line, item) {
  const big = Math.max(line.size, item.size);
  const small = Math.min(line.size, item.size);
  return Math.abs(line.y - item.y) < big * (small < big * 0.8 ? 0.45 : 0.3);
}

/** Raised and lowered text is smaller than the text beside it. Browsers write it with 83 % of the size, Word with 65 %. */
const isSmaller = (item, other) => item.size < other.size * 0.87;

/** The distance between two words of a line, whichever of them is on the left. Negative when they overlap. */
const distance = (a, b) => Math.max(b.x - a.x - a.w, a.x - b.x - b.w);

/**
 * Raised text that a browser printed is so large and so high that it looks like a line of its own, and "5 x 10⁶" would
 * become "5 x 10" with a 6 above it. Moves such words into the line that they touch.
 */
function takeRaisedWords(found) {
  found.forEach((line, i) => {
    const homes = found
      .slice(Math.max(0, i - 8), i + 9)
      .filter(home => isSmaller(line, home) && Math.abs(home.y - line.y) < home.size * 0.45);
    for (const home of homes) {
      const isRaised = item => home.items.some(word => distance(word, item) < word.size * 0.2);
      const raised = line.items.filter(isRaised);
      home.items.push(...raised);
      line.items = line.items.filter(item => !raised.includes(item));
    }
  });
  return found.filter(line => line.items.length);
}

/** Words at the same height, as { y, size, items }. */
export function lines(items) {
  const found = [];
  for (const item of [...items].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const line = found.slice(-39).findLast(candidate => isOnLine(candidate, item));
    if (!line) {
      found.push({ y: item.y, size: item.size, items: [item] });
      continue;
    }
    line.items.push(item);
    if (item.size > line.size) {
      line.size = item.size;
      line.y = item.y;
    }
  }
  return takeRaisedWords(found);
}

/** Pieces of a line from left to right, as { x0, x1, y, size, items }. `wide`: the gap between them in letter sizes. */
export function segments(line, wide = 1.5) {
  const pieces = [];
  for (const item of [...line.items].sort((a, b) => a.x - b.x)) {
    const last = pieces[pieces.length - 1];
    const right = item.x + item.w;
    if (last && item.x - last.x1 < Math.max(wide * line.size, 9)) {
      last.items.push(item);
      last.x1 = Math.max(last.x1, right);
    } else {
      pieces.push({ x0: item.x, x1: right, y: line.y, size: line.size, items: [item] });
    }
  }
  return pieces;
}

/** Is a piece read from right to left? The longer script decides, or the script that the sentence starts with. */
function isReadFromRight(items) {
  const words = items.filter(item => /\p{L}/u.test(item.str));
  const letters = list => list.reduce((sum, item) => sum + item.str.length, 0);
  const fromRight = letters(words.filter(item => hasRTL(item.str)));
  const fromLeft = letters(words.filter(item => !hasRTL(item.str)));
  if (!fromRight) return false;
  if (fromRight >= fromLeft) return true;
  const last = items[items.length - 1].str;
  return items.length > 1 && hasRTL(last) && Boolean(baseDirection(last));
}

const FORMAT = ['font', 'b', 'i', 'u', 'color', 'hl', 'href', 'sup', 'sub'];
const isSameFormat = (a, b) =>
  Math.abs(a.size - b.size) < 0.3 && FORMAT.every(key => a[key] === b[key]);

/** Raised text stands 0.29 to 0.41 letter sizes above the base line in the usual programs, lowered text 0.08 to 0.33 below it. */
const LEAST_RISE = 0.2;
const LEAST_DROP = 0.07;

/** Is `item` raised or lowered text of its neighbour `word`? `gap`: the distance between them. */
function isShiftedFrom(word, item, gap) {
  const rise = (word.y - item.y) / word.size;
  if (gap > word.size * 0.2) return false;
  if (isSmaller(item, word)) return rise > LEAST_RISE || rise < -LEAST_DROP;
  // In the same size it only matters between digits. They would read as one number otherwise.
  return Math.abs(rise) > LEAST_RISE && /\d$/.test(word.str) && /^\d+$/.test(item.str);
}

/** The mark at the start of a footnote has a space behind it. */
const isFootnoteMark = (word, item, gap) =>
  isSmaller(item, word) &&
  word.y - item.y > word.size * LEAST_RISE &&
  gap < word.size * 0.4 &&
  /^(\d{1,3}|\p{Ll}|[*†‡§]+)$/u.test(item.str);

const isSameShift = (a, b, gap) =>
  Math.abs(a.size - b.size) < 0.5 && Math.abs(a.y - b.y) < a.size * 0.1 && gap < a.size * 0.5;

/**
 * The raised and lowered words of a piece, each with the larger word that it belongs to: "500¹", "H₂O", "10⁻³". They have to
 * touch. A small amount that stands a little higher than the large "Total" beside it is an ordinary amount.
 */
function shiftedWords(items) {
  const found = new Map();
  const connect = (i, neighbour) => {
    const [item, near] = [items[i], items[neighbour]];
    if (found.has(item)) return;
    const gap = distance(near, item);
    const word = found.get(near);
    const isShifted = word
      ? isShiftedFrom(word, item, gap) || isSameShift(near, item, gap)
      : isShiftedFrom(near, item, gap) || (isAtEnd(i) && isFootnoteMark(near, item, gap));
    if (isShifted) found.set(item, word ?? near);
  };
  const isAtEnd = i => i === 0 || i === items.length - 1;
  for (let i = 1; i < items.length; i++) connect(i, i - 1);
  for (let i = items.length - 2; i >= 0; i--) connect(i, i + 1);
  return found;
}

/** `word`: the one that a raised or lowered item belongs to. */
function formatOf(item, word) {
  const run = { x: '', size: (word ?? item).size, font: item.f.name };
  if (item.f.b) run.b = true;
  if (item.f.i) run.i = true;
  if (item.u && !item.href) run.u = true;
  if (item.c) run.color = item.c;
  if (item.hl) run.hl = item.hl;
  if (item.href) {
    run.href = item.href;
    run.u = true;
  }
  if (word) run[item.y < word.y ? 'sup' : 'sub'] = true;
  return run;
}

function makeRuns(piece) {
  const runs = [];
  const shifted = shiftedWords(piece.items);
  for (const { text, item, space } of readingOrder(piece.items, piece.rtl)) {
    const last = runs[runs.length - 1];
    const gap = space && last && !/\s$/.test(last.x) && !/^\s/.test(text) ? ' ' : '';
    if (item.img) {
      if (gap) last.x += gap;
      const { data, mime, w, h } = item.img;
      runs.push({ x: '', img: { data, mime, w, h } });
      continue;
    }
    const run = formatOf(item, shifted.get(item));
    if (last && !last.img && isSameFormat(last, run)) {
      last.x += gap + text;
      continue;
    }
    if (gap && !last.img) last.x += gap;
    run.x = (gap && last.img ? gap : '') + text;
    runs.push(run);
  }
  return runs;
}

/** The text of a piece as formatted runs in reading order. Also sets `piece.rtl`. */
export function runsOf(piece) {
  if (!piece.runs) {
    piece.rtl = isReadFromRight(piece.items);
    piece.runs = makeRuns(piece);
  }
  return piece.runs;
}

export const textOf = piece =>
  runsOf(piece)
    .map(run => run.x)
    .join('');

/** Number and date parts that were wrapped at their hyphen or slash ("35202-" and "1234561-1") belong together. */
export const isCutNumber = (before, after) => /\d[-/]$/.test(before) && /^\d/.test(after);
