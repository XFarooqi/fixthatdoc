// Rows of values <-> the sheets of a workbook.
import { hasRTL } from './writing.js';
import { Warn } from './warn.js';
import { plainValue, shownText } from './cell-text.js';
import { dateOrderOf, kindOfText, numberStyleOf, typed } from './typed-values.js';
import { addressesOf } from './sheet-cells.js';
import { hiddenLines, hiddenSheets, usesDatesOf1904 } from './read-workbook.js';

export { typed };

/** What Excel can hold. */
const MOST = { rows: 1048576, columns: 16384, characters: 32767 };
/** A single value in the last corner of a sheet would make a file of 17 billion empty fields. */
const MOST_FIELDS = 2e7;
/** From 12 digits on, Excel only shows all of them with a number format. */
const LONG_NUMBER = 1e11;

const problem = (code, name) => Object.assign(new Error(code), { code, cell: name });

/** Kinds of values that stay text although somebody could expect a number or a date, and the warning for each. */
const KEPT_AS_TEXT = { date: 'textdates', unclear: 'unclearnumbers', number: 'textnumbers' };

function toCell(value, options) {
  if (typeof value === 'boolean') return { t: 'b', v: value };
  if (typeof value === 'number' && Number.isFinite(value)) {
    const isLong = Number.isInteger(value) && Math.abs(value) >= LONG_NUMBER;
    return isLong ? { t: 'n', v: value, z: '0' } : { t: 'n', v: value };
  }
  return options ? typed(value, options) : { t: 's', v: String(value) };
}

function columnWidths(rows, count) {
  const start = rows.slice(0, 500);
  return Array.from({ length: count }, (_, column) => {
    const lengths = start.map(row => Math.min(50, String(row[column] ?? '').length + 2));
    return { wch: Math.max(8, ...lengths) };
  });
}

/** Rows as a sheet of SheetJS. Texts that look like numbers or dates become such, unless `detect` is off. */
function toSheet(X, rows, { header, detect, separator }, W) {
  const ws = {};
  const columnCount = rows.reduce((most, row) => Math.max(most, row.length), 1);
  const firstRow = header ? 1 : 0;
  const style = numberStyleOf(rows.slice(firstRow), separator);
  const dateOrders = Array.from({ length: detect ? columnCount : 0 }, (_, column) =>
    dateOrderOf(rows.slice(firstRow).map(row => row[column])),
  );
  rows.forEach((row, r) =>
    row.forEach((value, c) => {
      if (value === '' || value == null) return;
      const isData = detect && r >= firstRow;
      const cell = toCell(value, isData && { style, dateOrder: dateOrders[c] });
      ws[X.utils.encode_cell({ r, c })] = cell;
      const warning = isData && cell.t === 's' && KEPT_AS_TEXT[kindOfText(value, style)];
      if (warning) W.add(warning, 1, String(value).trim());
    }),
  );
  const end = { r: Math.max(0, rows.length - 1), c: columnCount - 1 };
  ws['!ref'] = X.utils.encode_range({ s: { r: 0, c: 0 }, e: end });
  ws['!cols'] = columnWidths(rows, columnCount);
  if (header && rows.length > 1) ws['!autofilter'] = { ref: ws['!ref'] };
  return ws;
}

/** A sheet name as Excel allows it, different from all before. */
function sheetName(wanted, used) {
  const allowed = (wanted || '').replace(/[\\/?*[\]:]/g, ' ').replace(/^'|'$/g, '');
  const base = allowed.slice(0, 27).trim() || 'Sheet1';
  let name = base;
  for (let count = 2; used.has(name.toLowerCase()); count++) name = `${base} ${count}`;
  used.add(name.toLowerCase());
  return name;
}

function checkSize(rows) {
  if (rows.length > MOST.rows || rows.some(row => row.length > MOST.columns))
    throw problem('toobig');
  const isTooLong = value => typeof value === 'string' && value.length > MOST.characters;
  if (rows.some(row => row.some(isTooLong))) throw problem('longcell');
}

/** Sheets [{ name, rows, separator }] as an XLSX file: { bytes, warnings }. */
export function rowsToXlsx(X, sheets, { header = true, detect = true } = {}) {
  const wb = X.utils.book_new();
  const W = new Warn();
  const used = new Set();
  for (const { name, rows, separator } of sheets) {
    checkSize(rows);
    const ws = toSheet(X, rows, { header, detect, separator }, W);
    X.utils.book_append_sheet(wb, ws, sheetName(name, used));
  }
  // SheetJS only writes the direction for the whole workbook.
  if (hasRTL((sheets[0]?.rows[0] ?? []).join(''))) wb.Workbook = { Views: [{ RTL: true }] };
  const bytes = X.write(wb, { type: 'array', bookType: 'xlsx', compression: true });
  return { bytes: new Uint8Array(bytes), warnings: W.list() };
}

/**
 * One sheet as rows of values, from A1 to the last cell with a value. `shown`: texts as Excel shows them, otherwise plain
 * values with dates as 2026-06-05. What the user has to know is added to `W`.
 */
export function sheetRows(X, wb, name, { shown = true, W = new Warn() } = {}) {
  const ws = wb.Sheets[name];
  const options = { date1904: usesDatesOf1904(wb) };
  const rows = [];
  let width = 0;
  for (const address of addressesOf(ws)) {
    const { text, warning } = shown
      ? shownText(X.SSF, ws[address], options)
      : { text: plainValue(X.SSF, ws[address], options) };
    if (warning) W.add(warning, 1, `${name}!${address}`);
    if (text === null || text === '') continue;
    const { r, c } = X.utils.decode_cell(address);
    rows[r] ??= [];
    rows[r][c] = text;
    width = Math.max(width, c + 1);
  }
  if (rows.length * width > MOST_FIELDS) {
    const end = X.utils.encode_cell({ r: rows.length - 1, c: width - 1 });
    throw problem('farcell', `${name}!${end}`);
  }
  W.add('hiddencells', hiddenLines(ws, rows), name);
  return Array.from(rows, row =>
    Array.from({ length: width }, (_, column) => row?.[column] ?? null),
  );
}

/** The sheets of a workbook and what is wrong with it: { names, hidden, warnings }. */
export function bookInfo(wb) {
  return {
    names: wb.SheetNames.filter(name => wb.Sheets[name]),
    hidden: hiddenSheets(wb),
    warnings: new Warn().take(wb.warnings),
  };
}
