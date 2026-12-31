// Drawing on top of (or under) existing pages, pages as reusable forms, annotation flattening.
import {
  N,
  nameOf,
  inherited,
  numbers,
  pageContent,
  refusal,
  PDFDict,
  PDFArray,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFName,
} from './doc.js';
import { balanced, mul } from './content.js';
import { Copier } from './copier.js';
import { pageView } from './pages.js';
const f = n => +n.toFixed(5) + '',
  enc = new TextEncoder();
export const cm = m => m.map(f).join(' ') + ' cm\n';
export const invert = m => {
  const d = m[0] * m[3] - m[1] * m[2];
  return [
    m[3] / d,
    -m[1] / d,
    -m[2] / d,
    m[0] / d,
    (m[2] * m[5] - m[3] * m[4]) / d,
    (m[1] * m[4] - m[0] * m[5]) / d,
  ];
};
export const stream = (doc, s, dict = {}) =>
  doc.context.register(
    PDFRawStream.of(
      dict instanceof PDFDict ? dict : doc.context.obj(dict),
      typeof s === 'string' ? enc.encode(s) : s,
    ),
  );

const fenced = new WeakSet(); // pages whose own drawing already stands between q and Q

/**
 * The drawing instructions of a page as a list of streams, in which every q has its Q. Empty streams are left out:
 * Poppler stops at an empty packed stream unless it comes first, and would show a blank page.
 */
export function drawingOf(doc, leaf) {
  const { context } = doc;
  if (!fenced.has(leaf)) {
    const bytes = pageContent(leaf); // null when a part of it cannot be read
    const orderly = bytes && balanced(bytes);
    if (orderly !== bytes) return [stream(doc, orderly)];
  }
  const contents = leaf.get(N('Contents'));
  const list = context.lookup(contents);
  const parts = list instanceof PDFArray ? list.asArray() : list ? [contents] : [];
  return parts.filter(part => {
    const object = context.lookup(part);
    return object instanceof PDFStream && !(object.contents && !object.contents.length);
  });
}

/**
 * Adds drawing instructions to a page, in the coordinates of the page. xobjects: references of pictures and forms;
 * code gets the names under which it can draw them. Resources that pages share are not touched.
 */
export function addContent(doc, page, xobjects, code, behind = false) {
  const { context } = doc;
  const leaf = page.node;
  const known = inherited(leaf, 'Resources');
  const resources = known instanceof PDFDict ? known.clone(context) : context.obj({});
  const listed = resources.lookup(N('XObject'));
  const objects = listed instanceof PDFDict ? listed.clone(context) : context.obj({});
  const names = [];
  for (const ref of xobjects) {
    let number = 0;
    while (objects.get(N('Dc' + number))) number++;
    objects.set(N('Dc' + number), ref);
    names.push('/Dc' + number);
  }
  if (xobjects.length) resources.set(N('XObject'), objects);
  const parts = drawingOf(doc, leaf);
  if (parts.length && !fenced.has(leaf)) {
    parts.unshift(stream(doc, 'q\n'));
    parts.push(stream(doc, '\nQ\n'));
  }
  fenced.add(leaf);
  const added = stream(doc, '\nq ' + code(names) + ' Q\n');
  if (behind) parts.unshift(added);
  else parts.push(added);
  leaf.set(N('Contents'), context.obj(parts));
  leaf.set(N('Resources'), resources);
}

/**
 * A whole page as a form, which can be drawn anywhere: { ref, view }. copier: when the page is from another document.
 * When the drawing of the page is damaged, the form has what comes before the damage, as viewers show it.
 */
export function pageAsForm(doc, page, copier = null) {
  const leaf = page.node;
  const view = pageView(page);
  const content = pageContent(leaf, { isTolerant: true });
  if (!content) throw refusal('A page of this PDF is damaged: what is drawn on it cannot be read.');
  const own = value => (copier ? copier.copy(value) : value);
  const form = doc.context.obj({ Type: 'XObject', Subtype: 'Form', FormType: 1, BBox: view.box });
  const resources = inherited(leaf, 'Resources');
  form.set(N('Resources'), resources ? own(resources) : doc.context.obj({}));
  const group = leaf.get(N('Group'));
  if (group) form.set(N('Group'), own(group));
  return { ref: stream(doc, balanced(content), form), view };
}
/** items: [{ page, from, behind, opacity }]. opacity makes the overlay see-through as a whole, so letters that touch (Urdu, Arabic) show no darker seams.
 * Overlay pages are drawn upright as seen on screen, whatever /Rotate or CropBox the target has. */
