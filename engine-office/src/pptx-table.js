// Tables on slides. Their fills and lines come from the cells themselves or from a table style with parts for the first row,
// every other row and so on. PowerPoint writes the styles that a file uses into ppt/tableStyles.xml.
import { kid, kids, parseXml } from './xmlzip.js';
import { fillOf, lineOf, onWhite, themePaintOf } from './pptx-colors.js';
import { EMU, numberOf } from './pptx-geometry.js';
import { readText } from './pptx-text.js';

const line = (side, color, width = 12700) =>
  `<${side}><ln w="${width}"><solidFill><schemeClr val="${color}"/></solidFill></ln></${side}>`;
const lines = color =>
  ['left', 'right', 'top', 'bottom', 'insideH', 'insideV'].map(side => line(side, color)).join('');
const fill = tint =>
  `<fill><solidFill><schemeClr val="accent1">${tint}</schemeClr></solidFill></fill>`;
const part = (name, text, borders, inside = '') =>
  `<${name}><tcTxStyle ${name === 'wholeTbl' ? '' : 'b="on"'}><schemeClr val="${text}"/></tcTxStyle>` +
  `<tcStyle><tcBdr>${borders}</tcBdr>${inside}</tcStyle></${name}>`;

/** The style of new tables in PowerPoint, "Medium Style 2 - Accent 1". Files from other programs name it without having it. */
const STANDARD_STYLE = '{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}';
const STANDARD_STYLE_XML = `<tblStyle>
  ${part('wholeTbl', 'dk1', lines('lt1'), fill('<tint val="20000"/>'))}
  <band1H><tcStyle>${fill('<tint val="40000"/>')}</tcStyle></band1H>
  <band1V><tcStyle>${fill('<tint val="40000"/>')}</tcStyle></band1V>
  ${part('lastCol', 'lt1', '', fill(''))}
  ${part('firstCol', 'lt1', '', fill(''))}
  ${part('lastRow', 'lt1', line('top', 'lt1', 38100), fill(''))}
  ${part('firstRow', 'lt1', line('bottom', 'lt1', 38100), fill(''))}
</tblStyle>`;
const NO_LINES = '{2D5ABB26-0587-4C30-8999-92F81FD0307C}';
/** For styles that nobody knows: thin lines, so that a table can be recognised. */
const PLAIN_STYLE_XML = `<tblStyle>${part('wholeTbl', 'tx1', lines('tx1'))}</tblStyle>`;

const CELL_PADDING = { l: 91440, r: 91440, t: 45720, b: 45720 };
const VERTICAL = { ctr: 'middle', b: 'bottom' };
const SIDES = { l: 'left', r: 'right', t: 'top', b: 'bottom' };

/** The element of a table style by its identifier. A table without a style has no lines and no fills. */
export function tableStyles(zip) {
  const root = parseXml(zip.text('ppt/tableStyles.xml'));
  const known = new Map(
    kids(root, 'tblStyle').map(style => [style.getAttribute('styleId'), style]),
  );
  return identifier => {
    if (!identifier || identifier === NO_LINES) return known.get(identifier);
    if (!known.has(identifier)) {
      const xml = identifier === STANDARD_STYLE ? STANDARD_STYLE_XML : PLAIN_STYLE_XML;
      known.set(identifier, parseXml(xml));
    }
    return known.get(identifier);
  };
}

/** The parts of a table style that apply to a cell, the most general one first. */
function partsFor({ r, c, lastRow, lastColumn }, settings) {
  const isOn = name => /^(1|true)$/.test(settings?.getAttribute(name) ?? '');
  const isFirstRow = isOn('firstRow') && r === 0;
  const isFirstColumn = isOn('firstCol') && c === 0;
  const row = isOn('firstRow') ? r - 1 : r;
  const column = isOn('firstCol') ? c - 1 : c;
  return [
    'wholeTbl',
    isOn('bandCol') && !isFirstColumn && (column % 2 ? 'band2V' : 'band1V'),
    isOn('bandRow') && !isFirstRow && (row % 2 ? 'band2H' : 'band1H'),
    isOn('lastCol') && c === lastColumn && 'lastCol',
    isFirstColumn && 'firstCol',
    isOn('lastRow') && r === lastRow && 'lastRow',
    isFirstRow && 'firstRow',
  ].filter(Boolean);
}

