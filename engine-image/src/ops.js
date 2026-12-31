// Pixel edits on {data,width,height}. Plain JS: no ctx.filter (Safari ships it disabled).
import { whole } from './bytes.js';
import { srgbToLin } from './icc.js';
import { resize } from './resize.js';
const mk = (w, h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h });
export function flatten(img, [r, g, b] = [255, 255, 255]) {
  const o = new Uint8ClampedArray(img.data);
  let had = false;
  for (let i = 0; i < o.length; i += 4) {
    const a = o[i + 3];
    if (a === 255) continue;
    had = true;
    const k = a / 255;
    o[i] = whole(o[i] * k + r * (1 - k));
    o[i + 1] = whole(o[i + 1] * k + g * (1 - k));
    o[i + 2] = whole(o[i + 2] * k + b * (1 - k));
    o[i + 3] = 255;
  }
  return had ? { data: o, width: img.width, height: img.height, flattened: true } : img;
}
/** EXIF orientation 1..8 or op name */
export function orient(img, op) {
  const t = {
    1: [0, 0, 0],
    2: [0, 1, 0],
    3: [0, 1, 1],
    4: [0, 0, 1],
    5: [1, 0, 0],
    6: [1, 1, 0],
    7: [1, 1, 1],
    8: [1, 0, 1],
    fliph: [0, 1, 0],
    rot180: [0, 1, 1],
    flipv: [0, 0, 1],
    transpose: [1, 0, 0],
    rot90: [1, 1, 0],
    transverse: [1, 1, 1],
    rot270: [1, 0, 1],
  }[op];
  if (!t || !(t[0] | t[1] | t[2])) return img;
  const { width: w, height: h } = img,
    W = t[0] ? h : w,
    H = t[0] ? w : h,
    o = mk(W, H),
    s = new Uint32Array(img.data.buffer, img.data.byteOffset, w * h),
    d = new Uint32Array(o.data.buffer);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const a = t[1] ? W - 1 - x : x,
        b = t[2] ? H - 1 - y : y;
      d[y * W + x] = t[0] ? s[a * w + b] : s[b * w + a];
    }
  return o;
}
export function crop(img, x, y, w, h) {
  return resize(img, w, h, { region: { x, y, w, h } });
}
/** Exact pixel size without ever stretching. mode 'cover' crops the overflow, 'pad' adds a border, 'stretch' only when the user insists */
export function frame(img, W, H, { mode = 'cover', bg = [255, 255, 255, 255], ...o } = {}) {
  const r = img.width / img.height,
    R = W / H;
  if (mode === 'stretch' || Math.abs(r / R - 1) < 0.004) return resize(img, W, H, o);
  if (mode === 'cover') {
    const w = Math.max(1, r > R ? img.height * R : img.width),
      h = Math.max(1, r > R ? img.height : img.width / R);
    return resize(img, W, H, {
      ...o,
      region: {
        x: Math.round((img.width - w) / 2),
        y: Math.round((img.height - h) / 2),
        w: Math.round(w),
        h: Math.round(h),
      },
    });
  }
  const w = Math.max(1, Math.round(r > R ? W : H * r)),
    h = Math.max(1, Math.round(r > R ? W / r : H)),
    d = mk(W, H);
  for (let i = 0; i < d.data.length; i += 4) d.data.set(bg, i);
  return composite(d, resize(img, w, h, o), (W - w) / 2, (H - h) / 2);
}
/** free angle in degrees, bicubic (Catmull-Rom), canvas grows, bg = [r,g,b,a] */
export function rotateFree(img, deg, bg = [0, 0, 0, 0]) {
  const t = (deg * Math.PI) / 180,
    c = Math.cos(t),
    s = Math.sin(t),
    { width: w, height: h, data } = img,
    W = Math.ceil(Math.abs(w * c) + Math.abs(h * s) - 1e-6),
    H = Math.ceil(Math.abs(w * s) + Math.abs(h * c) - 1e-6),
    o = mk(W, H),
    k = x => {
      x = Math.abs(x);
      return x < 1
        ? 1.5 * x * x * x - 2.5 * x * x + 1
        : x < 2
          ? -0.5 * x * x * x + 2.5 * x * x - 4 * x + 2
          : 0;
    },
    A = new Float32Array(4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const dx = x + 0.5 - W / 2,
        dy = y + 0.5 - H / 2,
        sx = dx * c + dy * s + w / 2 - 0.5,
        sy = -dx * s + dy * c + h / 2 - 0.5,
        x0 = Math.floor(sx),
        y0 = Math.floor(sy);
      A.fill(0);
      if (x0 > -3 && y0 > -3 && x0 < w + 2 && y0 < h + 2)
        for (let j = -1; j < 3; j++) {
          const wy = k(sy - y0 - j),
            yy = y0 + j;
          for (let i = -1; i < 3; i++) {
            const q = wy * k(sx - x0 - i),
              xx = x0 + i;
            if (!q) continue;
            const inside = xx >= 0 && yy >= 0 && xx < w && yy < h,
              p = (yy * w + xx) * 4,
              a = inside ? (data[p + 3] / 255) * q : (bg[3] / 255) * q;
            for (let m = 0; m < 3; m++) A[m] += a * (inside ? data[p + m] : bg[m]);
            A[3] += a;
          }
        }
      else {
        for (let m = 0; m < 3; m++) A[m] = (bg[m] * bg[3]) / 255;
        A[3] = bg[3] / 255;
      }
      const d = (y * W + x) * 4;
      if (A[3] > 0.002) {
        for (let m = 0; m < 3; m++) o.data[d + m] = whole(A[m] / A[3]);
        o.data[d + 3] = whole(A[3] * 255);
      }
    }
  return o;
}
/** brightness/contrast/saturation -1..1, gamma, temperature -1..1, grayscale, sepia, invert, threshold 0..255 */
export function adjust(
  img,
  {
    brightness = 0,
    contrast = 0,
    saturation = 0,
    gamma = 1,
    temperature = 0,
    grayscale,
    sepia,
    invert,
    threshold,
  } = {},
) {
  const o = { ...img, data: new Uint8ClampedArray(img.data) },
    d = o.data,
    f = (259 * (contrast * 255 + 255)) / (255 * (259 - contrast * 255)),
    L = Float32Array.from({ length: 256 }, (_, i) => {
      const v = 255 * (i / 255) ** (1 / gamma) + brightness * 255;
      return f * (v - 128) + 128;
    }),
    S = 1 + saturation;
  for (let i = 0; i < d.length; i += 4) {
    let r = L[d[i]] + temperature * 30,
      g = L[d[i + 1]],
      b = L[d[i + 2]] - temperature * 30;
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (S !== 1) {
      r = y + (r - y) * S;
      g = y + (g - y) * S;
      b = y + (b - y) * S;
    }
    if (grayscale) r = g = b = y;
    if (sepia) {
      const q = [
        0.393 * r + 0.769 * g + 0.189 * b,
        0.349 * r + 0.686 * g + 0.168 * b,
        0.272 * r + 0.534 * g + 0.131 * b,
      ];
      [r, g, b] = q;
    }
    if (invert) {
      r = 255 - r;
      g = 255 - g;
      b = 255 - b;
    }
    if (threshold != null) r = g = b = y >= threshold ? 255 : 0;
    d[i] = whole(r);
    d[i + 1] = whole(g);
    d[i + 2] = whole(b);
  }
  return o;
}
/** three box passes = gaussian look; region optional; alpha aware */
export function blur(img, radius, R = { x: 0, y: 0, w: img.width, h: img.height }) {
  const o = { ...img, data: new Uint8ClampedArray(img.data) },
    w = Math.min(R.w, img.width - R.x),
    h = Math.min(R.h, img.height - R.y);
  const a = new Float32Array(w * h * 4),
    b = new Float32Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const s = ((R.y + y) * img.width + R.x + x) * 4,
        d = (y * w + x) * 4,
        k = img.data[s + 3] / 255;
      a[d] = img.data[s] * k;
      a[d + 1] = img.data[s + 1] * k;
      a[d + 2] = img.data[s + 2] * k;
      a[d + 3] = img.data[s + 3];
    }
  const pass = (s, d, n, m, st, ln, r) => {
      const div = 2 * r + 1;
      for (let l = 0; l < m; l++)
        for (let c = 0; c < 4; c++) {
          const p = l * ln * 4 + c,
            q = st * 4;
          let sum = s[p] * (r + 1);
          for (let i = 1; i <= r; i++) sum += s[p + Math.min(i, n - 1) * q];
          for (let i = 0; i < n; i++) {
            d[p + i * q] = sum / div;
            sum += s[p + Math.min(i + r + 1, n - 1) * q] - s[p + Math.max(i - r, 0) * q];
          }
        }
    },
    r = Math.max(1, Math.round(radius * 0.8));
  for (let i = 0; i < 3; i++) {
    pass(a, b, w, h, 1, w, r);
    pass(b, a, h, w, w, 1, r);
  }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const d = ((R.y + y) * img.width + R.x + x) * 4,
        s = (y * w + x) * 4,
        k = a[s + 3] ? 255 / a[s + 3] : 0;
      for (let c = 0; c < 3; c++) o.data[d + c] = whole(a[s + c] * k);
      o.data[d + 3] = whole(a[s + 3]);
    }
  return o;
}
export function pixelate(img, block, R = { x: 0, y: 0, w: img.width, h: img.height }) {
  const o = { ...img, data: new Uint8ClampedArray(img.data) };
  for (let by = R.y; by < R.y + R.h; by += block)
    for (let bx = R.x; bx < R.x + R.w; bx += block) {
      const X = Math.min(bx + block, R.x + R.w, img.width),
        Y = Math.min(by + block, R.y + R.h, img.height),
        s = [0, 0, 0, 0];
      let n = 0;
      for (let y = by; y < Y; y++)
        for (let x = bx; x < X; x++) {
          const i = (y * img.width + x) * 4;
          for (let c = 0; c < 4; c++) s[c] += img.data[i + c];
          n++;
        }
      for (let y = by; y < Y; y++)
        for (let x = bx; x < X; x++) {
          const i = (y * img.width + x) * 4;
          for (let c = 0; c < 4; c++) o.data[i + c] = whole(s[c] / n);
        }
    }
  return o;
}
/** the only safe way to hide text: solid fill. Blur and mosaic of text can be reversed. */
export function redact(img, R, c = [0, 0, 0]) {
  const o = { ...img, data: new Uint8ClampedArray(img.data) };
  for (let y = R.y; y < Math.min(img.height, R.y + R.h); y++)
    for (let x = R.x; x < Math.min(img.width, R.x + R.w); x++) {
      const i = (y * img.width + x) * 4;
      o.data[i] = c[0];
      o.data[i + 1] = c[1];
      o.data[i + 2] = c[2];
      o.data[i + 3] = 255;
    }
  return o;
}
export function sharpen(img, amount = 0.6, radius = 1) {
  const b = blur(img, radius),
    o = { ...img, data: new Uint8ClampedArray(img.data) };
  for (let i = 0; i < o.data.length; i += 4)
    for (let c = 0; c < 3; c++)
      o.data[i + c] = whole(img.data[i + c] + amount * (img.data[i + c] - b.data[i + c]));
  return o;
}
/** draw src over dst at x,y with opacity (straight alpha, source-over) */
export function composite(dst, src, x0, y0, opacity = 1) {
  x0 = Math.round(x0);
  y0 = Math.round(y0);
  const D = dst.data,
    S = src.data;
  for (let y = Math.max(0, -y0); y < src.height && y + y0 < dst.height; y++)
    for (let x = Math.max(0, -x0); x < src.width && x + x0 < dst.width; x++) {
      const s = (y * src.width + x) * 4,
        d = ((y + y0) * dst.width + x + x0) * 4,
        a = (S[s + 3] / 255) * opacity;
      if (!a) continue;
      const b = D[d + 3] / 255,
        o = a + b * (1 - a);
      for (let c = 0; c < 3; c++) D[d + c] = whole((S[s + c] * a + D[d + c] * b * (1 - a)) / o);
      D[d + 3] = whole(o * 255);
    }
  return dst;
}
/**
 * Signature on paper -> transparent ink. Local paper brightness is estimated, so shadows do not become grey haze.
 * color: one colour for all of the ink. Without it every pixel keeps its own, so a red stamp next to blue ink stays red.
 */
