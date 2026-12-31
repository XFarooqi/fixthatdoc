// XLSX, XLS, XLSB and ODS -> tables of the document model, ready for paper. SheetJS reads the values, the look of the cells
// comes from the file itself.
import { hasRTL } from './writing.js';
import { Warn } from './warn.js';
import { shownCell } from './cell-text.js';
import { isSymbolFont } from './symbol-fonts.js';
import { addressesOf } from './sheet-cells.js';
import {
  hiddenLines,
  hiddenSheets,
  readWorkbook,
  usesDatesOf1904,
  warnOfExtras,
} from './read-workbook.js';

const DEFAULTS = {
  /** The result of readWorkbook, when the file is already open. */
  workbook: undefined,
  paper: { w: 595.3, h: 841.9 },
  /** 'auto': on more pages when it would get too small, 'width': always one page wide, 'none': for a result without pages. */
  fit: 'auto',
  gridlines: true,
  /** The names of the sheets to read. Without it, all that are not hidden. */
  sheets: undefined,
  /** Whether to stop after the first sheet that is not empty. */
  onlyFirst: false,
  /** Whether only the print area set in Excel is read. */
  printAreas: true,
  maxRows: 20000,
};

/** Smaller than this, a wide sheet continues on more pages. Its size is then SPLIT_SCALE. */
const SMALLEST_SCALE = 0.55;
const SPLIT_SCALE = 0.8;
const MARGINS = { mt: 42, mb: 42, ml: 36, mr: 36, fd: 20 };
const GRID_LINE = { w: 0.25, color: 'D0D0D0' };
const NOTE_GREY = '808080';

/** Excel counts widths in digits of 7 pixels, and 4 pixels are 3 points. */
const PIXELS_PER_DIGIT = 7;
const POINTS_PER_PIXEL = 0.75;
const STANDARD_WIDTH = 64;
const STANDARD_HEIGHT = 15;
const STANDARD_SIZE = 11;

/** Fills and borders further away from the last text than this are leftovers and not part of the table. */
const LARGEST_GAP = { rows: 100, columns: 26 };
/** More cells than this only happen when a stray value stands in the last corner of the sheet. */
const MOST_CELLS = 4e6;
/** More frozen rows than this are not a header that is worth repeating on each page. */
const MOST_HEADER_ROWS = 8;

const EMPTY = { text: '', style: {} };
const keyOf = (r, c) => `${r},${c}`;

/** The cells that have a text, a fill or a border: cells[row][column]. Rows and columns can be missing. */
function readCells({ XLSX, wb }, ws) {
  const options = { date1904: usesDatesOf1904(wb) };
  const cells = [];
  for (const address of addressesOf(ws)) {
    const { r, c } = XLSX.utils.decode_cell(address);
    const { look: style = {}, t: type } = ws[address];
    const shown = shownCell(XLSX.SSF, ws[address], options);
    const isStyled = Boolean(style.fill || Object.values(style.border ?? {}).some(Boolean));
    if (!shown.text && !shown.warning && !isStyled) continue;
    cells[r] ??= [];
    cells[r][c] = { ...shown, address, style, type };
  }
  return cells;
}

function openSheet(book, name) {
  const ws = book.wb.Sheets[name];
  return { ...ws['!look'], name, ws, cells: readCells(book, ws) };
}

/** The ranges of a defined name of Excel, such as Sales!$A$1:$C$9. "$A:$C" has no rows, "$1:$9" no columns. */
function namedRanges({ XLSX, wb }, name, sheetName) {
  const sheet = wb.SheetNames.indexOf(sheetName);
  const defined = wb.Workbook?.Names?.find(entry => entry.Name === name && entry.Sheet === sheet);
  const ranges = (defined?.Ref ?? '').matchAll(/!\$?([A-Z]*)\$?(\d*):\$?([A-Z]*)\$?(\d*)/g);
  return Array.from(ranges, ([, left, top, right, bottom]) => ({
    s: { r: top ? top - 1 : 0, c: left ? XLSX.utils.decode_col(left) : 0 },
    e: { r: bottom ? bottom - 1 : Infinity, c: right ? XLSX.utils.decode_col(right) : Infinity },
  }));
}

