// What SheetJS does not read from XLSX files: fonts, fills, borders and alignment of the cells, some settings of the sheets, and
// what stands on them besides the cells.
import { all, at, kid, kids, parseXml, rels } from './xmlzip.js';
import { PALETTE } from './number-format.js';
import { isSymbolFont } from './symbol-fonts.js';
import { addressesOf } from './sheet-cells.js';

const WORKBOOK = 'xl/workbook.xml';

/** Line widths in points. */
const LINE_WIDTHS = { hair: 0.25, thin: 0.5, medium: 1.25, thick: 2.25, double: 1.5 };

/** Colours of the theme, in the order in which styles.xml counts them. */
function themeColors(zip) {
  const theme = parseXml(zip.text('xl/theme/theme1.xml'));
  const scheme = kid(kid(theme, 'themeElements'), 'clrScheme');
  const colors = kids(scheme).map(entry => {
    const color = entry.firstElementChild;
    return color?.getAttribute('lastClr') || color?.getAttribute('val');
  });
  // The file has dark before light, styles.xml light before dark.
  const [dark1, light1, dark2, light2, ...accents] = colors;
  return colors.length > 3 ? [light1, dark1, light2, dark2, ...accents] : colors;
}

/** A tint makes a colour lighter (above 0) or darker (below 0). */
function tinted(color, tint) {
  const parts = [0, 2, 4].map(start => {
    const value = parseInt(color.slice(start, start + 2), 16);
    const changed = tint < 0 ? value * (1 + tint) : value + (255 - value) * tint;
    return Math.round(changed).toString(16).padStart(2, '0');
  });
  return parts.join('');
}

function readColor(element, theme) {
  if (!element) return undefined;
  const indexed = element.getAttribute('indexed');
  const themed = element.getAttribute('theme');
  let color = element.getAttribute('rgb')?.slice(-6);
  if (!color && indexed !== null) color = PALETTE[Number(indexed)];
  if (!color && themed !== null) color = theme[Number(themed)];
  if (!color) return undefined;
  const tint = Number(element.getAttribute('tint')) || 0;
  return (tint ? tinted(color, tint) : color).toUpperCase();
}

function readFont(font, theme) {
  const isOn = name => {
    const element = kid(font, name);
    return element ? element.getAttribute('val') !== '0' : undefined;
  };
  return {
    b: isOn('b'),
    i: isOn('i'),
    u: isOn('u'),
    s: isOn('strike'),
    size: Number(kid(font, 'sz')?.getAttribute('val')) || 11,
    color: readColor(kid(font, 'color'), theme),
    font: kid(font, 'name')?.getAttribute('val'),
  };
}

function readFill(fill, theme) {
  const pattern = kid(fill, 'patternFill');
  if (!pattern || pattern.getAttribute('patternType') === 'none') return undefined;
  return readColor(kid(pattern, 'fgColor'), theme);
}

function readBorder(border, theme) {
  const side = element => {
    const style = element?.getAttribute('style');
    if (!style) return null;
    const color = readColor(kid(element, 'color'), theme) || '000000';
    return { w: LINE_WIDTHS[style] || 0.5, color };
  };
  return {
    l: side(kid(border, 'left') || kid(border, 'start')),
    r: side(kid(border, 'right') || kid(border, 'end')),
    t: side(kid(border, 'top')),
    b: side(kid(border, 'bottom')),
  };
}

/** The look for every style number of a cell: [{ font, fill, border, h, v, wrap, indent }]. */
function readStyles(zip) {
  const root = parseXml(zip.text('xl/styles.xml'));
  const theme = themeColors(zip);
  const list = (group, name, read) =>
    kids(kid(root, group), name).map(element => read(element, theme));
  const fonts = list('fonts', 'font', readFont);
  const fills = list('fills', 'fill', readFill);
  const borders = list('borders', 'border', readBorder);
  const entry = (all, format, name) => all[Number(format.getAttribute(name)) || 0];
  return kids(kid(root, 'cellXfs'), 'xf').map(format => {
    const alignment = kid(format, 'alignment');
    return {
      font: entry(fonts, format, 'fontId'),
      fill: entry(fills, format, 'fillId'),
      border: entry(borders, format, 'borderId'),
      h: alignment?.getAttribute('horizontal'),
      v: alignment?.getAttribute('vertical'),
      wrap: alignment?.getAttribute('wrapText') === '1',
      indent: Number(alignment?.getAttribute('indent')) || 0,
    };
  });
}

/** The style number of each cell of a sheet, by address. The text of the file is searched, because large sheets have a million cells. */
function styleNumbers(sheetXml) {
  const numbers = new Map();
  for (const [, attributes] of sheetXml.matchAll(/<(?:\w+:)?c\b([^>]*)>/g)) {
    const address = /\br="([A-Z]+\d+)"/.exec(attributes)?.[1];
    const style = /\bs="(\d+)"/.exec(attributes)?.[1];
    if (address && style) numbers.set(address, Number(style));
  }
  return numbers;
}