/** A line of a table style: written out, or one of the theme. */
function borderOf(element, slide) {
  const paint = themePaintOf(kid(element, 'lnRef'), slide);
  return paint ? { w: 1, color: onWhite(paint) } : lineOf(kid(element, 'ln'), slide);
}

/** What a table style says about a cell: { fill, borders, color, bold, italic }. */
function styleOf(style, place, settings, slide) {
  const look = { borders: {} };
  for (const name of partsFor(place, settings)) {
    const element = kid(style, name);
    const letters = kid(element, 'tcTxStyle');
    const cell = kid(element, 'tcStyle');
    look.color = slide.color(letters) ?? look.color;
    if (letters?.getAttribute('b') === 'on') look.bold = true;
    if (letters?.getAttribute('i') === 'on') look.italic = true;
    const ownFill = kid(cell, 'fill');
    const fill = ownFill ? fillOf(ownFill, slide) : themePaintOf(kid(cell, 'fillRef'), slide);
    if (fill !== undefined) look.fill = fill;
    const isWhole = name === 'wholeTbl';
    const inside = {
      l: isWhole && place.c > 0,
      r: isWhole && place.c + place.colspan - 1 < place.lastColumn,
      t: isWhole && place.r > 0,
      b: isWhole && place.r + place.rowspan - 1 < place.lastRow,
    };
    for (const [side, outer] of Object.entries(SIDES)) {
      const inner = 'lr'.includes(side) ? 'insideV' : 'insideH';
      const border = borderOf(kid(kid(cell, 'tcBdr'), inside[side] ? inner : outer), slide);
      if (border !== undefined) look.borders[side] = border;
    }
  }
  return look;
}

function readCell(element, place, { settings, style, textStyles, rtl }, slide) {
  const own = kid(element, 'tcPr');
  const look = styleOf(style, place, settings, slide);
  const borders = { ...look.borders };
  for (const side of Object.keys(SIDES)) {
    const border = lineOf(kid(own, `ln${side.toUpperCase()}`), slide);
    if (border !== undefined) borders[side] = border;
  }
  if (rtl) [borders.l, borders.r] = [borders.r, borders.l];
  const paddingOf = side => (numberOf(own, `mar${side.toUpperCase()}`) ?? CELL_PADDING[side]) / EMU;
  const ownFill = fillOf(own, slide);
  return {
    blocks: readText(
      kid(element, 'txBody'),
      { styles: textStyles, color: look.color, bold: look.bold, italic: look.italic },
      slide,
    ),
    colspan: place.colspan,
    rowspan: place.rowspan,
    shade: onWhite(ownFill === undefined ? look.fill : ownFill),
    valign: VERTICAL[own?.getAttribute('anchor')],
    borders,
    pad: { t: paddingOf('t'), b: paddingOf('b'), l: paddingOf('l'), r: paddingOf('r') },
  };
}

/** A table as a block of the document model. */
export function readTable(table, { styleOfTable, textStyles }, slide) {
  const settings = kid(table, 'tblPr');
  const style = styleOfTable(kid(settings, 'tableStyleId')?.textContent);
  const columns = kids(kid(table, 'tblGrid'), 'gridCol');
  const rows = kids(table, 'tr');
  const last = { lastRow: rows.length - 1, lastColumn: columns.length - 1 };
  const rtl = settings?.getAttribute('rtl') === '1';
  const isCovered = cell => ['hMerge', 'vMerge'].some(name => cell.getAttribute(name) === '1');
  return {
    t: 'table',
    rtl,
    allowOverflow: true,
    cols: columns.map(column => numberOf(column, 'w') / EMU),
    rows: rows.map((row, r) => ({
      minH: numberOf(row, 'h') / EMU,
      cells: kids(row, 'tc').flatMap((cell, c) => {
        if (isCovered(cell)) return [];
        const span = name => numberOf(cell, name) || 1;
        const place = { r, c, ...last, colspan: span('gridSpan'), rowspan: span('rowSpan') };
        return [readCell(cell, place, { settings, style, textStyles, rtl }, slide)];
      }),
    })),
  };
}