const isInside = ({ s, e }, r, c) => r >= s.r && r <= e.r && c >= s.c && c <= e.c;

/** The first and the last used place. Places without a text only count while they are close to the others. */
function usedPart(places, largestGap) {
  const sorted = [...places].sort(([a], [b]) => a - b);
  let last;
  for (const [place, hasText] of sorted)
    if (hasText || last === undefined || place - last <= largestGap) last = place;
  return [sorted[0]?.[0], last];
}

/** The used part of an area as { s, e }, and the numbers of the rows with a text after the last one that is allowed. */
function usedRange({ cells }, area, maxRows) {
  const rows = new Map();
  cells.forEach((row, r) => {
    const inside = row.filter((_, c) => isInside(area, r, c));
    if (inside.length)
      rows.set(
        r,
        inside.some(cell => cell.text),
      );
  });
  if (!rows.size) return undefined;
  const end = rows.keys().next().value + maxRows;
  const [firstRow, lastRow] = usedPart(
    [...rows].filter(([r]) => r < end),
    LARGEST_GAP.rows,
  );
  const columns = new Map();
  for (let r = firstRow; r <= lastRow; r++)
    cells[r]?.forEach((cell, c) => {
      if (isInside(area, r, c)) columns.set(c, columns.get(c) || Boolean(cell.text));
    });
  const [firstColumn, lastColumn] = usedPart(columns, LARGEST_GAP.columns);
  return {
    s: { r: firstRow, c: firstColumn },
    e: { r: lastRow, c: lastColumn },
    missing: [...rows].flatMap(([r, hasText]) => (r >= end && hasText ? [r] : [])),
  };
}

/** The numbers from `first` to `last` without those that are hidden in Excel. */
function visible(settings, first, last) {
  const all = Array.from({ length: last - first + 1 }, (_, place) => first + place);
  return all.filter(place => !settings?.[place]?.hidden);
}

const isNumber = cell => cell.type === 'n';
/** Phone, card and ID numbers are texts, but have to stay on one line like numbers. */
const isLongNumber = text =>
  /^[-+\d\s()./]+$/.test(text) && /^\d{5,20}$/.test(text.replace(/\D/g, ''));
const staysOnOneLine = cell => isNumber(cell) || isLongNumber(cell.text);
const sizeOf = cell => cell.style.font?.size || STANDARD_SIZE;
/** About the width of a text in points. */
const textWidth = cell => cell.text.length * sizeOf(cell) * 0.5;
/** A single word that is a little too long for its cell gets smaller. It is only broken when it would get too small. */
const isShrinkableWord = (cell, room) => !/\s/.test(cell.text) && textWidth(cell) * 0.65 <= room;

/** About the width of a number in points. Digits are half as wide as they are high, commas and points a quarter. */
function numberWidth(cell) {
  const digits = cell.text.replace(/[.,:\s]/g, '').length;
  return (digits * 0.56 + (cell.text.length - digits) * 0.28) * sizeOf(cell);
}

/** The widths of the columns in points, by their number. */
function columnWidths(sheet, columns, rows, merged) {
  const { ws, defaultWidth } = sheet;
  const widths = new Map();
  for (const c of columns) {
    // Not the pixels of SheetJS: it keeps its scale from file to file, and an XLS doubles it.
    const { width = defaultWidth, wch } = ws['!cols']?.[c] ?? {};
    const pixels = width
      ? width * PIXELS_PER_DIGIT
      : wch
        ? wch * PIXELS_PER_DIGIT + 5
        : STANDARD_WIDTH;
    widths.set(c, pixels * POINTS_PER_PIXEL);
  }
  // Excel shows ##### when a number is too long for its column. Here it gets smaller, and the column wider when that is not enough.
  for (const r of rows)
    sheet.cells[r]?.forEach((cell, c) => {
      if (!widths.has(c) || !cell.text || !staysOnOneLine(cell) || merged.has(keyOf(r, c))) return;
      widths.set(c, Math.max(widths.get(c), numberWidth(cell) * 0.65 + 5));
    });
  return widths;
}

