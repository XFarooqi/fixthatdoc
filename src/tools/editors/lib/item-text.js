'use strict';
// Text on a page.
const DC = window.DC;
const { UserError } = DC;
const E = (DC.pdfEdit ||= {});

/** True when the first letter belongs to a right-to-left script. */
E.rtl = t => {
  const m = /\p{L}/u.exec(String(t || ''));
  return !!m && /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/.test(m[0]);
};

/** Break and place the lines of a text item. Everything in points from the top left of its box: { size, color, opacity, lines: [{ text, x, y }], align, left, right, top, bottom, over } */
E.layout = (T, it, w, h) => {
  const text = String(it.text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, '    ');
  const cover = it.type === 'cover';
  const inset = cover ? E.PAD : 0;
  const W = Math.max(1, w - 2 * inset);
  const st = { size: E.num(it.size, 12), bold: !!it.bold, italic: !!it.italic };
  const k = E.num(it.line, 1.2);
  const metrics = (rows, s) => {
    const m = rows.map(r => T.measure(r || ' ', s));
    const up = Math.max(...m.map(v => v.ascent));
    const down = Math.max(...m.map(v => v.descent));
    const lead = Math.max(s.size * k, it.line ? 0 : up + down);
    return {
      m,
      up,
      down,
      lead,
      height: up + down + lead * (rows.length - 1),
      width: Math.max(...m.map((v, i) => (rows[i] ? v.width : 0))),
    };
  };
  let rows = text.split('\n');
  if (it.fit) {
    const a = metrics(rows, Object.assign({}, st, { size: 100 }));
    st.size = Math.max(1, Math.min(W / (a.width || 1), h / a.height) * 100);
  } else if (!cover || h >= 2 * st.size * k)
    rows = rows.flatMap(r => (r ? T.wrap(r, W + 0.01, st) : ['']));
  const a = metrics(rows, st);
  const align = it.align || (E.rtl(text) ? 'right' : 'left');
  const x = align === 'left' ? inset : align === 'right' ? w - inset : w / 2;
  const y0 = cover || it.fit ? (h - a.height) / 2 : 0;
  const left = align === 'left' ? x : align === 'right' ? x - a.width : x - a.width / 2;
  return {
    size: st.size,
    bold: st.bold,
    italic: st.italic,
    color: it.color || '#000000',
    opacity: E.num(it.opacity, 1),
    align,
    lines: rows.map((r, i) => ({ text: r, x, y: y0 + a.up + a.lead * i })),
    left,
    right: left + a.width,
    top: y0,
    bottom: y0 + a.height,
    height: a.height,
    width: a.width,
    over: a.width > W + 0.6 || (cover && a.height > h + 0.6),
  };
};

/** Print a layout with its box at x, y (points from the top left of the page). */
E.write = (T, pg, L, x, y) => {
  const H = pg.getHeight();
  for (const l of L.lines)
    if (l.text.trim())
      T.draw(pg, l.text, {
        x: x + l.x,
        y: H - y - l.y,
        size: L.size,
        bold: L.bold,
        italic: L.italic,
        color: L.color,
        opacity: L.opacity,
        align: L.align,
      });
};

E.refuse = missing => {
  const l = [...(missing || [])].filter(c => c.trim());
  if (l.length)
    throw new UserError(
      `No built-in font has ${l.length === 1 ? 'this character: ' : 'these characters: '}${l
        .slice(0, 20)
        .join(' ')}. Take ${l.length === 1 ? 'it' : 'them'} out, or add that text as a picture.`,
    );
};
