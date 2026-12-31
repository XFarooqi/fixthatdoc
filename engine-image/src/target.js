// "Make it under N KB": lossless first, then best quality at full size, then (only if allowed) fewer pixels. Never larger than the input.
import * as JPG from './jpeg.js';
import { canBeUpright, losslessTransform } from './jpeg-edit.js';
import * as X from './codecs.js';
import { resize } from './resize.js';
import { frame } from './ops.js';
import { concat } from './bytes.js';
export const KB = 1000; // portals that mean 1024 also accept this; the reverse is not true
/**
 * img      {data,width,height} opaque pixels, decoded from the ORIGINAL (never from an earlier output)
 * original Uint8Array of the input file, or null when the picture was edited
 * floor    measured over 15 picture/size pairs: the best quality/size mix has a median of q52 (multi-scale SSIM) or q31 (SSIM), q13..31 for text pages, and the curve is flat, so all pixels are kept until quality would drop under it
 * opts     maxBytes, minBytes, width/height (exact pixels) , allowShrink, floor (quality where shrinking becomes better), dpi, orient (pixels already upright)
 */
export async function fitJpeg(
  img,
  original,
  {
    maxBytes,
    minBytes = 0,
    width,
    height,
    allowShrink = !width,
    document: isDoc = false,
    floor = isDoc ? 35 : 50,
    minQuality = 20,
    dpi,
    maxQuality = 95,
    minSide = 64,
    mode = 'cover',
    webp = false,
  } = {},
) {
  const code = (p, o) => (webp ? X.webp(p, { quality: o.quality }) : X.jpeg(p, o)),
    HD = webp ? 60 : 600;
  const log = [],
    exactW = width || img.width,
    exactH = height || img.height,
    sameSize = exactW === img.width && exactH === img.height;
  const isJpeg = original && original[0] === 0xff && original[1] === 0xd8;
  const srcQ = isJpeg ? JPG.info(original).quality : null;
  const done = (bytes, extra) => {
    if (bytes.length < minBytes && !webp) {
      bytes = pad(bytes, minBytes);
      extra.padded = true;
    }
    return { bytes, size: bytes.length, met: bytes.length <= maxBytes, log, ...extra };
  };
  if (isJpeg && sameSize && JPG.info(original).components !== 4) {
    // CMYK files are always converted: portals and phones show them wrongly
    // 1. zero-loss attempts
    const inf = JPG.info(original);
    if (canBeUpright(inf)) {
      let b = JPG.rewrite(original, { strip: true, dpi });
      if (inf.orientation !== 1) b = null;
      log.push(['strip', b?.length]);
      if (b && b.length <= maxBytes)
        return done(b, {
          lossless: true,
          width: exactW,
          height: exactH,
          how: 'metadata removed only',
        });
      try {
        const r = losslessTransform(original, { keepMeta: false });
        b = JPG.rewrite(r.bytes, { orientation: 1, dpi });
        log.push(['repack', b.length]);
        if (b.length <= maxBytes)
          return done(b, {
            lossless: true,
            width: r.width,
            height: r.height,
            how: 're-packed without loss',
          });
      } catch (e) {
        log.push(['repack failed', e.message]);
      }
    }
  }
  const cap = Math.min(maxQuality, sameSize && srcQ ? Math.max(srcQ, 40) : maxQuality); // going above the source quality only adds bytes
  const best = async (pic, lo, hi, D) => {
    // highest quality that fits, D = dpi written into the file
    D ||= dpi || 72;
    const seen = new Map(),
      enc = async q => {
        if (!seen.has(q)) {
          const b = await code(pic, { quality: q, dpi: D, chroma444: false });
          seen.set(q, b);
          log.push([pic.width + 'x' + pic.height, 'q' + q, b.length]);
        }
        return seen.get(q);
      };
    const mos = pic.width * pic.height > 1.5e6 ? mosaic(pic) : null,
      ms = new Map(),
      small = async q => {
        if (!ms.has(q)) ms.set(q, (await code(mos, { quality: q, chroma444: false })).length - HD);
        return ms.get(q);
      };
    let k = mos ? (pic.width * pic.height) / (mos.width * mos.height) : 0,
      win = null,
      bad = hi + 1;
    if (mos) {
      // big photo: predict from a 1/16 sample, then confirm with 2 or 3 full encodes
      for (let n = 0; n < 5; n++) {
        let a = lo,
          z = Math.min(hi, bad - 1),
          g = lo;
        while (a <= z) {
          const m = (a + z) >> 1;
          if ((await small(m)) * k <= maxBytes) {
            g = m;
            a = m + 1;
          } else z = m - 1;
        }
        if (win && g <= win.q) break;
        const b = await enc(g);
        k = b.length / (await small(g));
        if (b.length <= maxBytes) {
          win = { q: g, b };
          if (g === hi) break;
        } else {
          bad = g;
          if (g === lo) return { q: lo, b, over: true };
        }
      }
      if (win) return win;
    }
    const a = await enc(hi);
    if (a.length <= maxBytes) {
      win = { q: hi, b: a };
      if (hi >= 90 && !webp) {
        const f = await X.jpeg(pic, { quality: hi, dpi: D, chroma444: true });
        log.push(['4:4:4', 'q' + hi, f.length]);
        if (f.length <= maxBytes) win.b = f;
      }
      return win;
    }
    const z = await enc(lo);
    if (z.length > maxBytes) return { q: lo, b: z, over: true };
    win = { q: lo, b: z };
    let sl = Math.log(z.length),
      sh = Math.log(a.length);
    for (let n = 0; hi - lo > 1; n++) {
      let q =
        n < 3
          ? Math.round(lo + ((hi - lo) * (Math.log(maxBytes) - sl)) / (sh - sl) - 0.3)
          : (lo + hi) >> 1;
      q = Math.max(lo + 1, Math.min(hi - 1, q));
      const b = await enc(q);
      if (b.length <= maxBytes) {
        win = { q, b };
        lo = q;
        sl = Math.log(b.length);
        if (b.length > maxBytes * 0.985) break;
      } else {
        hi = q;
        sh = Math.log(b.length);
      }
    }
    return win;
  };
  let pic = sameSize ? img : frame(img, exactW, exactH, { mode }),
    r = await best(pic, allowShrink ? floor : minQuality, cap);
  if (!r.over)
    return done(r.b, { quality: r.q, width: pic.width, height: pic.height, how: 'quality' });
  if (!allowShrink)
    return done(r.b, {
      quality: r.q,
      width: pic.width,
      height: pic.height,
      how: 'cannot reach this size at these dimensions',
      failed: true,
    });
  let scale = 1;
  for (let n = 0; n < 7; n++) {
    // 3. shrink from the original pixels each time, keep quality at or above floor
    scale *= Math.min(0.97, Math.sqrt(maxBytes / r.b.length) * 1.02);
    const w = Math.round(exactW * scale),
      h = Math.round(exactH * scale);
    if (Math.min(w, h) < minSide) break;
    pic = frame(img, w, h, { mode });
    const D = dpi && Math.round((dpi * w) / exactW);
    r = await best(pic, floor, cap, D);
    if (!r.over)
      return done(r.b, {
        quality: r.q,
        width: w,
        height: h,
        dpi: D,
        how: 'quality and dimensions',
      }); // dpi shrinks too, so the printed size in mm stays the same
  }
  return done(r.b, {
    quality: r.q,
    width: pic.width,
    height: pic.height,
    failed: true,
    how: 'target too small',
  });
}
/** PNG under a size: lossless, then fewer colours, then fewer pixels. Transparency stays. */
export async function fitPng(img, { maxBytes, allowShrink = true, dpi, minSide = 32 } = {}) {
  let b = await X.pngLossless(img, { dpi, level: 2 }); // also for a large file, because every byte counts here
  if (b.length <= maxBytes)
    return {
      bytes: b,
      met: true,
      lossless: true,
      width: img.width,
      height: img.height,
      colors: null,
    };
  let pic = img,
    scale = 1;
  for (let n = 0; n < 8; n++) {
    let last;
    for (const colors of n ? [256, 64] : [256, 128, 64, 32]) {
      b = await X.png8(pic, { colors, dpi: dpi && Math.round(dpi * scale) });
      last = colors;
      if (b.length <= maxBytes)
        return {
          bytes: b,
          met: true,
          width: pic.width,
          height: pic.height,
          colors: b.exact ? null : colors,
        };
    }
    if (!allowShrink)
      return { bytes: b, met: false, width: pic.width, height: pic.height, colors: last };
    scale *= Math.min(0.9, Math.sqrt(maxBytes / b.length) * 1.05);
    const w = Math.round(img.width * scale),
      h = Math.round(img.height * scale);
    if (Math.min(w, h) < minSide) break;
    pic = resize(img, w, h);
  }
  return { bytes: b, met: false, width: pic.width, height: pic.height };
}
/** Animated GIF under a size: same colours, fewer colours, then fewer pixels. Every frame and its timing stay. */
export async function fitGif(
  frames,
  { maxBytes, allowShrink = true, repeat = 0, minSide = 32 } = {},
) {
  let fr = frames,
    scale = 1,
    r,
    colors;
  const W = frames[0].width,
    H = frames[0].height;
  for (let n = 0; n < 9; n++) {
    for (colors of n ? [128, 48] : [256, 128, 64, 32]) {
      r = X.gifBest(fr, { repeat, colors, dither: colors > 100 ? 0.4 : 0 });
      if (r.bytes.length <= maxBytes)
        return {
          bytes: r.bytes,
          met: true,
          width: fr[0].width,
          height: fr[0].height,
          colors: r.exact ? null : colors,
        };
    }
    if (!allowShrink) break;
    scale *= Math.min(0.88, Math.sqrt(maxBytes / r.bytes.length) * 1.1);
    const w = Math.round(W * scale),
      h = Math.round(H * scale);
    if (Math.min(w, h) < minSide) break;
    fr = frames.map(f => ({ ...resize(f, w, h), delay: f.delay }));
  }
  return { bytes: r.bytes, met: false, width: fr[0].width, height: fr[0].height, colors };
}
/** 64 px tiles taken evenly over the picture, together 1/16 of its area: compresses like the whole */
function mosaic(p) {
  const T = 64,
    nx = Math.max(1, Math.floor(p.width / T / 4)),
    ny = Math.max(1, Math.floor(p.height / T / 4)),
    o = { data: new Uint8ClampedArray(nx * ny * T * T * 4), width: nx * T, height: ny * T };
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const sx = Math.min(
          p.width - T,
          Math.floor(((i + 0.5 + (j % 2 ? 0.25 : -0.25)) * p.width) / nx / 16) * 16,
        ),
        sy = Math.min(p.height - T, Math.floor(((j + 0.4) * p.height) / ny / 16) * 16);
      for (let y = 0; y < T; y++)
        o.data.set(
          p.data.subarray(((sy + y) * p.width + sx) * 4, ((sy + y) * p.width + sx + T) * 4),
          ((j * T + y) * nx * T + i * T) * 4,
        );
    }
  return o;
}
/** some portals also demand a minimum file size: add a harmless comment block */
export function pad(b, min) {
  const parts = [b.subarray(0, 2)];
  let need = min - b.length;
  const { segs } = JPG.segments(b),
    first = segs[0]?.marker === 0xe0 ? segs[0].end : 2;
  parts.push(b.subarray(2, first));
  while (need > 0) {
    const n = Math.max(4, Math.min(65000, need));
    parts.push(concat([0xff, 0xfe, (n - 2) >> 8, (n - 2) & 255], new Uint8Array(n - 4).fill(32)));
    need -= n;
  }
  parts.push(b.subarray(first));
  return concat(parts);
}
