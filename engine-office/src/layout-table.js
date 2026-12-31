// Tables: how wide the columns are, and what is in each cell.
import { gridOf } from './layout-grid.js';
import { paragraphWidths } from './layout-paragraph.js';
import { RowGroup, isCut, setHeights } from './layout-rows.js';

const CELL_PADDING = { t: 2, r: 5.4, b: 2, l: 5.4 };
const NARROWEST_COLUMN = 4;
/** How far a table may reach over the text beside it: Word lets the borders of a table stand in the margin. */
const TOLERANCE = 12;

const paddingOf = (table, cell) => cell.pad || table.pad || CELL_PADDING;
const sum = numbers => numbers.reduce((total, number) => total + number, 0);

/* ---------- widths ---------- */

/** What the content of a cell asks for. The result is kept, because a table inside a cell is measured for every table around it. */
async function contentWidths(cell, context) {
  const { measured, pause } = context;
  if (measured.has(cell)) return measured.get(cell);
  const widths = { min: 0, max: 0 };
  for (const block of cell.blocks) {
    let found = widths;
    if (block.t === 'p') found = paragraphWidths(block, context);
    if (block.t === 'table') {
      const { min, max } = await columnLimits(block, gridOf(block.rows), context);
      const indent = Math.max(0, block.indent || 0);
      found = { min: sum(min) + indent, max: sum(max) + indent };
    }
    widths.min = Math.max(widths.min, found.min);
    widths.max = Math.max(widths.max, found.max);
  }
  await pause();
  measured.set(cell, widths);
  return widths;
}

/** Makes the columns of a cell wide enough for `wanted` points. Under a merged cell all of them grow by the same amount. */
function widen(widths, column, count, wanted) {
  if (count === 1) {
    widths[column] = Math.max(widths[column], wanted);
    return;
  }
  const missing = wanted - sum(widths.slice(column, column + count));
  if (missing <= 0) return;
  for (let c = column; c < column + count; c++) widths[c] += missing / count;
}

/** The narrowest and the widest useful width of every column: { min, max }. */
async function columnLimits(table, grid, context) {
  const min = grid.starts.map(() => NARROWEST_COLUMN);
  const max = grid.starts.map(() => NARROWEST_COLUMN);
  const merged = [];
  const measure = async ({ cell, column, end }) => {
    const padding = paddingOf(table, cell);
    const widths = await contentWidths(cell, context);
    const count = end - column;
    widen(min, column, count, widths.min + (padding.l + padding.r + 1));
    widen(max, column, count, widths.max + (padding.l + padding.r + 1));
  };
  for (const [index, row] of grid.rows.entries())
    for (const entry of row) {
      if (entry.row !== index) continue;
      if (entry.end - entry.column > 1) merged.push(entry);
      else await measure(entry);
    }
  // Merged cells come last. They only add what the cells above and below them have not asked for already.
  for (const entry of merged) await measure(entry);
  return { min, max };
}

/** Widths between the narrowest and the widest ones, so that the table fits into `width`. */
function chooseWidths({ min, max }, width, isFull) {
  const narrowest = sum(min);
  const widest = sum(max);
  if (widest <= width) return isFull ? max.map(column => (column * width) / widest) : max;
  if (narrowest >= width) return min.map(column => (column * width) / narrowest);
  const share = (width - narrowest) / (widest - narrowest);
  return min.map((column, index) => column + (max[index] - column) * share);
}

/** The widths of the columns as the document gives them, or null when it does not say enough. */
function givenWidths(cols, { starts, end }) {
  if (!cols || cols.length <= starts.at(-1) || !cols.every(column => column > 0)) return null;
  return starts.map((start, index) => sum(cols.slice(start, starts[index + 1] ?? end)));
}

