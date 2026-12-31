// The grid of a table: which cell stands where.

/** Merged cells are listed in all of their rows. When that gets too much, the rest of them is treated like normal cells. */
const MOST_PLACES = 5e6;

const byColumn = (one, other) => one.column - other.column;
const spanOf = count => Math.max(1, Math.floor(count) || 1);

/** The cells of every row from left to right: { cell, row, column, end }, with the columns as the document counts them. */
function placeCells(rows) {
  const placed = rows.map(() => []);
  let places = 0;
  rows.forEach((row, index) => {
    // At first only the merged cells that begin in the rows above are here.
    const fromAbove = [...placed[index]].sort(byColumn);
    let next = 0;
    let column = row.skip || 0;
    for (const cell of row.cells) {
      while (fromAbove[next]?.column <= column) column = Math.max(column, fromAbove[next++].end);
      // Cells never lie on top of each other, even if the document says so.
      const end = Math.min(column + spanOf(cell.colspan), fromAbove[next]?.column ?? Infinity);
      const entry = { cell, row: index, column, end };
      let height = Math.min(spanOf(cell.rowspan), rows.length - index);
      places += height;
      if (places > MOST_PLACES) height = 1;
      for (let r = index; r < index + height; r++) placed[r].push(entry);
      column = end;
    }
    placed[index].sort(byColumn);
  });
  return placed;
}

/** How many of the sorted numbers are smaller than `limit`. */
function countBelow(numbers, limit) {
  let from = 0;
  let to = numbers.length;
  while (from < to) {
    const middle = (from + to) >> 1;
    if (numbers[middle] < limit) from = middle + 1;
    else to = middle;
  }
  return from;
}

/**
 * Where the cells stand: { starts, end, rows }. Every row lists its cells from left to right as { cell, row, column, end }, where row and
 * column say where the cell begins, and end is the column after it. A cell that reaches over several rows is listed in each of them.
 *
 * Columns in which no cell begins do not count. Some pages have a cell over 999 columns, and mean the whole width of a table with
 * three. starts: for every column that counts, its number in the document. end: the number after the last column of the document.
 */
export function gridOf(rows) {
  const placed = placeCells(rows);
  const starts = new Set([0]);
  const entries = placed.flatMap((row, index) => row.filter(entry => entry.row === index));
  let last = 1;
  for (const { column, end } of entries) {
    starts.add(column);
    last = Math.max(last, end);
  }
  const sorted = [...starts].sort((one, other) => one - other);
  for (const entry of entries) {
    entry.column = countBelow(sorted, entry.column);
    entry.end = countBelow(sorted, entry.end);
  }
  return { starts: sorted, end: last, rows: placed };
}
