// Where a text can stand in a PDF besides the drawing of its pages: comments, fields, bookmarks, properties and so on.
import { commentsOf, kindOf } from './comments.js';
import { PDFArray, PDFDict, PDFHexString, PDFRef, PDFStream, PDFString } from './doc.js';

/** Parts of the file by their key in the catalog. Everything else is called 'other'. */
const PARTS = {
  Outlines: 'bookmarks',
  Metadata: 'properties',
  StructTreeRoot: 'descriptions',
  OCProperties: 'layers',
  PageLabels: 'page labels',
  AcroForm: 'field',
  Dests: 'link targets',
  Names: 'names',
};
const NAMES = { Dests: 'link targets', JavaScript: 'scripts' };

/** Dictionaries whose keys are not fixed by the rules for PDF: the program that wrote the file chose them. */
const FREE_KEYS =
  /^(Font|XObject|ExtGState|ColorSpace|Pattern|Shading|Properties|Dests|CharProcs|N|D|R)$/;

/**
 * Visits everything the file holds, once. A place is { kind, page, comment }; pages, comments, links and fields
 * have a page number. `see` may have these functions:
 *   text(value, item)    a string
 *   stream(stream, item)
 *   name(text, item)     a name that the writing program chose
 * item: { place, key, holder, holderKey, replace }, where replace(next) puts something else in its place. The items
 * of a list have the key of the list.
 * Returns the tags of all objects that can be reached. The others are leftovers of earlier versions.
 */
export function explore(doc, see) {
  const { context, catalog } = doc;
  const homes = new Map(); // objects that several parts point to -> the place they belong to
  doc.getPages().forEach((page, i) => {
    homes.set(page.node, { kind: 'page', page: i });
    for (const comment of commentsOf(page))
      homes.set(comment, { kind: kindOf(comment), page: i, comment });
  });
  const reached = new Set();
  const seen = new Set();

  const visit = start => {
    const waiting = [start];
    while (waiting.length) {
      const item = waiting.pop();
      const { place, key } = item;
      let { value } = item;
      if (value instanceof PDFRef) {
        const ref = value;
        reached.add(ref.tag);
        value = context.lookup(ref);
        item.replace = next => context.assign(ref, next);
      }
      if (value instanceof PDFString || value instanceof PDFHexString) see.text?.(value, item);
      const isHolder = [PDFDict, PDFArray, PDFStream].some(type => value instanceof type);
      if (!isHolder || seen.has(value)) continue;
      const home = homes.get(value);
      if (home && home !== place) continue; // it gets its own turn
      seen.add(value);
      if (value instanceof PDFStream) see.stream?.(value, item);
      if (value instanceof PDFDict && FREE_KEYS.test(key))
        for (const name of value.keys()) see.name?.(name.decodeText(), item);
      for (const child of childrenOf(value, item)) waiting.push(child);
    }
  };

  for (const [value, place] of homes) visit({ value, place });
  for (const page of doc.getPages()) reached.add(page.ref.tag);
  const root = context.trailerInfo.Root;
  if (root instanceof PDFRef) reached.add(root.tag);
  seen.add(catalog);
  for (const item of childrenOf(catalog, { place: {} }))
    visit({ ...item, place: { kind: PARTS[item.key] || 'other' } });
  if (context.trailerInfo.Info)
    visit({ value: context.trailerInfo.Info, place: { kind: 'properties' } });
  return reached;
}

/** Takes out all objects that nothing leads to, such as earlier versions of a page. */
export function dropUnreached(doc) {
  const reached = explore(doc, {});
  for (const [ref] of doc.context.enumerateIndirectObjects())
    if (!reached.has(ref.tag)) doc.context.delete(ref);
}

function childrenOf(holder, { place, key: holderKey, holderKey: outerKey }) {
  if (holder instanceof PDFArray)
    return holder.asArray().map((value, i) => ({
      value,
      place,
      key: holderKey,
      holder,
      holderKey: outerKey,
      replace: next => holder.set(i, next),
    }));
  const dict = holder instanceof PDFStream ? holder.dict : holder;
  return dict.entries().map(([name, value]) => {
    const key = name.decodeText();
    return {
      value,
      place: place.kind === 'names' ? { kind: NAMES[key] || 'other' } : place,
      key,
      holder: dict,
      holderKey,
      replace: next => dict.set(name, next),
    };
  });
}