/** Where the table and its columns stand: { left, width, edges }. The edges are measured from the start of the table. */
async function frameOf(table, grid, width, context) {
  const { cols, align, rtl, full, allowOverflow } = table;
  const { left: beyondLeft, right: beyondRight } = context.overhang;
  const indent = table.indent || 0;
  let widths = givenWidths(cols, grid);
  const isGiven = Boolean(widths);
  if (!isGiven) {
    const limits = await columnLimits(table, grid, context);
    // The indent gives way when it does not leave enough room for the words.
    const room = Math.max(width - indent, Math.min(width, sum(limits.min)));
    widths = chooseWidths(limits, room, full);
  }
  let total = sum(widths);
  if (total > width + TOLERANCE && !allowOverflow) {
    widths = widths.map(column => (column * width) / total);
    total = width;
  }
  let left = rtl ? width - total - indent : indent;
  if (align === 'center') left = (width - total) / 2;
  if (align === 'right') left = width - total;
  if (!allowOverflow) {
    // A large indent must not push the table off the paper. Only a table with widths of its own can reach into the margin.
    const beyond = isGiven ? Math.max(TOLERANCE, beyondRight) : 0;
    left = Math.min(left, width + beyond - total);
    left = Math.max(left, -Math.max(TOLERANCE, beyondLeft));
  }
  const edges = [0];
  for (const column of widths) edges.push(edges.at(-1) + column);
  return { left, width: total, edges };
}

/* ---------- rows ---------- */

/** The cells of the table with their place and their content, row by row. */
async function fillRows(table, grid, frame, context, layOutBlocks) {
  const { edges, width: tableWidth } = frame;
  const rows = table.rows.map(({ minH, exactH, cantSplit, header }) => ({
    natural: exactH || Math.max(minH || 0, 1),
    isExact: Boolean(exactH),
    // Like Word, which would otherwise show text that the fixed height hides.
    isWhole: Boolean(cantSplit || exactH),
    isHead: Boolean(header),
    boxes: [],
  }));
  const boxes = new Map();
  for (const [index, entries] of grid.rows.entries()) {
    for (const entry of entries) {
      const { cell, column } = entry;
      if (entry.row === index) {
        const end = edges[entry.end];
        const width = end - edges[column];
        const padding = paddingOf(table, cell);
        const room = Math.max(NARROWEST_COLUMN, width - padding.l - padding.r);
        boxes.set(entry, {
          cell,
          x: table.rtl ? tableWidth - end : edges[column],
          width,
          padding,
          borders: cell.borders || table.borders,
          pieces: await layOutBlocks(cell.blocks, room, {
            ...context,
            overhang: { left: padding.l, right: padding.r },
            isCell: true,
          }),
          firstRow: rows[index],
        });
      }
      const box = boxes.get(entry);
      box.lastRow = rows[index];
      rows[index].boxes.push(box);
    }
    await context.pause();
  }
  setHeights(rows);
  context.warnings.add('cutrows', rows.filter(isCut).length);
  return rows;
}

/** Rows that a merged cell connects form one group. */
function groupsOf(rows, left) {
  const groups = [];
  let group = [];
  for (const [index, row] of rows.entries()) {
    group.push(row);
    const next = rows[index + 1];
    if (next?.boxes.some(box => box.firstRow !== next)) continue;
    groups.push(new RowGroup(group, left));
    group = [];
  }
  return groups;
}

/**
 * The rows at the top that are marked as the head of the table, as groups of their own. They are drawn again on every page on which
 * the table goes on. A cell that reaches from the head into the rows below it ends with the head there.
 */
function repeatedHead(rows, left) {
  const count = rows.findIndex(row => !row.isHead);
  const copies = new Map();
  const head = rows.slice(0, Math.max(0, count)).map(row => {
    const copy = { ...row };
    copy.boxes = row.boxes.map(box => {
      if (!copies.has(box)) copies.set(box, { ...box, firstRow: copy });
      return Object.assign(copies.get(box), { lastRow: copy });
    });
    return copy;
  });
  setHeights(head);
  return groupsOf(head, left);
}

/** The rows of a table in a column of this width. context: see layOutParagraph. */
export async function layOutTable(table, width, context, layOutBlocks) {
  if (!table.rows.length) return [];
  const grid = gridOf(table.rows);
  const frame = await frameOf(table, grid, width, context);
  const rows = await fillRows(table, grid, frame, context, layOutBlocks);
  const headRows = repeatedHead(rows, frame.left);
  const groups = groupsOf(rows, frame.left);
  for (const group of groups) {
    const [first, last] = [group.rows[0], group.rows.at(-1)];
    group.keepWithNext = last.isHead;
    if (!first.isHead) group.headRows = headRows;
    else if (headRows.length) group.isWhole = true;
  }
  groups[0].before = table.before || 0;
  groups.at(-1).after = table.after || 0;
  return groups;
}
