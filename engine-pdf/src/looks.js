// Looks (appearance streams) of form fields. A field stores its value and, separately, a drawing of it. The drawing can be missing or show an older value;
// a file then sets NeedAppearances and leaves it to the reader. Before that flag or the form itself goes, the drawings have to be right.
import { StandardFonts } from '@cantoo/pdf-lib';
import { N, nameOf, numbers, PDFDict, PDFArray, PDFStream, streamBytes } from './doc.js';
import { scan } from './content.js';
import { stream } from './overlay.js';
import { up, str, kind, fields, onState, bareButton, choices } from './forms.js';
/** pdf-lib quietly writes '?' for characters a standard font lacks, so ask first. */
const LATIN = new Set(
    [...Array(224).keys()]
      .filter(i => ![0x7f, 0x81, 0x8d, 0x8f, 0x90, 0x9d].includes(i + 32))
      .map(i => new TextDecoder('windows-1252').decode(new Uint8Array([i + 32]))),
  ),
  latin = s => [...s].every(c => LATIN.has(c) || c === '\n' || c === '\r');
const bare = s => String(s).replace(/\s+/g, ''),
  win = new TextDecoder('windows-1252'),
  fx = v => String(+v.toFixed(3));
const lookOf = w => {
  const ap = w.lookup(N('AP'));
  return ap instanceof PDFDict ? ap.lookup(N('N')) : null;
};
export const needAppearances = doc => {
  const af = doc.catalog.lookup(N('AcroForm'));
  return af instanceof PDFDict && !!af.lookup(N('NeedAppearances'))?.asBoolean?.();
};

/** The strings inside one drawing instruction. */
function literals(b) {
  let out = '',
    i = 0;
  const n = b.length;
  while (i < n) {
    if (b[i] === 40) {
      const r = [];
      let d = 1;
      i++;
      while (i < n) {
        const c = b[i++];
        if (c === 92) {
          const e = b[i++];
          if (e >= 48 && e < 56) {
            let v = e - 48;
            for (let k = 0; k < 2 && b[i] >= 48 && b[i] < 56; k++) v = v * 8 + b[i++] - 48;
            r.push(v & 255);
          } else if (e === 13) {
            if (b[i] === 10) i++;
          } else if (e !== 10) r.push({ 110: 10, 114: 13, 116: 9, 98: 8, 102: 12 }[e] ?? e);
          continue;
        }
        if (c === 40) d++;
        else if (c === 41 && !--d) break;
        r.push(c);
      }
      out += win.decode(new Uint8Array(r));
    } else if (b[i] === 60) {
      let h = '';
      i++;
      while (i < n && b[i] !== 62) h += String.fromCharCode(b[i++]);
      h = h.replace(/[^0-9a-f]/gi, '');
      if (h.length % 2) h += '0';
      out += win.decode(new Uint8Array((h.match(/../g) || []).map(x => parseInt(x, 16))));
      i++;
    } else i++;
  }
  return out;
}
/** Text a look shows, or null when its font has its own coding and the text cannot be told from the codes. */
function shown(s, depth = 0) {
  const b = streamBytes(s),
    res = s.dict.lookup(N('Resources')),
    sub = k => {
      const d = res instanceof PDFDict && res.lookup(N(k));
      return d instanceof PDFDict ? d : null;
    };
  let out = '',
    simple = true;
  for (const [op, args, from, to] of scan(b)) {
    if (op === 'Tf') {
      const f = sub('Font')?.lookup(N(String(args[0]).slice(1)));
      simple = !(f instanceof PDFDict) || nameOf(f.lookup(N('Subtype'))) !== 'Type0';
    } else if (op === 'Tj' || op === 'TJ' || op === "'" || op === '"') {
      if (!simple) return null;
      out += literals(b.subarray(from, to));
    } else if (op === 'Do' && depth < 4) {
      const x = sub('XObject')?.lookup(N(String(args[0]).slice(1)));
      if (x instanceof PDFStream && nameOf(x.dict.lookup(N('Subtype'))) === 'Form') {
        const t = shown(x, depth + 1);
        if (t === null) return null;
        out += t;
      }
    }
  }
  return out;
}
/** What the field should show: a text, or a list of lines for list boxes. */
function wanted(d, type) {
  const V = up(d, 'V'),
    opts = choices(d),
    label = v => (opts.find(o => o[0] === v) || opts.find(o => o[1] === v) || [v, v])[1];
  if (type === 'list') {
    const on = new Set(
      (V instanceof PDFArray ? V.asArray().map((_, i) => str(V.lookup(i))) : [str(V)]).filter(
        v => v != null,
      ),
    );
    return opts.map(o => ({ text: o[1], on: on.has(o[0]) || on.has(o[1]) }));
  }
  const s = V instanceof PDFArray ? (str(V.lookup(0)) ?? '') : (str(V) ?? '');
  return type === 'select' ? label(s) : type === 'password' ? '*'.repeat([...s].length) : s;
}
/** Why the look of a widget cannot be trusted: 'missing', 'old', or '' when it is fine. `all`: the reader was asked to draw everything, or the value just changed. */
export function trouble(d, w, type, all) {
  const n = lookOf(w);
  if (type === 'check' || type === 'radio') {
    const s = onState(w),
      V = nameOf(up(d, 'V')),
      as = nameOf(w.lookup(N('AS'))) || 'Off';
    if (!(n instanceof PDFDict) || n instanceof PDFStream) return 'missing';
    return all && V && s && (V === s) !== (as === s) ? 'old' : '';
  }
  if (type === 'button') {
    const mk = w.lookup(N('MK'));
    return !(n instanceof PDFStream) && mk instanceof PDFDict && str(mk.lookup(N('CA')))
      ? 'missing'
      : '';
  }
  if (!['text', 'password', 'select', 'list'].includes(type)) return '';
  if (!(n instanceof PDFStream)) return 'missing';
  if (!all) return '';
  if (type === 'list') return 'old';
  let t;
  try {
    t = shown(n);
  } catch {
    t = null;
  }
  return t !== null && bare(t) === bare(wanted(d, type)) ? '' : 'old';
}
/** Would a reader that trusts the stored looks show this field wrongly? */
export const stale = (d, widgets, type, all) =>
  widgets.some(w => {
    const t = trouble(d, w.dict, type, all);
    return (
      t === 'old' ||
      (t === 'missing' &&
        (type === 'check' || type === 'radio'
          ? (nameOf(up(d, 'V')) ?? 'Off') !== 'Off'
          : type === 'list' || type === 'button' || wanted(d, type) !== ''))
    );
  });

