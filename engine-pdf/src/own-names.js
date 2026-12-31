// Names and entries in a PDF that no rule knows, because the program that wrote the file made them up. They can say
// anything, and no viewer shows them.
import { N, PDFArray, PDFDict, PDFName, PDFStream, nameOf } from './doc.js';

const words = text => new Set(text.split(/\s+/).filter(Boolean));

/** What the rules know in a page, in a branch of the page tree and in the catalog. */
const KNOWN = {
  page: words(`Type Parent Resources MediaBox CropBox BleedBox TrimBox ArtBox BoxColorInfo Contents Rotate Group B Dur
    Trans Annots AA StructParents ID PZ SeparationInfo Tabs TemplateInstantiated PresSteps UserUnit VP OutputIntents
    Metadata`),
  branch: words('Type Parent Kids Count MediaBox CropBox Rotate'), // not Resources, see ownResources()
  catalog:
    words(`Type Version Extensions Pages PageLabels Names Dests ViewerPreferences PageLayout PageMode Outlines
    Threads OpenAction AA URI AcroForm Metadata StructTreeRoot MarkInfo Lang SpiderInfo OutputIntents OCProperties Perms
    Legal Requirements Collection NeedsRendering DSS`),
};

/**
 * A branch of the page tree can list what its pages draw with. That list would keep a font or a picture that no page
 * uses any more, so every page gets the list itself.
 */
function ownResources(page) {
  const key = N('Resources');
  let holder = page.node;
  for (let depth = 0; holder instanceof PDFDict && !holder.has(key) && depth < 50; depth++)
    holder = holder.lookup(N('Parent'));
  if (holder instanceof PDFDict && holder.has(key)) page.node.set(key, holder.get(key));
}

/** Removes the entries that programs have added for themselves, and the lists of who gets which page of bulk mail. */
export function dropOwnEntries(doc) {
  const { context, catalog } = doc;
  const drop = (dict, known) => {
    for (const key of dict.keys()) if (!known.has(key.decodeText())) dict.delete(key);
  };
  drop(catalog, KNOWN.catalog);
  for (const page of doc.getPages()) {
    ownResources(page);
    drop(page.node, KNOWN.page);
  }
  for (const [, object] of context.enumerateIndirectObjects())
    if (object instanceof PDFDict && nameOf(object.lookup(N('Type'))) === 'Pages')
      drop(object, KNOWN.branch);
}

/**
 * Parts of a document can have a kind of their own, for example /Customer, and a list says which ordinary kind that is.
 * Where such a name tells something, the part gets the ordinary kind. find: see leftoverFinder. Returns whether there
 * was one.
 */
export function cleanKinds(doc, find) {
  const root = doc.catalog.lookup(N('StructTreeRoot'));
  if (!(root instanceof PDFDict)) return false;
  const tells = name => name instanceof PDFName && find(name.decodeText()).length > 0;
  const [kinds, looks] = ['RoleMap', 'ClassMap'].map(key => root.lookup(N(key)));
  const ordinary = name => {
    const kind = kinds instanceof PDFDict ? kinds.lookup(name) : null;
    return kind instanceof PDFName && !tells(kind) ? kind : N('Span');
  };
  let isFound = false;
  for (const [, object] of doc.context.enumerateIndirectObjects()) {
    const waiting = [object];
    while (waiting.length) {
      const next = waiting.pop();
      const holder = next instanceof PDFStream ? next.dict : next;
      if (holder instanceof PDFArray) waiting.push(...holder.asArray());
      if (!(holder instanceof PDFDict)) continue;
      waiting.push(...holder.values());
      const isPart = holder.has(N('P')) && holder.has(N('S'));
      if (!isPart) continue;
      const [kind, look] = ['S', 'C'].map(key => holder.lookup(N(key)));
      if (tells(kind)) holder.set(N('S'), ordinary(kind));
      const hasLook = [look instanceof PDFArray ? look.asArray() : look].flat().some(tells);
      if (hasLook) holder.delete(N('C'));
      isFound ||= tells(kind) || hasLook;
    }
  }
  for (const list of [kinds, looks])
    for (const key of list instanceof PDFDict ? list.keys().filter(tells) : []) {
      list.delete(key);
      isFound = true;
    }
  return isFound;
}
