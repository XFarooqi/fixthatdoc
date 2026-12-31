// Checks a page after it was read: is there print in no word, and does a second look find more? So a number that is missing in
// a table gets reported and is not just absent.
import { lineTurn } from './ocr-layer.js';
import { darkGrid } from './ocr-picture.js';

/** Connected cells for which `isPart` is true, as boxes with their number of cells and their average tone. */
function spotsOf({ columns, rows, tone }, isPart) {
  const seen = new Uint8Array(columns * rows);
  const spots = [];
  const open = [];
  for (let start = 0; start < seen.length; start++) {
    if (seen[start] || !isPart(start)) continue;
    seen[start] = 1;
    open.push(start);
    const box = {
      left: columns,
      right: 0,
      top: rows,
      bottom: 0,
      cells: 0,
      tone: 0,
    };
    while (open.length) {
      const cell = open.pop();
      const column = cell % columns;
      const row = (cell - column) / columns;
      box.cells++;
      box.tone += tone[cell];
      box.left = Math.min(box.left, column);
      box.right = Math.max(box.right, column);
      box.top = Math.min(box.top, row);
      box.bottom = Math.max(box.bottom, row);
      for (let r = Math.max(0, row - 1); r <= Math.min(rows - 1, row + 1); r++)
        for (let c = Math.max(0, column - 1); c <= Math.min(columns - 1, column + 1); c++) {
          const next = r * columns + c;
          if (seen[next] || !isPart(next)) continue;
          seen[next] = 1;
          open.push(next);
        }
    }
    spots.push({ ...box, tone: box.tone / box.cells });
  }
  return spots;
}

const isGood = word => word.conf >= 80;
const isPoor = word => word.conf < 60;

const middleOf = numbers => [...numbers].sort((a, b) => a - b)[Math.floor(numbers.length / 2)];

const FRAME = 2; // cells

/** The share of dark cells in a narrow frame around a spot. */
function darknessAround({ columns, rows, dark }, { left, right, top, bottom }) {
  const lastRow = Math.min(rows - 1, bottom + FRAME);
  const lastColumn = Math.min(columns - 1, right + FRAME);
  let count = 0;
  let total = 0;
  for (let row = Math.max(0, top - FRAME); row <= lastRow; row++)
    for (let column = Math.max(0, left - FRAME); column <= lastColumn; column++) {
      if (row >= top && row <= bottom && column >= left && column <= right) continue;
      total++;
      count += dark[row * columns + column];
    }
  return total ? count / total : 0;
}

/** A photo or a logo: larger than letters and mostly dark. A table is large too, but consists of thin lines. */
const isPicture = ({ left, right, top, bottom, cells }, letter) => {
  const width = right - left + 1;
  const height = bottom - top + 1;
  return width > letter * 4 && height > letter * 4 && cells > width * height * 0.4;
};

/** The height of a tall letter in cells. The recogniser's own boxes are up to twice as high on a blurred page. */
function letterCells({ step }, darkSpots, lines) {
  const goodWords = lines.flatMap(line => line.words.filter(isGood));
  const isRead = ({ left, right, top, bottom }) => {
    const x = ((left + right + 1) / 2) * step;
    const y = ((top + bottom + 1) / 2) * step;
    return goodWords.some(
      word => x > word.x && x < word.x + word.w && y > word.y && y < word.y + word.h,
    );
  };
  const heightOf = ({ top, bottom }) => bottom - top + 1;
  const isMoreThanGrain = spot => heightOf(spot) > 4;
  const candidates = darkSpots.filter(isMoreThanGrain);
  const readSpots = candidates.filter(isRead);
  const heights = (readSpots.length > 5 ? readSpots : candidates).map(heightOf);
  return heights.sort((a, b) => a - b)[Math.floor(heights.length * 0.75)];
}

/** The height of a tall letter in pixels. */
export function letterHeight(picture, lines) {
  const grid = darkGrid(picture);
  const darkSpots = spotsOf(grid, cell => grid.dark[cell]);
  return letterCells(grid, darkSpots, lines) * grid.step;
}

