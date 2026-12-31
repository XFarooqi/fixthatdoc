// AcroForm reading and filling. Text looks are drawn by the page (DC.text) and arrive as overlay pages, so any script works.
import {
  N,
  nameOf,
  numbers,
  PDFDict,
  PDFArray,
  PDFRef,
  PDFStream,
  PDFString,
  PDFHexString,
  PDFName,
  PDFBool,
} from './doc.js';
import { Copier } from './copier.js';
import { pageView } from './pages.js';
import { pageAsForm, stream, flattenAnnots } from './overlay.js';
import { freshen, setLook, stale, needAppearances } from './looks.js';
export const str = v =>
  v instanceof PDFString || v instanceof PDFHexString
    ? v.decodeText()
    : v instanceof PDFName
      ? v.decodeText()
      : v instanceof PDFStream
        ? new TextDecoder('latin1').decode(v.getContents())
        : null;
export const up = (d, k) => {
  for (let i = 0; d instanceof PDFDict && i < 32; d = d.lookup(N('Parent')), i++) {
    const v = d.lookup(N(k));
    if (v !== undefined) return v;
  }
};
export const onState = w => {
  const n = w.lookup(N('AP'))?.lookup?.(N('N'));
  if (n instanceof PDFDict && !(n instanceof PDFStream))
    for (const k of n.keys()) if (k.decodeText() !== 'Off') return k.decodeText();
  return null;
};

