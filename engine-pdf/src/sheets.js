// Several pages on one sheet of paper, or a booklet. Text and drawings stay what they are.
import { N, nameOf, PDFArray, PDFDict, PDFNumber, PDFRef } from './doc.js';
import { mul } from './content.js';
import { isGoTo, namedDests, pageOfDest } from './copier.js';
import { cm, flattenAnnots, invert, pageAsForm, stream } from './overlay.js';

const A4 = [595.28, 841.89];

/** Columns and rows for each number of pages. Where there are two, the one that shows the pages larger is taken. */
const GRIDS = {
  1: [[1, 1]],
  2: [
    [1, 2],
    [2, 1],
  ],
  3: [
    [1, 3],
    [3, 1],
  ],
  4: [[2, 2]],
  6: [
    [2, 3],
    [3, 2],
  ],
  8: [
    [2, 4],
    [4, 2],
  ],
  9: [[3, 3]],
  12: [
    [3, 4],
    [4, 3],
  ],
  16: [[4, 4]],
};

/** What only made sense for the pages as they were. */
const NOT_FOR_SHEETS = [
  'AcroForm',
  'StructTreeRoot',
  'MarkInfo',
  'Dests',
  'OpenAction',
  'PageLabels',
  'AA',
];

const byNumber = (first, second) => first - second;

/**
 * Lengths are in points. orient: 'auto', 'portrait' or 'landscape'. order: 'across' or 'down'. rtl: the first page of
 * a row is on the right. Returns { sheets, linksLost, cols, rows, size }.
 */
export function sheets(
  doc,
  {
    per = 2,
    paper = A4,
    orient = 'auto',
    margin = 18,
    gap = 9,
    border = false,
    order = 'across',
    rtl = false,
    booklet = false,
  } = {},
) {
  const pages = doc.getPages();
  const slots = booklet ? bookletOrder(pages.length, rtl) : pages.map((_, i) => i);
  const linksLost = pages.reduce((sum, page) => sum + linksOn(page), 0);
  const forms = pages.map(page => {
    flattenAnnots(doc, page);
    return pageAsForm(doc, page);
  });
  const grid = bestGrid(forms[0].view, {
    per: booklet ? 2 : per,
    orient: booklet ? 'landscape' : orient,
    paper: [...paper].sort(byNumber),
    margin,
    gap,
  });
  const { columns, rows } = grid;
  const perSheet = columns * rows;
  const refs = [];
  const sheetOf = new Map(); // tag of a page -> the first sheet it is on
  for (let start = 0; start < slots.length; start += perSheet) {
    const placed = slots.slice(start, start + perSheet).flatMap((number, i) => {
      if (number < 0) return []; // an empty side of a booklet
      let column = order === 'down' ? Math.floor(i / rows) : i % columns;
      const row = order === 'down' ? i % rows : Math.floor(i / columns);
      if (rtl && !booklet) column = columns - 1 - column;
      return [{ number, ...placeOf(forms[number].view, grid, column, row, booklet) }];
    });
    const ref = newSheet(doc, placed, forms, grid, border);
    refs.push(ref);
    for (const { number } of placed) {
      const { tag } = pages[number].ref;
      if (!sheetOf.has(tag)) sheetOf.set(tag, ref);
    }
  }
  retarget(doc, sheetOf);
  setPages(doc, refs);
  for (const key of NOT_FOR_SHEETS) doc.catalog.delete(N(key));
  const names = doc.catalog.lookup(N('Names'));
  if (names instanceof PDFDict) names.delete(N('Dests'));
  return { sheets: refs.length, linksLost, cols: columns, rows, size: [grid.width, grid.height] };
}

/** Which page is where, two on each side, so that the folded sheets can be read. -1 stands for an empty place. */
function bookletOrder(count, rtl) {
  const total = Math.ceil(count / 4) * 4;
  const slots = [];
  for (let side = 0; side < total / 2; side++) {
    const outer = total - 1 - side;
    const pair = side % 2 ? [side, outer] : [outer, side];
    if (rtl) pair.reverse();
    slots.push(...pair.map(number => (number < count ? number : -1)));
  }
  return slots;
}

function linksOn({ node }) {
  const list = node.lookup(N('Annots'));
  if (!(list instanceof PDFArray)) return 0;
  const kinds = list.asArray().map((_, i) => nameOf(list.lookup(i)?.lookup?.(N('Subtype'))));
  return kinds.filter(kind => kind === 'Link').length;
}