/** The dark cells of a row that stand together somewhere between two columns: [first, last], or nothing. */
function darkRun({ columns, rows, dark }, row, from, to) {
  if (row < 0 || row >= rows) return undefined;
  const isDark = column => column >= 0 && column < columns && dark[row * columns + column] === 1;
  let first = from;
  while (first <= to && !isDark(first)) first++;
  if (first > to) return undefined;
  let last = first;
  while (isDark(first - 1)) first--;
  while (isDark(last + 1)) last++;
  return [first, last];
}

/** A piece of a broken upright line can have the size of a letter, but the line goes on right above or below it. */
function isPieceOfLine(grid, { left, right, top, bottom }, letter) {
  const isNarrow = run => run && run[1] - run[0] < letter * 0.35;
  const goesOn = (edge, direction) => {
    const end = darkRun(grid, edge, left, right);
    return (
      isNarrow(end) &&
      [2, 3, 4].some(gap => isNarrow(darkRun(grid, edge + direction * gap, end[0] - 1, end[1] + 1)))
    );
  };
  return goesOn(top, -1) || goesOn(bottom, 1);
}

/** Letters, or several joined letters, that lie in no word: [{ x, y }] in pixels of the picture. `lines`: what was read. */
export function unreadPrint(picture, lines) {
  const grid = darkGrid(picture);
  const { step, columns } = grid;
  const words = lines.flatMap(line => line.words);
  const darkSpots = spotsOf(grid, cell => grid.dark[cell]);
  const letter = letterCells(grid, darkSpots, lines);
  if (!letter) return [];
  const isLetterSized = ({ left, right, top, bottom, cells }) => {
    const width = right - left + 1;
    const height = bottom - top + 1;
    if (height < letter * 0.5 || height > letter * 1.6 || width < letter * 0.12) return false;
    // Joined letters, as in Arabic script or on a blurred page, make one wide spot. A box is as wide, but hollow.
    return width < letter * 2.5 || (width < letter * 15 && cells > width * height * 0.3);
  };

  const covered = new Uint8Array(grid.dark.length);
  const margin = Math.ceil(letter * 0.3);
  for (const { x, y, w, h } of words)
    for (
      let row = Math.max(0, Math.floor(y / step) - margin);
      row <= Math.min(grid.rows - 1, (y + h) / step + margin);
      row++
    )
      covered.fill(
        1,
        row * columns + Math.max(0, Math.floor(x / step) - margin),
        row * columns + Math.min(columns, Math.ceil((x + w) / step) + margin),
      );
  const isUnread = ({ left, right, top, bottom }) =>
    !covered[Math.round((top + bottom) / 2) * columns + Math.round((left + right) / 2)];

  const pictures = darkSpots.filter(spot => isPicture(spot, letter));
  const isOutside = ({ left, right, top, bottom }) =>
    !pictures.some(
      picture =>
        right > picture.left - letter &&
        left < picture.right + letter &&
        bottom > picture.top - letter &&
        top < picture.bottom + letter,
    );
  const letterSpots = darkSpots.filter(isLetterSized);
  const readTones = letterSpots.filter(spot => !isUnread(spot)).map(spot => spot.tone);
  // Grain, the edge of a shadow and the shading of a photo also leave spots, but paler ones than the print that was read.
  const palest = (middleOf(readTones) ?? 0.3) + 0.15;
  const print = letterSpots
    .filter(spot => spot.tone < palest)
    .filter(spot => !isPieceOfLine(grid, spot, letter));
  const lightPrint = spotsOf(grid, cell => !grid.dark[cell])
    .filter(isLetterSized)
    .filter(spot => spot.tone > 0.82 && darknessAround(grid, spot) > 0.6);
  return [...print, ...lightPrint]
    .filter(isUnread)
    .filter(isOutside)
    .map(({ left, right, top, bottom }) => ({
      x: ((left + right + 1) / 2) * step,
      y: ((top + bottom + 1) / 2) * step,
    }));
}