/** Every terminal field with its widgets: [{ name, dict, widgets:[{ dict, ref, page }] }]. Finds fields that only exist on pages too. */
export function fields(doc) {
  const af = doc.catalog.lookup(N('AcroForm')),
    out = [],
    seen = new Set(),
    where = new Map(),
    pages = doc.getPages();
  pages.forEach((p, i) => {
    const a = p.node.lookup(N('Annots'));
    if (a instanceof PDFArray)
      a.asArray().forEach((r, k) => {
        const d = a.lookup(k);
        if (d instanceof PDFDict) where.set(d, { page: i, ref: r instanceof PDFRef ? r : null });
      });
  });
  const walk = (d, path, depth) => {
    if (!(d instanceof PDFDict) || seen.has(d) || depth > 30) return;
    seen.add(d);
    const t = str(d.lookup(N('T'))),
      name = t == null ? path : path ? path + '.' + t : t,
      kids = d.lookup(N('Kids')),
      sub =
        kids instanceof PDFArray
          ? kids
              .asArray()
              .map((_, i) => kids.lookup(i))
              .filter(k => k instanceof PDFDict)
          : [];
    if (sub.some(k => k.get(N('T')))) return sub.forEach(k => walk(k, name, depth + 1));
    sub.forEach(k => seen.add(k));
    const ws = (sub.length ? sub : [d])
      .filter(w => where.has(w))
      .map(w => ({ dict: w, ...where.get(w) }));
    out.push({ name, dict: d, widgets: ws });
  };
  const roots = af instanceof PDFDict ? af.lookup(N('Fields')) : null;
  if (roots instanceof PDFArray)
    for (let i = 0; i < roots.size(); i++) walk(roots.lookup(i), '', 0);
  for (const [d] of where)
    if (!seen.has(d) && nameOf(d.lookup(N('Subtype'))) === 'Widget') {
      let top = d;
      for (let i = 0; i < 30 && top.lookup(N('Parent')) instanceof PDFDict; i++)
        top = top.lookup(N('Parent'));
      walk(top, '', 0);
    }
  return out;
}
/** Choices of a field as [stored value, shown text]. */
export const choices = d => {
  const opt = up(d, 'Opt');
  return opt instanceof PDFArray
    ? opt.asArray().map((_, i) => {
        const o = opt.lookup(i);
        return o instanceof PDFArray
          ? [str(o.lookup(0)) ?? '', str(o.lookup(1)) ?? '']
          : [str(o) ?? '', str(o) ?? ''];
      })
    : [];
};
/** Name of the box that is ticked, 'Off' for none. Some programs only set the look (AS) and leave the value out. */
const ticked = (d, widgets) => {
  const V = up(d, 'V'),
    v = nameOf(V) ?? str(V);
  if (v != null) return v;
  for (const w of widgets) {
    const a = nameOf(w.dict.lookup(N('AS')));
    if (a && a !== 'Off') return a;
  }
  return 'Off';
};
export function kind(d) {
  const ft = nameOf(up(d, 'FT')),
    ff = up(d, 'Ff')?.asNumber?.() || 0;
  if (ft === 'Tx') return ff & 8192 ? 'password' : ff & 1048576 ? 'file' : 'text';
  if (ft === 'Btn') return ff & 65536 ? 'button' : ff & 32768 ? 'radio' : 'check';
  if (ft === 'Ch') return ff & 131072 ? 'select' : 'list';
  return ft === 'Sig' ? 'signature' : 'other';
}
/** Plain description for the page: everything needed to show inputs and to draw values. Boxes are fractions of the page as displayed. */
export function formInfo(doc) {
  const af = doc.catalog.lookup(N('AcroForm')),
    afDA = af instanceof PDFDict ? str(af.lookup(N('DA'))) : null,
    pages = doc.getPages(),
    need = needAppearances(doc);
  let scripts = false;
  const list = fields(doc).map(({ name, dict: d, widgets }) => {
    const type = kind(d),
      ff = up(d, 'Ff')?.asNumber?.() || 0,
      V = up(d, 'V'),
      opts = choices(d);
    const aa = up(d, 'AA');
    if (aa instanceof PDFDict && (aa.get(N('C')) || aa.get(N('F')) || aa.get(N('K'))))
      scripts = true;
    const ws = widgets.map((w, i) => {
      const v = pageView(pages[w.page]),
        r = numbers(w.dict.lookup(N('Rect'))),
        m = v.matrix,
        inv = (x, y) => {
          const dx = x - m[4],
            dy = y - m[5];
          return [m[0] * dx + m[1] * dy, m[2] * dx + m[3] * dy];
        },
        a = inv(r[0], r[1]),
        b = inv(r[2], r[3]);
      const mk = w.dict.lookup(N('MK')),
        rot =
          ((((mk instanceof PDFDict && mk.lookup(N('R'))?.asNumber?.()) || 0) % 360) + 360) % 360,
        W = Math.abs(r[2] - r[0]),
        H = Math.abs(r[3] - r[1]),
        on = type === 'radio' || type === 'check' ? onState(w.dict) : null,
        bs = w.dict.lookup(N('BS')),
        bw = bs instanceof PDFDict ? (bs.lookup(N('W'))?.asNumber?.() ?? 1) : 1;
      return {
        page: w.page,
        x: Math.min(a[0], b[0]) / v.width,
        y: 1 - Math.max(a[1], b[1]) / v.height,
        w: Math.abs(a[0] - b[0]) / v.width,
        h: Math.abs(a[1] - b[1]) / v.height,
        W: rot % 180 ? H : W,
        H: rot % 180 ? W : H,
        on: on ?? (type === 'radio' ? String(i) : type === 'check' ? 'Yes' : null),
        label: opts[i]?.[1] || on || '',
        border:
          mk instanceof PDFDict &&
          mk.lookup(N('BC')) instanceof PDFArray &&
          mk.lookup(N('BC')).size()
            ? bw
            : 0,
        hidden: !!((w.dict.lookup(N('F'))?.asNumber?.() || 0) & 34),
        bare: !(w.dict.lookup(N('AP')) instanceof PDFDict),
      };
    });
    const da = str(up(d, 'DA')) ?? afDA ?? '',
      fs = /(-?[\d.]+)\s+Tf/.exec(da),
      g = /([\d.]+)\s+g\b/.exec(da),
      c = /([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+rg/.exec(da),
      hx = a =>
        '#' +
        a
          .map(x =>
            Math.round(Math.min(1, +x) * 255)
              .toString(16)
              .padStart(2, '0'),
          )
          .join('');
    const state = type === 'check' ? ticked(d, widgets) : null,
      value =
        type === 'check'
          ? state !== 'Off'
          : type === 'radio'
            ? (nameOf(V) ?? '')
            : V instanceof PDFArray
              ? V.asArray().map((_, i) => str(V.lookup(i)))
              : (str(V) ?? '');
    return {
      name,
      type,
      value,
      ...(type === 'check' ? { state } : {}),
      stale: stale(d, widgets, type, need),
      label: str(d.lookup(N('TU'))) || name,
      options: type === 'select' || type === 'list' ? opts : [],
      multiline: !!(ff & 4096),
      comb: !!(ff & 16777216),
      editable: !!(ff & 262144),
      multi: !!(ff & 2097152),
      readOnly: !!(ff & 1),
      required: !!(ff & 2),
      max: up(d, 'MaxLen')?.asNumber?.() ?? null,
      size: fs ? Math.abs(+fs[1]) : 0,
      bold: /bold|,B/i.test(da),
      color: c ? hx(c.slice(1)) : g ? hx([g[1], g[1], g[1]]) : '#000000',
      align: ['left', 'center', 'right'][up(d, 'Q')?.asNumber?.() || 0] || 'left',
      widgets: ws,
    };
  });
  const xfa = af instanceof PDFDict && !!af.get(N('XFA'));
  if (af instanceof PDFDict && af.lookup(N('CO')) instanceof PDFArray && af.lookup(N('CO')).size())
    scripts = true;
  return {
    fields: list,
    xfa,
    scripts,
    needAppearances: need,
    signed: list.some(
      f =>
        f.type === 'signature' &&
        doc.context
          .enumerateIndirectObjects()
          .some(([, o]) => o instanceof PDFDict && o.get(N('ByteRange'))),
    ),
  };
}
/** values: { name: text | true | false | state name | [..] }. A tick box takes true (its first box), false or 'Off' (none), or the state name of one box, for fields with a Yes and a No box.
 *  looks: { 'name|widgetIndex': overlay page index }. Fields without a look, or with an outdated one, are redrawn here.
 *  Returns { redrawn, undrawn }: names drawn here, and names whose text needs a font this worker does not have. */
export async function fill(doc, values, over, looks = {}, { flatten = false } = {}) {
  const ctx = doc.context,
    af = doc.catalog.lookup(N('AcroForm')),
    cp = over && new Copier(over, doc),
    forms = new Map(),
    missing = new Set(Object.keys(values)),
    done = new Set();
  const text = s => PDFHexString.fromText(String(s)),
    set = (d, k, v) => {
      let t = d;
      for (let p = d; p instanceof PDFDict; p = p.lookup(N('Parent')))
        if (p.get(N(k))) {
          t = p;
          break;
        }
      t.set(N(k), v);
    };
  for (const { name, dict: d, widgets } of fields(doc)) {
    const type = kind(d),
      has = name in values,
      val = values[name];
    missing.delete(name);
    if (has) {
      if (type === 'check' || type === 'radio') {
        const opt = up(d, 'Opt'),
          state = (w, i) => onState(w.dict) ?? (type === 'radio' ? String(i) : 'Yes'),
          off = !val || val === 'Off';
        let hit = off
          ? -1
          : type === 'check' && val === true
            ? 0
            : widgets.findIndex((w, i) => val === state(w, i));
        if (hit < 0 && !off && opt instanceof PDFArray)
          hit = widgets.findIndex((w, i) => str(opt.lookup(i)) === val);
        if (!off && !widgets[hit])
          throw Object.assign(
            new Error('"' + val + '" is not one of the choices of "' + name + '"'),
            { name: 'FieldError' },
          );
        const now = hit < 0 ? 'Off' : state(widgets[hit], hit);
        set(d, 'V', N(now));
        widgets.forEach((w, i) => {
          const s = state(w, i);
          bareButton(doc, w.dict, s, type);
          w.dict.set(N('AS'), N(now !== 'Off' && s === now ? s : 'Off'));
          done.add(w.dict);
        });
      } else if (type === 'text' || type === 'password' || type === 'select' || type === 'list') {
        if (Array.isArray(val)) {
          const a = PDFArray.withContext(ctx);
          val.forEach(v => a.push(text(v)));
          set(d, 'V', a);
        } else set(d, 'V', text(val));
        d.delete(N('I'));
        d.delete(N('RV'));
      } else
        throw Object.assign(new Error('"' + name + '" cannot be filled in'), {
          name: 'FieldError',
        });
    }
    widgets.forEach((w, i) => {
      const from = looks[name + '|' + i];
      if (from == null) return;
      if (!forms.has(from)) forms.set(from, pageAsForm(doc, over.getPages()[from], cp).ref);
      const xo = ctx.obj({}),
        res = ctx.obj({});
      xo.set(N('T'), forms.get(from));
      res.set(N('XObject'), xo);
      setLook(
        doc,
        w.dict,
        '/T Do',
        res,
        (up(d, 'Ff')?.asNumber?.() || 0) & 16777216 ? up(d, 'MaxLen')?.asNumber?.() || 0 : 0,
      );
      done.add(w.dict);
    });
  }
  if (missing.size)
    throw Object.assign(new Error('This form has no field named "' + [...missing][0] + '"'), {
      name: 'FieldError',
    });
  const r = await freshen(doc, { done, changed: new Set(Object.keys(values)) });
  if (af instanceof PDFDict) {
    if (r.undrawn.length) af.set(N('NeedAppearances'), PDFBool.True);
    else af.delete(N('NeedAppearances'));
    af.delete(N('XFA'));
  } // what could not be drawn is left to the reader
  if (flatten) {
    for (const p of doc.getPages()) flattenAnnots(doc, p, s => s === 'Widget');
    doc.catalog.delete(N('AcroForm'));
  }
  return r;
}
/** Tick boxes and radio buttons that ship without a look get a simple vector one. */
export function bareButton(doc, w, state, type) {
  const ctx = doc.context,
    ap0 = w.lookup(N('AP')),
    n0 = ap0 instanceof PDFDict ? ap0.lookup(N('N')) : null;
  if (n0 instanceof PDFDict && !(n0 instanceof PDFStream) && n0.get(N(state))) return;
  const r = numbers(w.lookup(N('Rect'))),
    W = Math.abs(r[2] - r[0]),
    H = Math.abs(r[3] - r[1]),
    s = Math.min(W, H),
    x = (W - s) / 2,
    y = (H - s) / 2,
    p = (a, b) => (x + a * s).toFixed(2) + ' ' + (y + b * s).toFixed(2),
    k = 0.5523 * 0.28;
  const box = type === 'radio' ? '' : `q .6 w 0 G ${x + 0.5} ${y + 0.5} ${s - 1} ${s - 1} re S Q\n`,
    on =
      type === 'radio'
        ? `0 g ${p(0.78, 0.5)} m ${p(0.78, 0.5 + k)} ${p(0.5 + k, 0.78)} ${p(0.5, 0.78)} c ${p(0.5 - k, 0.78)} ${p(0.22, 0.5 + k)} ${p(0.22, 0.5)} c ${p(0.22, 0.5 - k)} ${p(0.5 - k, 0.22)} ${p(0.5, 0.22)} c ${p(0.5 + k, 0.22)} ${p(0.78, 0.5 - k)} ${p(0.78, 0.5)} c f`
        : `q ${(s * 0.11).toFixed(2)} w 1 J 1 j 0 G ${p(0.22, 0.52)} m ${p(0.42, 0.28)} l ${p(0.8, 0.76)} l S Q`;
  const mk = c =>
      stream(doc, c, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, W, H], Resources: {} }),
    n = ctx.obj({}),
    ap = ctx.obj({});
  n.set(N(state), mk(box + on));
  n.set(N('Off'), mk(box));
  ap.set(N('N'), n);
  w.set(N('AP'), ap);
}
/**
 * Some buttons of a group go. When one of them was the chosen one, the group must not tell it any more. gone: the
 * dictionaries of these buttons. A group that loses all of them goes as a whole, see dropDeadFields().
 */