/** The arrangement that shows the first page as large as possible. */
function bestGrid(view, { per, orient, paper: [short, long], margin, gap }) {
  let best = null;
  for (const direction of orient === 'auto' ? ['portrait', 'landscape'] : [orient]) {
    const [width, height] = direction === 'portrait' ? [short, long] : [long, short];
    for (const [columns, rows] of GRIDS[per] || [[per, 1]]) {
      const cellWidth = (width - 2 * margin - (columns - 1) * gap) / columns;
      const cellHeight = (height - 2 * margin - (rows - 1) * gap) / rows;
      const scale = Math.min(cellWidth / view.width, cellHeight / view.height);
      if (cellWidth <= 0 || cellHeight <= 0 || (best && scale <= best.scale * 1.001)) continue;
      best = { scale, width, height, columns, rows, cellWidth, cellHeight, margin, gap };
    }
  }
  if (!best) throw new Error('the margins leave no room for pages');
  return best;
}

/** Where a page stands on its sheet. The two pages of a booklet meet at the fold, others are in the middle of a cell. */
function placeOf(view, grid, column, row, booklet) {
  const { cellWidth, cellHeight, margin, gap } = grid;
  const scale = Math.min(cellWidth / view.width, cellHeight / view.height);
  const width = view.width * scale;
  const height = view.height * scale;
  const free = cellWidth - width;
  const toTheRight = booklet ? free * (column ? 0 : 1) : free / 2;
  return {
    scale,
    width,
    height,
    x: margin + column * (cellWidth + gap) + toTheRight,
    y: grid.height - margin - row * (cellHeight + gap) - cellHeight + (cellHeight - height) / 2,
  };
}

function newSheet(doc, placed, forms, { width, height }, border) {
  const { context, catalog } = doc;
  const objects = context.obj({});
  let code = '';
  placed.forEach(({ number, scale, x, y, ...size }, i) => {
    const { ref, view } = forms[number];
    objects.set(N('P' + i), ref);
    code += 'q ' + cm(mul(invert(view.matrix), [scale, 0, 0, scale, x, y])) + '/P' + i + ' Do Q\n';
    const frame = [x, y, size.width, size.height].map(value => +value.toFixed(5)).join(' ');
    if (border) code += 'q .5 w .6 G ' + frame + ' re S Q\n';
  });
  const sheet = context.obj({
    Type: 'Page',
    Parent: catalog.get(N('Pages')),
    MediaBox: [0, 0, width, height],
    Resources: { XObject: objects },
    Contents: stream(doc, code),
  });
  return context.register(sheet);
}

/** Bookmarks lead to the sheet on which their page is now, and show all of it. */
function retarget(doc, sheetOf) {
  const { context, catalog } = doc;
  const dests = namedDests(doc);
  const pages = doc.getPages().map(({ ref }) => ref);
  const outlines = catalog.lookup(N('Outlines'));
  const waiting = outlines instanceof PDFDict ? [outlines.get(N('First'))] : [];
  const seen = new Set();
  while (waiting.length) {
    const ref = waiting.pop();
    const bookmark = ref instanceof PDFRef && !seen.has(ref.tag) ? context.lookup(ref) : null;
    if (!(bookmark instanceof PDFDict)) continue;
    seen.add(ref.tag);
    waiting.push(bookmark.get(N('Next')), bookmark.get(N('First')));
    const action = bookmark.lookup(N('A'));
    const target = bookmark.lookup(N('Dest')) || (isGoTo(action) ? action.lookup(N('D')) : null);
    if (!target) continue;
    bookmark.delete(N('A'));
    bookmark.delete(N('Dest'));
    const sheet = sheetOf.get(pageOfDest(dests, target, pages)?.tag);
    if (sheet) bookmark.set(N('Dest'), context.obj([sheet, 'Fit']));
  }
}

function setPages(doc, refs) {
  const root = doc.catalog.lookup(N('Pages'));
  root.set(N('Kids'), doc.context.obj(refs));
  root.set(N('Count'), PDFNumber.of(refs.length));
  for (const key of ['Resources', 'MediaBox', 'CropBox', 'Rotate']) root.delete(N(key));
}
