// What SheetJS does not read from XLS files (Excel 97 to 2003): fonts, fills, borders and alignment of the cells, some settings
// of the sheets, and what stands on them besides the cells.
import { PALETTE } from './number-format.js';
import { isSymbolFont } from './symbol-fonts.js';
import { RECORD, readBoxText, readSharedTexts, recordsOf } from './xls-records.js';

const VERSION_97 = 0x0600;
/** Records of a single cell. They begin with its row, its column and the number of its format. */
const SINGLE_CELLS = new Set([
  RECORD.formula,
  RECORD.richText,
  RECORD.sharedText,
  RECORD.emptyCell,
  RECORD.number,
  RECORD.text,
  RECORD.boolean,
  RECORD.shortNumber,
]);

/** Kinds of objects on a sheet that no table can show, and the warning for each. */
const OBJECTS = {
  5: 'charts',
  8: 'sheetpictures',
  11: 'formfields',
  12: 'formfields',
  13: 'formfields',
  18: 'formfields',
  20: 'formfields',
};
const GROUP = 0;
const COMMENT = 25;
const FIRST_PALETTE_COLOR = 8;
const HORIZONTAL = {
  1: 'left',
  2: 'center',
  3: 'right',
  5: 'justify',
  6: 'centerContinuous',
  7: 'distributed',
};
const VERTICAL = ['top', 'center', 'bottom', 'top', 'center'];
/** Line widths in points: none, thin, medium, dashed, dotted, thick, double, hair, and six more kinds of dashes. */
const LINES = [0, 0.5, 1.25, 0.5, 0.5, 2.25, 1.5, 0.25, 1.25, 0.5, 1.25, 0.5, 1.25, 1.25];

/** A text with one byte for its length and one that says whether a letter has one or two bytes. */
function shortText(data, offset) {
  const length = data.getUint8(offset);
  const isWide = data.getUint8(offset + 1) & 1;
  const codes = Array.from({ length }, (_, place) =>
    isWide ? data.getUint16(offset + 2 + place * 2, true) : data.getUint8(offset + 2 + place),
  );
  return String.fromCharCode(...codes);
}

function readFont(data, colors) {
  const flags = data.getUint16(2, true);
  return {
    b: data.getUint16(6, true) >= 600,
    i: Boolean(flags & 2),
    u: data.getUint8(10) > 0,
    s: Boolean(flags & 8),
    size: data.getUint16(0, true) / 20,
    color: colors[data.getUint16(4, true)],
    font: shortText(data, 14),
  };
}

/** There is no font number 4: 5 is the fifth font. */
const fontAt = (fonts, number) => fonts[number > 4 ? number - 1 : number];

function readFormat(data, fonts, colors) {
  const align = data.getUint8(6);
  const lines = data.getUint32(10, true);
  const more = data.getUint32(14, true);
  const line = (kind, color) =>
    LINES[kind] ? { w: LINES[kind], color: colors[color & 127] ?? '000000' } : null;
  const hasFill = more >>> 26;
  return {
    font: fontAt(fonts, data.getUint16(0, true)),
    fill: hasFill ? colors[data.getUint16(18, true) & 127] : undefined,
    border: {
      l: line(lines & 15, lines >>> 16),
      r: line((lines >>> 4) & 15, lines >>> 23),
      t: line((lines >>> 8) & 15, more),
      b: line((lines >>> 12) & 15, more >>> 7),
    },
    h: HORIZONTAL[align & 7],
    v: VERTICAL[(align >>> 4) & 7],
    wrap: Boolean(align & 8),
    indent: data.getUint8(8) & 15,
  };
}

/** The first part of a file: { looks, sheets, fonts, texts }, with the offset of each sheet. Nothing for older files. */
function readBook(bytes) {
  const colors = [...PALETTE];
  const [fonts, formats, sheets, texts] = [[], [], [], []];
  let last;
  for (const { type, data } of recordsOf(bytes)) {
    if (type !== RECORD.continued) last = type;
    if (last === RECORD.sharedTexts) texts.push(data);
    if (type === RECORD.start && data.getUint16(0, true) !== VERSION_97) return undefined;
    if (type === RECORD.endOfPart) break;
    if (type === RECORD.font) fonts.push(data);
    if (type === RECORD.cellFormat) formats.push(data);
    if (type === RECORD.sheet) sheets.push(data.getUint32(0, true));
    if (type === RECORD.palette)
      for (let place = 0; place < data.getUint16(0, true); place++) {
        const parts = [0, 1, 2].map(part => data.getUint8(2 + place * 4 + part));
        const color = parts.map(part => part.toString(16).padStart(2, '0')).join('');
        colors[FIRST_PALETTE_COLOR + place] = color.toUpperCase();
      }
  }
  // The colours can come after the fonts.
  const allFonts = fonts.map(data => readFont(data, colors));
  const hasSigns = allFonts.some(({ font }) => isSymbolFont(font));
  return {
    looks: formats.map(data => readFormat(data, allFonts, colors)),
    sheets,
    fonts: allFonts,
    texts: hasSigns && texts.length ? readSharedTexts(texts) : [],
  };
}

