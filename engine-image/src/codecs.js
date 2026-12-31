// WASM codecs, started from bytes only (no URL, no fetch, no streaming compile), so file:// works everywhere.
import mozEnc from '@jsquash/jpeg/codec/enc/mozjpeg_enc.js';
import mozDec from '@jsquash/jpeg/codec/dec/mozjpeg_dec.js';
import webpEnc from '@jsquash/webp/codec/enc/webp_enc.js';
import * as oxi from '@jsquash/oxipng/codec/pkg/squoosh_oxipng.js';
import { quantize, GIFEncoder } from 'gifenc/dist/gifenc.esm.js';
import * as PNG from './png.js';
import * as JPG from './jpeg.js';
import * as WEBP from './webp.js';
import { concat, pbe16, pbe32, deflate, u8 } from './bytes.js';
const store = {};
/**
 * supply(name, value | () => Promise<value>)
 * mozjpeg_enc, mozjpeg_dec, webp_enc, oxipng, heif: the bytes of a WASM file.
 * heif_js: a function that loads libheif.js. Only needed where the global "libheif" is not there from the start.
 */
export const supply = (name, v) => {
  store[name] = v;
};
export const supplied = async name => {
  let v = store[name];
  if (!v) throw new Error('Tool part missing: ' + name);
  if (typeof v === 'function') {
    const get = v;
    v = store[name] = get();
    v.catch(() => {
      store[name] = get;
    });
  }
  return v;
};

/** Start something only once. A failed start is forgotten, so the next call tries again. */
export const once = start => {
  let started = null;
  return () => {
    started ||= start().catch(error => {
      started = null;
      throw error;
    });
    return started;
  };
};

const codecSizes = new Map(); // name of a codec that was started here -> a function that tells its memory

export const countMemory = (name, size) => codecSizes.set(name, size);

/** Memory of the codecs in bytes. It grows with the largest picture so far and never shrinks. */
export const codecBytes = () => [...codecSizes.values()].reduce((sum, size) => sum + size(), 0);

/** Starts a codec that Emscripten compiled. It gets its bytes, because a file:// page cannot fetch. */
async function startCodec(name, factory) {
  const wasm = await supplied(name);
  return new Promise((resolve, reject) => {
    const instantiateWasm = (imports, done) => {
      WebAssembly.instantiate(wasm, imports).then(({ instance }) => {
        const isMemory = item => item instanceof WebAssembly.Memory;
        const memory = Object.values(instance.exports).find(isMemory);
        countMemory(name, () => memory.buffer.byteLength);
        done(instance);
      }, reject);
      return {};
    };
    const silent = { print() {}, printErr() {} };
    factory({ noInitialRun: true, ...silent, locateFile: file => file, instantiateWasm }).then(
      resolve,
      reject,
    );
  });
}

/**
 * A function that runs its argument with the codec: await withCodec(codec => codec.encode(…)). A codec that has failed
 * is thrown away. It stops in the middle of its work, like a program that ends, and never gets that memory back.
 * After some damaged files, it would refuse the good ones as well.
 */
function wasmCodec(name, factory) {
  let started = null;
  return async run => {
    started ||= startCodec(name, factory);
    const mine = started;
    try {
      return run(await mine);
    } catch (error) {
      if (started === mine) {
        started = null;
        codecSizes.delete(name);
      }
      throw error;
    }
  };
}

const withMozjpegEncoder = wasmCodec('mozjpeg_enc', mozEnc);
const withMozjpegDecoder = wasmCodec('mozjpeg_dec', mozDec);
const withWebpEncoder = wasmCodec('webp_enc', webpEnc);
const oxipngCodec = once(async () => {
  const { memory } = await oxi.default(await supplied('oxipng'));
  countMemory('oxipng', () => memory.buffer.byteLength);
});

