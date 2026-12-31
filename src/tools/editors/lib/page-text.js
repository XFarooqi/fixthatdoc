'use strict';
// The text that is already on a page: its lines, and how one of them looks, so that it can be typed anew.
const DC = window.DC;
const P = (DC.pdf ||= {});
const E = (DC.pdfEdit ||= {});

const mul = (v, m) => [
  v[0] * m[0] + v[2] * m[1],
  v[1] * m[0] + v[3] * m[1],
  v[0] * m[2] + v[2] * m[3],
  v[1] * m[2] + v[3] * m[3],
  v[0] * m[4] + v[2] * m[5] + v[4],
  v[1] * m[4] + v[3] * m[5] + v[5],
];

/** Upright lines of text on a page as displayed: [{ text, x, y (baseline), w, size, bold, italic }] in points. size: { w, h } of the page. */
E.textLines = async (doc, i, size) => {
  const page = await doc.getPage(i + 1);
  const vp = page.getViewport({ scale: 1 });
  const k = size.w / vp.width;
  const runs = [];
  const font = n => {
    try {
      return page.commonObjs.has(n) ? page.commonObjs.get(n) : null;
    } catch {
      return null;
    }
  };
  for (const t of (await page.getTextContent()).items) {
    if (!t.str || !t.str.trim()) continue;
    const m = mul(vp.transform, t.transform);
    if (!(m[0] > 0) || Math.abs(m[1]) > m[0] * 0.03) continue;
    const g = font(t.fontName);
    const name = (g && g.name) || '';
    runs.push({
      text: t.str,
      x: m[4] * k,
      y: m[5] * k,
      w: t.width * k,
      size: Math.hypot(m[2], m[3]) * k,
      rtl: t.dir === 'rtl',
      bold: !!(g && (g.bold || g.black)) || /bold|black|heavy/i.test(name),
      italic: !!(g && g.italic) || /italic|oblique/i.test(name),
    });
  }
  runs.sort((a, b) =>
    Math.abs(a.y - b.y) > Math.min(a.size, b.size) * 0.3 ? a.y - b.y : a.x - b.x,
  );
  const lines = [];
  for (const r of runs) {
    const l = lines[lines.length - 1];
    const gap = l ? r.x - l.x - l.w : 0;
    if (
      l &&
      Math.abs(l.y - r.y) <= Math.min(l.size, r.size) * 0.3 &&
      gap > -r.size &&
      gap < r.size * 1.5
    ) {
      const sp = gap > r.size * 0.15 && !/\s$/.test(l.text) && !/^\s/.test(r.text) ? ' ' : '';
      l.text = l.rtl ? r.text + sp + l.text : l.text + sp + r.text;
      l.w = r.x + r.w - l.x;
      l.size = Math.max(l.size, r.size);
    } else lines.push(Object.assign({}, r));
  }
  return lines;
};

/** Text and box for a cover drawn over existing lines. b: drawn box in points { x, y, w, h }, or a point (w = h = 0). Returns null when there is no text. */
E.grab = (T, lines, b) => {
  const hit = lines
    .map(l => {
      const m = T.measure(l.text, l);
      return Object.assign({ top: l.y - m.ascent, bottom: l.y + m.descent }, l);
    })
    .filter(l => {
      const mid = (l.top + l.bottom) / 2;
      return b.h
        ? b.y < mid && b.y + b.h > mid && b.x < l.x + l.w && b.x + b.w > l.x
        : b.y >= l.top && b.y <= l.bottom && b.x >= l.x - 3 && b.x <= l.x + l.w + 3;
    });
  if (!hit.length) return null;
  const parts = [];
  for (const l of hit) {
    if (!b.h || (b.x <= l.x + 2 && b.x + b.w >= l.x + l.w - 2)) {
      parts.push({ l, text: l.text.trim(), x: l.x, r: l.x + l.w });
      continue;
    }
    const full = T.measure(l.text, l).width || 1;
    const at = n => l.x + (T.measure(l.text.slice(0, n), l).width / full) * l.w;
    const words = [...l.text.matchAll(/\S+/g)]
      .map(m => ({ s: m[0], x: at(m.index), r: at(m.index + m[0].length) }))
      .filter(v => (v.x + v.r) / 2 > b.x && (v.x + v.r) / 2 < b.x + b.w);
    if (words.length)
      parts.push({
        l,
        text: words.map(v => v.s).join(' '),
        x: Math.min(b.x + E.PAD, words[0].x),
        r: Math.max(b.x + b.w - E.PAD, words[words.length - 1].r),
      });
  }
  if (!parts.length) return null;
  const a = parts[0].l;
  const n = parts.length;
  const x = Math.min(...parts.map(p => p.x)) - E.PAD;
  const r =
    Math.max(
      ...parts.map(p => p.r),
      ...(n > 1 ? parts.map(p => x + E.PAD + T.measure(p.text, a).width) : []),
    ) + E.PAD; // several lines: wide enough that our font does not break them anew
  const top = Math.min(...parts.map(p => p.l.top)) - 1;
  const bottom = Math.max(...parts.map(p => p.l.bottom)) + 1;
  const gap = n > 1 ? (parts[n - 1].l.y - a.y) / (n - 1) : 0;
  return Object.assign(
    {
      x,
      y: top,
      w: r - x,
      h: bottom - top,
      text: parts.map(p => p.text).join('\n'),
      size: +a.size.toFixed(1),
      bold: a.bold,
      italic: a.italic,
    },
    gap > a.size * 0.8 ? { line: +(gap / a.size).toFixed(4) } : null,
  );
};

const hex = c => `#${c.map(v => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

/** Paper colour and ink colour inside a box (fractions) of a drawn page. */
E.sample = (canvas, b) => {
  const x = Math.floor(DC.clamp(b.x, 0, 1) * canvas.width);
  const y = Math.floor(DC.clamp(b.y, 0, 1) * canvas.height);
  const w = Math.max(1, Math.min(canvas.width - x, Math.ceil(b.w * canvas.width)));
  const h = Math.max(1, Math.min(canvas.height - y, Math.ceil(b.h * canvas.height)));
  const isOutside = x >= canvas.width || y >= canvas.height;
  if (isOutside || !P.canReadPixels()) return { paper: '#ffffff', ink: '#000000' };
  const t = DC.el('canvas', { width: w, height: h });
  const g = t.getContext('2d', { willReadFrequently: true });
  g.drawImage(canvas, x, y, w, h, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  const bins = new Map();
  const add = (m, k, i) => {
    const v = m.get(k) || [0, 0, 0, 0];
    v[0]++;
    v[1] += d[i];
    v[2] += d[i + 1];
    v[3] += d[i + 2];
    m.set(k, v);
  };
  for (let i = 0; i < d.length; i += 4)
    add(bins, ((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3), i);
  const top = [...bins.values()].sort((p, q) => q[0] - p[0])[0];
  const bg = top.slice(1).map(v => v / top[0]);
  const far = i => Math.abs(d[i] - bg[0]) + Math.abs(d[i + 1] - bg[1]) + Math.abs(d[i + 2] - bg[2]);
  let most = 0;
  for (let i = 0; i < d.length; i += 4) most = Math.max(most, far(i));
  const ink = [0, 0, 0, 0];
  if (most > 90)
    for (let i = 0; i < d.length; i += 4)
      if (far(i) > most * 0.92) {
        ink[0]++;
        ink[1] += d[i];
        ink[2] += d[i + 1];
        ink[3] += d[i + 2];
      }
  return { paper: hex(bg), ink: ink[0] ? hex(ink.slice(1).map(v => v / ink[0])) : '#000000' };
};
