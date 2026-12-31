// Rows of a table that are laid out: how high they are, how they are drawn, and how they are divided between two pages.
//
// A row is { height, natural, isExact, isWhole, boxes }. `natural` is the height that it needs for itself, at least what the
// document asks for. `height` includes what merged cells need in addition. A box is a cell with its place: { cell, x, width,
// padding, borders, pieces, firstRow, lastRow }. The box of a merged cell is listed in all of its rows.
import { drawStack, gap, stackHeight } from './layout-stack.js';

/** Shading reaches a little into the next row, so that no hairline shows between two rows. */
const OVERLAP = 0.2;
/** With less room than this left, a table inside a cell is not divided. */
const LEAST_ROOM = 30;
/** Rounding errors of the heights must not send a row to the next page. */
const TOLERANCE = 0.5;

const contentHeight = box => stackHeight(box.pieces) + box.padding.t + box.padding.b;
const isMerged = box => box.firstRow !== box.lastRow;
const totalHeight = rows => rows.reduce((sum, row) => sum + row.height, 0);

/** The height of all rows of a box that begins in rows[first]. */
function boxHeight(box, rows, first) {
  let height = 0;
  let index = first;
  do height += rows[index].height;
  while (rows[index++] !== box.lastRow);
  return height;
}

/** Finds the height that a row needs for the cells that belong to it alone. */
function measureRow(row) {
  if (row.isExact) return;
  for (const box of row.boxes)
    if (!isMerged(box)) row.natural = Math.max(row.natural, contentHeight(box));
}

/** Sets the heights of rows that are measured. What a merged cell needs in addition goes to the last of its rows. */
function addMergedCells(rows) {
  for (const row of rows) row.height = row.natural;
  rows.forEach((row, index) => {
    for (const box of row.boxes) {
      if (box.firstRow !== row || !isMerged(box)) continue;
      const missing = contentHeight(box) - boxHeight(box, rows, index);
      box.lastRow.height += Math.max(0, missing);
    }
  });
}

/** Sets the heights of all rows. */
export function setHeights(rows) {
  rows.forEach(measureRow);
  addMergedCells(rows);
}

/** Sets the heights again after a change in the first row. A table can have so many rows that measuring all of them takes long. */
function renewHeights(rows) {
  measureRow(rows[0]);
  addMergedCells(rows);
}

/** Whether a row has a fixed height that hides a part of its text. */
export const isCut = ({ isExact, height, boxes }) =>
  isExact && boxes.some(box => !isMerged(box) && contentHeight(box) > height + TOLERANCE);

/* ---------- drawing ---------- */

function drawContent(display, box, { x, y, height, isExact }) {
  const { padding, pieces, width, cell, isDivided } = box;
  const free = height - padding.t - padding.b - stackHeight(pieces);
  let top = y + padding.t;
  if (free > 0.1 && !isDivided) {
    if (cell.valign === 'middle') top += free / 2;
    if (cell.valign === 'bottom') top += free;
  }
  // Word and Excel cut off what does not fit into a row of a fixed height.
  if (isExact) display.push({ k: 'clip', x, y, w: width, h: height });
  drawStack(pieces, display, x + padding.l, top);
  if (isExact) display.push({ k: 'end' });
}

/** The middle of every line stands on the edge of the cell, because the neighbour draws the same line. */
function drawBorders(display, borders, { x, y, width, height, hasTop, hasBottom }) {
  const { t: top, b: bottom, l: left, r: right } = borders;
  const draw = ({ color }, rect) => display.push({ k: 'rect', ...rect, fill: color || '000000' });
  const drawAcross = (border, at) => {
    const { w } = border;
    draw(border, { x: x - w / 2, y: at - w / 2, w: width + w, h: w });
  };
  const drawDown = (border, at) => {
    const { w } = border;
    draw(border, { x: at - w / 2, y, w, h: height });
  };
  if (top?.w && hasTop) drawAcross(top, y);
  if (bottom?.w && hasBottom) drawAcross(bottom, y + height);
  if (left?.w) drawDown(left, x);
  if (right?.w) drawDown(right, x + width);
}

/* ---------- dividing ---------- */

/** The pieces of a cell that fit into `room` points together with its padding, and the rest. */
function dividePieces({ pieces, padding }, room, isPage) {
  let used = padding.t + padding.b;
  for (const [index, piece] of pieces.entries()) {
    const space = index ? gap(pieces[index - 1], piece) : 0;
    if (used + (piece.height + space) <= room) {
      used += piece.height + space;
      continue;
    }
    const upper = pieces.slice(0, index);
    const lower = pieces.slice(index);
    // A row that should stay whole is only divided when it has a page for itself and still does not fit.
    const isDivisible = piece.split && (!piece.isWhole || (isPage && !index));
    const left = room - used - space;
    const halves = isDivisible && left > LEAST_ROOM && piece.split(left, isPage && !index);
    if (halves) {
      upper.push(halves[0]);
      lower[0] = halves[1];
    }
    return [upper, lower];
  }
  return [pieces, []];
}