const MOZ = {
  quality: 82,
  baseline: false,
  arithmetic: false,
  progressive: true,
  optimize_coding: true,
  smoothing: 0,
  color_space: 3,
  quant_table: 0,
  trellis_multipass: false,
  trellis_opt_zero: false,
  trellis_opt_table: false,
  trellis_loops: 1,
  auto_subsample: true,
  chroma_subsample: 2,
  separate_chroma_quality: false,
  chroma_quality: 75,
};
/** img must be opaque: call flatten() first. opts: quality, chroma444, dpi, icc */
export async function jpeg(
  img,
  { quality = 82, chroma444 = quality >= 90, dpi, icc, ...rest } = {},
) {
  const v = await withMozjpegEncoder(codec =>
    codec.encode(img.data, img.width, img.height, {
      ...MOZ,
      quality,
      auto_subsample: false,
      chroma_subsample: chroma444 ? 1 : 2,
      ...rest,
    }),
  );
  const b = new Uint8Array(v);
  return dpi || icc ? JPG.rewrite(b, { dpi, icc }) : b;
}
/** raw decode that avoids canvas completely (48 MP on old iOS, or browsers that add noise to canvas) */
export async function decodeJpeg(b) {
  const applyExif = false; // the caller turns the picture
  const picture = await withMozjpegDecoder(codec => codec.decode(b, applyExif));
  if (!picture) throw new Error('Damaged JPEG');
  return { data: picture.data, width: picture.width, height: picture.height };
}
const WOPT = {
  quality: 80,
  target_size: 0,
  target_PSNR: 0,
  method: 4,
  sns_strength: 50,
  filter_strength: 60,
  filter_sharpness: 0,
  filter_type: 1,
  partitions: 0,
  segments: 4,
  pass: 1,
  show_compressed: 0,
  preprocessing: 0,
  autofilter: 0,
  partition_limit: 0,
  alpha_compression: 1,
  alpha_filtering: 1,
  alpha_quality: 100,
  lossless: 0,
  exact: 0,
  image_hint: 0,
  emulate_jpeg_size: 0,
  thread_level: 0,
  low_memory: 0,
  near_lossless: 100,
  use_delta_palette: 0,
  use_sharp_yuv: 0,
};
export async function webp(img, o = {}) {
  const v = await withWebpEncoder(codec =>
    codec.encode(img.data, img.width, img.height, { ...WOPT, ...o }),
  );
  if (!v) throw new Error('WebP failed (limit is 16383 px per side)');
  return new Uint8Array(v);
}
/** Packs a PNG file better. Levels: 0 (quick) to 6 (slow). */
export async function oxipng(png, level) {
  await oxipngCodec();
  return u8(oxi.optimise(u8(png), level, false, false)).slice();
}

const USUAL_LEVEL = 2;
const LARGE_PNG = 5e6; // bytes
/**
 * A PNG file of a picture. Without a level, a large one stays as it is: OxiPNG needs more than a second for each MB, so
 * a photo of 12 megapixels takes 17 seconds instead of 2, and gets only 7% smaller. In a logo or a screenshot it saves
 * 15 to 25% in less than half a second.
 */
export async function pngLossless(picture, { dpi, level } = {}) {
  const png = await PNG.encode(picture, { dpi });
  if (level === undefined && png.length > LARGE_PNG) return png;
  return oxipng(png, level ?? USUAL_LEVEL);
}