/** How much of the smaller of two boxes lies in the other, 0 to 1. */
function overlap(a, b) {
  const across = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const down = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return across > 0 && down > 0 ? (across * down) / Math.min(a.w * a.h, b.w * b.h) : 0;
}

const centreX = box => box.x + box.w / 2;
const centreY = box => box.y + box.h / 2;

/** Puts a word right after its neighbour on the side where the line starts. */
function putInPlace(words, word) {
  const isRightToLeft = words[0].x > words[words.length - 1].x;
  const distance = other =>
    isRightToLeft ? centreX(other) - centreX(word) : centreX(word) - centreX(other);
  let neighbour = -1;
  words.forEach((other, i) => {
    const isNearer = neighbour < 0 || distance(other) < distance(words[neighbour]);
    if (distance(other) > 0 && isNearer) neighbour = i;
  });
  words.splice(neighbour + 1, 0, word);
}

/** Puts a word into the level line at its height, or into a new line between the others. */
function insert(lines, word) {
  const isAtHeight = line =>
    Math.abs(centreY(line) - centreY(word)) < Math.min(line.h, word.h) / 2 && !lineTurn(line);
  const row = lines.find(isAtHeight);
  if (!row) {
    const { x, y, w, h } = word;
    const below = lines.findIndex(line => centreY(line) > centreY(word));
    lines.splice(below < 0 ? lines.length : below, 0, { x, y, w, h, words: [word] });
    return;
  }
  putInPlace(row.words, word);
  const right = Math.max(row.x + row.w, word.x + word.w);
  row.x = Math.min(row.x, word.x);
  row.w = right - row.x;
}

/** Whether a page deserves another look: print was left out, or several words were hardly readable. */
export const needsAnotherLook = (lines, unread) =>
  unread.length > 0 || lines.flatMap(line => line.words).filter(isPoor).length > 1;

/** Words of another look together with the poor words they lie over: [{ before, after }]. */
function groupsOf(poorWords, nextWords) {
  let groups = [];
  for (const word of nextWords) {
    const before = poorWords.filter(poor => overlap(word, poor) > 0.3);
    const isTouched = group => group.before.some(poor => before.includes(poor));
    const touched = groups.filter(isTouched);
    groups = groups.filter(group => !isTouched(group));
    groups.push({
      before: [...new Set([...before, ...touched.flatMap(group => group.before)])],
      after: [...touched.flatMap(group => group.after), word],
    });
  }
  return groups;
}

/** The average confidence of some words, where a long word counts for more than a short one. */
function confidenceOf(words) {
  const letters = words.reduce((sum, word) => sum + word.text.length, 0);
  return words.reduce((sum, word) => sum + word.conf * word.text.length, 0) / letters;
}

/** The lines together with what another look found where nothing was read before, or only something hardly readable. */
export function withAnotherLook(lines, nextLines, unread) {
  const words = lines.flatMap(line => line.words);
  const isKept = word => !isPoor(word);
  const nextWords = nextLines
    .flatMap(line => line.words)
    .filter(word => !words.some(other => isKept(other) && overlap(word, other) > 0.3));
  const isMissing = word =>
    unread.some(
      ({ x, y }) => x > word.x && x < word.x + word.w && y > word.y && y < word.y + word.h,
    );
  const isBetter = ({ before, after }) =>
    before.length
      ? after.some(isGood) && confidenceOf(after) > confidenceOf(before) + 20
      : after.every(word => isKept(word) && isMissing(word));

  const better = groupsOf(words.filter(isPoor), nextWords).filter(isBetter);
  const replaced = new Set(better.flatMap(group => group.before));
  const result = lines
    .map(line => ({ ...line, words: line.words.filter(word => !replaced.has(word)) }))
    .filter(line => line.words.length);
  for (const { before, after } of better)
    for (const word of after) {
      // It may be only a part of what stands there ("5/06/2026" of "05/06/2026"), however sure the recogniser is.
      const isUncertain = before.length > 0 || !isGood(word) || /\d/.test(word.text);
      insert(result, isUncertain ? { ...word, doubt: { why: 'another look' } } : word);
    }
  return result;
}