/** Merged cells by the address of every visible cell in them. Of each, only the rows and columns that are not hidden count. */
function mergedCells({ ws }, rows, columns) {
  const merged = new Map();
  const isVisibleRow = new Set(rows);
  const isVisibleColumn = new Set(columns);
  const between = (from, to, first, last, isVisible) => {
    const places = [];
    for (let place = Math.max(from, first); place <= Math.min(to, last); place++)
      if (isVisible.has(place)) places.push(place);
    return places;
  };
  for (const { s, e } of ws['!merges'] ?? []) {
    const inRows = between(s.r, e.r, rows[0], rows.at(-1), isVisibleRow);
    const inColumns = between(s.c, e.c, columns[0], columns.at(-1), isVisibleColumn);
    const area = { s, e, rows: inRows, columns: inColumns };
    for (const r of inRows) for (const c of inColumns) merged.set(keyOf(r, c), area);
  }
  return merged;
}

/** Columns in groups that each fit on a page, and the scale of the table: { groups, scale }. */
function fitColumns(columns, widths, room, fit) {
  const total = columns.reduce((sum, c) => sum + widths.get(c), 0);
  const scale = fit === 'none' ? 1 : Math.min(1, room / total);
  if (fit !== 'auto' || scale >= SMALLEST_SCALE) return { groups: [columns], scale };
  const groups = [[]];
  let used = 0;
  for (const c of columns) {
    const width = widths.get(c) * SPLIT_SCALE;
    if (used + width > room && groups.at(-1).length) {
      groups.push([]);
      used = 0;
    }
    groups.at(-1).push(c);
    used += width;
  }
  return { groups, scale: SPLIT_SCALE };
}

const ALIGNMENTS = {
  left: 'left',
  right: 'right',
  center: 'center',
  centerContinuous: 'center',
  justify: 'justify',
  distributed: 'justify',
};

function alignmentOf(cell, rtl) {
  const wanted = ALIGNMENTS[cell.style.h];
  if (wanted) return wanted;
  if (isNumber(cell)) return 'right';
  if (cell.type === 'b' || cell.type === 'e') return 'center';
  return rtl || hasRTL(cell.text) ? 'start' : 'left';
}

function paragraphOf(cell, room, { scale, sheet: { rtl } }) {
  const { font = {} } = cell.style;
  const size = sizeOf(cell) * scale;
  const look = {
    size,
    font: isSymbolFont(font.font) ? undefined : font.font,
    color: cell.color ?? font.color,
  };
  for (const name of ['b', 'i', 'u', 's']) if (font[name]) look[name] = true;
  const runs = cell.text.split(/\r?\n/).map(line => ({ ...look, x: line }));
  const paragraph = {
    t: 'p',
    runs: runs.flatMap((run, place) => (place ? [{ br: 'line', size }, run] : [run])),
    align: alignmentOf(cell, rtl),
    line: { mult: 1 },
    fit: staysOnOneLine(cell) || isShrinkableWord(cell, room),
  };
  if (rtl && !hasRTL(cell.text)) {
    paragraph.rtl = false;
    if (paragraph.align === 'start') paragraph.align = 'right';
  }
  return paragraph;
}

/** The lines around a cell. A merged cell has the right and bottom lines of its last one. */
function bordersOf({ style }, lastCell, { gridlines, rtl }) {
  const own = { ...style.border };
  own.r = lastCell?.style.border?.r || own.r;
  own.b = lastCell?.style.border?.b || own.b;
  const line = side => own[side] || (gridlines ? GRID_LINE : null);
  const borders = { t: line('t'), b: line('b'), l: line('l'), r: line('r') };
  return rtl ? { ...borders, l: borders.r, r: borders.l } : borders;
}

