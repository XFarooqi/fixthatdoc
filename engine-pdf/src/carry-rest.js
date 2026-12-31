// What a newly assembled file takes over from its sources besides pages, bookmarks and fields: attached files,
// scripts, layers, and what describes the document.
import { N, nameOf, PDFArray, PDFDict, PDFHexString } from './doc.js';
import { nameTreeOf, textOf } from './copier.js';

const LAYER_LISTS = ['ON', 'OFF', 'Order', 'AS', 'RBGroups', 'Locked'];

export function carryRest(out, sources, report) {
  const used = sources.filter(({ places }) => places.size);
  if (used.some(({ doc }) => doc.catalog.get(N('StructTreeRoot'))))
    report.notes.push('accessibility tags are not carried into a newly assembled file');
  const names = out.context.obj({});
  for (const key of ['EmbeddedFiles', 'JavaScript']) {
    const entries = namedThings(used, key);
    if (entries.length) names.set(N(key), out.context.obj({ Names: entries.flat() }));
  }
  if (names.keys().length) out.catalog.set(N('Names'), names);
  carryLayers(out, used);
  if (used.length === 1) carryDescription(out, used[0]);
}

/** The entries of one kind from all sources, [name, value], each with a name of its own and sorted as the format wants it. */
function namedThings(sources, key) {
  const found = new Map();
  for (const { doc, copier } of sources)
    for (const entry of nameTreeOf(doc, key)) {
      const name = textOf(entry.key) ?? 'file';
      let free = name;
      for (let i = 2; found.has(free); i++) free = name + ' (' + i + ')';
      found.set(free, copier.copy(entry.value));
    }
  return [...found]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([name, value]) => [PDFHexString.fromText(name), value]);
}

function carryLayers(out, sources) {
  const { context, catalog } = out;
  const all = [];
  const lists = Object.fromEntries(LAYER_LISTS.map(key => [key, []]));
  for (const { doc, copier } of sources) {
    const properties = doc.catalog.lookup(N('OCProperties'));
    const layers = properties instanceof PDFDict ? properties.lookup(N('OCGs')) : null;
    if (!(layers instanceof PDFArray)) continue;
    const copies = layers.asArray().map(ref => copier.copy(ref));
    all.push(...copies);
    const settings = properties.lookup(N('D'));
    const own = {};
    for (const key of LAYER_LISTS) {
      const list = settings instanceof PDFDict ? settings.lookup(N(key)) : null;
      own[key] = list instanceof PDFArray ? list.asArray().map(entry => copier.copy(entry)) : [];
    }
    // The new file starts with all layers shown, so those that were hidden as a rule have to be listed.
    if (settings instanceof PDFDict && nameOf(settings.lookup(N('BaseState'))) === 'OFF')
      own.OFF = copies.filter(ref => !own.ON.includes(ref));
    if (!own.Order.length) own.Order = copies;
    for (const key of LAYER_LISTS) lists[key].push(...own[key]);
  }
  if (!all.length) return;
  const used = Object.fromEntries(Object.entries(lists).filter(([, list]) => list.length));
  catalog.set(N('OCProperties'), context.obj({ OCGs: all, D: used }));
}

/** Title, author, language and so on. They describe the new file only when all its pages come from one document. */
function carryDescription(out, { doc, copier }) {
  const { catalog, context } = doc;
  for (const key of ['Lang', 'Metadata']) {
    const value = catalog.get(N(key));
    if (value) out.catalog.set(N(key), copier.copy(value));
  }
  const preferences = catalog.lookup(N('ViewerPreferences'));
  if (preferences instanceof PDFDict)
    out.catalog.set(N('ViewerPreferences'), copier.dict(preferences, ['PrintPageRange']));
  const { Info } = context.trailerInfo;
  if (Info) out.context.trailerInfo.Info = copier.copy(Info);
}
