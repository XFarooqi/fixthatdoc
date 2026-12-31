// Pages that are in a file, but not in its list of pages. Some programs leave them behind when they take a page out:
// a bookmark, a link or the structure of the document still leads to them, so everything on them stays in the file.
// Nobody sees that, and whoever took such a page out expects it to be gone. So they are dropped when a file is opened.
import { N, PDFArray, PDFDict, PDFName, PDFNull, PDFRef, PDFStream, nameOf } from './doc.js';
import { dropUnreached, explore } from './places.js';

/** Returns how many there were. Call it when the list of pages is in order. */
export function dropLostPages(doc) {
  const { context } = doc;
  const candidates = lostPages(doc);
  if (!candidates.length) return 0;
  const reached = explore(doc, {});
  const pages = candidates.filter(([ref]) => reached.has(ref.tag)).map(([, page]) => page);
  if (!pages.length) return 0; // nothing leads to them, so they will not be written
  const gone = new Set(pages);
  const numbers = new Set(); // under which the structure of the document knows them
  for (const box of boxesOnlyOn(doc, pages)) gone.add(box);
  for (const thing of gone) {
    const number = thing.lookup(N('StructParents')) ?? thing.lookup(N('StructParent'));
    if (number?.asNumber) numbers.add(number.asNumber());
  }
  for (const field of fieldsOnlyOf(gone)) gone.add(field);
  for (const element of descriptionsOf(doc, gone)) gone.add(element);
  forget(context, gone, { numbers, fixed: fixedLists(doc) });
  dropUnreached(doc);
  return pages.length;
}

function lostPages(doc) {
  const known = new Set(doc.getPages().map(({ node }) => node));
  const isPage = object => {
    if (!(object instanceof PDFDict)) return false;
    const type = nameOf(object.lookup(N('Type')));
    if (type) return type === 'Page' || type === 'Template';
    return object.has(N('MediaBox')) && object.has(N('Contents'));
  };
  return doc.context
    .enumerateIndirectObjects()
    .filter(([, object]) => isPage(object) && !known.has(object));
}

const dictsIn = list =>
  list instanceof PDFArray
    ? list.asArray().flatMap((_, i) => {
        const item = list.lookup(i);
        return item instanceof PDFDict ? [item] : [];
      })
    : [];

/** Comments, links and boxes of fields that no other page shows. */
function boxesOnlyOn(doc, pages) {
  const boxesOf = page => dictsIn(page.lookup(N('Annots')));
  const shown = new Set(doc.getPages().flatMap(({ node }) => boxesOf(node)));
  return pages.flatMap(boxesOf).filter(box => !shown.has(box));
}

/** Fields that had all their boxes there. */
function fieldsOnlyOf(gone) {
  const fields = new Set();
  const isGone = field => gone.has(field) || fields.has(field);
  for (const box of gone)
    for (let field = box.lookup(N('Parent')); field instanceof PDFDict;) {
      const kids = dictsIn(field.lookup(N('Kids')));
      if (!kids.length || isGone(field) || !kids.every(isGone)) break;
      fields.add(field);
      field = field.lookup(N('Parent'));
    }
  return fields;
}

/* ---------- the structure of the document ---------- */

/**
 * The structure tells which parts of a page are headings, paragraphs and pictures, and what they show or say. Takes
 * the parts of lost pages out. Returns the elements that have no other part.
 */
function descriptionsOf(doc, gone) {
  const root = doc.catalog.lookup(N('StructTreeRoot'));
  const empty = new Set();
  if (!(root instanceof PDFDict)) return empty;
  const list = []; // { element, page }, each after the one it belongs to
  const seen = new Set();
  const waiting = [{ element: root, page: undefined }];
  while (waiting.length) {
    const item = waiting.pop();
    if (seen.has(item.element)) continue;
    seen.add(item.element);
    item.page = item.element.lookup(N('Pg')) || item.page;
    list.push(item);
    for (const kid of kidsOf(item.element))
      if (isElement(kid)) waiting.push({ element: kid, page: item.page });
  }
  for (const { element, page } of list.reverse()) {
    const kids = kidsOf(element);
    const left = kids.filter(kid => !isPartOf(kid, page, gone) && !empty.has(kid));
    if (left.length === kids.length && (kids.length || !gone.has(page))) continue;
    if (!left.length && element !== root) empty.add(element);
    else setKids(element, left);
  }
  return empty;
}

