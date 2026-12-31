// Glyphs of a page -> words, each with its place and font. It works on glyphs and not on the text items of pdf.js, because
// pdf.js turns right-to-left text around letter by letter and so swaps the two letters of a lam-alef glyph
// ("الأول" -> "األول"). Here the letters of one glyph stay together and only the order of the glyphs changes.
import { isRtlText } from './pdf-bidi.js';
import { median } from './pdf-lines.js';
import { CJK } from './writing.js';

const MARKS_ONLY = /^\p{M}+$/u;
const LETTER = /^\p{L}+$/u;
const PRESENTATION_FORMS = /[\uFB1D-\uFDFF\uFE70-\uFEFC\uFB00-\uFB06]/;
const usualLetters = text => (PRESENTATION_FORMS.test(text) ? text.normalize('NFKC') : text);

/** Distance between two glyphs, whichever of them is on the left. Negative when they overlap. */
const gapBetween = (a, b) => Math.max(b.x - (a.x + a.w), a.x - (b.x + b.w));

/** In Nastaliq the letters of a word climb from its end to its beginning. They all get the height of the lowest one. */
function levelWords(glyphs) {
  let word = [];
  const finish = () => {
    const lowest = Math.max(...word.map(g => g.y));
    for (const g of word) g.y = lowest;
    word = [];
  };
  for (const g of glyphs) {
    const last = word[word.length - 1];
    const joins =
      last &&
      Math.abs(last.size - g.size) < 0.5 &&
      Math.abs(last.y - g.y) < g.size &&
      gapBetween(last, g) < g.size * 0.2;
    if (!isRtlText(g.u) || !joins) finish();
    if (isRtlText(g.u)) word.push(g);
  }
  finish();
}

function linesOf(glyphs) {
  const lines = [];
  for (const g of glyphs) {
    const line = lines
      .slice(-5)
      .reverse()
      .find(
        l =>
          Math.abs(l.y - g.y) < Math.max(l.size, g.size) * 0.12 && Math.abs(l.size - g.size) < 0.5,
      );
    if (line) line.glyphs.push(g);
    else lines.push({ y: g.y, size: g.size, glyphs: [g] });
  }
  return lines;
}

/** Some programs write right-to-left words letter by letter from the right. Turns those stretches around. */
function turnWrittenFromRight(glyphs, size) {
  const goesLeft = (last, g) =>
    (isRtlText(g.u) || !/[\p{L}\p{N}]/u.test(g.u)) &&
    g.x < last.x - 0.02 * size &&
    Math.abs(g.x + g.w - last.x) < 0.4 * size;
  let toLeft = 0;
  let toRight = 0;
  for (let i = 1; i < glyphs.length; i++) {
    const [last, g] = [glyphs[i - 1], glyphs[i]];
    if (!isRtlText(last.u) || !isRtlText(g.u)) continue;
    if (goesLeft(last, g)) toLeft++;
    else if (g.x > last.x) toRight++;
  }
  if (toLeft <= toRight) return glyphs;
  const turned = [];
  for (let i = 0; i < glyphs.length;) {
    let end = i + 1;
    while (end < glyphs.length && goesLeft(glyphs[end - 1], glyphs[end])) end++;
    turned.push(...glyphs.slice(i, end).reverse());
    i = end;
  }
  return turned;
}

/** Sorts whole stretches and not single glyphs, because the glyphs of a Nastaliq word overlap. */
function sortFromLeft(glyphs, size, rtl) {
  const stretches = [];
  for (const g of glyphs) {
    const stretch = stretches[stretches.length - 1];
    const last = stretch?.[stretch.length - 1];
    const jumps =
      !last || g.x < last.x - (rtl ? 0.45 : 0.2) * size || g.x > last.x + last.w + 3 * size;
    if (jumps) stretches.push([g]);
    else stretch.push(g);
  }
  return stretches.sort((a, b) => a[0].x - b[0].x).flat();
}

/** Gives a dot or accent without a width of its own to the letter it stands on. */
function attachMark(mark, line, letters) {
  const next = line.slice(line.indexOf(mark) + 1).find(g => letters.has(g) && !g.sp);
  const slack = mark.size * 0.3;
  if (next && mark.x >= next.x - slack && mark.x <= next.x + next.w + slack) {
    next.marks = [...(next.marks || []), mark.u];
    return;
  }
  const distance = g => Math.max(g.x - mark.x, mark.x - (g.x + g.w), 0);
  let nearest = null;
  for (const g of letters) if (!g.sp && (!nearest || distance(g) < distance(nearest))) nearest = g;
  if (nearest) nearest.marks = [...(nearest.marks || []), mark.u];
}

function sameFace(a, b, fontOf) {
  if (a === b) return true;
  const [f, g] = [fontOf(a), fontOf(b)]; // a program may split one font into several
  return f.name === g.name && f.b === g.b && f.i === g.i;
}