/** In Excel, a long text runs over the empty cells beside it. This is how many columns it needs. */
function columnsForText(cell, r, place, { sheet, columns, widths, merged, scale }) {
  if (!cell.text || cell.style.wrap || staysOnOneLine(cell) || cell.text.includes('\n')) return 1;
  const needed = textWidth(cell) * scale + 4;
  let width = widths.get(columns[place]) * scale;
  let count = 1;
  while (width < needed && place + count < columns.length) {
    const next = columns[place + count];
    if (sheet.cells[r]?.[next] || merged.has(keyOf(r, next))) break;
    width += widths.get(next) * scale;
    count++;
  }
  return count;
}

const VERTICAL = { center: 'middle', top: 'top' };
const SIDE_PADDING = 2.5;

function tableCell(cell, { colspan, rowspan, room, lastCell }, table) {
  const { sheet, gridlines } = table;
  return {
    blocks: [paragraphOf(cell, room, table)],
    colspan,
    rowspan,
    shade: cell.style.fill,
    borders: bordersOf(cell, lastCell, { gridlines, rtl: sheet.rtl }),
    valign: VERTICAL[cell.style.v] ?? 'bottom',
    pad: { t: 1.2, b: 1.2, l: SIDE_PADDING + (cell.style.indent || 0) * 6, r: SIDE_PADDING },
  };
}

function tableRow(r, table) {
  const { sheet, columns, widths, merged, scale } = table;
  const cells = [];
  let place = 0;
  while (place < columns.length) {
    const c = columns[place];
    const area = merged.get(keyOf(r, c));
    const isCovered = area && (area.rows[0] !== r || area.columns[0] !== c);
    if (isCovered) {
      place++;
      continue;
    }
    // The text of merged cells is in the first one, even when its row or column is hidden.
    const cell = sheet.cells[area?.s.r ?? r]?.[area?.s.c ?? c] ?? EMPTY;
    const colspan = area ? area.columns.length : columnsForText(cell, r, place, table);
    const lastCell = area && sheet.cells[area.e.r]?.[area.e.c];
    const covered = columns.slice(place, place + colspan);
    const room = covered.reduce((sum, column) => sum + widths.get(column), 0) - SIDE_PADDING * 2;
    const rowspan = area?.rows.length ?? 1;
    cells.push(tableCell(cell, { colspan, rowspan, room, lastCell }, table));
    place += colspan;
  }
  const height = sheet.ws['!rows']?.[r]?.hpt || STANDARD_HEIGHT;
  return { cells, minH: height * scale, header: table.headerRows.has(r), cantSplit: true };
}

/** The first rows of a range when they are repeated on each page: those set in Excel, or else the frozen ones. */
function headerRows(book, sheet, rows) {
  const titles = namedRanges(book, '_xlnm.Print_Titles', sheet.name).find(
    range => range.e.c === Infinity,
  );
  const last = titles && titles.s.r <= rows[0] ? titles.e.r : (sheet.frozenRows ?? 0) - 1;
  const header = rows.filter(r => r <= last);
  return new Set(header.length <= MOST_HEADER_ROWS && header.length < rows.length ? header : []);
}

function footerOf(name) {
  const look = { size: 8, color: NOTE_GREY };
  const runs = [
    { x: `${name}  ·  `, ...look },
    { field: 'PAGE', x: '1', ...look },
    { x: ' / ', ...look },
    { field: 'NUMPAGES', x: '1', ...look },
  ];
  return { default: [{ t: 'p', align: 'center', runs }] };
}