/** Rows that stay together because merged cells reach over them. Most groups are a single row. */
export class RowGroup {
  /** left: where the table begins in its column. */
  constructor(rows, left) {
    this.rows = rows;
    this.left = left;
    this.height = totalHeight(rows);
    this.isWhole = rows.length > 1 || rows[0].isWhole;
  }

  draw(display, x, y) {
    let top = y;
    this.rows.forEach((row, index) => {
      this.drawRow(display, index, x + this.left, top);
      top += row.height;
    });
  }

  drawRow(display, index, left, y) {
    const row = this.rows[index];
    const { height, isExact, boxes } = row;
    for (const { cell, x, width } of boxes)
      if (cell.shade) {
        const rect = { x: left + x, y, w: width, h: height + OVERLAP };
        display.push({ k: 'rect', ...rect, fill: cell.shade });
      }
    for (const box of boxes) {
      const x = left + box.x;
      const hasTop = box.firstRow === row;
      const hasBottom = box.lastRow === row;
      if (hasTop && box.pieces.length) {
        const fullHeight = boxHeight(box, this.rows, index);
        drawContent(display, box, { x, y, height: fullHeight, isExact });
      }
      if (box.borders)
        drawBorders(display, box.borders, { x, y, width: box.width, height, hasTop, hasBottom });
    }
  }

  /**
   * Divides the group: [what fits into `room` points, the rest]. Null when nothing fits, or when nothing would be left. The
   * group itself must not be used afterwards. isPage: there is no more room than this on any page, so that even a row that should
   * stay whole has to be divided.
   */
  split(room, isPage = false) {
    if (isPage) this.limitFirstRow(room);
    const count = this.countRows(room);
    let halves = null;
    if (count) halves = this.cutBelow(count);
    else if (isPage || !this.isWhole) halves = this.cutFirstRow(room, isPage);
    if (!halves) return null;
    const [upper, lower] = halves.map(half => new RowGroup(half, this.left));
    upper.before = this.before;
    lower.after = this.after;
    return [upper, lower];
  }

  /** Gives up what no page has room for: a height that the document asks for, and the size of pictures. */
  limitFirstRow(room) {
    const [row] = this.rows;
    if (row.height <= room) return;
    for (const box of row.boxes) {
      const { t, b } = box.padding;
      const factor = Math.min(1, room / 2 / (t + b));
      if (factor < 1) box.padding = { ...box.padding, t: t * factor, b: b * factor };
      const inside = room - (t + b) * factor;
      for (const piece of box.pieces) if (piece.height > inside) piece.shrink?.(inside);
    }
    row.natural = Math.min(row.natural, room);
    renewHeights(this.rows);
    this.height = totalHeight(this.rows);
  }

  /** How many whole rows fit into `room` points. At least the last row does not count, because something has to be left. */
  countRows(room) {
    const { rows } = this;
    let count = 0;
    let height = 0;
    while (count < rows.length - 1 && height + rows[count].height <= room + TOLERANCE)
      height += rows[count++].height;
    return count;
  }

  /** Divides between two rows. Merged cells that reach over the cut go on below it. */
  cutBelow(count) {
    const upper = this.rows.slice(0, count);
    const lower = this.rows.slice(count);
    const [next] = lower;
    for (const box of next.boxes) {
      if (box.firstRow === next) continue;
      const above = upper.slice(upper.indexOf(box.firstRow));
      const [fitting, rest] = dividePieces(box, totalHeight(above), false);
      const part = { ...box, pieces: fitting, lastRow: above.at(-1), isDivided: true };
      for (const row of above) row.boxes[row.boxes.indexOf(box)] = part;
      Object.assign(box, { pieces: rest, firstRow: next, isDivided: true });
    }
    renewHeights(lower);
    return [upper, lower];
  }

  /** Divides the first row. Null when no cell has anything that fits, or when everything fits. */
  cutFirstRow(room, isPage) {
    const [row] = this.rows;
    const parts = row.boxes.map(box => dividePieces(box, room, isPage));
    const hasPieces = side => parts.some(part => part[side].length);
    if (!hasPieces(0) || !hasPieces(1)) return null;
    const above = { ...row };
    above.boxes = row.boxes.map((box, index) => ({
      ...box,
      pieces: parts[index][0],
      firstRow: above,
      lastRow: above,
      isDivided: true,
    }));
    if (!row.isExact) above.natural = 0;
    measureRow(above);
    above.height = row.isExact ? room : Math.min(room, above.natural);
    row.boxes.forEach((box, index) =>
      Object.assign(box, { pieces: parts[index][1], isDivided: true }),
    );
    // A fixed height goes on below the cut. Otherwise the row is as high there as what is left of its cells.
    row.natural = row.isExact ? Math.max(1, row.natural - room) : 0;
    renewHeights(this.rows);
    return [[above], this.rows];
  }
}
