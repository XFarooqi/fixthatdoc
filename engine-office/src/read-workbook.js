// Opens a spreadsheet with SheetJS and adds what SheetJS does not read: the look of the cells, hidden parts of ODS files, the
// signs of symbol fonts, and what stands on the sheets besides the cells.
import { FileError, openZip } from './xmlzip.js';
import { hasRTL } from './writing.js';
import { Warn } from './warn.js';
import { isSymbolFont, readSigns } from './symbol-fonts.js';
import { addressesOf } from './sheet-cells.js';
import { addOdsLook } from './ods-look.js';
import { addXlsLook } from './xls-look.js';
import { addXlsxLook } from './xlsx-look.js';

/** The longest part of the text of a text box that a warning repeats. */
const SHORT_TEXT = 60;

const isZip = bytes => bytes[0] === 0x50 && bytes[1] === 0x4b;

/** SheetJS answers differently from call to call when a file has a password, so it is not asked. */
function checkLock(zip) {
  const isLocked =
    zip.get('encrypted-package') ||
    zip.get('EncryptedPackage') ||
    /encryption-data/.test(zip.text('META-INF/manifest.xml') || '');
  if (isLocked) throw new FileError('locked');
}

/** SheetJS writes remarks for programmers to the console, for example about each condition in the formats of an ODS file. */
function withoutRemarks(read) {
  const { error } = console;
  console.error = () => {};
  try {
    return read();
  } finally {
    console.error = error;
  }
}

const SETTINGS = {
  type: 'array',
  cellDates: false,
  cellNF: true,
  cellText: true,
  cellHTML: false,
  cellFormula: true,
  sheetStubs: true,
  cellStyles: true,
};

function readRaw(XLSX, bytes) {
  try {
    return withoutRemarks(() => XLSX.read(bytes, SETTINGS));
  } catch (error) {
    if (error instanceof FileError) throw error;
    const isLocked = /password|encrypt/i.test(error?.message);
    throw new FileError(isLocked ? 'locked' : 'damaged', error?.message);
  }
}

/**
 * SheetJS only knows the direction of a whole XLS or ODS file. Where the sheet does not say it, its texts decide, so that one
 * Arabic sheet does not turn the English ones around.
 */
function isMostlyRtl(wb, ws) {
  if (!wb.Workbook?.Views?.some(view => view?.RTL)) return false;
  const texts = Object.values(ws).filter(cell => cell?.t === 's');
  const rtl = texts.filter(cell => hasRTL(String(cell.v))).length;
  return rtl > texts.length - rtl;
}

function addLook(XLSX, wb, bytes, zip) {
  if (zip?.get('content.xml')) addOdsLook(XLSX, wb, zip);
  else if (zip) addXlsxLook(XLSX, wb, zip);
  else addXlsLook(XLSX, wb, bytes);
  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name];
    if (ws) ws['!look'] ??= { rtl: isMostlyRtl(wb, ws) };
  }
}

/** Ticks and arrows are letters in a symbol font: "ü" in Wingdings is ✓. */
function readCellSigns(cell, W) {
  if (cell.t !== 's') return;
  const parts = cell.parts ?? [{ text: String(cell.v), font: cell.look?.font?.font }];
  if (!parts.some(part => isSymbolFont(part.font))) return;
  const read = parts.map(({ text, font }) => {
    if (!isSymbolFont(font)) return text;
    const signs = readSigns(text, font);
    W.add('signs', signs.unknown, font);
    return signs.text;
  });
  cell.v = read.join('');
  cell.w = cell.v;
}

/** A workbook of SheetJS. Its `warnings` say what the user has to know about the cells. */
export function readWorkbook(XLSX, bytes) {
  // Opening the file also refuses one that unpacks to an enormous size.
  const zip = isZip(bytes) ? openZip(bytes) : undefined;
  if (zip) checkLock(zip);
  const wb = readRaw(XLSX, bytes);
  // A broken file can come back as a workbook without sheets.
  if (!wb?.SheetNames?.some(name => wb.Sheets[name])) throw new FileError('damaged', 'no sheets');
  addLook(XLSX, wb, bytes, zip);
  const W = new Warn();
  for (const name of wb.SheetNames)
    for (const address of addressesOf(wb.Sheets[name])) {
      const cell = wb.Sheets[name][address];
      // Typical of files written by scripts. Nothing is calculated here, so the cell stays empty.
      const hasNoResult = cell.f && (cell.v === undefined || cell.t === 'z');
      if (hasNoResult) W.add('formulas', 1, `${name}!${address}`);
      readCellSigns(cell, W);
    }
  wb.warnings = W.list();
  return wb;
}

/** Sheets hidden in Excel, by name. */
export const hiddenSheets = wb =>
  wb.SheetNames.filter((name, index) => wb.Workbook?.Sheets?.[index]?.Hidden);

/** Files of old Excel versions for Mac count the days from 1904. */
export const usesDatesOf1904 = wb => Boolean(wb.Workbook?.WBProps?.date1904);

/** How many of the rows and columns that hold something are hidden. `rows` can have gaps. */
export function hiddenLines(ws, rows) {
  const columns = new Set();
  let count = 0;
  rows.forEach((row, r) => {
    if (row.length && ws['!rows']?.[r]?.hidden) count++;
    row.forEach((_, c) => columns.add(c));
  });
  for (const c of columns) if (ws['!cols']?.[c]?.hidden) count++;
  return count;
}

const ALWAYS = ['charts', 'sheetpictures', 'shapes', 'comments', 'formfields'];
const WITH_LOOK = ['condformat', 'sheetheader'];

/**
 * Adds a warning for everything on the sheets of these names that is not in a cell. `withLook`: also for what only matters
 * when the result has a layout.
 */
export function warnOfExtras(wb, W, { names, withLook = false }) {
  for (const name of names) {
    const extras = wb.Sheets[name]?.['!extras'] ?? {};
    for (const kind of withLook ? [...ALWAYS, ...WITH_LOOK] : ALWAYS)
      W.add(kind, extras[kind] ?? 0, name);
    for (const text of extras.texts ?? [])
      W.add('sheettexts', 1, text.length > SHORT_TEXT ? text.slice(0, SHORT_TEXT) + '…' : text);
  }
}