/** Improve a palette with weighted k-means over a colour histogram: about +1 to +3 dB over gifenc alone, and dominant flat colours become exact. */
function refine(data, pal, alpha, rounds = 4) {
  const H = new Map();
  for (let i = 0; i < data.length; i += 4) {
    const a = alpha ? data[i + 3] : 255;
    if (a === 0) continue;
    const k =
      ((data[i] >> 2) * 64 + (data[i + 1] >> 2)) * 64 + (data[i + 2] >> 2) + (a >> 4) * 262144;
    let e = H.get(k);
    if (!e) H.set(k, (e = [0, 0, 0, 0, 0]));
    e[0] += data[i];
    e[1] += data[i + 1];
    e[2] += data[i + 2];
    e[3] += a;
    e[4]++;
  }
  let bins = [...H.values()];
  if (bins.length > 24000) bins = bins.sort((a, b) => b[4] - a[4]).slice(0, 24000);
  const n = bins.length,
    B = new Float32Array(n * 5);
  bins.forEach((e, i) => {
    for (let c = 0; c < 4; c++) B[i * 5 + c] = e[c] / e[4];
    B[i * 5 + 4] = e[4];
  });
  let P = pal.map(c => [c[0], c[1], c[2], c[3] ?? 255]);
  for (let t = 0; t < rounds; t++) {
    const K = P.length,
      S = new Float64Array(K * 5),
      F = Float32Array.from(P.flat()),
      worst = [];
    for (let i = 0; i < n; i++) {
      const r = B[i * 5],
        g = B[i * 5 + 1],
        b = B[i * 5 + 2],
        a = B[i * 5 + 3],
        w = B[i * 5 + 4];
      let bd = Infinity,
        k = 0;
      for (let j = 0; j < K; j++) {
        const o = j * 4,
          x = r - F[o],
          y = g - F[o + 1],
          z = b - F[o + 2],
          q = a - F[o + 3],
          d = 2 * x * x + 4 * y * y + 3 * z * z + 4 * q * q;
        if (d < bd) {
          bd = d;
          k = j;
        }
      }
      const s = k * 5;
      S[s] += r * w;
      S[s + 1] += g * w;
      S[s + 2] += b * w;
      S[s + 3] += a * w;
      S[s + 4] += w;
      worst.push(bd * w);
    }
    const order = t < rounds - 1 ? worst.map((v, i) => i).sort((a, b) => worst[b] - worst[a]) : [];
    let u = 0;
    P = P.map((c, j) => {
      const w = S[j * 5 + 4];
      if (w) return [0, 1, 2, 3].map(x => S[j * 5 + x] / w);
      const i = order[u++];
      return i === undefined ? c : [...B.subarray(i * 5, i * 5 + 4)];
    });
  }
  return P.map(c => c.map(v => Math.round(v))).map(c => (alpha ? c : c.slice(0, 3)));
}
/** Palette of at most n colours. dither: 0..1 (Floyd-Steinberg, skipped where the palette already matches, so flat areas stay clean and small). Returns {palette,index,exact}. exact = no colour was changed. */
export function toPalette(img, n = 256, { dither = 0, oneBitAlpha = false } = {}) {
  const { data, width: w, height: h } = img,
    seen = new Map(),
    px = new Uint32Array(data.buffer, data.byteOffset, w * h),
    idx = new Uint8Array(w * h);
  dither = +dither;
  let exact = true;
  for (let i = 0; i < px.length; i++) {
    let k = seen.get(px[i]);
    if (k === undefined) {
      if (seen.size >= n) {
        exact = false;
        break;
      }
      seen.set(px[i], (k = seen.size));
    }
    idx[i] = k;
  }
  if (exact && !oneBitAlpha)
    return {
      palette: [...seen.keys()].map(v => [v & 255, (v >> 8) & 255, (v >> 16) & 255, v >>> 24]),
      index: idx,
      exact,
    };
  let alpha = false,
    clear = false;
  for (let i = 3; i < data.length; i += 4)
    if (data[i] < 255) {
      alpha = true;
      if (data[i] === 0) clear = true;
    }
  const soft = alpha && !oneBitAlpha;
  let pal = quantize(data, soft && clear ? n - 1 : n, {
    format: soft ? 'rgba4444' : 'rgb565',
    clearAlpha: true,
  });
  pal = refine(data, pal, soft);
  if (soft && clear) pal.push([0, 0, 0, 0]);
  const P = pal.length,
    pr = Float32Array.from(pal, c => c[0]),
    pg = Float32Array.from(pal, c => c[1]),
    pb = Float32Array.from(pal, c => c[2]),
    pa = Float32Array.from(pal, c => c[3] ?? 255),
    cache = new Map(),
    clearI = soft && clear ? P - 1 : -1;
  const near = (r, g, b, a) => {
    const key = ((r * 256 + g) * 256 + b) * 256 + a;
    let k = cache.get(key);
    if (k !== undefined) return k;
    let bd = Infinity;
    k = 0;
    for (let i = 0; i < P; i++) {
      const e = r - pr[i],
        f = g - pg[i],
        q = b - pb[i],
        z = a - pa[i],
        d = 2 * e * e + 4 * f * f + 3 * q * q + 4 * z * z;
      if (d < bd) {
        bd = d;
        k = i;
      }
    }
    if (cache.size > 400000) cache.clear();
    cache.set(key, k);
    return k;
  };
  let cur = new Float32Array((w + 2) * 3),
    nxt = new Float32Array((w + 2) * 3);
  const cl = v => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const j = y * w + x,
        i = j * 4,
        e = (x + 1) * 3,
        a = soft ? data[i + 3] : 255,
        R = data[i],
        G = data[i + 1],
        B = data[i + 2];
      if (a === 0 && clearI >= 0) {
        idx[j] = clearI;
        continue;
      }
      let k = near(R, G, B, a);
      if (dither) {
        const m = Math.max(Math.abs(R - pr[k]), Math.abs(G - pg[k]), Math.abs(B - pb[k]));
        if (m > 1.5) {
          const r = cl(R + cur[e]),
            g = cl(G + cur[e + 1]),
            b = cl(B + cur[e + 2]);
          k = near(r, g, b, a);
          const d = [(r - pr[k]) * dither, (g - pg[k]) * dither, (b - pb[k]) * dither];
          for (let c = 0; c < 3; c++) {
            cur[e + 3 + c] += (d[c] * 7) / 16;
            nxt[e - 3 + c] += (d[c] * 3) / 16;
            nxt[e + c] += (d[c] * 5) / 16;
            nxt[e + 3 + c] += d[c] / 16;
          }
        }
      }
      idx[j] = k;
    }
    [cur, nxt] = [nxt, cur];
    nxt.fill(0);
  }
  return { palette: pal, index: idx, exact: false };
}
export async function png8(img, { colors = 256, dither = 0, dpi, level = USUAL_LEVEL } = {}) {
  const p = toPalette(img, colors, { dither }),
    b = await PNG.encode(
      { width: img.width, height: img.height },
      { palette: p.palette, index: p.index, dpi },
    );
  const o = await oxipng(b, level);
  o.exact = p.exact;
  return o;
}
/** Smallest PNG: lossless always tried; palette version offered only when it is really smaller. Returns {lossless, small, savedByPalette} */
export async function pngChoices(img, { dpi, level = USUAL_LEVEL, colors = 256, dither = 0 } = {}) {
  const lossless = await pngLossless(img, { dpi, level }),
    q = toPalette(img, colors, { dither }),
    small = await oxipng(
      await PNG.encode(
        { width: img.width, height: img.height },
        { palette: q.palette, index: q.index, dpi },
      ),
      level,
    );
  let e = 0;
  for (let i = 0; i < q.index.length; i++) {
    const c = q.palette[q.index[i]],
      a = img.data[i * 4 + 3] / 255;
    for (let k = 0; k < 3; k++) e += ((c[k] - img.data[i * 4 + k]) * a) ** 2;
  }
  const psnr = e ? 10 * Math.log10((65025 * 3 * q.index.length) / e) : 99;
  return {
    lossless,
    small: small.length < lossless.length * 0.9 ? small : null,
    exact: q.exact,
    psnr,
  };
}
/** Exact palette when the picture has few enough colours, so GIF to GIF edits change nothing. Pixels under half opacity become the clear colour. */
function gifPalette(f, n, dither, skip) {
  const px = new Uint32Array(f.data.buffer, f.data.byteOffset, f.width * f.height),
    idx = new Uint8Array(px.length),
    seen = new Map();
  let ok = true,
    tr = false,
    some = -1;
  for (let i = 0; i < px.length; i++) {
    if (f.data[i * 4 + 3] < 128 || (skip && skip[i])) {
      tr = true;
      continue;
    }
    if (some < 0) some = i;
    if (!ok) continue;
    const v = px[i] & 0xffffff;
    let k = seen.get(v);
    if (k === undefined) {
      if (seen.size >= n - 1) {
        ok = false;
        continue;
      }
      seen.set(v, (k = seen.size));
    }
    idx[i] = k;
  }
  let palette = [...seen.keys()].map(v => [v & 255, (v >> 8) & 255, (v >> 16) & 255]);
  if (!ok) {
    let g = f;
    if (tr) {
      g = { ...f, data: new Uint8ClampedArray(f.data) };
      const q = new Uint32Array(g.data.buffer);
      for (let i = 0; i < q.length; i++)
        if (f.data[i * 4 + 3] < 128 || (skip && skip[i])) q[i] = px[some] | 0xff000000;
    }
    const p = toPalette(g, tr ? n - 1 : n, { dither, oneBitAlpha: true });
    palette = p.palette.map(c => c.slice(0, 3));
    idx.set(p.index);
  }
  if (!palette.length) palette = [[0, 0, 0]];
  let ti = 0;
  if (tr) {
    ti = palette.length;
    palette.push([0, 0, 0]);
    for (let i = 0; i < idx.length; i++)
      if (f.data[i * 4 + 3] < 128 || (skip && skip[i])) idx[i] = ti;
  }
  return { palette, index: idx, tr, ti, exact: ok };
}
/** frames: [{data,width,height,delay}] same size. repeat: 0 forever, -1 once, n times. Unchanged pixels are written as "keep", which makes files much smaller. */
export function gif(frames, { repeat = 0, colors = 256, dither = 0.6, onframe } = {}) {
  const e = GIFEncoder();
  let seeThrough = false,
    exact = true;
  if (frames.length > 1)
    out: for (const f of frames)
      for (let i = 3; i < f.data.length; i += 4)
        if (f.data[i] < 128) {
          seeThrough = true;
          break out;
        }
  frames.forEach((f, n) => {
    let skip = null;
    if (n && !seeThrough) {
      const a = new Uint32Array(f.data.buffer, f.data.byteOffset, f.width * f.height),
        p = frames[n - 1],
        b = new Uint32Array(p.data.buffer, p.data.byteOffset, a.length);
      skip = new Uint8Array(a.length);
      for (let i = 0; i < a.length; i++) if (a[i] === b[i]) skip[i] = 1;
    }
    const q = gifPalette(f, colors, dither, skip);
    exact &&= q.exact;
    e.writeFrame(q.index, f.width, f.height, {
      palette: q.palette,
      delay: f.delay ?? 100,
      repeat,
      transparent: q.tr,
      transparentIndex: q.ti,
      dispose: seeThrough ? 2 : 1,
    });
    onframe && onframe(n);
  });
  e.finish();
  const o = e.bytes().slice();
  o.exact = exact;
  return o;
}
/** gif() with the answer to "did any colour change?", which does not survive on a typed array between threads */
export const gifBest = (frames, o) => {
  const b = gif(frames, o),
    exact = b.exact;
  delete b.exact;
  return { bytes: b, exact };
};
/** Animated or still WebP from frames */
export async function webpFrames(frames, { quality = 80, lossless = false, loop = 0 } = {}) {
  const s = [];
  for (const f of frames)
    s.push({
      bytes: await webp(f, lossless ? { lossless: 1, quality: 75, exact: 1 } : { quality }),
      delay: f.delay ?? 100,
    });
  return frames.length > 1 ? WEBP.join(s, frames[0].width, frames[0].height, loop) : s[0].bytes;
}
/** ICO holding PNG images (Vista and later); sizes <= 256. imgs: [{data,width,height}] */
export async function ico(imgs) {
  const p = [];
  for (const i of imgs) p.push(await PNG.encode(i));
  let off = 6 + 16 * p.length;
  const le32 = v => pbe32(v).reverse(),
    dir = imgs.map((i, k) => {
      const d = concat(
        [i.width & 255, i.height & 255, 0, 0, 1, 0, 32, 0],
        le32(p[k].length),
        le32(off),
      );
      off += p[k].length;
      return d;
    });
  return concat([0, 0, 1, 0, p.length, 0], dir, p);
}
/** 24-bit BMP (or 32-bit BGRA V4 when transparent). dpi: number or [x, y] */
export function bmp(img, { dpi = 96 } = {}) {
  const { data, width: w, height: h } = img;
  let al = false;
  for (let i = 3; i < data.length; i += 4)
    if (data[i] < 255) {
      al = true;
      break;
    }
  const n = al ? 4 : 3,
    st = (w * n + 3) & ~3,
    hd = al ? 122 : 54,
    o = new Uint8Array(hd + st * h),
    v = new DataView(o.buffer),
    [perMetreX, perMetreY = perMetreX] = [dpi].flat().map(dots => Math.round(dots / 0.0254));
  o[0] = 66;
  o[1] = 77;
  v.setUint32(2, o.length, true);
  v.setUint32(10, hd, true);
  v.setUint32(14, hd - 14, true);
  v.setInt32(18, w, true);
  v.setInt32(22, h, true);
  v.setUint16(26, 1, true);
  v.setUint16(28, n * 8, true);
  v.setUint32(30, al ? 3 : 0, true);
  v.setUint32(34, st * h, true);
  v.setInt32(38, perMetreX, true);
  v.setInt32(42, perMetreY, true);
  if (al) {
    v.setUint32(54, 0xff0000, true);
    v.setUint32(58, 0xff00, true);
    v.setUint32(62, 0xff, true);
    v.setUint32(66, 0xff000000, true);
    v.setUint32(70, 0x73524742, true);
  }
  for (let y = 0; y < h; y++) {
    let d = hd + (h - 1 - y) * st;
    for (let x = 0, s = y * w * 4; x < w; x++, s += 4) {
      o[d++] = data[s + 2];
      o[d++] = data[s + 1];
      o[d++] = data[s];
      if (al) o[d++] = data[s + 3];
    }
  }
  return o;
}
/** One picture packed for a TIFF file: lossless deflate with horizontal prediction, RGB or RGBA. */
export async function tiffPage({ data, width, height, dpi }) {
  let hasAlpha = false;
  for (let i = 3; i < data.length && !hasAlpha; i += 4) hasAlpha = data[i] < 255;
  const channels = hasAlpha ? 4 : 3;
  const raw = new Uint8Array(width * height * channels);
  let to = 0;
  for (let from = 0; from < data.length; from += 4) {
    const left = from % (width * 4) ? from - 4 : -1;
    for (let c = 0; c < channels; c++) raw[to++] = data[from + c] - (left < 0 ? 0 : data[left + c]);
  }
  return { width, height, dpi, channels, strip: await deflate(raw) };
}