const isElement = kid =>
  kid instanceof PDFDict && !/^(MCR|OBJR)$/.test(nameOf(kid.lookup(N('Type'))));

function kidsOf(element) {
  const kids = element.lookup(N('K'));
  if (kids instanceof PDFArray) return kids.asArray().map((_, i) => kids.lookup(i));
  return kids === undefined ? [] : [kids];
}

/** Is it a drawing or a comment on a lost page? */
function isPartOf(kid, page, gone) {
  if (!(kid instanceof PDFDict)) return gone.has(page);
  if (isElement(kid)) return false;
  return gone.has(kid.lookup(N('Pg')) || page) || gone.has(kid.lookup(N('Obj')));
}

function setKids(element, left) {
  const old = element.lookup(N('K'));
  if (!(old instanceof PDFArray) || !left.length) {
    element.delete(N('K'));
    return;
  }
  const stays = new Set(left);
  for (let i = old.size() - 1; i >= 0; i--) if (!stays.has(old.lookup(i))) old.remove(i);
}

/** Lists of elements in which the place of an entry is the number of a part on the page. */
function fixedLists(doc) {
  const lists = new Set();
  const root = doc.catalog.lookup(N('StructTreeRoot'));
  const waiting = root instanceof PDFDict ? [root.lookup(N('ParentTree'))] : [];
  const seen = new Set();
  while (waiting.length) {
    const node = waiting.pop();
    if (!(node instanceof PDFDict) || seen.has(node)) continue;
    seen.add(node);
    const entries = node.lookup(N('Nums'));
    if (entries instanceof PDFArray)
      for (let i = 1; i < entries.size(); i += 2) lists.add(entries.lookup(i));
    waiting.push(...dictsIn(node.lookup(N('Kids'))));
  }
  return lists;
}

/* ---------- everything that leads there ---------- */

/**
 * Takes out all references to things that are gone, and the targets of links and bookmarks that lie on lost pages.
 * numbers: under which the structure of the document knows these things. fixed: see fixedLists().
 */
function forget(context, gone, { numbers, fixed }) {
  const isGone = value => gone.has(context.lookup(value)) || leadsNowhere(context.lookup(value));
  /** A place on a page is a list that begins with the page. An action can lead there, too. */
  const leadsNowhere = value => {
    if (value instanceof PDFArray)
      return value.size() > 1 && gone.has(value.lookup(0)) && value.lookup(1) instanceof PDFName;
    if (!(value instanceof PDFDict) || !value.has(N('D'))) return false;
    const isAction = nameOf(value.lookup(N('S'))) === 'GoTo';
    return (isAction || !value.has(N('S'))) && leadsNowhere(value.lookup(N('D')));
  };
  const waiting = context.enumerateIndirectObjects().map(([, value]) => ({ value, key: '' }));
  while (waiting.length) {
    const { value, key } = waiting.pop();
    const holder = value instanceof PDFStream ? value.dict : value;
    if (gone.has(holder)) continue;
    if (holder instanceof PDFDict)
      for (const [name, entry] of holder.entries()) {
        if (isGone(entry)) holder.delete(name);
        else if (!(entry instanceof PDFRef)) waiting.push({ value: entry, key: name.decodeText() });
      }
    if (holder instanceof PDFArray) {
      if (key === 'Names' || key === 'Nums') dropPairs(holder, isGone, key === 'Nums' && numbers);
      else dropEntries(holder, isGone, fixed.has(holder));
      for (const entry of holder.asArray())
        if (!(entry instanceof PDFRef)) waiting.push({ value: entry, key: '' });
    }
  }
}

/** In lists of names and of numbers there are two entries for each thing. */
function dropPairs(list, isGone, numbers) {
  for (let i = list.size() - 2; i >= 0; i -= 2) {
    const isKnown = numbers && numbers.has(list.lookup(i)?.asNumber?.());
    if (!isKnown && !isGone(list.get(i + 1))) continue;
    list.remove(i + 1);
    list.remove(i);
  }
}

function dropEntries(list, isGone, isFixed) {
  for (let i = list.size() - 1; i >= 0; i--) {
    if (!isGone(list.get(i))) continue;
    if (isFixed) list.set(i, PDFNull);
    else list.remove(i);
  }
}