export function forgetChoices(doc, gone) {
  for (const { dict, widgets } of fields(doc)) {
    if (!/^(radio|check)$/.test(kind(dict))) continue;
    const lost = widgets.filter(widget => gone.has(widget.dict));
    const left = widgets.filter(widget => !gone.has(widget.dict));
    if (!lost.length || !left.length) continue;
    const states = new Set(lost.map(widget => onState(widget.dict)));
    for (const widget of left) states.delete(onState(widget.dict)); // it can still be seen there
    for (const key of ['V', 'DV']) {
      const value = up(dict, key);
      if (!states.has(nameOf(value) ?? str(value))) continue;
      for (let holder = dict; holder instanceof PDFDict; holder = holder.lookup(N('Parent')))
        holder.delete(N(key));
    }
    forgetCaptions(dict, lost);
  }
}

/** The list of what the buttons stand for. The names of the others can be numbers in this list, so it keeps its length. */
function forgetCaptions(dict, lost) {
  const captions = up(dict, 'Opt');
  const buttons = dict.lookup(N('Kids'));
  if (!(captions instanceof PDFArray)) return;
  for (const { dict: button } of lost) {
    const state = onState(button);
    const place =
      buttons instanceof PDFArray
        ? buttons.asArray().findIndex((_, i) => buttons.lookup(i) === button)
        : 0;
    const number = /^\d+$/.test(state) ? Number(state) : place;
    if (number >= 0 && number < captions.size()) captions.set(number, PDFHexString.fromText(''));
  }
}

