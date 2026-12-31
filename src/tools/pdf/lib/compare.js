'use strict';
// How two versions of a file differ: the words on their pages, which pages belong together, and how they look.
const DC = window.DC;
const { el } = DC;
const P = (DC.pdf ||= {});

/** Words of a page with their boxes, as fractions of the page as displayed. */
P.words = async (doc, i) => {
  const page = await doc.getPage(i + 1);
  const vp = page.getViewport({ scale: 1 });
  const c = await page.getTextContent();
  const out = [];
  const V = vp.transform;
  let cur = null;
  const end = () => {
    if (cur) out.push(cur);
    cur = null;
  };
  for (const t of c.items) {
    if (t.str === undefined) continue;
    const m = t.transform;
    const a = V[0] * m[4] + V[2] * m[5] + V[4];
    const b = V[1] * m[4] + V[3] * m[5] + V[5];
    const ux = V[0] * m[0] + V[2] * m[1];
    const uy = V[1] * m[0] + V[3] * m[1];
    const ul = Math.hypot(ux, uy) || 1;
    const h = Math.hypot(V[0] * m[2] + V[2] * m[3], V[1] * m[2] + V[3] * m[3]) || t.height;
    const px = (V[0] * m[2] + V[2] * m[3]) / h;
    const py = (V[1] * m[2] + V[3] * m[3]) / h;
    const dx = ux / ul;
    const dy = uy / ul;
    const L = t.str.length || 1;
    const W = t.width;
    for (const w of t.str.matchAll(/\S+|\s+/g)) {
      if (/^\s/.test(w[0])) {
        end();
        continue;
      }
      const s = (W * w.index) / L;
      const e = (W * (w.index + w[0].length)) / L;
      const xs = [];
      const ys = [];
      for (const q of [s, e])
        for (const k of [-0.22 * h, 0.82 * h]) {
          xs.push(a + dx * q + px * k);
          ys.push(b + dy * q + py * k);
        }
      const r = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
      if (cur) {
        cur.w += w[0];
        cur.r = [
          Math.min(cur.r[0], r[0]),
          Math.min(cur.r[1], r[1]),
          Math.max(cur.r[2], r[2]),
          Math.max(cur.r[3], r[3]),
        ];
      } else cur = { w: w[0], r };
    }
    if (t.hasEOL) end();
  }
  end();
  return out.map(o => ({
    w: o.w.normalize('NFKC'),
    x: o.r[0] / vp.width,
    y: o.r[1] / vp.height,
    width: (o.r[2] - o.r[0]) / vp.width,
    height: (o.r[3] - o.r[1]) / vp.height,
  }));
};

/** Myers difference of two word lists: [{ t: ' ' | '-' | '+', a, b }] with indexes. */
function diff(a, b) {
  const N = a.length;
  const M = b.length;
  const V = { 1: 0 };
  const trace = [];
  outer: for (let d = 0; d <= N + M; d++) {
    trace.push(Object.assign({}, V));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && V[k - 1] < V[k + 1]) ? V[k + 1] : V[k - 1] + 1;
      let y = x - k;
      while (x < N && y < M && a[x] === b[y]) {
        x++;
        y++;
      }
      V[k] = x;
      if (x >= N && y >= M) break outer;
    }
  }
  const out = [];
  let x = N;
  let y = M;
  for (let d = trace.length - 1; d >= 0; d--) {
    const v = trace[d];
    const k = x - y;
    const pk = k === -d || (k !== d && v[k - 1] < v[k + 1]) ? k + 1 : k - 1;
    const px = d ? v[pk] : 0;
    const py = d ? px - pk : 0;
    while (x > px && y > py) out.push({ t: ' ', a: --x, b: --y });
    if (d) {
      if (x === px) out.push({ t: '+', b: --y });
      else out.push({ t: '-', a: --x });
    }
  }
  return out.reverse();
}
P.compareWords = diff;

