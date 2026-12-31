// Tables of a Word file as blocks of the model. The look of a cell comes from the table, from the style of the table, which can
// treat the first row, the last column and so on in a special way, and from the cell itself.
import { isOn, over, pointsOf } from './docx-looks.js';
import { at, kid, kids } from './xmlzip.js';

const STANDARD_PADDING = { t: 0, b: 0, l: 5.4, r: 5.4 };
const WORD_2013 = 15; // from this version on, a table starts at the margin with its line and not with its text
const TABLE_PLACES = { center: 'center', right: 'right', end: 'right' };
const TEXT_PLACES = { center: 'middle', bottom: 'bottom', top: 'top' };
const EDGES = ['t', 'b', 'l', 'r'];

/** The bits of w:tblLook, for files that do not name the parts one by one. */
const SPECIAL_PARTS = {
  firstRow: 0x20,
  lastRow: 0x40,
  firstColumn: 0x80,
  lastColumn: 0x100,
  noHBand: 0x200,
  noVBand: 0x400,
};
const STANDARD_LOOK = '04A0';

const valueOf = (element, name) => at(kid(element, name), 'w:val');

/** The space between the borders of a cell and its text: { t, b, l, r }. */
function padding(element) {
  const width = (...names) => {
    const side = names.map(name => kid(element, name)).find(Boolean);
    return pointsOf(at(side, 'w:w'));
  };
  return {
    t: width('top'),
    b: width('bottom'),
    l: width('left', 'start'),
    r: width('right', 'end'),
  };
}

/** What w:tcPr says about a cell. */
const cellLook = (element, looks) => ({
  shade: looks.color(kid(element, 'shd'), 'w:fill', 'w:themeFill'),
  borders: looks.borders(kid(element, 'tcBorders')),
  valign: TEXT_PLACES[valueOf(element, 'vAlign')],
});

/** What a style says about all cells, or about one kind of them: { paragraph, text, cell }. */
const partLook = (element, looks) => ({
  paragraph: looks.paragraph(kid(element, 'pPr')),
  text: looks.text(kid(element, 'rPr')),
  cell: cellLook(kid(element, 'tcPr'), looks),
});

const NOTHING = { paragraph: {}, text: {}, cell: {} };

/** One part of a style over another. Each side of the borders counts on its own. */
function overPart(lower, upper) {
  if (!upper) return lower;
  const cell = over(lower.cell, upper.cell);
  cell.borders = { ...lower.cell.borders, ...upper.cell.borders };
  return {
    paragraph: over(lower.paragraph, upper.paragraph),
    text: over(lower.text, upper.text),
    cell,
  };
}

/** A table style with all styles it is based on: { borders, padding, whole, parts: Map of the special parts }. */
function tableStyle(id, { styles, looks }) {
  const result = { borders: {}, padding: STANDARD_PADDING, whole: NOTHING, parts: new Map() };
  for (const { element } of styles.chain(id || styles.standardTableId)) {
    const settings = kid(element, 'tblPr');
    Object.assign(result.borders, looks.borders(kid(settings, 'tblBorders')));
    result.padding = over(result.padding, padding(kid(settings, 'tblCellMar')));
    result.whole = overPart(result.whole, partLook(element, looks));
    for (const part of kids(element, 'tblStylePr')) {
      const type = at(part, 'w:type');
      const lower = result.parts.get(type) ?? NOTHING;
      result.parts.set(type, overPart(lower, partLook(part, looks)));
    }
  }
  return result;
}

/** Which special parts of its style a table uses: { firstRow, lastRow, … }. */
function usedParts(element) {
  const bits = parseInt(at(element, 'w:val') || STANDARD_LOOK, 16);
  const isUsed = ([name, bit]) => {
    const value = at(element, 'w:' + name);
    return [name, value === null ? Boolean(bits & bit) : /^(1|true|on)$/i.test(value)];
  };
  return Object.fromEntries(Object.entries(SPECIAL_PARTS).map(isUsed));
}

/** The names of the special parts for a cell, the most important one last. */
function partsAt({ isFirstRow, isLastRow, isFirstColumn, isLastColumn, row, column }, used) {
  const band = (index, hasHeader) => ((index - (hasHeader ? 1 : 0)) % 2 === 0 ? 1 : 2);
  const names = [];
  if (!used.noVBand && !(used.firstColumn && isFirstColumn))
    names.push(`band${band(column, used.firstColumn)}Vert`);
  if (!used.noHBand && !(used.firstRow && isFirstRow))
    names.push(`band${band(row, used.firstRow)}Horz`);
  if (used.firstColumn && isFirstColumn) names.push('firstCol');
  if (used.lastColumn && isLastColumn) names.push('lastCol');
  if (used.lastRow && isLastRow) names.push('lastRow');
  if (used.firstRow && isFirstRow) names.push('firstRow');
  return names;
}

/** The borders of a cell: its own, else those of its part of the style, else those of the table. */
function bordersOf(own, ofStyle, ofTable, { isFirstRow, isLastRow, isFirstColumn, isLastColumn }) {
  const between = { t: 'ih', b: 'ih', l: 'iv', r: 'iv' };
  const isOuter = { t: isFirstRow, b: isLastRow, l: isFirstColumn, r: isLastColumn };
  const borderAt = side => {
    if (own && side in own) return own[side];
    if (ofStyle && side in ofStyle) return ofStyle[side];
    return ofTable[isOuter[side] ? side : between[side]];
  };
  return Object.fromEntries(EDGES.map(side => [side, borderAt(side)]));
}

