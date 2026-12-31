// Document -> XLSX. Every table gets a sheet of its own. Without tables, and on demand, one sheet has the text.
import { kindOfText, numberStyleOf, typed } from '../typed-values.js';
import { Warn } from '../warn.js';
import { blocksOf, linesOfCell, markOf, placesOf, textOfRuns } from './blocks.js';
import { joinedTables } from './joined-tables.js';

/** What a cell of Excel can hold. */
const MOST_CHARACTERS = 32767;
const [NARROWEST, WIDEST] = [8, 60]; // columns, in characters

const textOfCell = cell => linesOfCell(cell).join('\n').trim();

/** "1.250" is a number with three decimals in one country and twelve hundred and fifty in another. */
const IS_UNCLEAR = /^\D*\d{1,3}\.\d{3}\D*$/;

/** The mark of a footnote or remark behind an amount: "1,250.00¹". */
const FOOTNOTE_MARK = /\s*[⁰¹²³⁴⁵⁶⁷⁸⁹*†‡]+$/;
const SECTION_NUMBER = /^\d{1,2}(?:\.\d{1,2}){2,}$/; // "1.2.3"

/** The warning for amounts that stayed text, so that Excel does not add them up. A cell can also hold several of them. */
function warningFor(text, style) {
  const kinds = text.split('\n').map(line => {
    const value = line.replace(FOOTNOTE_MARK, '').trim();
    if (SECTION_NUMBER.test(value)) return undefined;
    return typed(value, { style }).t === 'n' ? 'number' : kindOfText(value, style);
  });
  if (kinds.includes('unclear')) return 'unclearnumbers';
  return kinds.every(kind => kind === 'number') ? 'textnumbers' : undefined;
}

/** A function that turns the texts of all tables into cells. Numbers are read in the style that the document uses. */
function cellReader(texts, warnings) {
  const usual = numberStyleOf([texts]);
  const showsItsStyle = numberStyleOf([texts], ';') !== 'unclear';
  return text => {
    if (text.length > MOST_CHARACTERS)
      throw Object.assign(new Error('longcell'), { code: 'longcell' });
    const style = !showsItsStyle && IS_UNCLEAR.test(text) ? 'unclear' : usual;
    const cell = typed(text, { style });
    const warning = cell.t === 's' && warningFor(text, style);
    if (warning) warnings.add(warning, 1, text.replaceAll('\n', ' '));
    return cell;
  };
}

/** A table as a sheet of SheetJS. `places`: see placesOf. */
function tableSheet(X, places, read) {
  const sheet = {};
  const widths = [];
  const merges = [];
  const end = { r: 0, c: 0 };
  for (const { cell, text, row, column } of places) {
    const last = { r: row + (cell.rowspan || 1) - 1, c: column + (cell.colspan || 1) - 1 };
    end.r = Math.max(end.r, last.r);
    end.c = Math.max(end.c, last.c);
    if (last.r > row || last.c > column) merges.push({ s: { r: row, c: column }, e: last });
    if (!text) continue;
    sheet[X.utils.encode_cell({ r: row, c: column })] = read(text);
    const width = Math.min(WIDEST, text.length + 2);
    widths[column] = Math.max(widths[column] ?? NARROWEST, width);
  }
  sheet['!ref'] = X.utils.encode_range({ s: { r: 0, c: 0 }, e: end });
  sheet['!cols'] = Array.from(widths, width => ({ wch: width ?? NARROWEST }));
  if (merges.length) sheet['!merges'] = merges;
  return sheet;
}

/** A long text in parts that fit into cells, cut at spaces. */
function cellTexts(text) {
  const parts = [];
  let rest = text;
  while (rest.length > MOST_CHARACTERS) {
    const space = rest.lastIndexOf(' ', MOST_CHARACTERS);
    const end = space > 0 ? space : MOST_CHARACTERS;
    parts.push(rest.slice(0, end));
    rest = rest.slice(end).trimStart();
  }
  return [...parts, rest];
}

/** The paragraphs of a document as rows. Tabs begin a new cell. */
function textRows(blocks) {
  return blocks.flatMap(({ t, runs, list, box, rows }) => {
    if (t === 'table' && box) return textRows(rows[0].cells[0].blocks);
    if (t !== 'p' || !textOfRuns(runs).trim()) return [];
    const [first, ...others] = textOfRuns(runs).split('\t');
    const [start, ...more] = cellTexts((list ? markOf(list).label + ' ' : '') + first);
    return [[start, ...others.flatMap(cellTexts)], ...more.map(text => [text])];
  });
}

/**
 * `mode`: 'all' adds a sheet with the text outside the tables. Returns { bytes, tables: how many, text: rows of text } and adds
 * to `model.warnings`.
 */
export function toXlsx(X, model, { mode = 'auto' } = {}) {
  const book = X.utils.book_new();
  const blocks = blocksOf(model);
  const tables = joinedTables(blocks).map(table =>
    placesOf(table).map(place => ({ ...place, text: textOfCell(place.cell) })),
  );
  const warnings = new Warn().take(model.warnings);
  const read = cellReader(
    tables.flatMap(places => places.map(({ text }) => text)),
    warnings,
  );
  tables.forEach((places, i) =>
    X.utils.book_append_sheet(book, tableSheet(X, places, read), `Table ${i + 1}`),
  );
  const text = textRows(blocks);
  if (!tables.length || mode === 'all')
    X.utils.book_append_sheet(book, X.utils.aoa_to_sheet(text.length ? text : [['']]), 'Text');
  model.warnings = warnings.list();
  const bytes = X.write(book, { type: 'array', bookType: 'xlsx', compression: true });
  return { bytes: new Uint8Array(bytes), tables: tables.length, text: text.length };
}
