// The letters of a page with their places, as PDFium sees them, and the search in them.
//
// Chrome and LibreOffice write the real letters of Urdu and Arabic words beside the drawing (ActualText). PDFium
// then spreads these letters evenly over the word, so their places are wrong. The drawn glyphs have the right
// places, but their letters can be incomplete. That is why a page is read twice: `spoken` has the right letters,
// `glyphs` the right places.
import { around, hidden, isTouched, over } from './boxes.js';
import { readingOrders, singleWords } from './match.js';

export const TEXT = 1; // kinds of page objects in PDFium
const FORM = 5;
const INVISIBLE = 3; // the way to draw text that leaves nothing on the page, 3 Tr in the file
const UNKNOWN = '\ufffd';
const WORD = /[\p{L}\p{N}\p{M}]+/gu;

/** All that is drawn on a page, also inside of forms: [{ object, kind }]. */
export function objectsOn(pdfium, page) {
  const objects = [];
  const visit = (count, childAt) => {
    for (let i = 0; i < count; i++) {
      const object = childAt(i);
      const kind = pdfium.FPDFPageObj_GetType(object);
      if (kind === FORM)
        visit(pdfium.FPDFFormObj_CountObjects(object), k =>
          pdfium.FPDFFormObj_GetObject(object, k),
        );
      else objects.push({ object, kind });
    }
  };
  visit(pdfium.FPDFPage_CountObjects(page), i => pdfium.FPDFPage_GetObject(page, i));
  return objects;
}

/** Reads a page that PDFium has open. pdfium: what init() of @embedpdf/pdfium returns. */
export class PageReader {
  constructor(pdfium, page) {
    this.pdfium = pdfium;
    this.page = page;
    this.runs = this.findSpokenRuns(); // text object -> its ActualText mark
    this.spoken = this.runs.size ? this.readLetters() : null;
    for (const [object, mark] of this.runs)
      pdfium.FPDFPageObjMark_RemoveParam(object, mark, 'ActualText');
    this.glyphs = this.readLetters();
  }

  findSpokenRuns() {
    const { pdfium } = this;
    const runs = new Map();
    for (const { object, kind } of objectsOn(pdfium, this.page)) {
      if (kind !== TEXT) continue;
      for (let k = pdfium.FPDFPageObj_CountMarks(object) - 1; k >= 0; k--) {
        const mark = pdfium.FPDFPageObj_GetMark(object, k);
        if (hasSpokenText(pdfium, mark)) runs.set(object, mark);
      }
    }
    return runs;
  }

  /** [{ text, box, room, origin, angle, run, isAdded, isInvisible }] in the order in which PDFium reads the page. */
  readLetters() {
    const { pdfium, runs } = this;
    const memory = pdfium.pdfium; // its views change when PDFium needs more memory, so they are not kept
    const at = memory.wasmExports.malloc(32);
    const page = pdfium.FPDFText_LoadPage(this.page);
    const count = pdfium.FPDFText_CountChars(page);
    const letters = [];
    for (let i = 0; i < count; i++) {
      pdfium.FPDFText_GetCharOrigin(page, i, at, at + 8);
      const origin = [...memory.HEAPF64.subarray(at >> 3, (at >> 3) + 2)];
      pdfium.FPDFText_GetCharBox(page, i, at, at + 8, at + 16, at + 24);
      const [left, right, bottom, top] = memory.HEAPF64.subarray(at >> 3, (at >> 3) + 4);
      pdfium.FPDFText_GetLooseCharBox(page, i, at);
      const [roomLeft, roomTop, roomRight, roomBottom] = memory.HEAPF32.subarray(
        at >> 2,
        (at >> 2) + 4,
      );
      const object = pdfium.FPDFText_GetTextObject(page, i);
      letters.push({
        text: letterAt(pdfium, page, i),
        box: [left, bottom, right, top],
        room: [roomLeft, roomBottom, roomRight, roomTop], // with the space around the ink
        origin,
        angle: Math.round((pdfium.FPDFText_GetCharAngle(page, i) * 180) / Math.PI) % 360,
        run: runs.get(object),
        isAdded: pdfium.FPDFText_IsGenerated(page, i) === 1, // a space or line end that is not in the file
        isInvisible: pdfium.FPDFTextObj_GetTextRenderMode(object) === INVISIBLE,
      });
    }
    pdfium.FPDFText_ClosePage(page);
    memory.wasmExports.free(at);
    return letters;
  }