function toWord(glyphs, line, fontOf) {
  const [first] = glyphs;
  const texts = glyphs.map(g => usualLetters(g.u) + (g.marks || []).join(''));
  if (isRtlText(texts.join(''))) texts.reverse();
  const right = Math.max(...glyphs.map(g => g.x + g.w));
  return {
    str: texts
      .join('')
      .normalize('NFC')
      .replace(/\u00a0/g, ' '),
    x: first.x,
    y: line.y,
    w: Math.max(0, right - first.x),
    size: line.size,
    f: fontOf(first.f),
    c: first.c && first.c !== '000000' ? first.c : undefined,
  };
}

/** How far apart the letters of a line stand, in letter sizes. More than 0 in a heading that is set wide: "I N V O I C E". */
function letterSpacing(glyphs, size) {
  const gaps = [];
  for (let i = 1; i < glyphs.length; i++) {
    const [before, glyph] = [glyphs[i - 1], glyphs[i]];
    if (!LETTER.test(before.u) || !LETTER.test(glyph.u)) continue;
    gaps.push((glyph.x - before.x - before.w) / size);
  }
  const usual = median(gaps);
  const regular = gaps.filter(gap => Math.abs(gap - usual) < 0.05);
  return gaps.length > 3 && usual < 0.5 && regular.length > gaps.length * 0.7
    ? Math.max(0, usual)
    : 0;
}

/**
 * Numbers and Latin words that are drawn apart. Cells of a narrow table can stand very close together, and Chromium does
 * not write a space between numbers in an Urdu line, but each has a drawing operator of its own. Chinese, Japanese and
 * Korean are set apart from Latin letters in the same way, and there it is only looser spacing.
 */
function isDrawnApart(last, next, gap) {
  if (last.n === next.n || gap <= 0.1 || CJK.test(last.u) !== CJK.test(next.u)) return false;
  if (isRtlText(last.u) || isRtlText(next.u)) return false;
  return !/[([{«“‘]$/.test(last.u) && !/^[,.;:!?)\]}»”’%]/.test(next.u);
}

function cutIntoWords(glyphs, line, fontOf) {
  const words = [];
  // Letters of another font can be drawn later than the rest of the line, so it counts where a space stands. It counts
  // from its left edge, because the next word can overlap it in squeezed lines.
  const spaces = glyphs.filter(g => g.sp);
  const slack = line.size * 0.1;
  const spacing = letterSpacing(glyphs, line.size);
  const gapLimit = spaces.length ? 0.24 : 0.14;
  let current = [];
  let right = 0;
  let apartFrom; // where the word before ends, when this one is drawn apart from it
  const finish = () => {
    if (current.length) words.push({ ...toWord(current, line, fontOf), apartFrom });
    current = [];
    apartFrom = undefined;
  };
  for (const g of glyphs) {
    if (g.sp) {
      finish();
      continue;
    }
    const last = current[current.length - 1];
    const gap = (g.x - right) / line.size - spacing;
    const isSpaceBetween =
      !MARKS_ONLY.test(g.u) && spaces.some(s => s.x > right - slack && s.x < g.x + slack);
    const isApart = Boolean(last) && isDrawnApart(last, g, gap);
    const belongs =
      last &&
      !isSpaceBetween &&
      !isApart &&
      gap <= gapLimit &&
      gap >= -0.6 &&
      g.c === last.c &&
      isRtlText(g.u) === isRtlText(last.u) &&
      sameFace(g.f, last.f, fontOf);
    if (!belongs) finish();
    if (isApart) apartFrom = right;
    right = current.length ? Math.max(right, g.x + g.w) : g.x + g.w;
    current.push(g);
  }
  finish();
  for (const word of words) {
    const onLeft = spaces.filter(s => s.x < word.x + slack);
    if (!onLeft.length) continue;
    const nearest = onLeft.reduce((a, b) => (b.x > a.x ? b : a));
    word.spaceAt = nearest.x;
    word.startsLine = /[\u2028\u2029]/.test(nearest.u); // a line break of Apple programs, it has no width
  }
  return words.filter(word => word.str.trim());
}

/**
 * Words as { str, x, y, w, size, f: font, c: colour, spaceAt, apartFrom }. `spaceAt` says where the nearest space sign on
 * the left begins, `apartFrom` where the text ends from which the word is drawn apart. Whether there is a space between two
 * words is only known when all words of a line are put together.
 */
export function words(glyphs, fontOf) {
  levelWords(glyphs);
  const found = [];
  for (const line of linesOf(glyphs)) {
    const rtl = line.glyphs.some(g => isRtlText(g.u));
    const isMark = g => rtl && MARKS_ONLY.test(g.u) && g.w < g.size * 0.05;
    let letters = line.glyphs.filter(g => !isMark(g));
    if (rtl) letters = turnWrittenFromRight(letters, line.size);
    letters = sortFromLeft(letters, line.size, rtl);
    const set = new Set(letters);
    for (const mark of line.glyphs.filter(isMark)) attachMark(mark, line.glyphs, set);
    found.push(...cutIntoWords(letters, line, fontOf));
  }
  return found;
}