/** The pages of one range of a sheet. */
function rangeSections(book, sheet, range) {
  const { paper, fit, gridlines } = book.settings;
  const rows = visible(sheet.ws['!rows'], range.s.r, range.e.r);
  const allColumns = visible(sheet.ws['!cols'], range.s.c, range.e.c);
  if (!rows.length || !allColumns.length) return [];
  const usedColumns = new Set(rows.flatMap(r => Object.keys(sheet.cells[r] ?? []).map(Number)));
  const widths = columnWidths(sheet, allColumns, rows, mergedCells(sheet, rows, allColumns));
  const total = [...widths.values()].reduce((sum, width) => sum + width, 0);
  const isWide = sheet.isLandscape || total > paper.w - MARGINS.ml - MARGINS.mr;
  const [short, long] = [Math.min(paper.w, paper.h), Math.max(paper.w, paper.h)];
  const page = { ...(isWide ? { w: long, h: short } : paper), ...MARGINS };
  const { groups, scale } = fitColumns(allColumns, widths, page.w - page.ml - page.mr, fit);
  const used = groups.filter(columns => columns.some(c => usedColumns.has(c)));
  if (rows.length * Math.max(0, ...used.map(columns => columns.length)) > MOST_CELLS) {
    const end = book.XLSX.utils.encode_cell({ r: rows.at(-1), c: allColumns.at(-1) });
    throw Object.assign(new Error('far cell'), { code: 'farcell', cell: `${sheet.name}!${end}` });
  }
  return used.map(columns => {
    const merged = mergedCells(sheet, rows, columns);
    const table = { sheet, columns, widths, merged, scale, gridlines };
    table.headerRows = headerRows(book, sheet, rows);
    return {
      page,
      sheet: sheet.name,
      blocks: [
        {
          t: 'table',
          rtl: sheet.rtl,
          cols: columns.map(c => widths.get(c) * scale),
          rows: rows.map(r => tableRow(r, table)),
        },
      ],
      header: {},
      footer: footerOf(sheet.name),
      scale,
    };
  });
}

/** Warnings about what is not in the result, or looks different than in Excel. */
function warnOfCells(book, sheet, ranges, W) {
  const read = [];
  let isOutside = false;
  sheet.cells.forEach((row, r) =>
    row.forEach((cell, c) => {
      const isRead = ranges.some(range => isInside(range, r, c));
      if (cell.text && !isRead) isOutside = true;
      if (!isRead) return;
      read[r] ??= [];
      if (cell.text) read[r][c] = cell;
      const isHidden = sheet.ws['!rows']?.[r]?.hidden || sheet.ws['!cols']?.[c]?.hidden;
      if (cell.warning && !isHidden) W.add(cell.warning, 1, `${sheet.name}!${cell.address}`);
    }),
  );
  W.add('hiddencells', hiddenLines(sheet.ws, read), sheet.name);
  return isOutside;
}

const EVERYTHING = { s: { r: 0, c: 0 }, e: { r: Infinity, c: Infinity } };

function sheetSections(book, name, W) {
  const sheet = openSheet(book, name);
  const areas = book.settings.printAreas ? namedRanges(book, '_xlnm.Print_Area', name) : [];
  const { maxRows } = book.settings;
  const ranges = (areas.length ? areas : [EVERYTHING])
    .map(area => usedRange(sheet, area, maxRows))
    .filter(Boolean);
  for (const { missing } of ranges) {
    const from = (missing[0] + 1).toLocaleString('en');
    W.add('rows', missing.length, `${name} from row ${from}`);
  }
  const isOutside = warnOfCells(book, sheet, areas.length ? areas : ranges, W);
  if (areas.length && isOutside) W.add('printarea', 1, name);
  return ranges.flatMap(range => rangeSections(book, sheet, range));
}

/**
 * A workbook as document model, with the number of its sheets as `sheetCount`. Each section is a table of one sheet and knows
 * its name as `sheet`.
 */
export function readXlsx(XLSX, bytes, options = {}) {
  const wb = options.workbook ?? readWorkbook(XLSX, bytes);
  const book = { XLSX, wb, settings: { ...DEFAULTS, ...options } };
  const W = new Warn().take(wb.warnings);
  const hidden = hiddenSheets(wb);
  const wanted = book.settings.sheets ?? wb.SheetNames.filter(name => !hidden.includes(name));
  const read = [];
  const sections = [];
  for (const name of wanted) {
    if (book.settings.onlyFirst && sections.length) break;
    if (wb.Sheets[name]) sections.push(...sheetSections(book, name, W));
    read.push(name);
  }
  if (!book.settings.onlyFirst)
    for (const name of hidden) if (!read.includes(name)) W.add('hiddensheets', 1, name);
  warnOfExtras(wb, W, { names: read, withLook: true });
  return { meta: {}, sections, sheetCount: wb.SheetNames.length, warnings: W.list() };
}
