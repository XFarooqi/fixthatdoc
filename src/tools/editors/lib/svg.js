'use strict';
// Shapes on the screen.
const DC = window.DC;
const E = (DC.pdfEdit ||= {});

const SVG = 'http://www.w3.org/2000/svg';

E.svgEl = (tag, o) => {
  const n = document.createElementNS(SVG, tag);
  for (const k in o) n.setAttribute(k, o[k]);
  return n;
};

/** Shape parts as SVG paths. */
E.svgParts = (parts, opacity = 1) =>
  parts.map(p =>
    E.svgEl(
      'path',
      Object.assign(
        { d: E.svgPath(p.d), fill: p.fill || 'none', opacity: String(opacity) },
        p.stroke
          ? {
              stroke: p.stroke,
              'stroke-width': p.width,
              'stroke-linecap': p.round ? 'round' : 'butt',
              'stroke-linejoin': p.round ? 'round' : 'miter',
            }
          : null,
      ),
    ),
  );

/** Points of one pointer from press to release. on: { move(points, event), end(points, event, moved) }. Survives lost releases and cancelled touches. */
E.track = (node, e, on) => {
  if (e.button > 0 || node.peBusy) return;
  e.preventDefault();
  node.peBusy = true;
  const id = e.pointerId;
  const r = node.getBoundingClientRect();
  const at = v => [v.clientX - r.left, v.clientY - r.top];
  const pts = [at(e)];
  let far = 0;
  try {
    node.setPointerCapture(id);
  } catch {
    /* synthetic pointer */
  }
  const move = v => {
    if (v.pointerId !== id) return;
    if (v.pointerType === 'mouse' && !v.buttons) return end(v);
    const l = v.getCoalescedEvents ? v.getCoalescedEvents() : [];
    for (const q of l.length ? l : [v]) pts.push(at(q));
    far = Math.max(
      far,
      Math.hypot(pts[pts.length - 1][0] - pts[0][0], pts[pts.length - 1][1] - pts[0][1]),
    );
    on.move(pts, v, r);
  };
  const end = v => {
    if (v.pointerId !== id) return;
    EV.forEach(n => node.removeEventListener(n, end));
    node.removeEventListener('pointermove', move);
    node.peBusy = false;
    try {
      node.releasePointerCapture(id);
    } catch {
      /* already gone */
    }
    on.end(pts, v, far > 5, r);
  };
  const EV = ['pointerup', 'pointercancel', 'lostpointercapture'];
  node.addEventListener('pointermove', move);
  EV.forEach(n => node.addEventListener(n, end));
};

/** Drop points that add nothing: closer than half a pixel to the line between their neighbours. */
E.thin = (pts, tol = 0.5) => {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length);
  const todo = [[0, pts.length - 1]];
  keep[0] = keep[pts.length - 1] = 1;
  while (todo.length) {
    const [a, b] = todo.pop();
    const A = pts[a];
    const B = pts[b];
    const dx = B[0] - A[0];
    const dy = B[1] - A[1];
    const n = Math.hypot(dx, dy);
    let far = tol;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const p = pts[i];
      const d = n
        ? Math.abs(dx * (p[1] - A[1]) - dy * (p[0] - A[0])) / n
        : Math.hypot(p[0] - A[0], p[1] - A[1]);
      if (d > far) {
        far = d;
        at = i;
      }
    }
    if (at > 0) {
      keep[at] = 1;
      todo.push([a, at], [at, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
};

/** Hand-drawn strokes (any unit) as box and fractions. half: half the line width, so the ink stays inside the box. */
E.boxed = (strokes, half) => {
  const all = strokes.flat();
  const xs = all.map(p => p[0]);
  const ys = all.map(p => p[1]);
  const x = Math.min(...xs) - half;
  const y = Math.min(...ys) - half;
  const w = Math.max(...xs) + half - x;
  const h = Math.max(...ys) + half - y;
  return {
    x,
    y,
    w,
    h,
    strokes: strokes.map(s =>
      s.map(p => [+((p[0] - x) / w).toFixed(5), +((p[1] - y) / h).toFixed(5)]),
    ),
  };
};

/** Level or upright when Shift is held (steps of 45 degrees) or when it is within 1.5 degrees of it. Points. */
E.straight = (a, b, snap) => {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const n = Math.hypot(dx, dy);
  if (!n) return b;
  const step = snap ? Math.PI / 4 : Math.PI / 2;
  const t = Math.atan2(dy, dx);
  const q = Math.round(t / step) * step;
  if (!snap && Math.abs(t - q) > 0.026) return b;
  const len = snap && Math.abs(Math.sin(2 * q)) > 0.5 ? n : Math.max(Math.abs(dx), Math.abs(dy));
  return [a[0] + Math.cos(q) * len, a[1] + Math.sin(q) * len];
};

/** Store start and end (points on the page) in a line item. */
E.setEnds = (it, a, b, W, H) =>
  Object.assign(it, {
    x: Math.min(a[0], b[0]) / W,
    y: Math.min(a[1], b[1]) / H,
    w: Math.abs(a[0] - b[0]) / W,
    h: Math.abs(a[1] - b[1]) / H,
    from: (a[1] <= b[1] ? 't' : 'b') + (a[0] <= b[0] ? 'l' : 'r'),
  });