const SHORT = 3; // field types of TIFF
const LONG = 4;
const RATIONAL = 5;

/**
 * A TIFF file. pages: pictures, or what tiffPage() made of them. dpi: number or [x, y], for pages without their own
 */
export async function tiff(pages, { dpi = 300 } = {}) {
  const parts = [new Uint8Array([0x4d, 0x4d, 0, 42, 0, 0, 0, 0])];
  let length = 8;
  const add = bytes => {
    const start = length;
    parts.push(bytes);
    length += bytes.length;
    if (length % 2) {
      parts.push(new Uint8Array(1)); // everything in a TIFF starts at an even address
      length++;
    }
    return start;
  };
  let link = parts[0].subarray(4, 8); // where the address of the next page goes
  for (const page of [].concat(pages)) {
    const { width, height, dpi: own, channels, strip } = page.strip ? page : await tiffPage(page);
    const stripStart = add(strip);
    const bits = add(concat(...Array(channels).fill(pbe16(8))));
    const [dpiX, dpiY = dpiX] = [own || dpi].flat();
    const fraction = value => concat(pbe32(Math.round(value * 100)), pbe32(100));
    const resolutionX = add(fraction(dpiX));
    const resolutionY = add(fraction(dpiY));
    const fields = [
      [256, LONG, 1, width],
      [257, LONG, 1, height],
      [258, SHORT, channels, bits],
      [259, SHORT, 1, 8], // deflate
      [262, SHORT, 1, 2], // RGB
      [273, LONG, 1, stripStart],
      [277, SHORT, 1, channels],
      [278, LONG, 1, height],
      [279, LONG, 1, strip.length],
      [282, RATIONAL, 1, resolutionX],
      [283, RATIONAL, 1, resolutionY],
      [296, SHORT, 1, 2], // inches
      [317, SHORT, 1, 2], // horizontal prediction
    ];
    if (channels === 4) fields.push([338, SHORT, 1, 2]); // the fourth channel is transparency
    const directory = concat(
      pbe16(fields.length),
      ...fields.map(([tag, type, count, value]) =>
        concat(
          pbe16(tag),
          pbe16(type),
          pbe32(count),
          type === SHORT && count === 1 ? [...pbe16(value), 0, 0] : pbe32(value),
        ),
      ),
      [0, 0, 0, 0],
    );
    link.set(pbe32(add(directory)));
    link = directory.subarray(-4);
  }
  return concat(parts);
}
