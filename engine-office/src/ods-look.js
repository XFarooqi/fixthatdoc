// What SheetJS does not read from ODS files (OpenDocument, LibreOffice): hidden rows, columns and sheets, sizes, print areas,
// how the cells look, and what stands on the sheets besides the cells.
import { all, at, kid, kids, parseXml } from './xmlzip.js';
import { isSymbolFont } from './symbol-fonts.js';

const POINTS = { cm: 28.3465, mm: 2.83465, in: 72, pt: 1, pc: 12, px: 0.75 };
/** Excel counts widths in digits of 7 pixels, and a point is 4/3 pixels. */
const DIGITS_PER_POINT = 4 / 3 / 7;
/** Styles of empty cells further away from the last text than this do not matter. */
const REACH = { rows: 100, columns: 26 };
const GROUPS = /^table-(?:header-)?(?:rows|columns)$|^table-(?:row|column)-group$/;

/** A length such as "2.258cm" in points. */
function points(length) {
  const [, number, unit] = /^(-?[\d.]+)(cm|mm|in|pt|pc|px)$/.exec(length ?? '') ?? [];
  return unit ? Number(number) * POINTS[unit] : undefined;
}

const isOn = value => (value ? value !== 'none' : undefined);
const colorOf = value => /^#([0-9a-f]{6})$/i.exec(value ?? '')?.[1].toUpperCase();

/** A line such as "0.75pt solid #000000". */
function lineOf(text) {
  if (!text) return undefined;
  const parts = text.split(/\s+/);
  const width = parts.map(points).find(Boolean);
  return width ? { w: width, color: parts.map(colorOf).find(Boolean) ?? '000000' } : null;
}

const withoutGaps = values =>
  Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined));

function fontOf(properties, families) {
  const name = at(properties, 'style:font-name');
  const weight = at(properties, 'fo:font-weight');
  return withoutGaps({
    b: weight ? weight === 'bold' || Number(weight) >= 600 : undefined,
    i: isOn(at(properties, 'fo:font-style')?.replace('normal', 'none')),
    u: isOn(at(properties, 'style:text-underline-style')),
    s: isOn(at(properties, 'style:text-line-through-style')),
    size: points(at(properties, 'fo:font-size')),
    color: colorOf(at(properties, 'fo:color')),
    font: families.get(name) ?? name ?? undefined,
  });
}

function borderOf(properties) {
  const all = lineOf(at(properties, 'fo:border'));
  const side = name => lineOf(at(properties, `fo:border-${name}`)) ?? all;
  return withoutGaps({ l: side('left'), r: side('right'), t: side('top'), b: side('bottom') });
}