  /** Has the page letters without a known meaning? A single one is mostly a bullet, so three in a row count. */
  get hasUnknownText() {
    return this.glyphs
      .map(letter => letter.text)
      .join('')
      .includes(UNKNOWN.repeat(3));
  }

  /**
   * All ways to read the drawn glyphs: { text, letters }, where letters[i] belongs to text[i]. PDFium's own
   * order goes wrong in lines that mix Urdu and English, so the lines are also put together from the places.
   */
  get readings() {
    this.knownReadings ??= [reading(this.glyphs), ...lineReadings(this.glyphs)];
    return this.knownReadings;
  }

  /** Every place of some words: [{ text, letters }]. find: see match.js. */
  search(find) {
    const matches = [];
    const taken = new Set();
    for (const { text, letters } of this.readings)
      for (const [start, end] of find(text)) {
        const found = letters.slice(start, end).filter(Boolean);
        if (found.every(letter => taken.has(letter) || !letter.text.trim())) continue;
        for (const letter of found) taken.add(letter);
        matches.push({ text: text.slice(start, end), letters: found });
      }
    return [...matches, ...this.searchSpoken(find, matches)];
  }

  /** Words that only ActualText has. Their exact place is not known, so the match gets the whole run. */
  searchSpoken(find, matches) {
    if (!this.spoken) return [];
    const known = new Map(); // run -> number of matches with an exact place
    for (const { letters } of matches)
      for (const run of runsOf(letters)) known.set(run, (known.get(run) || 0) + 1);
    const { text, letters } = reading(this.spoken);
    const more = [];
    for (const [start, end] of find(text)) {
      const found = letters.slice(start, end);
      const isNew = [...runsOf(found)].filter(run => {
        const left = known.get(run) || 0;
        known.set(run, left - 1);
        return left <= 0;
      });
      if (!isNew.length) continue;
      const wholeRuns = this.glyphs.filter(letter => isNew.includes(letter.run));
      more.push({
        text: text.slice(start, end),
        letters: [...found.filter(letter => !letter.run), ...wholeRuns],
      });
    }
    return more;
  }

  /** What stands under some marks, as complete words, in all readings. */
  textsUnder(marks) {
    const under = new Set(this.lettersUnder(marks));
    const texts = this.readings.flatMap(({ text, letters }) =>
      coveredWords(text, i => under.has(letters[i])),
    );
    if (this.spoken) {
      const runs = new Map(); // run -> [letters under a mark, all letters]
      for (const letter of this.glyphs) {
        const counts = runs.get(letter.run) || [0, 0];
        runs.set(letter.run, [counts[0] + (under.has(letter) ? 1 : 0), counts[1] + 1]);
      }
      const isCovered = ({ run, box }) => {
        const [covered, all] = runs.get(run) || [0, 1];
        return run ? covered * 2 >= all : hidden(box, marks);
      };
      const { text, letters } = reading(this.spoken);
      texts.push(...coveredWords(text, i => isCovered(letters[i])));
    }
    return [...new Set(texts)];
  }

  /** What a mark covers partly, but not enough to take it out. */
  lettersTouched(marks) {
    const touched = this.glyphs.filter(
      ({ text, box, isAdded }) => !isAdded && text.trim() && isTouched(box, over(box, marks, 0)),
    );
    return [...new Set(touched.map(({ text }) => text))];
  }

  /** How often every word stands on the page: a Map from its key, see singleWords(). */
  countWords() {
    const counts = new Map();
    for (const letters of [this.glyphs, this.spoken || []]) {
      const own = new Map();
      for (const { key } of singleWords(reading(letters).text))
        own.set(key, (own.get(key) || 0) + 1);
      for (const [key, count] of own) counts.set(key, Math.max(count, counts.get(key) || 0));
    }
    return counts;
  }

  lettersUnder(marks) {
    return this.glyphs.filter(
      ({ text, box, isAdded }) => !isAdded && text.trim() && hidden(box, over(box, marks, -1)),
    );
  }
}

function hasSpokenText(pdfium, mark) {
  const { wasmExports } = pdfium.pdfium;
  const at = wasmExports.malloc(4);
  const has = pdfium.FPDFPageObjMark_GetParamStringValue(mark, 'ActualText', 0, 0, at);
  wasmExports.free(at);
  return has;
}

function letterAt(pdfium, page, i) {
  const code = pdfium.FPDFText_GetUnicode(page, i);
  const isPrivate = code >= 0xe000 && code <= 0xf8ff; // signs of symbol fonts
  if (!code || isPrivate || pdfium.FPDFText_HasUnicodeMapError(page, i) === 1) return UNKNOWN;
  return String.fromCodePoint(code);
}