const paint = a => {
  const c = numbers(a);
  return c.length === 1
    ? fx(c[0]) + ' g'
    : c.length === 3
      ? c.map(fx).join(' ') + ' rg'
      : c.length === 4
        ? c.map(fx).join(' ') + ' k'
        : '';
};
/** Give a widget a new look: background and border from the field, then `code` drawn in an upright box of w x h points. */
export function setLook(doc, w, code, resources, comb = 0) {
  const ctx = doc.context,
    g = frame(w),
    { W, H, w0, h0, rot, bw } = g,
    mk = w.lookup(N('MK')),
    bg = mk instanceof PDFDict && paint(mk.lookup(N('BG'))),
    bc = mk instanceof PDFDict && paint(mk.lookup(N('BC')));
  let pre = '';
  if (bg) pre += `q ${bg} 0 0 ${fx(w0)} ${fx(h0)} re f Q\n`;
  if (bc && bw > 0) {
    pre += `q ${bc.replace(/ g$/, ' G').replace(/ rg$/, ' RG').replace(/ k$/, ' K')} ${fx(bw)} w ${fx(bw / 2)} ${fx(bw / 2)} ${fx(w0 - bw)} ${fx(h0 - bw)} re S`;
    for (let i = 1; i < comb; i++)
      pre += ` ${fx((w0 * i) / comb)} 0 m ${fx((w0 * i) / comb)} ${fx(h0)} l S`;
    pre += ' Q\n';
  }
  const fd = ctx.obj({
    Type: 'XObject',
    Subtype: 'Form',
    BBox: [0, 0, w0, h0],
    Matrix:
      rot === 90
        ? [0, 1, -1, 0, W, 0]
        : rot === 180
          ? [-1, 0, 0, -1, W, H]
          : rot === 270
            ? [0, -1, 1, 0, 0, H]
            : [1, 0, 0, 1, 0, 0],
  });
  fd.set(N('Resources'), resources);
  const ap = ctx.obj({});
  ap.set(N('N'), stream(doc, pre + '/Tx BMC q ' + code + ' Q EMC', fd));
  w.set(N('AP'), ap);
  w.delete(N('AS'));
}
export function frame(w) {
  const r = numbers(w.lookup(N('Rect'))),
    W = Math.abs(r[2] - r[0]),
    H = Math.abs(r[3] - r[1]),
    mk = w.lookup(N('MK')),
    rot = ((((mk instanceof PDFDict && mk.lookup(N('R'))?.asNumber?.()) || 0) % 360) + 360) % 360,
    bw = w.lookup(N('BS'))?.lookup?.(N('W'))?.asNumber?.() ?? 1;
  return { W, H, rot, bw, w0: rot % 180 ? H : W, h0: rot % 180 ? W : H };
}
const FACES = {
  sans: ['Helvetica', 'HelveticaBold', 'HelveticaOblique', 'HelveticaBoldOblique'],
  serif: ['TimesRoman', 'TimesRomanBold', 'TimesRomanItalic', 'TimesRomanBoldItalic'],
  mono: ['Courier', 'CourierBold', 'CourierOblique', 'CourierBoldOblique'],
};
/** Redraw every look that is missing or out of date. `done`: widgets that already got a new look. `changed`: names whose value was just set.
 *  Only the standard Latin fonts are at hand here, so fields with other scripts are named in `undrawn`; the page can draw those with DC.text and pass them as looks. */
