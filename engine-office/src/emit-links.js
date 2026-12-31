// Links and bookmarks of a PDF.

const CAN_OPEN = /^(https?:|mailto:|tel:)/i;

/**
 * An address in ASCII, as PDF wants it. What is already written as %XX stays as it is: a second round would turn %2F into %252F,
 * which is another address.
 */
export const addressOf = href =>
  href
    .replace(/\p{Surrogate}/gu, '\ufffd')
    .replace(/%(?![0-9a-f]{2})/gi, '%25')
    .replace(/[^\x21-\x7e]|["<>[\\\]^`{|}]/gu, encodeURIComponent)
    .replace(/\(/g, '%28')
    .replace(/\)/g, '%29');

/** Where a bookmark or a link leads to. y: from the bottom of the page. */
const destination = ({ PDFName }, context, { page, y }) =>
  context.obj([page, PDFName.of('XYZ'), null, y, null]);

/**
 * The link annotations of a page, for those links that lead somewhere: to an address, or to a place in the document, whose name follows
 * a #. places: { page: its reference, y } by name.
 */
export function linksOf(PDFLib, context, { links, height }, places) {
  const annotations = [];
  for (const { href, x, y, w, h } of links) {
    const place = href.startsWith('#') && places.get(href.slice(1));
    if (!place && !CAN_OPEN.test(href)) continue;
    const link = {
      Type: 'Annot',
      Subtype: 'Link',
      Rect: [x, height - y - h, x + w, height - y],
      Border: [0, 0, 0],
    };
    if (place) link.Dest = destination(PDFLib, context, place);
    else {
      const URI = PDFLib.PDFString.of(addressOf(href));
      link.A = context.obj({ Type: 'Action', S: 'URI', URI });
    }
    annotations.push(context.register(context.obj(link)));
  }
  return annotations;
}

/** Puts every heading under the last one before it that has a higher level. */
function treeOf(headings, context) {
  const root = { level: 0, children: [], ref: context.nextRef() };
  const path = [root];
  for (const heading of headings) {
    const entry = { ...heading, children: [], ref: context.nextRef() };
    while (path.length > 1 && path.at(-1).level >= heading.level) path.pop();
    path.at(-1).children.push(entry);
    path.push(entry);
  }
  return root;
}

/** Adds the headings as bookmarks. Each is { title, level, page: its reference, y: from the bottom of the page }. */
export function addOutline(PDFLib, { context, catalog }, headings) {
  if (!headings.length) return;
  const { PDFName, PDFHexString } = PDFLib;
  /** Writes an entry and everything below it. Returns how many entries there are below. */
  const write = (entry, parent, previous, next) => {
    const { children, ref, title } = entry;
    const look = parent
      ? {
          Title: PDFHexString.fromText(title),
          Parent: parent.ref,
          Dest: destination(PDFLib, context, entry),
        }
      : { Type: 'Outlines' };
    if (previous) look.Prev = previous.ref;
    if (next) look.Next = next.ref;
    let count = children.length;
    children.forEach((child, at) => {
      count += write(child, entry, children[at - 1], children[at + 1]);
    });
    if (count)
      Object.assign(look, { First: children[0].ref, Last: children.at(-1).ref, Count: count });
    context.assign(ref, context.obj(look));
    return count;
  };
  const root = treeOf(headings, context);
  write(root);
  catalog.set(PDFName.of('Outlines'), root.ref);
}
