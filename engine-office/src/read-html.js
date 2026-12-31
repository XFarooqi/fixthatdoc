// HTML (untrusted) -> sanitised -> laid out in a script-less sandboxed iframe -> DocModel read from computed styles.
import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { cleanCss } from './clean-css.js';
import { bytesOf } from './data-address.js';
import { baseDirection } from './writing.js';
import { numberText } from './list-numbers.js';
import { Warn } from './warn.js';
const CSP = "default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:";
export const MD_CSS =
  'body{font:11pt Calibri,sans-serif;line-height:1.25}h1{font-size:20pt;color:#1F3864}h2{font-size:15pt;color:#1F3864}h3{font-size:12.5pt}h1,h2,h3{margin:14pt 0 5pt}p{margin:0 0 8pt}code,pre{font-family:"Courier New",monospace;font-size:9.5pt;background:#F3F4F6}pre{padding:8px;white-space:pre-wrap}blockquote{margin:0 0 8pt;padding:2px 12px;border-left:3px solid #C5CAD3;color:#555}table{border-collapse:collapse;margin:0 0 10pt}td,th{border:1px solid #B8BEC8;padding:4px 8px}th{background:#E8ECF3;text-align:start}a{color:#0563C1}ul,ol{margin:0 0 8pt;padding-inline-start:26px}';