export async function freshen(doc, { done = new Set(), changed = new Set() } = {}) {
  const ctx = doc.context,
    af = doc.catalog.lookup(N('AcroForm')),
    all = needAppearances(doc),
    fonts = new Map(),
    redrawn = new Set(),
    undrawn = new Set(),
    afDA = af instanceof PDFDict ? str(af.lookup(N('DA'))) : null;
  const face = async tag => {
    const dr = af instanceof PDFDict ? af.lookup(N('DR')) : null,
      fo = dr instanceof PDFDict ? dr.lookup(N('Font')) : null,
      f = fo instanceof PDFDict ? fo.lookup(N(tag)) : null,
      n = tag + ' ' + (f instanceof PDFDict ? nameOf(f.lookup(N('BaseFont'))) || '' : '');
    const set = /cour|mono|consol|^Co(Bo|Ob|BO)?\b/i.test(n)
        ? 'mono'
        : /times|serif|roman|georgia|garamond|cambria|^Ti(Ro|Bo|It|BI)\b/i.test(n) &&
            !/sans/i.test(n)
          ? 'serif'
          : 'sans',
      key =
        FACES[set][
          (/bold|black|^(He|Co|Ti)B[oOI]\b/i.test(n) ? 1 : 0) +
            (/ital|obli|^(HeOb|HeBO|CoOb|CoBO|TiIt|TiBI)\b/i.test(n) ? 2 : 0)
        ];
    if (!fonts.has(key)) fonts.set(key, await doc.embedFont(StandardFonts[key]));
    return fonts.get(key);
  };
  for (const { name, dict: d, widgets } of fields(doc)) {
    const type = kind(d),
      ff = up(d, 'Ff')?.asNumber?.() || 0;
    for (const { dict: w } of widgets) {
      if (done.has(w)) continue;
      const why = trouble(d, w, type, all || changed.has(name));
      if (!why) continue;
      if (type === 'check' || type === 'radio') {
        const V = nameOf(up(d, 'V')),
          i = widgets.findIndex(x => x.dict === w),
          s = onState(w) ?? (type === 'radio' ? String(i) : 'Yes');
        bareButton(doc, w, s, type);
        if (V || !w.get(N('AS'))) w.set(N('AS'), N(V === s ? s : 'Off'));
        redrawn.add(name);
        continue;
      }
      const { w0, h0, bw } = frame(w),
        mk = w.lookup(N('MK')),
        want = type === 'button' ? str(mk.lookup(N('CA'))) : wanted(d, type),
        da = str(up(d, 'DA')) ?? afDA ?? '',
        tf = /\/(\S+)\s+(-?[\d.]+)\s+Tf/.exec(da),
        ink =
          /((?:-?[\d.]+\s+){1,4}(?:g|rg|k))(?![A-Za-z])/.exec(
            da.replace(/\/\S+\s+-?[\d.]+\s+Tf/, ''),
          )?.[1] || '0 g';
      const font = await face(tf?.[1] || 'Helv'),
        given = Math.abs(+tf?.[2] || 0),
        clean = s =>
          s
            .normalize('NFC')
            .replace(/[\u00a0\t]/g, ' ')
            .replace(/\u00ad/g, ''),
        pad = 2 + Math.max(0, bw),
        iw = Math.max(1, w0 - 2 * pad),
        wide = (s, z) => font.widthOfTextAtSize(s, z),
        max = ff & 16777216 ? up(d, 'MaxLen')?.asNumber?.() || 0 : 0;
      let code = '',
        size = given;
      const put = (s, x, y) => {
          if (s) code += `1 0 0 1 ${fx(x)} ${fx(y)} Tm ${font.encodeText(s)} Tj `;
        },
        q = type === 'button' ? 1 : up(d, 'Q')?.asNumber?.() || 0,
        at = s => (q === 1 ? (w0 - wide(s, size)) / 2 : q === 2 ? w0 - pad - wide(s, size) : pad),
        mid = () => (h0 - 0.97 * size) / 2 + 0.22 * size;
      let back = '';
      if (!(type === 'list' ? want.every(o => latin(clean(o.text))) : latin(clean(want)))) {
        undrawn.add(name);
        continue;
      }
      {
        if (type === 'list') {
          size ||= 11;
          const lh = size * 1.15,
            top = up(d, 'TI')?.asNumber?.() || 0;
          want.slice(top, top + Math.ceil(h0 / lh)).forEach((o, k) => {
            const y = h0 - bw - (k + 1) * lh;
            if (o.on)
              back += `.6 .757 .855 rg ${fx(bw)} ${fx(y)} ${fx(w0 - 2 * bw)} ${fx(lh)} re f `;
            put(clean(o.text), pad, y + 0.25 * size);
          });
        } else if (type === 'text' && ff & 4096) {
          const wrap = z =>
            clean(want)
              .split(/\r\n|\r|\n/)
              .flatMap(p => {
                const out = [];
                let l = '';
                for (const t of p.split(/(?<= )/)) {
                  if (l && wide((l + t).trimEnd(), z) > iw) {
                    out.push(l.trimEnd());
                    l = '';
                  }
                  l += t;
                  while (wide(l.trimEnd(), z) > iw && [...l].length > 1) {
                    const c = [...l];
                    let k = c.length - 1;
                    while (k > 1 && wide(c.slice(0, k).join(''), z) > iw) k--;
                    out.push(c.slice(0, k).join(''));
                    l = c.slice(k).join('');
                  }
                }
                out.push(l.trimEnd());
                return out;
              });
          if (!size)
            for (
              size = 12;
              size > 4 && wrap(size).length * size * 1.15 > h0 - 2 * pad;
              size -= 0.5
            );
          wrap(size).forEach((l, k) => put(l, at(l), h0 - pad - 0.93 * size - k * size * 1.15));
        } else {
          const t = clean(want).replace(/[\r\n]+/g, ' ');
          if (!size) {
            size = Math.max(4, (h0 - 2 * bw) * 0.7);
            const x = max ? 0 : wide(t, size);
            if (x > iw) size = Math.max(4, (size * iw) / x);
          }
          if (max)
            [...t]
              .slice(0, max)
              .forEach((c, k) => put(c, (w0 * (k + 0.5)) / max - wide(c, size) / 2, mid()));
          else put(t, at(t), mid());
        }
      }
      const res = ctx.obj({}),
        fo = ctx.obj({});
      fo.set(N('F'), font.ref);
      res.set(N('Font'), fo);
      setLook(
        doc,
        w,
        `${fx(bw)} ${fx(bw)} ${fx(Math.max(0, w0 - 2 * bw))} ${fx(Math.max(0, h0 - 2 * bw))} re W n ${back}` +
          (code ? `BT /F ${fx(size)} Tf ${ink} ${code}ET` : ''),
        res,
        max,
      );
      redrawn.add(name);
    }
  }
  return { redrawn: [...redrawn], undrawn: [...undrawn] };
}