/** The look of cells by the name of their style: styles(family, name) → { font, fill, border, h, v, wrap }. */
function readStyles(zip, content) {
  const common = parseXml(zip.text('styles.xml'));
  const families = new Map();
  for (const root of [common, content])
    for (const face of kids(kid(root, 'font-face-decls')))
      families.set(at(face, 'style:name'), at(face, 'svg:font-family')?.replace(/['"]/g, ''));

  const elements = new Map();
  const groups = [kid(common, 'styles'), kid(content, 'automatic-styles')];
  for (const style of groups.flatMap(group => kids(group))) {
    const name = style.localName === 'default-style' ? '' : at(style, 'style:name');
    elements.set(`${at(style, 'style:family')} ${name}`, style);
  }

  const looks = new Map();
  const lookOf = (family, name) => {
    const key = `${family} ${name}`;
    if (looks.has(key)) return looks.get(key);
    looks.set(key, {}); // a style that leads back to itself ends here
    const element = elements.get(key);
    if (!element) return name ? lookOf(family, '') : {};
    const parent = name ? lookOf(family, at(element, 'style:parent-style-name') ?? '') : {};
    const cell = kid(element, 'table-cell-properties');
    const vertical = at(cell, 'style:vertical-align');
    const wrap = at(cell, 'fo:wrap-option');
    const fill = at(cell, 'fo:background-color');
    const own = withoutGaps({
      fill: fill ? (colorOf(fill) ?? null) : undefined,
      h: at(kid(element, 'paragraph-properties'), 'fo:text-align')
        ?.replace('start', 'left')
        .replace('end', 'right'),
      v: vertical ? vertical.replace('middle', 'center') : undefined,
      wrap: wrap ? wrap === 'wrap' : undefined,
    });
    const look = {
      ...parent,
      ...own,
      font: { ...parent.font, ...fontOf(kid(element, 'text-properties'), families) },
      border: { ...parent.border, ...borderOf(cell) },
    };
    looks.set(key, look);
    return look;
  };
  return { lookOf, element: (family, name) => elements.get(`${family} ${name}`) };
}

/** The rows or columns of a table, also those in groups: { element, count, isHidden }. */
function* linesOf(parent, name, isHidden = false) {
  for (const child of kids(parent)) {
    const hides =
      isHidden ||
      /collapse|filter/.test(at(child, 'table:visibility') ?? '') ||
      at(child, 'table:display') === 'false';
    if (child.localName === name) {
      const count = Number(at(child, `table:number-${name.slice(6)}s-repeated`)) || 1;
      yield { element: child, count, isHidden: hides };
    } else if (GROUPS.test(child.localName)) yield* linesOf(child, name, hides);
  }
}

/** The text of a cell as [{ text, font }]. */
function textParts(cell, cellFont, styles) {
  const parts = [];
  const add = (node, font) => {
    if (node.nodeType === Node.TEXT_NODE) parts.push({ text: node.data, font });
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const name = node.localName;
    if (name === 's') parts.push({ text: ' '.repeat(Number(at(node, 'text:c')) || 1), font });
    if (name === 'line-break') parts.push({ text: '\n', font });
    const own = name === 'span' && styles.lookOf('text', at(node, 'text:style-name')).font?.font;
    for (const child of node.childNodes) add(child, own || font);
  };
  kids(cell, 'p').forEach((paragraph, index) => {
    if (index) parts.push({ text: '\n', font: cellFont });
    add(paragraph, cellFont);
  });
  return parts;
}

/** SheetJS takes the text of a text box for that of the cell where the box is anchored. */
function forgetTextBoxes(ws, address, element, parts) {
  const hasBox = kids(element).some(child =>
    child.namespaceURI.includes('opendocument:xmlns:drawing'),
  );
  if (!hasBox || ws[address]?.t !== 's') return;
  const text = parts.map(part => part.text).join('');
  if (text) ws[address] = { t: 's', v: text, w: text };
  else delete ws[address];
}

/** Hidden columns and widths. The result has the default style of each column. */
function readColumns(table, ws, styles, end) {
  const settings = (ws['!cols'] ??= []);
  const defaults = [];
  let c = 0;
  for (const { element, count, isHidden } of linesOf(table, 'table-column')) {
    const style = styles.element('table-column', at(element, 'table:style-name'));
    const width = points(at(kid(style, 'table-column-properties'), 'style:column-width'));
    for (let place = c; place < Math.min(c + count, end.c + 1); place++) {
      settings[place] = { width: width && width * DIGITS_PER_POINT, hidden: isHidden };
      defaults[place] = at(element, 'table:default-cell-style-name');
    }
    c += count;
  }
  return defaults;
}

/** Gives a cell its look. SheetJS leaves out empty cells and the sign of negative times. */
function setCell(XLSX, ws, r, c, element, look, styles) {
  const address = XLSX.utils.encode_cell({ r, c });
  const parts = textParts(element, look.font.font, styles);
  forgetTextBoxes(ws, address, element, parts);
  const hasLook = look.fill || Object.values(look.border).some(Boolean);
  if (!ws[address] && !hasLook) return;
  const cell = (ws[address] ??= { t: 'z' });
  cell.look = look;
  if (cell.t === 's' && parts.some(part => isSymbolFont(part.font))) cell.parts = parts;
  if (at(element, 'office:time-value')?.startsWith('-')) cell.v = -Math.abs(cell.v);
}

function readRows(XLSX, table, ws, styles, end, defaults) {
  const settings = (ws['!rows'] ??= []);
  let r = 0;
  for (const { element: row, count, isHidden } of linesOf(table, 'table-row')) {
    if (r > end.r) break;
    const style = styles.element('table-row', at(row, 'table:style-name'));
    const height = points(at(kid(style, 'table-row-properties'), 'style:row-height'));
    for (let place = r; place < Math.min(r + count, end.r + 1); place++) {
      settings[place] = { hpt: height, hidden: isHidden };
      let c = 0;
      for (const cell of kids(row)) {
        const repeated = Number(at(cell, 'table:number-columns-repeated')) || 1;
        for (let column = c; column < Math.min(c + repeated, end.c + 1); column++) {
          const name =
            at(cell, 'table:style-name') ??
            at(row, 'table:default-cell-style-name') ??
            defaults[column];
          setCell(XLSX, ws, place, column, cell, styles.lookOf('table-cell', name ?? ''), styles);
        }
        c += repeated;
      }
    }
    r += count;
  }
}

/** "Areas.A1:Areas.B2 $'My sheet'.$D$6:.$E$7" as Excel writes it. */
function printAreaOf(table) {
  const areas = at(table, 'table:print-ranges') ?? '';
  const corners = areas.matchAll(
    /\.\$?([A-Z]+)\$?(\d+):(?:'[^']*'|[^\s'.]*)*\.\$?([A-Z]+)\$?(\d+)/g,
  );
  return Array.from(corners, ([, left, top, right, bottom]) => {
    return `!$${left}$${top}:$${right}$${bottom}`;
  }).join(',');
}

function readExtras(table) {
  const objects = all(table, 'object');
  const isPreview = image => objects.some(object => object.parentNode === image.parentNode);
  const boxes = [...all(table, 'text-box'), ...all(table, 'custom-shape')];
  const textOf = box => all(box, 'p').map(line => line.textContent);
  const texts = boxes.map(box => textOf(box).join(' ').trim()).filter(Boolean);
  return {
    charts: objects.length,
    sheetpictures: all(table, 'image').filter(image => !isPreview(image)).length,
    shapes: boxes.length - texts.length + all(table, 'line').length,
    comments: all(table, 'annotation').length,
    texts,
  };
}

export function addOdsLook(XLSX, wb, zip) {
  const content = parseXml(zip.text('content.xml'));
  const tables = kids(kid(kid(content, 'body'), 'spreadsheet'), 'table');
  const styles = readStyles(zip, content);
  wb.Workbook ??= {};
  wb.Workbook.Names ??= [];
  wb.Workbook.Sheets ??= [];
  for (const table of tables) {
    const name = at(table, 'table:name');
    const index = wb.SheetNames.indexOf(name);
    const ws = wb.Sheets[name];
    if (!ws) continue;
    const properties = kid(
      styles.element('table', at(table, 'table:style-name')),
      'table-properties',
    );
    const isHidden = at(properties, 'table:display') === 'false';
    wb.Workbook.Sheets[index] = { ...wb.Workbook.Sheets[index], name, Hidden: isHidden ? 1 : 0 };
    ws['!look'] = { rtl: at(properties, 'style:writing-mode') === 'rl-tb' };
    ws['!extras'] = readExtras(table);
    const area = printAreaOf(table);
    if (area) wb.Workbook.Names.push({ Name: '_xlnm.Print_Area', Sheet: index, Ref: area });
    const used = ws['!ref'] ? XLSX.utils.decode_range(ws['!ref']).e : { r: 0, c: 0 };
    const end = { r: used.r + REACH.rows, c: used.c + REACH.columns };
    readRows(XLSX, table, ws, styles, end, readColumns(table, ws, styles, end));
  }
}