export function inkToAlpha(img, { low = 0.12, high = 0.5, color } = {}) {
  const { width: w, height: h, data } = img,
    n = Math.max(8, Math.round(Math.max(w, h) / 40)),
    gw = Math.ceil(w / n),
    gh = Math.ceil(h / n),
    bg = [0, 1, 2].map(() => new Float32Array(gw * gh));
  for (let c = 0; c < 3; c++)
    for (let gy = 0; gy < gh; gy++)
      for (let gx = 0; gx < gw; gx++) {
        const H = new Uint32Array(256);
        let t = 0;
        for (let y = Math.max(0, (gy - 1) * n); y < Math.min(h, (gy + 2) * n); y++)
          for (let x = Math.max(0, (gx - 1) * n); x < Math.min(w, (gx + 2) * n); x++) {
            H[data[(y * w + x) * 4 + c]]++;
            t++;
          }
        let k = 255,
          s = 0;
        while (s < t * 0.3) s += H[k--];
        bg[c][gy * gw + gx] = Math.max(30, k + 1);
      }
  const at = (c, x, y) => {
    const fx = Math.max(0, Math.min(gw - 1.001, x / n - 0.5)),
      fy = Math.max(0, Math.min(gh - 1.001, y / n - 0.5)),
      i = fx | 0,
      j = fy | 0,
      a = fx - i,
      b = fy - j,
      g = bg[c],
      X = Math.min(i + 1, gw - 1),
      Y = Math.min(j + 1, gh - 1);
    return (
      (g[j * gw + i] * (1 - a) + g[j * gw + X] * a) * (1 - b) +
      (g[Y * gw + i] * (1 - a) + g[Y * gw + X] * a) * b
    );
  };
  const o = mk(w, h);
  const den = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      let m = 0;
      for (let c = 0; c < 3; c++) m = Math.max(m, 1 - data[i + c] / at(c, x, y));
      den[y * w + x] = m;
    }
  const peak = den.filter(v => v > 0.4).sort(),
    top = peak.length ? peak[peak.length >> 1] : high;
  /** What the ink takes away from the light in each channel, without the paper that shines through a thin line. */
  const ownColor = i => {
    const strength = Math.max(den[i], top) / den[i];
    const [x, y] = [i % w, Math.floor(i / w)];
    return [0, 1, 2].map(c => {
      const taken = 1 - data[i * 4 + c] / at(c, x, y);
      return whole(255 * Math.min(1, Math.max(0, 1 - taken * strength)));
    });
  };
  const only = color || singleInk(data, den, ownColor);
  for (let i = 0; i < den.length; i++) {
    if (only) o.data.set(only, i * 4);
    const a = Math.min(1, (den[i] - low) / (top - low));
    if (a <= 0) continue; // paper
    if (!only) o.data.set(ownColor(i), i * 4);
    o.data[i * 4 + 3] = whole(a * 255);
  }
  return o;
}