/** Settings of a sheet that SheetJS does not give. */
function readSettings(sheetXml) {
  const tag = name => new RegExp(`<(?:\\w+:)?${name}\\b[^>]*>`).exec(sheetXml)?.[0] ?? '';
  const pane = tag('pane');
  const frozen = /state="frozen/.test(pane) ? /ySplit="(\d+)"/.exec(pane) : null;
  const defaultWidth = /defaultColWidth="([\d.]+)"/.exec(tag('sheetFormatPr'))?.[1];
  return {
    rtl: /rightToLeft="(?:1|true)"/.test(tag('sheetView')),
    frozenRows: Number(frozen?.[1] ?? 0),
    isLandscape: /orientation="landscape"/.test(tag('pageSetup')),
    defaultWidth: Number(defaultWidth) || undefined,
  };
}

/** A text in several fonts as [{ text, font }]. Parts without a font of their own have the font of the cell. */
function richText(xml, cellFont) {
  const parts = kids(parseXml(`<si>${xml}</si>`)).filter(part => /^[rt]$/.test(part.localName));
  return parts.map(part => ({
    text: (part.localName === 't' ? part : kid(part, 't'))?.textContent ?? '',
    font: kid(kid(part, 'rPr'), 'rFont')?.getAttribute('val') ?? cellFont,
  }));
}

/** SheetJS keeps the fonts of a text when it is in the common list of texts, but not when it is written in the cell itself. */
function addInlineTexts(ws, sheetXml) {
  if (!sheetXml.includes('<rFont')) return;
  const texts = sheetXml.matchAll(/<c\b[^>]*\br="([A-Z]+\d+)"[^>]*>\s*<is>([^]*?)<\/is>/g);
  for (const [, address, xml] of texts) if (ws[address]) ws[address].r ??= xml;
}

function addLooks(ws, sheetXml, styles) {
  addInlineTexts(ws, sheetXml);
  const numbers = styleNumbers(sheetXml);
  for (const address of addressesOf(ws)) {
    const cell = ws[address];
    cell.look = styles[numbers.get(address) ?? 0];
    const fonts = Array.from((cell.r ?? '').matchAll(/rFont val="([^"]*)"/g), ([, font]) => font);
    if (fonts.some(isSymbolFont)) cell.parts = richText(cell.r, cell.look?.font?.font);
  }
}

const countOf = (xml, pattern) => (xml.match(pattern) || []).length;

/** What a drawing on a sheet holds. Text boxes are listed with their text, because it is not in any cell. */
function readDrawing(drawing, extras) {
  // New kinds of objects are there twice, the second time as a substitute for old programs.
  const objects = name => all(drawing, name).filter(object => !object.closest('Fallback'));
  extras.charts += objects('chart').length;
  extras.sheetpictures += objects('pic').length;
  extras.shapes += objects('cxnSp').length;
  for (const shape of objects('sp')) {
    // A form field has a hidden shape besides its own part of the file.
    if (at(kid(kid(shape, 'nvSpPr'), 'cNvPr'), 'hidden') === '1') continue;
    const lines = all(shape, 'p').map(line =>
      all(line, 't')
        .map(part => part.textContent)
        .join(''),
    );
    const text = lines.join(' ').trim();
    if (text) extras.texts.push(text);
    else extras.shapes++;
  }
}

function readExtras(zip, path, sheetXml) {
  const extras = { charts: 0, sheetpictures: 0, shapes: 0, comments: 0, formfields: 0, texts: [] };
  for (const { type, target } of Object.values(rels(zip, path))) {
    if (type === 'comments' || type === 'threadedComment') extras.comments++;
    if (type === 'ctrlProp') extras.formfields++;
    if (type === 'drawing') readDrawing(parseXml(zip.text(target)), extras);
  }
  extras.condformat = countOf(sheetXml, /<(?:\w+:)?conditionalFormatting\b/g);
  extras.sheetheader = countOf(sheetXml, /<(?:\w+:)?(?:odd|even|first)(?:Header|Footer)>[^<]/g);
  return extras;
}

export function addXlsxLook(XLSX, wb, zip) {
  const workbook = parseXml(zip.text(WORKBOOK));
  const relations = rels(zip, WORKBOOK);
  const styles = readStyles(zip);
  for (const sheet of kids(kid(workbook, 'sheets'), 'sheet')) {
    const ws = wb.Sheets[at(sheet, 'name')];
    const path = relations[at(sheet, 'r:id')]?.target;
    if (!ws || !path) continue;
    const xml = zip.text(path) || '';
    addLooks(ws, xml, styles);
    ws['!look'] = readSettings(xml);
    ws['!extras'] = readExtras(zip, path, xml);
  }
}
