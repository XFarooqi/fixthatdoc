'use strict';
// Rectangles, ellipses, lines, arrows and drawings as paths, for the preview and for the file.
const DC = window.DC;
const P = (DC.pdf ||= {});
const E = (DC.pdfEdit ||= {});

const box = (x, y, w, h) => [
  ['M', x, y],
  ['L', x + w, y],
  ['L', x + w, y + h],
  ['L', x, y + h],
  ['Z'],
];

const oval = (x, y, w, h) => {
  const rx = w / 2;
  const ry = h / 2;
  const a = x + rx;
  const b = y + ry;
  const k = 0.5522848;
  const kx = rx * k;
  const ky = ry * k;
  return [
    ['M', x + w, b],
    ['C', x + w, b + ky, a + kx, y + h, a, y + h],
    ['C', a - kx, y + h, x, b + ky, x, b],
    ['C', x, b - ky, a - kx, y, a, y],
    ['C', a + kx, y, x + w, b - ky, x + w, b],
    ['Z'],
  ];
};

/** A smooth line through hand-drawn points. */
const smooth = pts => {
  const d = [['M', ...pts[0]]];
  const last = pts[pts.length - 1];
  if (pts.length < 3) {
    d.push(['L', pts.length < 2 ? last[0] + 0.01 : last[0], last[1]]);
    return d;
  }
  let c = [(pts[0][0] + pts[1][0]) / 2, (pts[0][1] + pts[1][1]) / 2];
  d.push(['L', ...c]);
  for (let i = 1; i < pts.length - 1; i++) {
    const q = pts[i];
    const e = [(q[0] + pts[i + 1][0]) / 2, (q[1] + pts[i + 1][1]) / 2];
    d.push([
      'C',
      c[0] + ((q[0] - c[0]) * 2) / 3,
      c[1] + ((q[1] - c[1]) * 2) / 3,
      e[0] + ((q[0] - e[0]) * 2) / 3,
      e[1] + ((q[1] - e[1]) * 2) / 3,
      ...e,
    ]);
    c = e;
  }
  d.push(['L', ...last]);
  return d;
};

/** Start and end of a line item inside its box. */
E.ends = (it, w, h) => {
  const f = it.from || 'tl';
  const l = f[1] !== 'r';
  const t = f[0] !== 'b';
  return [
    [l ? 0 : w, t ? 0 : h],
    [l ? w : 0, t ? h : 0],
  ];
};

/** -> [{ d, fill, stroke, width, round }] */
E.shape = (it, w, h) => {
  const s = it.thick ? it.thick * w : E.num(it.width, 2);
  const color = it.color || '#000000';
  if (it.type === 'highlight') return [{ d: box(0, 0, w, h), fill: it.color || '#ffe94d' }];
  if (it.type === 'cover') return [{ d: box(0, 0, w, h), fill: it.fill || '#ffffff' }];
  if (it.type === 'rect' || it.type === 'ellipse') {
    const path = it.type === 'rect' ? box : oval;
    const b = it.color === null ? 0 : Math.min(s, w, h);
    const out = [];
    // See-through: the fill stops where the outline starts, so the two never add up to a darker rim.
    if (it.fill) {
      const k = E.num(it.opacity, 1) < 1 ? b : b / 2;
      if (w > 2 * k && h > 2 * k) out.push({ d: path(k, k, w - 2 * k, h - 2 * k), fill: it.fill });
    }
    if (b) out.push({ d: path(b / 2, b / 2, w - b, h - b), stroke: color, width: b });
    return out;
  }
  if (it.type === 'pen')
    return s > 0
      ? [
          {
            d: it.strokes
              .filter(l => l && l.length)
              .flatMap(l => smooth(l.map(([x, y]) => [x * w, y * h]))),
            stroke: color,
            width: s,
            round: true,
          },
        ]
      : [];
  if (it.type === 'line' || it.type === 'arrow') {
    const [a, b] = E.ends(it, w, h);
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (it.type === 'line' || len < 0.01)
      return [
        {
          d: [
            ['M', ...a],
            ['L', len < 0.01 ? b[0] + 0.01 : b[0], b[1]],
          ],
          stroke: color,
          width: s,
          round: true,
        },
      ];
    const u = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
    const head = Math.min(len, Math.max(9, s * 4.5));
    const wing = head * 0.42;
    const at = (k, side) => ['L', a[0] + u[0] * k - u[1] * side, a[1] + u[1] * k + u[0] * side];
    const base = len - head;
    return [
      {
        d: [
          ['M', ...at(0, s / 2).slice(1)],
          at(base, s / 2),
          at(base, wing),
          ['L', ...b],
          at(base, -wing),
          at(base, -s / 2),
          at(0, -s / 2),
          ['Z'],
        ],
        fill: color,
      },
    ]; // one outline, so a see-through arrow has no dark joint
  }
  return [];
};

const f = n => String(+n.toFixed(3));

/** The same outline as an SVG path. */
E.svgPath = d => d.map(([c, ...n]) => c + n.map(f).join(' ')).join('');

/** Draw shape parts on a pdf-lib page. x, y: top left of the box in points from the top left of the page. */
E.drawShape = (L, pg, parts, x, y, { opacity = 1, multiply = false } = {}) => {
  if (!parts.length || !opacity) return;
  const H = pg.getHeight();
  const X = v => x + v;
  const Y = v => H - y - v;
  const ops = [L.pushGraphicsState()];
  if (opacity < 1 || multiply) {
    const g = { Type: 'ExtGState', ca: opacity, CA: opacity };
    if (multiply) g.BM = 'Multiply';
    ops.push(L.setGraphicsState(pg.node.newExtGState('Gs', pg.doc.context.obj(g))));
  }
  for (const p of parts) {
    if (p.fill) ops.push(L.setFillingColor(P.color(L, p.fill)));
    if (p.stroke)
      ops.push(
        L.setStrokingColor(P.color(L, p.stroke)),
        L.setLineWidth(p.width),
        L.setLineCap(p.round ? 1 : 0),
        L.setLineJoin(p.round ? 1 : 0),
      );
    for (const [c, ...n] of p.d)
      ops.push(
        c === 'M'
          ? L.moveTo(X(n[0]), Y(n[1]))
          : c === 'L'
            ? L.lineTo(X(n[0]), Y(n[1]))
            : c === 'C'
              ? L.appendBezierCurve(X(n[0]), Y(n[1]), X(n[2]), Y(n[3]), X(n[4]), Y(n[5]))
              : L.closePath(),
      );
    ops.push(p.fill ? L.fill() : L.stroke());
  }
  pg.pushOperators(...ops, L.popGraphicsState());
};