/**
 * The colour of the ink when there is only one, else null: a red stamp beside a blue signature. One colour for all pixels
 * makes a much smaller file, and the noise of the photo is gone.
 */
function singleInk(data, density, ownColor) {
  const SOLID = 0.55; // density
  const SAME = 60; // difference in a channel, 0 to 255
  const MOST_OTHERS = 0.03; // share of the solid pixels
  const PROBES = 20000; // are enough to find a second ink
  const solid = [];
  for (let i = 0; i < density.length; i++) if (density[i] > SOLID) solid.push(i);
  const middleOf = values => values.sort()[values.length >> 1] ?? 0;
  const step = Math.ceil(solid.length / PROBES);
  const probes = solid.filter((_, number) => number % step === 0).map(ownColor);
  const usual = [0, 1, 2].map(c => middleOf(Uint8Array.from(probes, color => color[c])));
  const isOther = color => color.some((value, c) => Math.abs(value - usual[c]) > SAME);
  if (probes.filter(isOther).length > probes.length * MOST_OTHERS) return null;
  return [0, 1, 2].map(c => middleOf(Uint8Array.from(solid, i => data[i * 4 + c])));
}

const lab = (r, g, b) => {
  r = LUT[r];
  g = LUT[g];
  b = LUT[b];
  const f = t => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116),
    x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047),
    y = f(0.2126 * r + 0.7152 * g + 0.0722 * b),
    z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
};
const LUT = Float32Array.from({ length: 256 }, (_, i) => srgbToLin(i / 255));
/**
 * Plain (roughly even) background behind a person or object. Flood fill from the borders, comparing with a smooth
 * background model fitted to the border, so gradients are fine and same-coloured clothes INSIDE the outline are kept.
 */
