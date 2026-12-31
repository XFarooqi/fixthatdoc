// Tables without lines on the page: rows whose pieces of text stand in the same columns.
import { gapBetween } from './pdf-bidi.js';
import { isCutNumber, median, runsOf, textOf } from './pdf-lines.js';

const AMOUNT = /^(?:rs\.?|pkr)?[^\p{L}]*\d[^\p{L}]*$/iu; // also dates, "(5,000)" and "1,25,000/-"
const isAmount = piece => AMOUNT.test(textOf(piece).trim());
const CURRENCY = /^[-+(]?(?:rs\.?|pkr|sar|aed|usd|eur|gbp|inr|[$€£¥₨₹﷼])$/i;
const widthOf = piece => piece.x1 - piece.x0;
const overlaps = (a, b) => a.x0 < b.x1 + 1 && a.x1 > b.x0 - 1;

/** "Rs" at the left edge of a cell and "50,000.00" at its right edge are one text, as in the accounting format of Excel. */
function joinCurrency(pieces) {
  const joined = [];
  for (const piece of pieces) {
    const last = joined[joined.length - 1];
    const isValue = isAmount(piece) || /^[-\u2013]$/.test(textOf(piece).trim());
    if (!last || !isValue || !CURRENCY.test(textOf(last).trim())) {
      joined.push(piece);
      continue;
    }
    const { x0, y, size } = last;
    const items = [...last.items, ...piece.items];
    joined[joined.length - 1] = { x0, x1: piece.x1, y, size, items };
  }
  return joined;
}

const isDash = piece => /^[-\u2013\u2212]$/.test(textOf(piece).trim());
const isNumber = piece => isAmount(piece) && !/\d[-/]\d/.test(textOf(piece)); // and not a date
const isAbove = (piece, other) => piece.x0 < other.x1 && piece.x1 > other.x0;

/**
 * Is the dash at `at` in a row the minus sign of the number behind it? In the accounting format of Excel it stands at the left
 * edge of the cell. But a dash can also mean "nothing" in a column of its own, or "to" between two numbers.
 */
function isMinusSign(rows, row, at) {
  const [before, dash, number] = [row.segs[at - 1], row.segs[at], row.segs[at + 1]];
  if (!isDash(dash) || !number || !isNumber(number)) return false;
  const start = rows.findIndex(({ segs }) => segs.some(isNumber));
  const headings = rows.slice(0, start).flatMap(({ segs }) => segs);
  const hasHeading = piece => headings.some(heading => isAbove(heading, piece));
  const hasOwnHeading = headings.some(
    heading => isAbove(heading, dash) && !isAbove(heading, number),
  );
  if (hasOwnHeading && hasHeading(number)) return false;
  const others = rows.slice(start).filter(other => other !== row);
  if (others.some(({ segs }) => segs.some(piece => isNumber(piece) && isAbove(piece, dash))))
    return false;
  const isBetween = Boolean(before) && isNumber(before);
  const hasPositive = others.some(({ segs }) => {
    const place = segs.findIndex(piece => isNumber(piece) && isAbove(piece, number));
    if (place < 0 || segs.some(piece => isDash(piece) && isAbove(piece, dash))) return false;
    return !isBetween || (place > 0 && isNumber(segs[place - 1]));
  });
  return hasPositive || (!isBetween && hasHeading(number) && !hasHeading(dash));
}

/** Rows in which a minus sign that stands apart is one text with its number. */
function joinMinusSigns(rows) {
  return rows.map(row => {
    const signs = row.segs.filter((_, at) => isMinusSign(rows, row, at));
    if (!signs.length) return row;
    const segs = [];
    for (const piece of row.segs) {
      const last = segs.at(-1);
      const { x1, y, size, items } = piece;
      if (signs.includes(last))
        segs[segs.length - 1] = { x0: last.x0, x1, y, size, items: [...last.items, ...items] };
      else segs.push(piece);
    }
    return { ...row, segs };
  });
}

/** Lines from `from` on that can belong to one table: no big gap between them and no running text. */
function blockFrom(lines, from) {
  const first = lines[from].segs;
  const width = first[first.length - 1].x1 - first[0].x0;
  let last = from;
  for (let i = from + 1; i < lines.length; i++) {
    const line = lines[i];
    const gap = line.y - lines[last].y;
    if (gap > Math.max(line.size, lines[last].size) * 3.2) break;
    if (line.segs.length === 1) {
      const isText = widthOf(line.segs[0]) > 0.6 * width && !(lines[i + 1]?.segs.length > 1);
      if (isText || gap > line.size * 1.7) break;
    }
    last = i;
  }
  while (lines[last].segs.length < 2) last--;
  return lines.slice(from, last + 1);
}

/** How many pieces a full row has: the most common number, or a higher one that is still frequent. */
function fullCount(rows) {
  const counts = {};
  for (const row of rows) counts[row.segs.length] = (counts[row.segs.length] || 0) + 1;
  const frequent = Object.keys(counts).filter(count => counts[count] >= rows.length * 0.25);
  return Math.max(0, ...frequent.map(Number));
}

/** Do most pieces of a place start (x0) or end (x1) at the same x? Brackets and signs can stick out. */
function isLinedUp({ pieces }, edge) {
  const usual = median(pieces.map(piece => piece[edge]));
  const inLine = pieces.filter(piece => Math.abs(piece[edge] - usual) < 0.5);
  return inLine.length >= pieces.length * 0.7;
}

/** Spreadsheets put texts at the left edge of a column and numbers at its right edge. */
const isTextAndNumbers = (left, right) =>
  isLinedUp(left, 'x0') &&
  !isLinedUp(left, 'x1') &&
  isLinedUp(right, 'x1') &&
  !isLinedUp(right, 'x0');

/** Two neighbouring places are one column when texts reach over both, unless more rows fill them side by side. */
function isOneColumn(left, right, rows) {
  const only = (piece, place, other) => overlaps(piece, place) && !overlaps(piece, other);
  let bridges = 0;
  let sideBySide = 0;
  for (const { segs } of rows) {
    if (segs.some(piece => overlaps(piece, left) && overlaps(piece, right))) bridges++;
    else if (
      segs.some(piece => only(piece, left, right)) &&
      segs.some(piece => only(piece, right, left))
    )
      sideBySide++;
  }
  const isStray = place => place.pieces.length < 2 && !place.pieces.every(isAmount);
  if (!sideBySide && (isStray(left) || isStray(right) || isTextAndNumbers(left, right)))
    return true;
  return bridges > 0 && bridges >= sideBySide;
}

/**
 * The places where pieces stand below each other. Debit and credit, or ticks under "present" and "absent", are two places
 * although each row fills only one of them.
 */
function placesOf(pieces, rows) {
  const places = [];
  for (const piece of [...pieces].sort((a, b) => widthOf(a) - widthOf(b))) {
    const hits = places.filter(place => overlaps(piece, place));
    if (hits.length > 1) continue; // it reaches over several places
    if (!hits.length) places.push({ x0: piece.x0, x1: piece.x1, pieces: [piece] });
    for (const place of hits) {
      place.x0 = Math.min(place.x0, piece.x0);
      place.x1 = Math.max(place.x1, piece.x1);
      place.pieces.push(piece);
    }
  }
  places.sort((a, b) => a.x0 - b.x0);
  for (let i = 1; i < places.length; i++) {
    const [left, right] = [places[i - 1], places[i]];
    if (!isOneColumn(left, right, rows)) continue;
    left.x1 = right.x1;
    left.pieces.push(...right.pieces);
    places.splice(i--, 1);
  }
  return places;
}

const fitShare = (rows, columns) =>
  rows.filter(row =>
    row.segs.every(piece => columns.filter(column => overlaps(piece, column)).length < 2),
  ).length / rows.length;

/** The columns of a block as { x0, x1 }, or null when its pieces do not form any. */
function columnsOf(block) {
  const rows = block.filter(line => line.segs.length > 1);
  if (rows.length < 3) return null;
  const count = fullCount(rows);
  const full = rows.filter(row => row.segs.length === count);
  const nth = Array.from({ length: count }, (_, i) => full.map(row => row.segs[i]));
  const extents = nth.map(pieces => ({
    x0: Math.min(...pieces.map(piece => piece.x0)),
    x1: Math.max(...pieces.map(piece => piece.x1)),
  }));
  const isApart = extents.every((extent, i) => !i || extent.x0 > extents[i - 1].x1 + 1.5);
  if (isApart) {
    if (fitShare(rows, extents) < 0.6) return null;
    const lengths = block.flatMap(line => line.segs.map(piece => textOf(piece).length));
    if (count === 2 && rows.length > 4 && median(lengths) > 38) return null; // two columns of text
    return nth.flatMap(pieces => placesOf(pieces, rows));
  }
  // Rows with different empty cells: only worth it when there are amounts that could end up in the wrong column.
  const all = rows.flatMap(row => row.segs);
  const columns = placesOf(all, rows);
  const amounts = columns.filter(
    column => column.pieces.filter(isAmount).length > column.pieces.length * 0.6,
  );
  return amounts.length > 1 && fitShare(rows, columns) >= 0.8 ? columns : null;
}

/** The column that a word or piece reaches furthest into, or else the nearest one. */
function columnAt(columns, x0, x1) {
  const reach = columns.map(column => Math.min(x1, column.x1) - Math.max(x0, column.x0));
  return reach.indexOf(Math.max(...reach));
}

/** Does a new cell start with this word, although it stands close to the word before? */
function startsCell(word, before, column, usesSigns) {
  const { gap, hasSign } = gapBetween(before, word);
  if (gap > 0.5 || (usesSigns && !hasSign && gap > 0.08)) return true;
  if (column.pieces.filter(piece => Math.abs(piece.x0 - word.x) < 1).length > 1) return true;
  return AMOUNT.test(word.str) && column.pieces.filter(isAmount).length > column.pieces.length / 2;
}

/** Cuts a piece that reaches over several columns, where a cell starts. The rest stays one text over several columns. */
function cutPiece(piece, columns) {
  const items = [...piece.items].sort((a, b) => a.x - b.x);
  const usesSigns = items.some(item => item.spaceAt !== undefined); // spaces are written as signs in this line
  const parts = [{ items: [] }];
  let column = -1;
  items.forEach((item, i) => {
    const own = columnAt(columns, item.x, item.x + item.w);
    const isNext = i > 0 && own > column;
    if (isNext && startsCell(item, items[i - 1], columns[own], usesSigns)) {
      parts.push({ items: [] });
    }
    column = Math.max(column, own);
    parts[parts.length - 1].items.push(item);
  });
  return parts.map(part => ({
    x0: part.items[0].x,
    x1: Math.max(...part.items.map(item => item.x + item.w)),
    y: piece.y,
    size: piece.size,
    items: part.items,
  }));
}

/** The cells of one line, each { pieces, span }. Every word lands in some cell: nothing is dropped. */
function cellsOf(line, columns) {
  const cells = columns.map(() => ({ pieces: [], span: 1 }));
  for (const piece of line.segs) {
    const hits = columns.filter(column => overlaps(piece, column)).length;
    for (const part of hits > 1 ? cutPiece(piece, columns) : [piece]) {
      const covered = columns.flatMap((column, i) => (overlaps(part, column) ? [i] : []));
      const at = covered.length > 1 ? covered[0] : columnAt(columns, part.x0, part.x1);
      cells[at].pieces.push(part);
      if (covered.length > 1) cells[at].span = covered.length;
    }
  }
  return cells;
}

/** The place of the only filled cell, or -1. */
function loneCell(cells) {
  const filled = cells.flatMap((cell, i) => (cell.pieces.length ? [i] : []));
  return filled.length === 1 && cells[filled[0]].span === 1 ? filled[0] : -1;
}

const isBold = piece => runsOf(piece).every(run => run.b);

/**
 * Is a lone piece the rest of the text above it? In the first column it can only be when its first word had no room there:
 * "Deductions" below "House rent" is a heading of its own, and must not end up beside the amount of the house rent.
 */
function isRest(above, piece, column, isFirst) {
  const last = above[above.length - 1];
  if (!last || isBold(last) !== isBold(piece)) return false;
  const text = textOf(piece);
  if (isAmount(last)) return isCutNumber(textOf(last), text);
  if (!isFirst) return true;
  const first = piece.items[piece.rtl ? piece.items.length - 1 : 0];
  const width = Math.max(widthOf(column), widthOf(piece));
  if (widthOf(last) + first.w + piece.size * 0.2 < width) return false;
  return /^[\p{Ll}\d(]/u.test(text) || /[-,،(/&]$/.test(textOf(last));
}

/** Is most of a table read from right to left? Then its first column is the one on the right. */
const isFromRight = pieces =>
  pieces.filter(piece => runsOf(piece) && piece.rtl).length > pieces.length / 2;

/** Rows as lists of cells. Lines with a single piece can belong to the row above or below them. */
function rowsOf(block, columns) {
  const isRtl = isFromRight(block.flatMap(line => line.segs));
  const first = isRtl ? columns.length - 1 : 0;
  const steps = block
    .slice(1)
    .flatMap((line, i) =>
      line.segs.length > 1 && block[i].segs.length > 1 ? [line.y - block[i].y] : [],
    );
  const step = median(steps) || Infinity;
  const rows = [];
  let fromAbove = null; // a line that stands closer to the row below it
  block.forEach((line, i) => {
    const cells = cellsOf(line, columns);
    const at = loneCell(cells);
    const up = i ? line.y - block[i - 1].y : Infinity;
    const down = i < block.length - 1 ? block[i + 1].y - line.y : Infinity;
    if (at >= 0 && down < Math.min(up, step) * 0.9) {
      if (fromAbove) rows.push(fromAbove);
      fromAbove = cells;
      return;
    }
    const above = rows[rows.length - 1];
    const isClose = up < Math.min(down, step) * 0.9;
    if (
      at >= 0 &&
      above &&
      !fromAbove &&
      (isClose || isRest(above[at].pieces, cells[at].pieces[0], columns[at], at === first))
    ) {
      above[at].pieces.push(...cells[at].pieces);
      return;
    }
    if (fromAbove) cells.forEach((cell, k) => cell.pieces.unshift(...fromAbove[k].pieces));
    fromAbove = null;
    rows.push(cells);
  });
  if (fromAbove) rows.push(fromAbove);
  return rows;
}

/** Finds the tables in the lines of a page, as { lines, columns, rows }. */
export function borderlessTables(lines) {
  const joined = lines.map(line => ({ ...line, segs: joinCurrency(line.segs) }));
  const tables = [];
  for (let i = 0; i < lines.length; i++) {
    if (joined[i].segs.length < 2) continue;
    const block = joinMinusSigns(blockFrom(joined, i));
    const columns = columnsOf(block);
    if (!columns) continue;
    const rows = rowsOf(block, columns);
    tables.push({ lines: lines.slice(i, i + block.length), columns, rows });
    i += block.length - 1;
  }
  return tables;
}

function runsOfCell(pieces) {
  const runs = [];
  for (const piece of pieces) {
    const last = runs[runs.length - 1];
    if (last && !isCutNumber(last.x, textOf(piece))) runs.push({ x: ' ' });
    runs.push(...runsOf(piece));
  }
  return runs;
}

/** Are the texts of a column lined up at their right ends? */
function isRightAligned(rows, at, column) {
  const pieces = rows
    .map(cells => cells[at])
    .filter(cell => cell.pieces.length && cell.span === 1)
    .map(cell => cell.pieces[0]);
  const isAligned = (edge, place) => pieces.every(piece => Math.abs(piece[edge] - place) < 3);
  return isAligned('x1', column.x1) && !isAligned('x0', column.x0);
}

/** A table as a block of the document. */
export function tableBlock({ lines, columns, rows }) {
  const isRtl = isFromRight(lines.flatMap(line => line.segs));
  const edges = columns.map((column, i) =>
    i ? (columns[i - 1].x1 + column.x0) / 2 : column.x0 - 4,
  );
  edges.push(columns[columns.length - 1].x1 + 4);
  const widths = columns.map((_, i) => edges[i + 1] - edges[i]);
  const rights = columns.map((column, i) => isRightAligned(rows, i, column));
  const toCell = (cell, i) => {
    const rtl = Boolean(cell.pieces[0]?.rtl);
    const align = rights[i] && !rtl && cell.span === 1 ? 'end' : 'start';
    const paragraph = { t: 'p', runs: runsOfCell(cell.pieces), rtl, align, before: 0, after: 0 };
    return cell.span > 1 ? { blocks: [paragraph], colspan: cell.span } : { blocks: [paragraph] };
  };
  const tableRows = rows.map(cells => {
    const row = [];
    for (let i = 0; i < cells.length; i += cells[i].span) row.push(toCell(cells[i], i));
    return { cells: isRtl ? row.reverse() : row };
  });
  const isHeader = run => run.b || !run.x.trim();
  const isBoldRow = row => row.cells.every(cell => cell.blocks[0].runs.every(isHeader));
  if (tableRows.length > 1 && isBoldRow(tableRows[0])) tableRows[0].header = true;
  return {
    t: 'table',
    cols: isRtl ? widths.reverse() : widths,
    rows: tableRows,
    rtl: isRtl,
    columns: columns.map(({ x0, x1 }) => ({ x0, x1 })),
    borders: null,
    stream: true,
    _y0: lines[0].y - lines[0].size,
    _y1: lines[lines.length - 1].y + 3,
  };
}
