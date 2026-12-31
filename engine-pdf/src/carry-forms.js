// The form of a newly assembled file: the fields on all pages that came along, each with a name of its own.
import { N, PDFArray, PDFDict, PDFHexString, PDFRef, PDFString } from './doc.js';
import { textOf } from './copier.js';

export function carryForms(out, sources, report) {
  const { context, catalog } = out;
  const form = {
    fields: [],
    order: [], // in which viewers calculate
    names: new Set(),
    resources: new Map(), // kind -> name -> { value, identity }
    look: null, // of fields that do not have one of their own
    isStale: false, // the drawings of the fields are not up to date, so viewers have to make new ones
  };
  for (const source of sources) addForm(form, source, context, report);
  if (!form.fields.length) return;
  const dict = context.obj({ Fields: form.fields });
  dict.set(N('DR'), resourcesOf(form.resources, context));
  if (form.look) dict.set(N('DA'), PDFString.of(form.look));
  if (form.isStale) dict.set(N('NeedAppearances'), context.obj(true));
  if (form.order.length) dict.set(N('CO'), context.obj(form.order));
  catalog.set(N('AcroForm'), context.register(dict));
}

function addForm(form, source, context, report) {
  const { doc, rounds } = source;
  const own = doc.catalog.lookup(N('AcroForm'));
  const roots = own instanceof PDFDict ? own.lookup(N('Fields')) : null;
  if (!(roots instanceof PDFArray)) return;
  if (own.get(N('XFA'))) report.notes.push('XFA form data dropped (standard fields kept)');
  if (own.lookup(N('NeedAppearances'))?.asBoolean?.()) form.isStale = true;
  const tree = readFields(doc, roots);
  const newNames = addResources(form.resources, source, own.lookup(N('DR')));
  const look = withNewNames(own.lookup(N('DA')), newNames);
  form.look ??= look;
  const align = own.lookup(N('Q'));
  const order = own.lookup(N('CO'));
  for (const round of rounds) {
    const { top, copies } = copyFields(tree, source, round, newNames, context);
    for (const ref of top) {
      const field = context.lookup(ref);
      // What a form says for all its fields must not go to the fields of the other files.
      if (look && look !== form.look && !field.has(N('DA'))) field.set(N('DA'), PDFString.of(look));
      if (align && !field.has(N('Q'))) field.set(N('Q'), align);
      giveName(field, form.names, report);
      form.fields.push(ref);
    }
    if (order instanceof PDFArray)
      for (const { tag } of order.asArray()) if (copies.has(tag)) form.order.push(copies.get(tag));
  }
}

/* ---------- fields ---------- */

/** All fields and their boxes, each after the one it belongs to: [{ ref, field, parent, isBox }]. */
function readFields({ context }, roots) {
  const list = [];
  const seen = new Set();
  const waiting = roots
    .asArray()
    .reverse()
    .map(ref => ({ ref, parent: null }));
  while (waiting.length) {
    const { ref, parent } = waiting.pop();
    const field = ref instanceof PDFRef && !seen.has(ref.tag) ? context.lookup(ref) : null;
    if (!(field instanceof PDFDict)) continue;
    seen.add(ref.tag);
    const kids = field.lookup(N('Kids'));
    const node = { ref, field, parent, isBox: !(kids instanceof PDFArray) };
    list.push(node);
    if (node.isBox) continue;
    for (const kid of kids.asArray().reverse()) waiting.push({ ref: kid, parent: node });
  }
  return list;
}

/**
 * Copies the fields that have a box on one of the pages. Returns { top, copies }: the references of the outermost
 * ones in their order, and all references by their tag in the source.
 */
function copyFields(tree, source, { copier, places }, newNames, context) {
  const below = new Map(tree.map(node => [node, []]));
  const top = [];
  const copies = new Map();
  // From the end, so that everything below a field is done before it.
  for (let i = tree.length - 1; i >= 0; i--) {
    const node = tree[i];
    const kids = below.get(node);
    if (!(node.isBox ? places.has(source.pageOfBox(node)) : kids.length)) continue;
    const ref = copier.copy(node.ref);
    const field = context.lookup(ref);
    const look = withNewNames(node.field.lookup(N('DA')), newNames);
    if (look) field.set(N('DA'), PDFString.of(look));
    if (!node.isBox) field.set(N('Kids'), context.obj(kids.reverse()));
    copies.set(node.ref.tag, ref);
    (node.parent ? below.get(node.parent) : top).push(ref);
  }
  return { top: top.reverse(), copies };
}

function giveName(field, taken, report) {
  const name = textOf(field.lookup(N('T'))) ?? 'field';
  const free = freeName(name, taken);
  taken.add(free);
  if (free === name) return;
  field.set(N('T'), PDFHexString.fromText(free));
  report.renamedFields.push(name + ' -> ' + free);
}

function freeName(name, taken) {
  let free = name;
  for (let i = 2; taken.has(free); i++) free = name + '_' + i;
  return free;
}

/* ---------- fonts and other resources ---------- */

/**
 * Adds what fields use by its name, above all fonts. When two forms use one name for different things, the later one
 * gets another name. Returns the new names of fonts.
 */
function addResources(merged, { doc, copier, number }, resources) {
  const newNames = new Map();
  if (!(resources instanceof PDFDict)) return newNames;
  for (const kindName of resources.keys()) {
    const kind = kindName.decodeText();
    const own = resources.lookup(kindName);
    if (!(own instanceof PDFDict)) continue;
    if (!merged.has(kind)) merged.set(kind, new Map());
    const known = merged.get(kind);
    for (const [key, value] of own.entries()) {
      const name = key.decodeText();
      const text = String(doc.context.lookup(value));
      // Equal texts mean equal things only when they do not point to other objects of their file.
      const identity = /\d R\b/.test(text) ? number + ' ' + text : text;
      if (known.get(name)?.identity === identity) continue;
      const free = freeName(name, known);
      if (free !== name && kind === 'Font') newNames.set(name, free);
      known.set(free, { value: copier.copy(value), identity });
    }
  }
  return newNames;
}

function resourcesOf(merged, context) {
  const dict = context.obj({});
  for (const [kind, entries] of merged) {
    const names = context.obj({});
    for (const [name, { value }] of entries) names.set(N(name), value);
    dict.set(N(kind), names);
  }
  return dict;
}

/** The look of a field ("/Helv 12 Tf 0 g") with the new names of its fonts, or null when there is none. */
function withNewNames(look, newNames) {
  const text = textOf(look);
  if (!text) return null;
  return text.replace(/\/([^\s/]+)/g, (all, name) =>
    newNames.has(name) ? '/' + newNames.get(name) : all,
  );
}
