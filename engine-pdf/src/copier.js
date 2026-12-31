// Copies objects from one document into another. PDFDocument.copyPages is not enough: it copies the pages that links
// lead to as hidden extra pages, and it loses bookmarks, named places, the list of fields, attachments and layers.
import {
  N,
  nameOf,
  PDFArray,
  PDFDict,
  PDFHexString,
  PDFName,
  PDFNull,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
} from './doc.js';

const isText = value => value instanceof PDFString || value instanceof PDFHexString;
export const textOf = value => (isText(value) ? value.decodeText() : null);

/** The same for the same text or name, however it is written. null when it is neither. */
function keyOf(value) {
  if (isText(value)) return value.asBytes().join();
  return value instanceof PDFName ? '/' + value.decodeText() : null;
}

/** The entries of a name tree in their order: { key, value }. A tree that leads back into itself is read once. */
export function* nameTree(root) {
  const waiting = [root];
  const seen = new Set();
  while (waiting.length) {
    const node = waiting.pop();
    if (!(node instanceof PDFDict) || seen.has(node)) continue;
    seen.add(node);
    const names = node.lookup(N('Names'));
    if (names instanceof PDFArray)
      for (let i = 0; i + 1 < names.size(); i += 2)
        yield { key: names.lookup(i), value: names.get(i + 1) };
    const kids = node.lookup(N('Kids'));
    if (kids instanceof PDFArray)
      for (let i = kids.size() - 1; i >= 0; i--) waiting.push(kids.lookup(i));
  }
}

/** A name tree of a document by its key in the catalog, for example 'EmbeddedFiles'. */
export function nameTreeOf(doc, key) {
  const names = doc.catalog.lookup(N('Names'));
  return nameTree(names instanceof PDFDict ? names.lookup(N(key)) : null);
}

/** All named places of a document: those of old files in /Dests, and the name tree. */
export function namedDests(doc) {
  const found = new Map();
  const old = doc.catalog.lookup(N('Dests'));
  if (old instanceof PDFDict)
    for (const name of old.keys()) found.set(keyOf(name), old.lookup(name));
  for (const { key, value } of nameTreeOf(doc, 'Dests'))
    found.set(keyOf(key), doc.context.lookup(value));
  return found;
}

/** The place itself, [page, how to show it], for a place or its name. null when there is none. */
export function explicitDest(dests, dest) {
  const key = keyOf(dest);
  let place = key === null ? dest : dests.get(key);
  if (place instanceof PDFDict) place = place.lookup(N('D'));
  return place instanceof PDFArray && place.size() ? place : null;
}

/**
 * The page a place is on: a reference, or undefined when there is none. pages: the references of all pages, because
 * some programs write the number of the page.
 */
export function pageOfDest(dests, dest, pages) {
  const page = explicitDest(dests, dest)?.get(0);
  return page instanceof PDFNumber ? pages[page.asNumber()] : page;
}

export const isGoTo = action =>
  action instanceof PDFDict && nameOf(action.lookup(N('S'))) === 'GoTo';

/** The key under which a dictionary says where it leads to, if it does. Bookmarks are known by their title. */
function placeKey(dict) {
  if (isGoTo(dict)) return 'D';
  return nameOf(dict.lookup(N('Subtype'))) === 'Link' || dict.has(N('Title')) ? 'Dest' : null;
}

/** Fonts and layers stay the same when a page is copied a second time. */
const SHARED = ['Font', 'OCG', 'OCMD'];

export class Copier {
  /** pages: the pages that come along, from the tag of each in the source to its reference in the target. */
  constructor(source, target, pages = new Map(), dests = new Map()) {
    this.source = source;
    this.target = target;
    this.pages = pages;
    this.dests = dests;
    this.sourcePages = source.getPages().map(({ ref }) => ref);
    this.sourceTags = new Set(this.sourcePages.map(({ tag }) => tag));
    this.copies = new Map(); // tag in the source -> reference in the target
    this.waiting = []; // objects that have a reference in the target, but are not copied yet
    this.first = null;
  }

  /** For a second copy of the same pages: its notes and fields are new ones, so each can be changed on its own. */
  again(pages) {
    const copier = new Copier(this.source, this.target, pages, this.dests);
    copier.first = this;
    return copier;
  }

  /** A copy of a value. Everything it points to is copied as well, but only once. */
  copy(value) {
    return this.finish(this.copyOf(value));
  }

  /** A copy of a dictionary without some of its entries. */
  dict(value, leftOut = []) {
    return this.finish(this.dictOf(value, leftOut));
  }

  /** Works through a list, because a chain of objects can be longer than functions can call each other. */
  finish(copied) {
    while (this.waiting.length) {
      const { value, ref } = this.waiting.pop();
      this.target.context.assign(ref, this.copyOf(value));
    }
    return copied;
  }

  copyOf(value) {
    if (value instanceof PDFRef) return this.refOf(value);
    if (value instanceof PDFStream) {
      const contents = value instanceof PDFRawStream ? value.contents : value.getContents();
      return PDFRawStream.of(this.dictOf(value.dict), contents);
    }
    if (value instanceof PDFDict) return this.dictOf(value);
    if (!(value instanceof PDFArray)) return value; // everything else cannot be changed, so both can have it
    const list = PDFArray.withContext(this.target.context);
    for (const entry of value.asArray()) list.push(this.copyOf(entry));
    return list;
  }

  refOf(sourceRef) {
    const { tag } = sourceRef;
    if (this.pages.has(tag)) return this.pages.get(tag);
    if (this.sourceTags.has(tag)) return PDFNull; // a page that stays behind must not come in through a link
    if (this.copies.has(tag)) return this.copies.get(tag);
    const value = this.source.context.lookup(sourceRef);
    const type = value instanceof PDFDict ? nameOf(value.lookup(N('Type'))) : null;
    if (value === undefined || type === 'Pages') return PDFNull;
    if (this.first && SHARED.includes(type)) return this.first.copy(sourceRef);
    const ref = this.target.context.nextRef();
    this.copies.set(tag, ref);
    this.waiting.push({ value, ref });
    return ref;
  }

  dictOf(dict, leftOut = []) {
    const copied = PDFDict.withContext(this.target.context);
    const place = placeKey(dict);
    for (const [name, value] of dict.entries()) {
      const key = name.decodeText();
      if (leftOut.includes(key) || key === 'StructParent' || key === 'StructParents') continue;
      if (key !== place) {
        copied.set(name, this.copyOf(value));
        continue;
      }
      const dest = this.destOf(dict.lookup(name));
      if (dest) copied.set(name, dest);
    }
    return copied;
  }

  /** The page of the source to which a place in it belongs. */
  pageOf(dest) {
    return pageOfDest(this.dests, dest, this.sourcePages);
  }

  /** Names of places become the places themselves, so they stay right in a file with other pages. */
  destOf(dest) {
    const place = explicitDest(this.dests, dest);
    if (!place) return null;
    const copied = this.copyOf(place);
    copied.set(0, this.copyOf(this.pageOf(dest)));
    return copied;
  }
}