/** A text in several fonts as [{ text, font }]. It begins in the font of its cell. */
function textParts({ text, fonts }, cellFont, book) {
  const changes = [{ start: 0, font: cellFont }];
  for (const { start, font } of fonts)
    changes.push({ start, font: fontAt(book.fonts, font)?.font ?? cellFont });
  return changes.map(({ start, font }, index) => ({
    text: text.slice(start, changes[index + 1]?.start),
    font,
  }));
}

/** The cells of a record as [row, column, number of the format]. */
function formatsOf({ type, data }) {
  if (SINGLE_CELLS.has(type))
    return [[data.getUint16(0, true), data.getUint16(2, true), data.getUint16(4, true)]];
  const size = { [RECORD.numbers]: 6, [RECORD.emptyCells]: 2 }[type];
  if (!size) return [];
  const row = data.getUint16(0, true);
  const first = data.getUint16(2, true);
  const count = Math.floor((data.byteLength - 6) / size);
  return Array.from({ length: count }, (_, place) => [
    row,
    first + place,
    data.getUint16(4 + place * size, true),
  ]);
}

function setLook(XLSX, ws, [r, c, format], book) {
  const look = book.looks[format];
  const address = XLSX.utils.encode_cell({ r, c });
  const isVisible = look?.fill || Object.values(look?.border ?? {}).some(Boolean);
  if (isVisible) ws[address] ??= { t: 'z' };
  if (ws[address]) ws[address].look = look;
  return ws[address];
}

/** What stands on a sheet besides the cells, from a list of { kind, text }. */
function sumUp(objects, comments) {
  const extras = { comments, texts: [] };
  for (const { kind, text } of objects) {
    if (kind === GROUP || kind === COMMENT) continue;
    const name = OBJECTS[kind] ?? 'shapes';
    if (name === 'shapes' && text) extras.texts.push(text);
    else extras[name] = (extras[name] ?? 0) + 1;
  }
  return extras;
}

function readSheet(XLSX, ws, bytes, offset, book) {
  const settings = { rtl: false, frozenRows: 0, isLandscape: false };
  const objects = [];
  let comments = 0;
  let last;
  let isFrozen = false;
  let depth = 0; // a chart on the sheet is a part of its own inside
  for (const record of recordsOf(bytes, offset)) {
    const { type, data } = record;
    if (type === RECORD.start) depth++;
    if (type === RECORD.endOfPart && --depth === 0) break;
    if (depth > 1) continue;
    if (type === RECORD.window) {
      const flags = data.getUint16(0, true);
      settings.rtl = Boolean(flags & 0x40);
      isFrozen = Boolean(flags & 8);
    }
    if (type === RECORD.pane && isFrozen) settings.frozenRows = data.getUint16(2, true);
    if (type === RECORD.pageSetup) settings.isLandscape = !(data.getUint16(10, true) & 6);
    if (type === RECORD.comment) comments++;
    if (type === RECORD.object) objects.push({ kind: data.getUint16(4, true), text: '' });
    const object = objects.at(-1);
    if (type === RECORD.objectText && object) object.length = data.getUint16(10, true);
    if (type === RECORD.continued && last === RECORD.objectText && object?.length)
      object.text = readBoxText(data, object.length).trim();
    last = type;
    for (const place of formatsOf(record)) {
      const cell = setLook(XLSX, ws, place, book);
      const text = type === RECORD.sharedText && book.texts[data.getUint32(6, true)];
      if (cell && text?.fonts?.length) cell.parts = textParts(text, cell.look?.font?.font, book);
    }
  }
  ws['!look'] = settings;
  ws['!extras'] = sumUp(objects, comments);
}

export function addXlsLook(XLSX, wb, bytes) {
  const file = XLSX.CFB.read(bytes, { type: 'array' });
  const content = XLSX.CFB.find(file, 'Workbook')?.content;
  if (!content) return;
  const stream = Uint8Array.from(content);
  const book = readBook(stream);
  book?.sheets.forEach((offset, index) => {
    const ws = wb.Sheets[wb.SheetNames[index]];
    if (ws) readSheet(XLSX, ws, stream, offset, book);
  });
}
