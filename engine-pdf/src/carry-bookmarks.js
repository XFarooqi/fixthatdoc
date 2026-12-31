// The bookmarks of a newly assembled file: those of all its sources that still lead somewhere.
import { N, PDFDict, PDFHexString, PDFNumber, PDFRef } from './doc.js';
import { isGoTo } from './copier.js';

const PLACE_IN_TREE = ['Parent', 'Prev', 'Next', 'First', 'Last', 'Count', 'SE'];
const TARGET = ['Dest', 'A'];

/** withFiles: one bookmark for every source, with those of the source below it. */
export function carryBookmarks(out, sources, withFiles) {
  const { context, catalog } = out;
  const top = [];
  for (const source of sources) {
    const own = copyBookmarks(source, context);
    if (withFiles && source.places.size) top.push(fileBookmark(source, own, context));
    else top.push(...own);
  }
  if (!top.length) return;
  const outlines = context.obj({ Type: 'Outlines' });
  const ref = context.register(outlines);
  outlines.set(N('Count'), PDFNumber.of(connect(context, ref, top)));
  catalog.set(N('Outlines'), ref);
}

function fileBookmark({ name, places }, below, context) {
  const [firstPage] = places.values();
  const title = PDFHexString.fromText(name || 'Document');
  const bookmark = context.obj({ Title: title, Dest: [firstPage, 'Fit'] });
  const ref = context.register(bookmark);
  if (below.length) bookmark.set(N('Count'), PDFNumber.of(-connect(context, ref, below)));
  return { ref, visible: 0 };
}

/** Copies what still leads somewhere. Returns the outermost bookmarks: [{ ref, visible }], see connect(). */
function copyBookmarks({ doc, copier, places }, context) {
  const list = readBookmarks(doc);
  const below = list.map(() => []);
  const top = [];
  // From the end, so that everything below a bookmark is done before it.
  for (let i = list.length - 1; i >= 0; i--) {
    const { bookmark, parent } = list[i];
    const children = below[i].reverse();
    const leads = isLeading(bookmark, copier, places);
    if (!leads && !children.length) continue;
    const copy = copier.dict(bookmark, leads ? PLACE_IN_TREE : [...PLACE_IN_TREE, ...TARGET]);
    const ref = context.register(copy);
    const isOpen = bookmark.lookup(N('Count'))?.asNumber?.() > 0;
    const count = children.length ? connect(context, ref, children) : 0;
    if (count) copy.set(N('Count'), PDFNumber.of(isOpen ? count : -count));
    (parent < 0 ? top : below[parent]).push({ ref, visible: isOpen ? count : 0 });
  }
  return top.reverse();
}

/** All bookmarks in their order: [{ bookmark, parent }]. parent: the number of the one above it, or -1. */
function readBookmarks(doc) {
  const outlines = doc.catalog.lookup(N('Outlines'));
  const list = [];
  const seen = new Set();
  const waiting =
    outlines instanceof PDFDict ? [{ ref: outlines.get(N('First')), parent: -1 }] : [];
  while (waiting.length) {
    const { ref, parent } = waiting.pop();
    if (!(ref instanceof PDFRef) || seen.has(ref.tag)) continue;
    seen.add(ref.tag);
    const bookmark = doc.context.lookup(ref);
    if (!(bookmark instanceof PDFDict)) continue;
    const number = list.push({ bookmark, parent }) - 1;
    waiting.push({ ref: bookmark.get(N('Next')), parent });
    waiting.push({ ref: bookmark.get(N('First')), parent: number });
  }
  return list;
}

/** Does it lead to a page that came along, or out of the file? */
function isLeading(bookmark, copier, places) {
  const action = bookmark.lookup(N('A'));
  if (action instanceof PDFDict && !isGoTo(action)) return true;
  const page = copier.pageOf(bookmark.lookup(N('Dest')) || action?.lookup(N('D')));
  return page instanceof PDFRef && places.has(page.tag);
}

/**
 * Hangs bookmarks below another one. Returns how many of them show when that one is open.
 * list: [{ ref, visible }], where visible is how many show below each as it is now.
 */
function connect(context, parentRef, list) {
  list.forEach(({ ref }, i) => {
    const bookmark = context.lookup(ref);
    bookmark.set(N('Parent'), parentRef);
    if (i) bookmark.set(N('Prev'), list[i - 1].ref);
    if (i < list.length - 1) bookmark.set(N('Next'), list[i + 1].ref);
  });
  const parent = context.lookup(parentRef);
  parent.set(N('First'), list[0].ref);
  parent.set(N('Last'), list.at(-1).ref);
  return list.reduce((sum, { visible }) => sum + 1 + visible, 0);
}
