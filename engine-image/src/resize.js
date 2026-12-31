// Separable Lanczos-3 resampler (area-aware when shrinking) on premultiplied alpha. Works the same in every browser,
// unlike canvas drawImage (Firefox ignores imageSmoothingQuality; Safari and Chrome differ).
import { whole } from './bytes.js';
import { srgbToLin, linToSrgb } from './icc.js';
const K = {
  lanczos3: [
    3,
    x =>
      x === 0
        ? 1
        : (x = Math.abs(x)) >= 3
          ? 0
          : (3 * Math.sin(Math.PI * x) * Math.sin((Math.PI * x) / 3)) / (Math.PI * Math.PI * x * x),
  ],
  mitchell: [
    2,
    x => {
      x = Math.abs(x);
      return x < 1
        ? (7 * x * x * x - 12 * x * x + 16 / 3) / 6
        : x < 2
          ? ((-7 / 3) * x * x * x + 12 * x * x - 20 * x + 32 / 3) / 6
          : 0;
    },
  ],
  box: [0.5, x => (x >= -0.5 && x < 0.5 ? 1 : 0)],
  nearest: null,
};
function weights(src, dst, kernel) {
  const [sup, f] = K[kernel],
    scale = src / dst,
    fs = Math.max(1, scale),
    S = sup * fs,
    start = new Int32Array(dst),
    len = new Int32Array(dst),
    n = Math.ceil(S) * 2 + 2,
    w = new Float32Array(dst * n);
  for (let i = 0; i < dst; i++) {
    const c = (i + 0.5) * scale,
      a = Math.max(0, Math.floor(c - S + 0.5)),
      z = Math.min(src, Math.floor(c + S + 0.5));
    let t = 0;
    for (let j = a; j < z; j++) t += w[i * n + j - a] = f((j + 0.5 - c) / fs);
    for (let j = 0; j < z - a; j++) w[i * n + j] /= t;
    start[i] = a;
    len[i] = z - a;
  }
  return { start, len, w, n };
}
/** img = {data,width,height}. opts: kernel, linear (gamma-correct), region {x,y,w,h} */
export function resize(img, W, H, { kernel = 'lanczos3', linear = false, region } = {}) {
  const { data } = img,
    sw = img.width,
    R = region || { x: 0, y: 0, w: img.width, h: img.height };
  W = Math.max(1, Math.round(W));
  H = Math.max(1, Math.round(H));
  const out = new Uint8ClampedArray(W * H * 4);
  if (kernel === 'nearest') {
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const s =
            ((R.y + Math.floor(((y + 0.5) * R.h) / H)) * sw +
              R.x +
              Math.floor(((x + 0.5) * R.w) / W)) *
            4,
          d = (y * W + x) * 4;
        out[d] = data[s];
        out[d + 1] = data[s + 1];
        out[d + 2] = data[s + 2];
        out[d + 3] = data[s + 3];
      }
    return { data: out, width: W, height: H };
  }
  if (R.w === W && R.h === H) {
    for (let y = 0; y < H; y++)
      out.set(data.subarray(((R.y + y) * sw + R.x) * 4, ((R.y + y) * sw + R.x + W) * 4), y * W * 4);
    return { data: out, width: W, height: H };
  }
  const X = weights(R.w, W, kernel),
    Y = weights(R.h, H, kernel),
    lut = linear ? Float32Array.from({ length: 256 }, (_, i) => srgbToLin(i / 255) * 255) : null,
    N = 8191,
    back = linear ? Float32Array.from({ length: N + 1 }, (_, i) => linToSrgb(i / N) * 255) : null;
  // ring of horizontally resampled rows, so memory stays small for 48 MP photos
  const cap = Math.max(...Y.len) + 1,
    ring = Array.from({ length: cap }, () => new Float32Array(W * 4)),
    have = new Int32Array(cap).fill(-1);
  const row = y => {
    const k = y % cap,
      o = ring[k];
    if (have[k] === y) return o;
    have[k] = y;
    const base = ((R.y + y) * sw + R.x) * 4;
    for (let x = 0; x < W; x++) {
      let r = 0,
        g = 0,
        b = 0,
        a = 0;
      const s = X.start[x],
        n = X.len[x],
        wo = x * X.n;
      for (let j = 0, i = base + s * 4; j < n; j++, i += 4) {
        const w = X.w[wo + j],
          al = data[i + 3];
        if (al === 255) {
          if (lut) {
            r += w * lut[data[i]];
            g += w * lut[data[i + 1]];
            b += w * lut[data[i + 2]];
          } else {
            r += w * data[i];
            g += w * data[i + 1];
            b += w * data[i + 2];
          }
          a += w * 255;
        } else if (al) {
          const q = (w * al) / 255;
          if (lut) {
            r += q * lut[data[i]];
            g += q * lut[data[i + 1]];
            b += q * lut[data[i + 2]];
          } else {
            r += q * data[i];
            g += q * data[i + 1];
            b += q * data[i + 2];
          }
          a += w * al;
        }
      }
      const d = x * 4;
      o[d] = r;
      o[d + 1] = g;
      o[d + 2] = b;
      o[d + 3] = a;
    }
    return o;
  };
  const acc = new Float32Array(W * 4);
  for (let y = 0; y < H; y++) {
    acc.fill(0);
    const s = Y.start[y],
      n = Y.len[y];
    for (let j = 0; j < n; j++) {
      const w = Y.w[y * Y.n + j],
        r = row(s + j);
      for (let i = 0; i < acc.length; i++) acc[i] += w * r[i];
    }
    let d = y * W * 4;
    for (let i = 0; i < acc.length; i += 4, d += 4) {
      const a = acc[i + 3];
      if (a <= 0.5) continue;
      const k = a >= 254.5 ? 1 : 255 / a;
      for (let c = 0; c < 3; c++) {
        let v = acc[i + c] * k;
        if (back) v = back[v <= 0 ? 0 : v >= 255 ? N : ((v / 255) * N + 0.5) | 0];
        out[d + c] = whole(v);
      }
      out[d + 3] = whole(a);
    }
  }
  return { data: out, width: W, height: H };
}