/** Pair the pages of two files so that an inserted page does not shift everything after it. */
function pairs(A, B) {
  const bag = l => {
    const m = new Map();
    for (const w of l) m.set(w.w, (m.get(w.w) || 0) + 1);
    return m;
  };
  const a = A.map(bag);
  const b = B.map(bag);
  const n = A.length;
  const m = B.length;
  const sim = (i, j) => {
    if (!A[i].length && !B[j].length) return i === j ? 0.6 : 0.5;
    let c = 0;
    for (const [w, k] of a[i]) c += Math.min(k, b[j].get(w) || 0);
    return (2 * c) / (A[i].length + B[j].length);
  };
  const S = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  const K = Array.from({ length: n }, () => new Float64Array(m));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) {
      const s = (K[i][j] = sim(i, j));
      S[i][j] = Math.max(S[i + 1][j], S[i][j + 1], s >= 0.3 ? S[i + 1][j + 1] + s : 0);
    }
  const out = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && K[i][j] >= 0.3 && S[i][j] === S[i + 1][j + 1] + K[i][j])
      out.push([i++, j++]);
    else if (j >= m || (i < n && S[i + 1][j] >= S[i][j + 1])) out.push([i++, -1]);
    else out.push([-1, j++]);
  }
  // A page rewritten from top to bottom shows up as "removed" next to "added". In files of equal length it is still the same page.
  if (n === m)
    for (let k = 0; k + 1 < out.length; k++) {
      const p = out[k];
      const q = out[k + 1];
      const x = p[1] < 0 ? p[0] : q[0];
      const y = p[1] < 0 ? q[1] : p[1];
      if (((p[1] < 0 && q[0] < 0) || (p[0] < 0 && q[1] < 0)) && x === y) out.splice(k, 2, [x, y]);
    }
  return out;
}
P.matchPages = pairs;

/** Areas that look different, as boxes in fractions. */
async function looks(da, i, db, j, signal) {
  const a = await P.canvas(da, i, { maxSide: 1000, signal });
  const b0 = await P.canvas(db, j, { maxSide: 1000, signal });
  let b = b0;
  if (b.width !== a.width || b.height !== a.height) {
    b = el('canvas', { width: a.width, height: a.height });
    b.getContext('2d').drawImage(b0, 0, 0, a.width, a.height);
    P.free(b0);
  }
  const W = a.width;
  const H = a.height;
  const x = a.getContext('2d').getImageData(0, 0, W, H).data;
  const y = b.getContext('2d').getImageData(0, 0, W, H).data;
  const C = 10;
  const cw = Math.ceil(W / C);
  const ch = Math.ceil(H / C);
  const hit = new Uint8Array(cw * ch);
  P.free(a);
  P.free(b);
  for (let r = 0; r < H; r++)
    for (let c = 0; c < W; c++) {
      const k = (r * W + c) * 4;
      const d =
        Math.abs(x[k] - y[k]) + Math.abs(x[k + 1] - y[k + 1]) + Math.abs(x[k + 2] - y[k + 2]);
      if (d > 150 && hit[((r / C) | 0) * cw + ((c / C) | 0)] < 250)
        hit[((r / C) | 0) * cw + ((c / C) | 0)]++;
    }
  const seen = new Uint8Array(cw * ch);
  const out = [];
  for (let s = 0; s < hit.length; s++) {
    if (hit[s] < 5 || seen[s]) continue;
    const q = [s];
    seen[s] = 1;
    let x0 = cw;
    let y0 = ch;
    let x1 = 0;
    let y1 = 0;
    while (q.length) {
      const k = q.pop();
      const c = k % cw;
      const r = (k / cw) | 0;
      x0 = Math.min(x0, c);
      x1 = Math.max(x1, c);
      y0 = Math.min(y0, r);
      y1 = Math.max(y1, r);
      for (let u = -2; u <= 2; u++)
        for (let v = -2; v <= 2; v++) {
          const cc = c + v;
          const rr = r + u;
          const z = rr * cw + cc;
          if (cc >= 0 && cc < cw && rr >= 0 && rr < ch && !seen[z] && hit[z] >= 5) {
            seen[z] = 1;
            q.push(z);
          }
        }
    }
    out.push({
      x: (x0 * C) / W,
      y: (y0 * C) / H,
      width: Math.min(1, ((x1 + 1) * C) / W) - (x0 * C) / W,
      height: Math.min(1, ((y1 + 1) * C) / H) - (y0 * C) / H,
    });
  }
  return out;
}
P.compareLooks = looks;