export function removePlainBackground(
  img,
  { tolerance = 14, soft = 10, replace = null, seeds = ['top', 'left', 'right'] } = {},
) {
  const { width: w, height: h, data } = img,
    N = w * h,
    L = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) {
    const q = lab(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
    L[i * 3] = q[0];
    L[i * 3 + 1] = q[1];
    L[i * 3 + 2] = q[2];
  }
  let pts = [];
  const b = Math.max(2, Math.round(Math.min(w, h) * 0.02));
  for (let y = 0; y < h; y += 2)
    for (let x = 0; x < w; x += 2)
      if (
        (seeds.includes('top') && y < b) ||
        (y < h * 0.6 &&
          ((seeds.includes('left') && x < b) || (seeds.includes('right') && x >= w - b)))
      )
        pts.push([x / w, y / h, y * w + x]);
  const fit = c => {
    const M = Array(9).fill(0),
      v = [0, 0, 0];
    for (const [x, y, i] of pts) {
      const p = [1, x, y];
      for (let r = 0; r < 3; r++) {
        for (let s = 0; s < 3; s++) M[r * 3 + s] += p[r] * p[s];
        v[r] += p[r] * L[i * 3 + c];
      }
    }
    for (let r = 0; r < 3; r++) M[r * 4] += 1e-3;
    const det = m =>
        m[0] * (m[4] * m[8] - m[5] * m[7]) -
        m[1] * (m[3] * m[8] - m[5] * m[6]) +
        m[2] * (m[3] * m[7] - m[4] * m[6]),
      D = det(M);
    return [0, 1, 2].map(k => {
      const m = [...M];
      for (let r = 0; r < 3; r++) m[r * 3 + k] = v[r];
      return det(m) / D;
    });
  };
  let co = [0, 1, 2].map(fit);
  const dist = i => {
    const x = (i % w) / w,
      y = ((i / w) | 0) / h;
    let s = 0;
    for (let c = 0; c < 3; c++) {
      const e = L[i * 3 + c] - co[c][0] - co[c][1] * x - co[c][2] * y;
      s += e * e * (c ? 1 : 0.6);
    }
    return Math.sqrt(s);
  };
  pts = pts.filter(p => dist(p[2]) < 12);
  if (pts.length > 50) co = [0, 1, 2].map(fit);
  const d = new Float32Array(N);
  for (let i = 0; i < N; i++) d[i] = dist(i);
  const T = tolerance,
    seen = new Uint8Array(N),
    st = new Int32Array(N);
  let sp = 0;
  const add = i => {
    if (!seen[i] && d[i] < T) {
      seen[i] = 1;
      st[sp++] = i;
    }
  };
  for (let x = 0; x < w; x++) {
    if (seeds.includes('top')) add(x);
    if (seeds.includes('bottom')) add((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    if (seeds.includes('left')) add(y * w);
    if (seeds.includes('right')) add(y * w + w - 1);
  }
  while (sp) {
    const i = st[--sp],
      x = i % w;
    if (x) add(i - 1);
    if (x < w - 1) add(i + 1);
    if (i >= w) add(i - w);
    if (i < N - w) add(i + w);
  }
  const o = { data: new Uint8ClampedArray(data), width: w, height: h };
  let bgCount = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x,
        p = i * 4;
      let a = 1,
        near = seen[i];
      if (seen[i]) {
        a = 0;
        bgCount++;
      } else {
        outer: for (let j = -2; j <= 2; j++)
          for (let k = -2; k <= 2; k++) {
            const X = x + k,
              Y = y + j;
            if (X >= 0 && Y >= 0 && X < w && Y < h && seen[Y * w + X]) {
              near = 1;
              break outer;
            }
          }
        if (near) a = Math.min(1, Math.max(0, (d[i] - T * 0.6) / (soft * 3)));
      }
      if (a < 1) {
        // un-mix the old background from edge pixels, so no coloured halo remains
        if (a > 0.05) {
          const B = [0, 1, 2].map(c => bgRGB(x, y, c));
          for (let c = 0; c < 3; c++) o.data[p + c] = whole((data[p + c] - B[c] * (1 - a)) / a);
        }
        if (replace) {
          for (let c = 0; c < 3; c++)
            o.data[p + c] = whole(o.data[p + c] * a + replace[c] * (1 - a));
          o.data[p + 3] = 255;
        } else o.data[p + 3] = whole(a * 255);
      }
    }
  o.backgroundShare = bgCount / N;
  return o;
  function bgRGB(x, y, c) {
    bgRGB.t ||= {};
    const gx = ((x * 8) / w) | 0,
      gy = ((y * 8) / h) | 0,
      k = gy * 8 + gx;
    if (!bgRGB.t[k]) {
      let s = [0, 0, 0],
        n = 0;
      const S = 8;
      for (let r = 1; r < 9 && n < 50; r++) {
        s = [0, 0, 0];
        n = 0;
        for (
          let Y = Math.max(0, (((gy - r) * h) / 8) | 0);
          Y < Math.min(h, ((gy + r) * h) / 8);
          Y += S
        )
          for (
            let X = Math.max(0, (((gx - r) * w) / 8) | 0);
            X < Math.min(w, ((gx + r) * w) / 8);
            X += S
          ) {
            const q = Y * w + X;
            if (seen[q]) {
              for (let e = 0; e < 3; e++) s[e] += data[q * 4 + e];
              n++;
            }
          }
      }
      bgRGB.t[k] = s.map(v => v / Math.max(1, n));
    }
    return bgRGB.t[k][c];
  }
}

export const mmToPx = (mm, dpi = 300) => Math.round((mm / 25.4) * dpi);
/** paint a sheet at real print resolution. photoImg is resized ONCE from the crop, then copied (no repeated resampling) */
export function paintSheet(photoImg, lay, { photo = [35, 45], dpi = 300, cutLines = true } = {}) {
  const W = mmToPx(lay.W, dpi),
    H = mmToPx(lay.H, dpi),
    o = mk(W, H);
  o.data.fill(255);
  const pw = mmToPx(photo[0], dpi),
    ph = mmToPx(photo[1], dpi),
    p = flatten(
      photoImg.width === pw && photoImg.height === ph ? photoImg : resize(photoImg, pw, ph),
    );
  for (const [x, y] of lay.pos) {
    const X = mmToPx(x, dpi),
      Y = mmToPx(y, dpi);
    for (let r = 0; r < ph; r++)
      o.data.set(p.data.subarray(r * pw * 4, (r + 1) * pw * 4), ((Y + r) * W + X) * 4);
    if (cutLines) {
      const g = (a, b) => {
        if (a < 0 || b < 0 || a >= W || b >= H) return;
        const i = (b * W + a) * 4;
        o.data[i] = o.data[i + 1] = o.data[i + 2] = 170;
      };
      for (let k = -1; k <= pw; k++) {
        g(X + k, Y - 1);
        g(X + k, Y + ph);
      }
      for (let k = -1; k <= ph; k++) {
        g(X - 1, Y + k);
        g(X + pw, Y + k);
      }
    }
  }
  return o;
}

/** Solid border of n pixels around the picture */
export function frameAround(img, n, c = [255, 255, 255]) {
  const W = img.width + 2 * n,
    H = img.height + 2 * n,
    o = mk(W, H);
  new Uint32Array(o.data.buffer).fill(((255 << 24) | (c[2] << 16) | (c[1] << 8) | c[0]) >>> 0);
  for (let y = 0; y < img.height; y++)
    o.data.set(
      img.data.subarray(y * img.width * 4, (y + 1) * img.width * 4),
      ((y + n) * W + n) * 4,
    );
  return o;
}