/** The rows of a table or the cells of a row, also those inside the frames that Word puts around them. */
function partsInside(element, name, frames, isDeleted) {
  return kids(element).flatMap(child => {
    if (child.localName === name) return isDeleted(child) ? [] : [child];
    if (child.localName === 'sdt')
      return partsInside(kid(child, 'sdtContent'), name, frames, isDeleted);
    return frames.includes(child.localName) ? partsInside(child, name, frames, isDeleted) : [];
  });
}

const rowsOf = table =>
  partsInside(table, 'tr', ['ins', 'customXml'], row => kid(kid(row, 'trPr'), 'del'));
const cellsOf = row =>
  partsInside(row, 'tc', ['customXml'], cell => kid(kid(cell, 'tcPr'), 'cellDel'));

function emptyRow(settings) {
  const row = {
    cells: [],
    header: isOn(kid(settings, 'tblHeader')),
    cantSplit: isOn(kid(settings, 'cantSplit')),
  };
  const height = kid(settings, 'trHeight');
  if (height) {
    const points = pointsOf(at(height, 'w:val'));
    if (at(height, 'w:hRule') === 'exact') row.exactH = points;
    else row.minH = points;
  }
  const skipped = Number(valueOf(settings, 'gridBefore'));
  if (skipped) row.skip = skipped;
  return row;
}

class TableReader {
  constructor(element, context) {
    const { file } = context;
    const settings = kid(element, 'tblPr');
    const styleId = valueOf(settings, 'tblStyle');
    const { looks, styles, compatibility } = file;
    this.context = context;
    this.style = tableStyle(styleId, file);
    this.used = usedParts(kid(settings, 'tblLook'));
    this.borders = { ...this.style.borders, ...looks.borders(kid(settings, 'tblBorders')) };
    this.padding = over(this.style.padding, padding(kid(settings, 'tblCellMar')));
    this.rows = rowsOf(element);
    this.columns = kids(kid(element, 'tblGrid'), 'gridCol').map(column =>
      pointsOf(at(column, 'w:w')),
    );
    this.isRightToLeft = isOn(kid(settings, 'bidiVisual'));
    this.merged = new Map(); // column => the cell that goes on downwards from the row above
    const outdent = compatibility < WORD_2013 ? this.padding.l : 0;
    this.table = {
      t: 'table',
      rtl: this.isRightToLeft,
      cols: this.columns.some(Boolean) ? this.columns : this.columns.length ? undefined : [],
      pad: this.padding,
      indent: (pointsOf(at(kid(settings, 'tblInd'), 'w:w')) || 0) - outdent,
      align: TABLE_PLACES[valueOf(settings, 'jc')],
      styleName: styles.nameOf(styleId),
    };
  }

  read() {
    return { ...this.table, rows: this.rows.map((row, index) => this.readRow(row, index)) };
  }

  readRow(element, index) {
    const row = emptyRow(kid(element, 'trPr'));
    let column = row.skip ?? 0;
    for (const cell of cellsOf(element)) {
      const settings = kid(cell, 'tcPr');
      const span = Number(valueOf(settings, 'gridSpan')) || 1;
      const place = {
        row: index,
        column,
        isFirstRow: index === 0,
        isLastRow: index === this.rows.length - 1,
        isFirstColumn: column === 0,
        isLastColumn: column + span >= this.columns.length,
      };
      const merge = kid(settings, 'vMerge');
      const above = this.merged.get(column);
      if (merge && at(merge, 'w:val') !== 'restart' && above) this.extend(above, settings, place);
      else {
        const found = this.readCell(cell, settings, span, place);
        if (merge) this.merged.set(column, found);
        else this.merged.delete(column);
        row.cells.push(found);
      }
      column += span;
    }
    return row;
  }

  /** Makes a merged cell one row higher. It ends with the lower border of its last part. */
  extend(cell, settings, { isLastRow }) {
    cell.rowspan++;
    const own = this.context.file.looks.borders(kid(settings, 'tcBorders'));
    if (own && 'b' in own) cell.borders.b = own.b;
    else if (isLastRow) cell.borders.b = this.borders.b;
  }

  readCell(element, settings, span, place) {
    const { file } = this.context;
    const own = cellLook(settings, file.looks);
    const look = partsAt(place, this.used)
      .map(name => this.style.parts.get(name))
      .reduce(overPart, this.style.whole);
    const { shade, valign } = over(look.cell, own);
    const borders = bordersOf(own.borders, look.cell.borders, this.borders, place);
    if (this.isRightToLeft) [borders.l, borders.r] = [borders.r, borders.l];
    const { paragraph, text } = look;
    return {
      colspan: span,
      rowspan: 1,
      shade,
      valign,
      borders,
      pad: over(this.padding, padding(kid(settings, 'tcMar'))),
      blocks: file.blocksOf(element, { ...this.context, cell: { paragraph, text, shade } }),
    };
  }
}

/** context: see read-docx.js */
export const readTable = (element, context) => new TableReader(element, context).read();