// Removes scripts, handlers, frames, forms, javascript: links AND every remote reference, so opening a document never calls home.
export function sanitizeHtml(html, { fragment = false } = {}) {
  const P = DOMPurify(window);
  P.removeAllHooks();
  P.addHook('afterSanitizeAttributes', n => {
    for (const a of [
      'src',
      'srcset',
      'poster',
      'background',
      'data',
      'action',
      'formaction',
      'ping',
    ])
      if (
        n.hasAttribute?.(a) &&
        !/^data:image\/(png|jpe?g|gif|webp|bmp|svg\+xml)[;,]/i.test(n.getAttribute(a).trim())
      )
        n.removeAttribute(a);
    if (
      n.hasAttribute?.('href') &&
      !/^(https?:|mailto:|tel:|#)/i.test(n.getAttribute('href').trim())
    )
      n.removeAttribute('href');
    if (n.hasAttribute?.('style')) n.setAttribute('style', cleanCss(n.getAttribute('style')));
  });
  P.addHook('uponSanitizeElement', n => {
    if (n.nodeName === 'STYLE') n.textContent = cleanCss(n.textContent);
  });
  return P.sanitize(html, {
    WHOLE_DOCUMENT: !fragment,
    USE_PROFILES: { html: true, svg: false, mathMl: false },
    ADD_TAGS: fragment ? [] : ['style', 'title'],
    FORBID_TAGS: [
      'form',
      'button',
      'textarea',
      'select',
      'video',
      'audio',
      'iframe',
      'object',
      'embed',
      'base',
      'meta',
      'link',
      'template',
      ...(fragment ? ['style'] : []),
    ],
    ALLOW_DATA_ATTR: false,
  });
}
export async function mountSafe(html, widthPx) {
  // sandbox without allow-scripts: nothing in the document can run even if the sanitiser missed it
  const f = document.createElement('iframe');
  f.setAttribute('sandbox', 'allow-same-origin');
  f.setAttribute('aria-hidden', 'true');
  f.style.cssText = `position:absolute;left:-99999px;top:0;width:${widthPx}px;height:1000px;border:0;visibility:hidden`;
  const doc = html.replace(
    /<head[^>]*>/i,
    m =>
      m +
      // The second one: browsers look up the names in links in advance, which the policy does not cover.
      `<meta http-equiv="Content-Security-Policy" content="${CSP}"><meta http-equiv="x-dns-prefetch-control" content="off"><style>*{-webkit-text-size-adjust:100%;text-size-adjust:100%}body{margin:0!important}</style>`,
  );
  await new Promise((r, j) => {
    f.onload = r;
    f.onerror = j;
    f.srcdoc = doc;
    document.body.append(f);
  });
  const d = f.contentDocument;
  if (!d) throw new Error('sandboxed frame is not readable');
  await Promise.all([...d.images].map(i => i.decode?.().catch(() => {})));
  return { frame: f, doc: d };
}
const hex = c => {
  const m = /rgba?\(([^)]+)\)/.exec(c);
  if (!m) return;
  const [r, g, b, a = 1] = m[1].split(/[ ,/]+/).map(Number);
  if (a === 0) return;
  return [r, g, b]
    .map(v =>
      Math.round(255 - (255 - v) * a)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')
    .toUpperCase();
};
const GEN = {
  monospace: 'Courier New',
  serif: 'Times New Roman',
  // The name in WebKit for the font of a page that does not name one.
  '-webkit-standard': 'Times New Roman',
  'sans-serif': 'Arial',
  'system-ui': 'Arial',
  '-apple-system': 'Arial',
  'ui-monospace': 'Courier New',
};
const PT = 0.75;
const px = v => (parseFloat(v) || 0) * PT;
// Counts what the page needs from outside or cannot show on paper, and turns inline SVG drawings into pictures. Nothing here loads or runs: DOMParser documents are inert.
function survey(html, W) {
  const D = new DOMParser().parseFromString(html, 'text/html'),
    n = s => D.querySelectorAll(s).length,
    src = e => (e.getAttribute('src') || e.getAttribute('srcset') || '').trim();
  W.add('remoteimages', [...D.images].filter(i => src(i) && !/^data:image\//i.test(src(i))).length);
  W.add(
    'stylesheets',
    n('link[rel~="stylesheet" i]') +
      [...D.querySelectorAll('style')].filter(s => /@import/i.test(s.textContent)).length,
  );
  W.add('embeds', n('video,audio,iframe,object,embed,canvas'));
  W.add(
    'formfields',
    n(
      'select,textarea,button,input:not([type=checkbox i]):not([type=radio i]):not([type=hidden i])',
    ),
  );
  if (
    n('script') &&
    (D.body?.textContent || '').replace(/\s+/g, '').length -
      [...D.body.querySelectorAll('script,style')].reduce(
        (a, e) => a + e.textContent.replace(/\s+/g, '').length,
        0,
      ) <
      40
  )
    W.add('scriptpage');
  const svgs = [...D.querySelectorAll('svg')].filter(s => !s.parentElement.closest('svg'));
  if (!svgs.length) return html;
  for (const s of svgs) {
    const vb = (s.getAttribute('viewBox') || '')
        .trim()
        .split(/[\s,]+/)
        .map(Number),
      num = k => {
        const v = s.getAttribute(k);
        return v && !/%$/.test(v) ? parseFloat(v) : 0;
      };
    const w =
        num('width') ||
        (num('height') && vb[3] ? (num('height') * vb[2]) / vb[3] : 0) ||
        vb[2] ||
        300,
      h = num('height') || (vb[2] ? (w * vb[3]) / vb[2] : 150);
    if (
      !s.querySelector('path,rect,circle,ellipse,line,polyline,polygon,text,image') ||
      /display:\s*none/.test(s.getAttribute('style') || '')
    ) {
      s.remove();
      continue;
    }
    const im = D.createElement('img');
    for (const a of ['class', 'style', 'id'])
      if (s.hasAttribute(a)) im.setAttribute(a, s.getAttribute(a));
    im.setAttribute('width', Math.round(w));
    im.setAttribute('height', Math.round(h));
    im.alt = s.querySelector('title')?.textContent || '';
    s.setAttribute('width', w);
    s.setAttribute('height', h);
    for (const e of s.querySelectorAll('script,foreignObject')) e.remove();
    im.src = 'data:image/svg+xml,' + encodeURIComponent(new XMLSerializer().serializeToString(s));
    s.replaceWith(im);
  }
  return '<!doctype html>' + D.documentElement.outerHTML;
}
/** The format of a list number, by its list-style-type. */
function formatOf(type) {
  const kind = [
    [/roman/, 'Roman'],
    [/alpha|latin/, 'Letter'],
  ].find(([pattern]) => pattern.test(type));
  return kind && (/upper/.test(type) ? 'upper' : 'lower') + kind[1];
}
export async function readHtml(html, { page = {}, css = '' } = {}) {
  const P = { w: 595.3, h: 841.9, mt: 56, mr: 56, mb: 56, ml: 56, fd: 28, hd: 28, ...page };
  const W = new Warn();
  let clean = sanitizeHtml(survey(html, W));
  if (css) clean = clean.replace(/<\/head>/i, `<style>${css}</style></head>`);
  const { frame, doc } = await mountSafe(clean, Math.round((P.w - P.ml - P.mr) / PT));
  const win = frame.contentWindow;
  const cs = e => win.getComputedStyle(e);
  const isBlock = s => /^(block|list-item|table|flex|grid|flow-root)/.test(s.display);
  const bord = (s, k) => {
    const w = px(s[`border${k}Width`]);
    return w && s[`border${k}Style`] !== 'none' && hex(s[`border${k}Color`])
      ? { w, color: hex(s[`border${k}Color`]) }
      : null;
  };
  const box = s => ({
    t: bord(s, 'Top'),
    r: bord(s, 'Right'),
    b: bord(s, 'Bottom'),
    l: bord(s, 'Left'),
  });
  const any = b => Object.values(b).some(Boolean);
  const runStyle = (e, x) => {
    const s = cs(e);
    const r = {
      size: px(s.fontSize),
      font:
        GEN[s.fontFamily.split(',')[0].replace(/["']/g, '').trim().toLowerCase()] ||
        s.fontFamily.split(',')[0].replace(/["']/g, '').trim(),
      color: hex(s.color),
    };
    if (+s.fontWeight >= 600) r.b = true;
    if (/italic|oblique/.test(s.fontStyle)) r.i = true;
    if (x.u) r.u = true;
    if (x.s) r.s = true;
    if (x.href) r.href = x.href;
    if (x.hl) r.hl = x.hl;
    if (s.verticalAlign === 'super') {
      r.sup = true;
      r.size = x.psize || r.size;
    }
    if (s.verticalAlign === 'sub') {
      r.sub = true;
      r.size = x.psize || r.size;
    }
    if (s.textTransform === 'uppercase') r.caps = true;
    if (px(s.letterSpacing)) r.spacing = px(s.letterSpacing);
    return r;
  };
  const paraOf = (e, inherit = {}) => {
    const s = cs(e);
    const lh = s.lineHeight === 'normal' ? undefined : { atLeast: px(s.lineHeight) };
    const al =
      {
        start: 'start',
        end: 'end',
        left: 'left',
        right: 'right',
        center: 'center',
        justify: 'justify',
        '-webkit-center': 'center',
        '-webkit-right': 'right',
        '-webkit-left': 'left',
      }[s.textAlign] || 'start';
    return {
      t: 'p',
      runs: [],
      align: al,
      rtl: s.direction === 'rtl' ? true : undefined,
      line: lh,
      first: px(s.textIndent),
      markSize: px(s.fontSize),
      ...inherit,
    };
  };
  /** What a link, <u> or <s> gives to all text in it, also to the blocks and tables inside. */
  const marksOf = ({ u, s, href }) => ({ u, s, href });
  function walk(e, out, X) {
    // block container
    let p = null;
    const flush = () => {
      if (p) {
        trim(p);
        if (p.runs.length) {
          if (p.rtl === undefined)
            p.rtl = baseDirection(p.runs.map(r => r.x || '').join('')) || false;
          out.push(p);
        }
        p = null;
      }
    };
    const cur = () =>
      (p ||= Object.assign(
        paraOf(e, { indS: X.ind || 0, indE: X.indE || 0 }),
        X.li && !X.li.used ? ((X.li.used = true), { list: X.li.m, first: -14 }) : {},
        X.h ? { heading: X.h, keepNext: true } : {},
      ));
    const inline = (n, x) => {
      for (const c of n.childNodes) {
        if (c.nodeType === 3) {
          const s = cs(c.parentElement);
          let t = c.data;
          const pre = /^pre/.test(s.whiteSpace) || s.whiteSpace === 'break-spaces';
          if (pre) {
            if (!t) continue;
            const st = runStyle(c.parentElement, x);
            t.replace(/\t/g, '    ')
              .split('\n')
              .forEach((l, i) => {
                if (i) cur().runs.push({ br: 'line', size: st.size });
                if (l) cur().runs.push({ ...st, x: l.replace(/ /g, '\u00a0') });
              });
            continue;
          }
          t = t.replace(/[ \t\n\r\f]+/g, ' ');
          const last = p && p.runs[p.runs.length - 1];
          if (t[0] === ' ' && (!last || last.br || / $/.test(last.x || ''))) t = t.slice(1);
          if (t) cur().runs.push({ ...runStyle(c.parentElement, x), x: t });
          continue;
        }
        if (c.nodeType !== 1) continue;
        const s = cs(c);
        if (s.display === 'none' || (s.visibility === 'hidden' && false)) continue;
        const tag = c.tagName;
        if (tag === 'BR') {
          cur().runs.push({ br: 'line', size: px(s.fontSize) });
          continue;
        }
        if (tag === 'IMG') {
          const im = image(c);
          if (im) cur().runs.push({ img: im });
          else if (c.alt) cur().runs.push({ ...runStyle(c, x), x: `[${c.alt}]` });
          continue;
        }
        if (tag === 'INPUT') {
          if (/checkbox|radio/.test(c.type))
            cur().runs.push({
              ...runStyle(c.parentElement, x),
              x: c.checked || c.hasAttribute('checked') ? '☑ ' : '☐ ',
            });
          continue;
        }
        if (tag === 'HR') {
          flush();
          out.push({ t: 'hr' });
          continue;
        }
        const y = {
          ...x,
          u: x.u || /underline/.test(s.textDecorationLine),
          s: x.s || /line-through/.test(s.textDecorationLine),
          href:
            tag === 'A' &&
            c.getAttribute('href') &&
            /^(https?|mailto|tel):/i.test(c.getAttribute('href'))
              ? c.getAttribute('href')
              : x.href,
          hl: hex(s.backgroundColor) || x.hl,
          psize: /super|sub/.test(s.verticalAlign) ? x.psize : px(s.fontSize),
        };
        if (isBlock(s) && !/^inline/.test(s.display)) {
          flush();
          block(c, s, out, { ...X, ...marksOf(y) });
        } else inline(c, y);
      }
    };
    inline(e, { psize: px(cs(e).fontSize), hl: undefined, ...marksOf(X) });
    flush();
  }
  const trim = p => {
    const r = p.runs;
    while (r.length && r[r.length - 1].x !== undefined && !/[^ ]/.test(r[r.length - 1].x)) r.pop();
    const l = r[r.length - 1];
    if (l?.x) l.x = l.x.replace(/ +$/, '');
    if (r.length && r[r.length - 1].br && r.length > 1) r.pop();
  };
  function image(c) {
    const src = c.getAttribute('src') || '';
    const m = /^data:([^;,]+)(?:;(?!base64)[^;,]*)*(;base64)?,(.*)$/s.exec(src);
    const data = m && c.naturalWidth ? bytesOf(m[3], m[2]) : null;
    if (!data) {
      if (src) W.add('images');
      return null;
    }
    const r = c.getBoundingClientRect();
    return {
      data,
      mime: m[1],
      w: (r.width || c.naturalWidth) * PT,
      h: (r.height || c.naturalHeight) * PT,
      alt: c.alt,
    };
  }
  function block(e, s, out, X) {
    const tag = e.tagName,
      start = out.length;
    const mt = px(s.marginTop),
      mb = px(s.marginBottom);
    const pb = /page|always|left|right/.test(s.breakBefore) || /always/.test(s.pageBreakBefore);
    if (tag === 'TABLE' || s.display === 'table') table(e, s, out, X);
    else if (/flex|grid/.test(s.display) && e.children.length > 1 && sameRow(e))
      columns(e, s, out, X);
    else {
      const bg = hex(s.backgroundColor),
        b = box(s);
      const pl = px(s.paddingInlineStart),
        pr = px(s.paddingInlineEnd),
        ptp = px(s.paddingTop),
        pbt = px(s.paddingBottom);
      const boxed = (bg && bg !== 'FFFFFF') || any(b) || tag === 'PRE';
      const H = /^H[1-6]$/.test(tag) ? +tag[1] : 0;
      const Y = { ...X, h: H || X.h };
      if (boxed && !(H && !bg)) {
        const inner = [];
        walk(e, inner, { h: H, ...marksOf(X) });
        if (inner.length || ptp + pbt > 0)
          out.push({
            t: 'table',
            full: true,
            box: tag === 'BLOCKQUOTE' ? 'quote' : tag === 'PRE' ? 'pre' : 'box',
            indent: X.ind || 0,
            cols: undefined,
            rows: [
              {
                cells: [
                  {
                    blocks: inner,
                    shade: bg,
                    borders: b,
                    pad: { t: ptp, b: pbt, l: px(s.paddingLeft), r: px(s.paddingRight) },
                  },
                ],
              },
            ],
          });
      } else if (tag === 'LI' || s.display === 'list-item') {
        const L = X.list || { kind: s.listStyleType, n: 0, lvl: 0 };
        const t = s.listStyleType;
        L.n = e.hasAttribute('value') ? +e.getAttribute('value') : L.n + 1;
        const mark =
          t === 'none'
            ? ''
            : t === 'disc'
              ? '•'
              : t === 'circle'
                ? '○'
                : t === 'square'
                  ? '▪'
                  : numberText(L.n, formatOf(t)) + '.';
        const bullet = /disc|circle|square/.test(t);
        const st = runStyle(e, {});
        delete st.hl;
        walk(e, out, {
          ...Y,
          li: mark
            ? {
                m: {
                  text: mark,
                  bullet,
                  level: L.lvl,
                  value: L.n,
                  fmt: bullet
                    ? 'bullet'
                    : /roman/.test(t)
                      ? 'lowerRoman'
                      : /alpha|latin/.test(t)
                        ? 'lowerLetter'
                        : 'decimal',
                  style: st,
                  gap: 4,
                },
                used: false,
              }
            : null,
          list: undefined,
          lvl: L.lvl,
        });
      } else {
        const isL = /^(UL|OL|MENU)$/.test(tag);
        walk(e, out, {
          ...Y,
          li: isL ? null : X.li,
          ind: (X.ind || 0) + pl + px(s.marginInlineStart),
          indE: (X.indE || 0) + pr + px(s.marginInlineEnd),
          list: isL
            ? { n: (+e.getAttribute('start') || 1) - 1, lvl: X.lvl === undefined ? 0 : X.lvl + 1 }
            : X.list,
        });
      }
    }
    const f = out[start],
      l = out[out.length - 1];
    if (f) {
      f.before = Math.max(f.before || 0, mt);
      l.after = Math.max(l.after || 0, mb);
      if (pb && f.t === 'p') f.pageBreakBefore = true;
      // An element inside may have asked for the same break. CSS joins them.
      else if (pb && f.t !== 'pagebreak') out.splice(start, 0, { t: 'pagebreak' });
    }
  }
  const sameRow = e => {
    const r = [...e.children].map(c => c.getBoundingClientRect()).filter(r => r.width);
    return r.length > 1 && r.every(q => q.top < r[0].bottom - 1) && r[1].left !== r[0].left;
  };
  function columns(e, s, out, X) {
    const T = {
      t: 'table',
      borders: null,
      layout: true,
      cols: [],
      rows: [{ cells: [] }],
      pad: { t: 0, b: 0, l: 0, r: 0 },
    };
    const W = e.getBoundingClientRect();
    const ch = [...e.children]
      .filter(c => c.getBoundingClientRect().width)
      .sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
    ch.forEach((c, i) => {
      const r = c.getBoundingClientRect();
      const next = i < ch.length - 1 ? ch[i + 1].getBoundingClientRect().left : W.right;
      T.cols.push((next - (i ? r.left : W.left)) * PT);
      const b = [];
      block(c, cs(c), b, marksOf(X));
      T.rows[0].cells.push({
        blocks: b,
        pad: { t: 0, b: 0, l: i ? 0 : (r.left - W.left) * PT, r: Math.max(0, next - r.right) * PT },
      });
    });
    out.push(T);
  }
  function table(e, s, out, X) {
    const T = { t: 'table', rows: [], rtl: s.direction === 'rtl', indent: X.ind || 0 };
    const cap = e.caption;
    if (cap) {
      const c = [];
      walk(cap, c, marksOf(X));
      out.push(...c);
    }
    const pos = new Set();
    for (const tr of e.rows) {
      if (cs(tr).display === 'none') continue;
      const row = {
        header:
          tr.parentElement.tagName === 'THEAD' ||
          (tr === e.rows[0] &&
            [...tr.cells].length > 0 &&
            [...tr.cells].every(c => c.tagName === 'TH')),
        cells: [],
      };
      const rb =
        hex(cs(tr).backgroundColor) ||
        hex(cs(tr.parentElement).backgroundColor) ||
        hex(s.backgroundColor);
      for (const td of tr.cells) {
        const q = cs(td),
          r = td.getBoundingClientRect();
        const b = [];
        walk(td, b, marksOf(X));
        if (!b.length) b.push(paraOf(td));
        pos.add(Math.round(r.left));
        row.cells.push({
          blocks: b,
          colspan: td.colSpan || 1,
          rowspan: td.rowSpan || 1,
          shade: hex(q.backgroundColor) || rb,
          borders: box(q),
          valign: { middle: 'middle', bottom: 'bottom' }[q.verticalAlign],
          pad: {
            t: px(q.paddingTop),
            b: px(q.paddingBottom),
            l: px(q.paddingLeft),
            r: px(q.paddingRight),
          },
        });
      }
      T.rows.push(row);
    }
    const p = [...pos].sort((a, b) => a - b);
    if (
      T.rows.length &&
      p.length === Math.max(...T.rows.map(r => r.cells.reduce((a, c) => a + c.colspan, 0)))
    ) {
      const right = Math.round(e.getBoundingClientRect().right);
      T.cols = p.map((v, i) => ((i < p.length - 1 ? p[i + 1] : right) - v) * PT);
      if (T.rtl) T.cols.reverse();
    }
    if (T.rows.length) out.push(T);
  }
  const out = [];
  const bs = cs(doc.body);
  walk(doc.body, out, {});
  // Nothing stands before the first element that a break could divide from it.
  if (out[0]?.t === 'pagebreak') out.shift();
  const title =
    doc.title ||
    out
      .find(b => b.heading)
      ?.runs.map(r => r.x || '')
      .join('') ||
    '';
  const lang = doc.documentElement.lang || '';
  const bg = hex(bs.backgroundColor);
  frame.remove();
  return {
    meta: { title, lang },
    sections: [{ page: P, blocks: out, bg: bg && bg !== 'FFFFFF' ? bg : undefined }],
    warnings: W.list(),
  };
}
export const mdToHtml = md =>
  `<!doctype html><html><head><title></title></head><body>${marked.parse(md, { gfm: true, async: false })}</body></html>`;
export const readMarkdown = (md, o = {}) => readHtml(mdToHtml(md), { css: MD_CSS, ...o });
export function readText(t, { size = 11, font = 'Calibri' } = {}) {
  return {
    meta: {},
    sections: [
      {
        page: { mt: 56, mr: 56, mb: 56, ml: 56 },
        blocks: t
          .replace(/\r\n?/g, '\n')
          .replace(/\f/g, '\n\f\n')
          .split('\n')
          .map(l =>
            l === '\f'
              ? { t: 'pagebreak' }
              : {
                  t: 'p',
                  runs: l
                    ? l.split('\t').flatMap((x, i) =>
                        i
                          ? [
                              { tab: 1, size, font },
                              { x, size, font },
                            ]
                          : [{ x: x.replace(/^ +/, m => '\u00a0'.repeat(m.length)), size, font }],
                      )
                    : [],
                  markSize: size,
                  rtl: undefined,
                  align: 'start',
                },
          ),
      },
    ],
    warnings: [],
  };
}
export function readCsvRows(rows, { size = 9.5, header = true } = {}) {
  const n = Math.max(...rows.map(r => r.length));
  const b = { w: 0.5, color: 'B8BEC8' };
  const num =
    rows.length > 1
      ? [...Array(n)].map((_, j) =>
          rows.slice(1).every(r => !r[j] || /^[-+(]?[\d,.\s]+[%)]?$/.test(r[j])),
        )
      : [];
  return {
    meta: {},
    sections: [
      {
        page: { mt: 42, mr: 36, mb: 42, ml: 36, ...(n > 7 ? { w: 841.9, h: 595.3 } : {}) },
        blocks: [
          {
            t: 'table',
            full: true,
            borders: { t: b, r: b, b, l: b },
            pad: { t: 2, b: 2, l: 4, r: 4 },
            rows: rows.map((r, i) => ({
              header: header && i === 0,
              cells: [...Array(n)].map((_, j) => ({
                shade: header && !i ? 'E8ECF3' : undefined,
                blocks: [
                  {
                    t: 'p',
                    align: num[j] && i ? 'right' : 'start',
                    runs: String(r[j] ?? '')
                      .split(/\r?\n/)
                      .flatMap((x, k) =>
                        k
                          ? [
                              { br: 'line', size },
                              { x, size },
                            ]
                          : [{ x, size, ...(header && !i ? { b: true } : {}) }],
                      ),
                  },
                ],
              })),
            })),
          },
        ],
      },
    ],
    warnings: [],
  };
}
