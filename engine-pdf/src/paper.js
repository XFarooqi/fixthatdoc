// Puts pages on another paper size. Text and drawings are scaled as they are; notes, links and fields move along.
import { inherited, N, nameOf, PDFArray, PDFDict, PDFNumber, PDFRef, PDFStream } from './doc.js';
import { addContent, cm, drawingOf, pageAsForm, stream } from './overlay.js';
import { pageView } from './pages.js';

const OTHER_BOXES = ['CropBox', 'TrimBox', 'BleedBox', 'ArtBox', 'Thumb', 'UserUnit'];

/** Where the coordinates are in the entries of a comment, always x and y in turn. */
const POINT_LISTS = ['Rect', 'QuadPoints', 'Vertices', 'InkList', 'L', 'CL'];

/** What the numbers after the page mean in a link, for each way to show the page. */
const DEST_NUMBERS = { XYZ: 'xy', FitH: 'y', FitBH: 'y', FitV: 'x', FitBV: 'x', FitR: 'xyxy' };

/**
 * paper: [width, height] in points, in any order. orient: 'auto' keeps the direction of each page. scale: 'fit', or
 * 'none' for a page whose content keeps its size and stands in the middle.
 */
export function resizePages(
  doc,
  numbers,
  { paper, orient = 'auto', margin = 0, scale: mode = 'fit' },
) {
  const pages = doc.getPages();
  const [short, long] = [Math.min(...paper), Math.max(...paper)];
  const moved = new Map(); // tag of a page -> its matrix
  for (const number of numbers) {
    const page = pages[number];
    const view = pageView(page);
    const isWide = orient === 'auto' ? view.width > view.height : orient === 'landscape';
    const [width, height] = isWide ? [long, short] : [short, long];
    const scale =
      mode === 'fit'
        ? Math.min((width - 2 * margin) / view.width, (height - 2 * margin) / view.height)
        : view.unit;
    if (!(scale > 0)) throw new Error('the margin is larger than the paper');
    const matrix = resizePage(doc, page, view, [width, height], scale, mode);
    moved.set(page.ref.tag, matrix);
  }
  moveLinks(doc, moved);
}

/** Returns the matrix from the old place of everything on the page to its new one. */
function resizePage(doc, page, view, size, scale, mode) {
  const { context } = doc;
  const leaf = page.node;
  const [width, height] = view.rotate % 180 ? [size[1], size[0]] : size; // before the page is turned
  const [left, bottom, right, top] = view.box;
  const x = (width - (right - left) * scale) / 2 - left * scale;
  const y = (height - (top - bottom) * scale) / 2 - bottom * scale;
  const matrix = [scale, 0, 0, scale, x, y];
  const resources = inherited(leaf, 'Resources');
  const hasPatterns =
    resources instanceof PDFDict &&
    (resources.lookup(N('Pattern')) || resources.lookup(N('Shading')));
  if (hasPatterns || mode !== 'fit') {
    // Patterns do not follow a matrix in the drawing of the page, but they do follow a form.
    const { ref } = pageAsForm(doc, page);
    leaf.delete(N('Contents'));
    leaf.set(N('Resources'), context.obj({}));
    addContent(doc, page, [ref], ([name]) => cm(matrix) + name + ' Do');
  } else {
    const frame = [left, bottom, right - left, top - bottom].map(value => +value.toFixed(5));
    const start = stream(doc, 'q ' + cm(matrix) + frame.join(' ') + ' re W n\n');
    const parts = [start, ...drawingOf(doc, leaf), stream(doc, '\nQ\n')];
    leaf.set(N('Contents'), context.obj(parts));
  }
  for (const key of OTHER_BOXES) leaf.delete(N(key));
  const box = context.obj([0, 0, width, height]);
  leaf.set(N('MediaBox'), box);
  if (inherited(leaf, 'CropBox')) leaf.set(N('CropBox'), box);
  moveAnnotations(leaf, matrix);
  return matrix;
}

function moveAnnotations(leaf, [scale, , , , x, y]) {
  const movePoints = list => {
    if (!(list instanceof PDFArray)) return;
    for (let i = 0; i < list.size(); i++) {
      const entry = list.lookup(i);
      if (entry instanceof PDFNumber)
        list.set(i, PDFNumber.of(entry.asNumber() * scale + (i % 2 ? y : x)));
      else movePoints(entry);
    }
  };
  const annotations = leaf.lookup(N('Annots'));
  if (!(annotations instanceof PDFArray)) return;
  for (let i = 0; i < annotations.size(); i++) {
    const annotation = annotations.lookup(i);
    if (!(annotation instanceof PDFDict)) continue;
    for (const key of POINT_LISTS) movePoints(annotation.lookup(N(key)));
  }
}

/** Links and bookmarks can say which part of a page they lead to. */
function moveLinks({ context }, moved) {
  const seen = new Set();
  for (const [, object] of context.enumerateIndirectObjects()) {
    const waiting = [object];
    while (waiting.length) {
      const next = waiting.pop();
      const value = next instanceof PDFStream ? next.dict : next;
      const isHolder = value instanceof PDFDict || value instanceof PDFArray;
      if (!isHolder || seen.has(value)) continue; // what is only pointed to gets its own turn
      seen.add(value);
      if (value instanceof PDFArray && moveDest(value, moved)) continue;
      waiting.push(...(value instanceof PDFDict ? value.values() : value.asArray()));
    }
  }
}

/** Is it [page, how to show it, numbers]? Then the numbers are moved. */
function moveDest(list, moved) {
  const page = list.size() > 2 && list.get(0);
  const matrix = page instanceof PDFRef && moved.get(page.tag);
  const meanings = matrix && DEST_NUMBERS[nameOf(list.get(1))];
  if (!meanings) return false;
  const [scale, , , , x, y] = matrix;
  [...meanings].forEach((axis, i) => {
    const entry = list.lookup(i + 2);
    if (entry instanceof PDFNumber)
      list.set(i + 2, PDFNumber.of(entry.asNumber() * scale + (axis === 'x' ? x : y)));
  });
  return true;
}