/**
 * Fields whose boxes are no longer on any page would still hold their values: removes them, and the XFA copy. Returns
 * how many. withSignatures: also fields for signatures, which can be right without a box.
 */
export function dropDeadFields(doc, { withSignatures = false } = {}) {
  const af = doc.catalog.lookup(N('AcroForm'));
  if (!(af instanceof PDFDict)) return 0;
  let n = 0;
  if (af.get(N('XFA'))) {
    af.delete(N('XFA'));
    n++;
  }
  for (const f of fields(doc)) {
    if (f.widgets.length) {
      const kids = f.dict.lookup(N('Kids')),
        on = new Set(f.widgets.map(w => w.dict));
      if (kids instanceof PDFArray)
        for (let i = kids.size() - 1; i >= 0; i--) if (!on.has(kids.lookup(i))) kids.remove(i);
      continue;
    }
    if (!withSignatures && kind(f.dict) === 'signature') continue;
    for (const k of ['V', 'DV', 'AP', 'RV']) f.dict.delete(N(k));
    const par = f.dict.lookup(N('Parent')),
      l = (par instanceof PDFDict ? par.lookup(N('Kids')) : null) || af.lookup(N('Fields'));
    if (l instanceof PDFArray)
      for (let i = l.size() - 1; i >= 0; i--)
        if (l.lookup(i) === f.dict) {
          l.remove(i);
          n++;
        }
  }
  return n;
}
