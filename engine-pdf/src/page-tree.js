// The list of pages. Files can count their pages wrong, name pages that are not there, name a page twice, or lead from
// the list back into the list. Viewers cope with that in different ways, so here such a list is written anew: then
// everything that looks at the file sees the same pages.
import {
  inheritedEntry,
  N,
  nameOf,
  PDFArray,
  PDFCatalog,
  PDFDict,
  PDFNumber,
  PDFPageLeaf,
  PDFPageTree,
  PDFRef,
} from './doc.js';

const INHERITED = ['Resources', 'MediaBox', 'CropBox', 'Rotate'];
const TOO_MANY = 100000; // pages that a file claims to have and does not. More than that is just a wrong number

/**
 * Call this before doc.getPages(). Returns
 *   found     how many pages there are
 *   missing   how many are known to be missing
 *   isMended  whether the list had to be written anew
 *   isGuess   true when it could not be read at all, so that nobody knows how many pages there were
 */
export function mendPageTree(doc) {
  const { context } = doc;
  const isOtherCatalog = mendCatalog(doc);
  const root = doc.catalog?.get(N('Pages'));
  const isGuess = !(context.lookup(root) instanceof PDFDict);
  const isLoop = !isGuess && context.lookup(root).delete(N('Parent')); // nothing is above the root
  const tree = readTree(context, isGuess ? orphans(context, 'Pages') : [root]);
  if (tree.isSound && !isGuess)
    return { found: tree.pages.length, missing: 0, isMended: isOtherCatalog || isLoop, isGuess };
  const pages = [...tree.pages, ...(isGuess || tree.gaps ? orphans(context, 'Page') : [])];
  if (pages.length) writeTree(doc, pages);
  const claimed = tree.claimed - pages.length;
  const isLikely = claimed > 0 && claimed < TOO_MANY;
  const missing = tree.gaps && isLikely ? claimed : 0;
  return { found: pages.length, missing, isMended: pages.length > 0, isGuess };
}

/**
 * The catalog is where everything begins. A damaged file can name another object there, or none. Then the last catalog
 * of the file is taken. Returns whether something had to be changed. Without any catalog, doc.catalog is undefined.
 */
function mendCatalog(doc) {
  if (doc.catalog instanceof PDFCatalog) return false;
  const { context } = doc;
  const hasPages = dict => dict instanceof PDFDict && dict.lookup(N('Pages')) instanceof PDFDict;
  let catalog = context
    .enumerateIndirectObjects()
    .map(([, object]) => object)
    .findLast(object => object instanceof PDFCatalog && hasPages(object));
  if (!catalog && hasPages(doc.catalog)) {
    // Only its type is wrong.
    catalog = PDFCatalog.fromMapWithContext(new Map(doc.catalog.entries()), context);
    catalog.set(N('Type'), N('Catalog'));
  }
  doc.catalog = catalog;
  if (catalog)
    context.trailerInfo.Root = context.getObjectRef(catalog) || context.register(catalog);
  return true;
}

/** All pages in their order, as references, and whether everything about the list is right. */
function readTree(context, roots) {
  const pages = [];
  const nodes = []; // { claimed, found, parent }, each after the one it belongs to
  const seen = new Set();
  let gaps = 0;
  let isSound = true;
  const waiting = roots.map(ref => ({ ref, parent: null })).reverse();
  while (waiting.length) {
    const { ref, parent } = waiting.pop();
    const node = context.lookup(ref);
    if (!(node instanceof PDFDict)) {
      gaps++;
      isSound = false;
      continue;
    }
    const kids = node.lookup(N('Kids'));
    const isPage = !(kids instanceof PDFArray) && nameOf(node.lookup(N('Type'))) !== 'Pages';
    const isKnown = seen.has(node);
    seen.add(node);
    if (isKnown || !(ref instanceof PDFRef)) isSound = false;
    if (isPage) {
      pages.push(ref);
      if (!(node instanceof PDFPageLeaf)) isSound = false;
      if (parent) parent.found++;
      else isSound = false;
      continue;
    }
    if (isKnown) continue;
    if (!(node instanceof PDFPageTree)) isSound = false;
    const entry = { claimed: node.lookup(N('Count'))?.asNumber?.(), found: 0, parent };
    nodes.push(entry);
    const list = kids instanceof PDFArray ? kids.asArray() : [];
    for (const kid of list.reverse()) waiting.push({ ref: kid, parent: entry });
  }
  for (const { claimed, found, parent } of nodes.reverse()) {
    if (claimed !== found) isSound = false;
    if (parent) parent.found += found;
  }
  return { pages, gaps, isSound, claimed: nodes.at(-1)?.claimed || 0 };
}

/**
 * Pages, or lists of pages, whose list is gone. When the end of a file is lost, the lists often are, too, but the
 * pages before that are still there.
 */
function orphans(context, type) {
  const isOrphan = object =>
    object instanceof PDFDict &&
    nameOf(object.lookup(N('Type'))) === type &&
    !(object.lookup(N('Parent')) instanceof PDFDict);
  return context
    .enumerateIndirectObjects()
    .filter(([, object]) => isOrphan(object))
    .map(([ref]) => ref);
}

/** One flat list. Everything that pages took over from the lists above them is written into the pages. */
function writeTree(doc, entries) {
  const { context } = doc;
  const written = new Set();
  const refs = entries.map(entry => {
    const node = context.lookup(entry);
    const ref = entry instanceof PDFRef && !written.has(entry) ? entry : context.nextRef();
    written.add(ref);
    const page = PDFPageLeaf.fromMapWithContext(new Map(node.entries()), context);
    for (const key of INHERITED) {
      const value = inheritedEntry(node, key);
      if (value !== undefined) page.set(N(key), value);
    }
    page.set(N('Type'), N('Page'));
    context.assign(ref, page);
    return ref;
  });
  const tree = PDFPageTree.withContext(context);
  const root = context.register(tree);
  tree.set(N('Kids'), context.obj(refs));
  tree.set(N('Count'), PDFNumber.of(refs.length));
  for (const ref of refs) context.lookup(ref).set(N('Parent'), root);
  if (doc.catalog) {
    doc.catalog.set(N('Pages'), root);
    return;
  }
  doc.catalog = PDFCatalog.withContextAndPages(context, root);
  context.trailerInfo.Root = context.register(doc.catalog);
}