export function stampOverlay(doc, over, items) {
  const cp = new Copier(over, doc),
    forms = new Map(),
    op = over.getPages(),
    pages = doc.getPages();
  for (const it of items) {
    const see = it.opacity > 0 && it.opacity < 1 ? it.opacity : 1,
      key = it.from + '|' + see;
    if (!forms.has(key)) {
      const m = pageAsForm(doc, op[it.from], cp);
      forms.set(key, see < 1 ? { ref: veil(doc, m, see), view: m.view } : m);
    }
    const { ref, view } = forms.get(key),
      v = pageView(pages[it.page]);
    addContent(
      doc,
      pages[it.page],
      [ref],
      ([x]) =>
        cm(mul([v.width / view.width, 0, 0, v.height / view.height, 0, 0], v.matrix)) + x + ' Do',
      it.behind,
    );
  }
}
/** A form drawn as one see-through group. */
function veil(doc, { ref, view }, alpha) {
  const ctx = doc.context,
    part = (k, name, v) => {
      const d = ctx.obj({}),
        r = ctx.obj({});
      d.set(N(name), v);
      r.set(N(k), d);
      return r;
    },
    group = () => ctx.obj({ Type: 'Group', S: 'Transparency', I: true, K: false });
  ctx.lookup(ref).dict.set(N('Group'), group());
  const res = part('XObject', 'M', ref),
    gs = ctx.obj({});
  gs.set(N('A'), ctx.obj({ Type: 'ExtGState', ca: alpha, CA: alpha }));
  res.set(N('ExtGState'), gs);
  const d = ctx.obj({ Type: 'XObject', Subtype: 'Form', FormType: 1, BBox: view.box });
  d.set(N('Resources'), res);
  return stream(doc, '/A gs /M Do', d);
}
/** Bake the look of annotations into the page. keep(sub) says which kinds stay live. Returns how many had no look to bake. */
export function flattenAnnots(doc, page, want = () => true) {
  const ctx = doc.context,
    leaf = page.node,
    an = leaf.lookup(N('Annots'));
  if (!(an instanceof PDFArray)) return 0;
  const stay = PDFArray.withContext(ctx),
    draw = [];
  let bare = 0;
  for (let i = 0; i < an.size(); i++) {
    const a = an.lookup(i);
    if (!(a instanceof PDFDict)) continue;
    const sub = nameOf(a.lookup(N('Subtype'))) || '';
    if (!want(sub, a)) {
      stay.push(an.get(i));
      continue;
    }
    const fl = a.lookup(N('F'))?.asNumber?.() || 0;
    if (fl & 2 || fl & 32 || sub === 'Popup' || sub === 'Link') continue;
    const ap = a.lookup(N('AP'));
    let n = ap instanceof PDFDict ? ap.get(N('N')) : null,
      s = n && ctx.lookup(n);
    if (s instanceof PDFDict && !(s instanceof PDFStream)) {
      const st = a.lookup(N('AS'));
      n = st instanceof PDFName ? s.get(st) : null;
      s = n && ctx.lookup(n);
      if (!s) continue;
    }
    if (!(s instanceof PDFStream) || !(n instanceof PDFRef)) {
      if (sub !== 'Widget') bare++;
      continue;
    }
    const bb = numbers(s.dict.lookup(N('BBox'))),
      r = numbers(a.lookup(N('Rect')));
    if (bb.length !== 4 || r.length !== 4) continue;
    const m0 = numbers(s.dict.lookup(N('Matrix'))),
      m = m0.length === 6 ? m0 : [1, 0, 0, 1, 0, 0];
    const xs = [],
      ys = [];
    for (const x of [bb[0], bb[2]])
      for (const y of [bb[1], bb[3]]) {
        xs.push(m[0] * x + m[2] * y + m[4]);
        ys.push(m[1] * x + m[3] * y + m[5]);
      }
    const x0 = Math.min(...xs),
      x1 = Math.max(...xs),
      y0 = Math.min(...ys),
      y1 = Math.max(...ys),
      rx = Math.min(r[0], r[2]),
      ry = Math.min(r[1], r[3]),
      sx = x1 > x0 ? Math.abs(r[2] - r[0]) / (x1 - x0) : 1,
      sy = y1 > y0 ? Math.abs(r[3] - r[1]) / (y1 - y0) : 1;
    if (!(sx > 0 && sy > 0 && x1 > x0 && y1 > y0)) continue; // nobody could see it, so it must not become text
    s.dict.set(N('Type'), N('XObject'));
    s.dict.set(N('Subtype'), N('Form'));
    draw.push([n, [sx, 0, 0, sy, rx - x0 * sx, ry - y0 * sy]]);
  }
  if (draw.length)
    addContent(
      doc,
      page,
      draw.map(d => d[0]),
      names => names.map((x, i) => 'q ' + cm(draw[i][1]) + x + ' Do Q').join('\n'),
    );
  if (stay.size()) leaf.set(N('Annots'), stay);
  else leaf.delete(N('Annots'));
  return bare;
}

/** Replace a page by a picture of itself (opt-in rasterising). Links stay, everything else is in the picture. */
export function pictureOnly(doc, page, jpeg, { gray = false, w, h } = {}) {
  const ctx = doc.context,
    leaf = page.node,
    v = pageView(page),
    im = stream(doc, jpeg, {
      Type: 'XObject',
      Subtype: 'Image',
      Width: w,
      Height: h,
      BitsPerComponent: 8,
      ColorSpace: gray ? 'DeviceGray' : 'DeviceRGB',
      Filter: 'DCTDecode',
    });
  leaf.delete(N('Contents'));
  leaf.set(N('Resources'), ctx.obj({}));
  for (const k of ['Thumb', 'PieceInfo', 'Metadata', 'StructParents', 'Group']) leaf.delete(N(k));
  const an = leaf.lookup(N('Annots'));
  if (an instanceof PDFArray) {
    const keep = PDFArray.withContext(ctx);
    for (let i = 0; i < an.size(); i++)
      if (nameOf(an.lookup(i)?.lookup?.(N('Subtype'))) === 'Link') keep.push(an.get(i));
    if (keep.size()) leaf.set(N('Annots'), keep);
    else leaf.delete(N('Annots'));
  }
  fenced.add(leaf);
  addContent(
    doc,
    page,
    [im],
    ([x]) => cm(mul([v.width, 0, 0, v.height, 0, 0], v.matrix)) + x + ' Do',
  );
}