const runsOf = letters => new Set(letters.map(letter => letter?.run).filter(Boolean));

/** Text and letters side by side. A letter outside the basic plane takes two places in a string. */
function reading(letters) {
  const list = [];
  let text = '';
  for (const letter of letters) {
    text += letter.text;
    for (let i = 0; i < letter.text.length; i++) list.push(letter);
  }
  return { text, letters: list };
}

/** The words of which at least half is covered. Neighbours belong together, so whole phrases are returned. */
function coveredWords(text, isCovered) {
  const phrases = [];
  let phrase = null;
  for (const word of text.matchAll(WORD)) {
    const end = word.index + word[0].length;
    let covered = 0;
    for (let i = word.index; i < end; i++) if (isCovered(i)) covered++;
    if (covered * 2 < word[0].length) {
      phrase = null;
      continue;
    }
    if (!phrase) phrases.push((phrase = { start: word.index }));
    phrase.end = end;
  }
  return phrases.map(({ start, end }) => text.slice(start, end));
}

/* ---------- lines, put together from the places of the letters ---------- */

function lineReadings(glyphs) {
  const lines = linesOf(glyphs).map(line => ({
    line,
    orders: readingOrders(line.map(({ text }) => text)),
  }));
  const count = Math.max(0, ...lines.map(({ orders }) => orders.length));
  return Array.from({ length: count }, (_, k) =>
    reading(
      lines.flatMap(({ line, orders }) => [
        ...orders[Math.min(k, orders.length - 1)].map(i => line[i]),
        LINE_END,
      ]),
    ),
  ).map(({ text, letters }) => ({ text, letters: letters.map(l => (l.isGap ? null : l)) }));
}

const gap = text => ({ text, isGap: true });
const LINE_END = gap('\n');
const SPACE = gap(' ');
const WIDE_SPACE = gap('\t'); // between the columns of a table

/** Lines from left to right. Turned text is measured along its own direction. */
function linesOf(glyphs) {
  const placed = glyphs
    .filter(letter => !letter.isAdded && letter.text !== '\n' && letter.text !== '\r')
    .map(measured)
    .sort((a, b) => a.letter.angle - b.letter.angle || b.across - a.across);
  const lines = [];
  let line = null;
  for (const item of placed) {
    const isSame =
      line &&
      line[0].letter.angle === item.letter.angle &&
      Math.abs(line[0].across - item.across) < 0.25 * Math.max(line[0].height, item.height);
    if (!isSame) lines.push((line = []));
    line.push(item);
  }
  return lines.map(withGaps);
}

function measured(letter, index) {
  const turn = (letter.angle * Math.PI) / 180;
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  const [left, bottom, right, top] = letter.room;
  const [x, y] = letter.origin;
  const isLevel = Math.abs(sin) < Math.abs(cos);
  return {
    letter,
    index,
    across: y * cos - x * sin,
    start: x * cos + y * sin,
    width: isLevel ? right - left : top - bottom,
    height: isLevel ? top - bottom : right - left,
  };
}

function withGaps(line) {
  // Two letters in one place are one glyph, for example lam and alef. In Urdu the first one stands to the right.
  line.sort(
    (a, b) =>
      a.start - b.start || (a.index - b.index) * (/[\u0590-\u08ff]/.test(a.letter.text) ? -1 : 1),
  );
  const out = [];
  let end = line[0].start;
  for (const { letter, start, width, height } of line) {
    if (start - end > 1.2 * height) out.push(WIDE_SPACE);
    else if (start - end > 0.12 * height) out.push(SPACE);
    out.push(letter);
    end = Math.max(end, start + width);
  }
  return out;
}

/* ---------- boxes ---------- */

/** One box for each line of a match, and more when the words stand in different columns. */
export function boxesOf(letters) {
  const lines = linesOf(letters.filter(({ box }) => box[2] > box[0] && box[3] > box[1]));
  return lines.flatMap(line => {
    const groups = [[]];
    for (const letter of line)
      if (letter === WIDE_SPACE) groups.push([]);
      else if (!letter.isGap) groups[groups.length - 1].push(letter.box);
    return groups
      .filter(boxes => boxes.length)
      .map(boxes =>
        around(
          boxes.flatMap(([l, b, r, t]) => [
            [l, b],
            [r, t],
          ]),
        ),
      );
  });
}
