// Any picture file -> upright sRGB RGBA pixels + facts about what the source was.
import * as PNG from './png.js';
import * as JPG from './jpeg.js';
import * as HEIF from './heif.js';
import * as ICC from './icc.js';
import * as X from './codecs.js';
import * as WEBP from './webp.js';
import * as GIF from './gif.js';
import { orient } from './ops.js';
import { ascii, u8, be32, concat, deflate, te, whole } from './bytes.js';
import * as TIFF from './tiff.js';
import { resize } from './resize.js';
export const MIME = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  avif: 'image/avif',
  gif: 'image/gif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  svg: 'image/svg+xml',
  heic: 'image/heic',
  tiff: 'image/tiff',
};
/** by content, never by file name (phones and chat apps rename files wrongly all the time) */
export function sniff(b) {
  if (b[0] === 0xff && b[1] === 0xd8) return 'jpeg';
  if (be32(b, 0) === 0x89504e47) return 'png';
  if (ascii(b, 0, 4) === 'GIF8') return 'gif';
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return 'webp';
  if (HEIF.isAvif(b)) return 'avif';
  if (HEIF.isHeif(b)) return 'heic';
  if (ascii(b, 0, 2) === 'BM') return 'bmp';
  if (be32(b, 0) === 0x00000100 || be32(b, 0) === 0x00000200) return 'ico';
  if ([0x49492a00, 0x4d4d002a, 0x49492b00, 0x4d4d002b].includes(be32(b, 0))) return 'tiff';
  if (ascii(b, 0, 2) === '\xFF\x0A' || ascii(b, 4, 4) === 'JXL ') return 'jxl';
  if (ascii(b, 0, 4) === '%PDF') return 'pdf';
  const t = svgText(b.subarray(0, 1024));
  if (/<svg[\s>]/i.test(t) || (/<\?xml/.test(t) && /svg/i.test(svgText(b.subarray(0, 8192)))))
    return 'svg';
  return null;
}
export const STRIP_AREA = 16777216; // iOS 17 and older refuse any canvas above this many pixels (iOS 18+: 67108864)
const canvas = (w, h) => {
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }
  return new OffscreenCanvas(w, h);
};
/** Read an <img>/ImageBitmap in horizontal bands so no single canvas is ever above the device limit */
export function readPixels(src, w, h, { area = STRIP_AREA } = {}) {
  const out = new Uint8ClampedArray(w * h * 4),
    band = Math.max(1, Math.min(h, Math.floor(area / w))),
    c = canvas(w, band),
    x = c.getContext('2d', { willReadFrequently: true });
  for (let y = 0; y < h; y += band) {
    const n = Math.min(band, h - y);
    x.clearRect(0, 0, w, band);
    x.drawImage(src, 0, y, w, n, 0, 0, w, n);
    out.set(x.getImageData(0, 0, w, n).data, y * w * 4);
  }
  c.width = c.height = 0;
  return { data: out, width: w, height: h };
}
/** The resolution [x, y] of a stored picture, for the upright one. */
const uprightDpi = (dpi, orientation) => (dpi && orientation >= 5 ? [dpi[1], dpi[0]] : dpi);

export const NEEDS_PAGE = 'This picture can only be opened on the page, not in a worker';
const loadImg = async (b, mime) => {
  if (typeof Image === 'undefined') throw new Error(NEEDS_PAGE);
  const u = URL.createObjectURL(new Blob([b], { type: mime }));
  try {
    const i = new Image();
    i.decoding = 'async';
    i.src = u;
    await i.decode();
    return i;
  } finally {
    setTimeout(() => URL.revokeObjectURL(u), 1000);
  }
};
const heifLib = X.once(async () => {
  if (!globalThis.libheif) await X.supplied('heif_js');
  const library = globalThis.libheif({ wasmBinary: await X.supplied('heif') });
  X.countMemory('heif', () => library.HEAPU8.byteLength);
  return library;
});
export async function decodeHeic(b) {
  const library = await heifLib();
  const decoder = new library.HeifDecoder();
  let pictures = [];
  let px, w, h;
  try {
    pictures = decoder.decode(b);
    if (!pictures.length) throw new Error('This HEIC file could not be read');
    const picture = pictures.find(item => item.is_primary()) || pictures[0];
    w = picture.get_width();
    h = picture.get_height();
    px = await new Promise((resolve, reject) => {
      const empty = { data: new Uint8ClampedArray(w * h * 4), width: w, height: h };
      picture.display(empty, filled => {
        if (filled) resolve(filled);
        else reject(new Error('This HEIC file could not be decoded'));
      });
    });
  } finally {
    // The library does not know when its memory is no longer needed.
    for (const picture of pictures) picture.free();
    if (decoder.decoder) library.heif_context_free(decoder.decoder);
    decoder.decoder = null;
  }
  const inf = HEIF.info(b);
  let color = { converted: false };
  if (inf.icc) color = ICC.convertToSrgb(px.data, inf.icc);
  else if (inf.nclx?.[0] === 12) color = ICC.convertToSrgb(px.data, ICC.displayP3);
  return {
    data: px.data,
    width: w,
    height: h,
    color,
    count: pictures.length,
    bits: inf.bits,
    nclx: inf.nclx,
  };
}
/**
 * decode(bytes, {engine, page, svgWidth, svgHeight}) engine: 'auto' | 'native' | 'wasm'. page: which one of a TIFF
 * file, from 0. svgWidth, svgHeight: how large an SVG is drawn. With svgWidth alone it keeps its shape.
 * -> {data,width,height,  format, bits, dpi, notes:[...]} always upright, always sRGB
 */
export async function decode(b, { engine = 'auto', svgWidth, svgHeight, page = 0 } = {}) {
  b = u8(b);
  const f = sniff(b),
    notes = [],
    ret = (p, x = {}) => ({
      data: p.data,
      width: p.width,
      height: p.height,
      format: f,
      bits: 8,
      dpi: null,
      notes,
      ...x,
    });
  if (!f || f === 'pdf')
    throw new Error(f ? 'This is a PDF, not a picture' : 'This does not look like a picture file');
  if (f === 'png') {
    const { bits, orientation, hasIcc, animated, ...facts } = PNG.info(b);
    const dpi = uprightDpi(facts.dpi, orientation);
    if (bits === 16) notes.push('16-bit colour reduced to 8-bit');
    if (animated) notes.push('animated PNG: first frame only');
    if (engine !== 'native') {
      const picture = await PNG.decode(b);
      const icc = hasIcc ? await PNG.icc(b) : null;
      const color = icc ? ICC.convertToSrgb(picture.data, icc) : {};
      if (!color.unsupported)
        return ret(orient(picture, orientation), { bits, dpi, via: 'js', color });
    }
    // Some browsers turn a PNG that asks for it and some do not. Without EXIF, none does.
    const image = await loadImg(PNG.rewrite(b, { strip: true, orientation: 1 }), MIME.png);
    const picture = readPixels(image, image.naturalWidth, image.naturalHeight);
    return ret(orient(picture, orientation), { bits, dpi, via: 'native' });
  }
  if (f === 'jpeg') {
    const I = JPG.info(b),
      dpi = uprightDpi(I.dpi, I.orientation),
      rgbSafe = I.components !== 4 && I.sof <= 2;
    let iccOk = true;
    if (I.icc) {
      const q = ICC.parse(I.icc);
      iccOk = !!q?.m;
    }
    if (I.gainMap) notes.push('HDR gain map ignored');
    if (engine !== 'native' && rgbSafe && iccOk) {
      const p = await X.decodeJpeg(b),
        color = I.icc ? ICC.convertToSrgb(p.data, I.icc) : {};
      return ret(orient(p, I.orientation), { dpi, quality: I.quality, via: 'wasm', color });
    }
    const im = await loadImg(b, MIME.jpeg);
    return ret(readPixels(im, im.naturalWidth, im.naturalHeight), {
      dpi,
      quality: I.quality,
      via: 'native',
    });
  }
  if (f === 'heic') {
    if (engine !== 'wasm')
      try {
        const im = await loadImg(b, MIME.heic);
        return ret(readPixels(im, im.naturalWidth, im.naturalHeight), { via: 'native' });
      } catch {
        /* only Safari 17+ */
      }
    const p = await decodeHeic(b);
    if (p.bits > 8) notes.push(p.bits + '-bit colour reduced to 8-bit');
    return ret(p, { via: 'wasm', color: p.color, bits: p.bits });
  }
  if (f === 'tiff') {
    const { dpi, bits, ...picture } = await TIFF.decodePage(b, page);
    return ret(picture, { via: 'js', dpi, bits });
  }
  if (f === 'svg') {
    const p = await rasterSvg(b, svgWidth, svgHeight);
    return ret(p, { via: 'native', vector: true });
  }
  const im = await loadImg(b, MIME[f] || 'image/' + f);
  const w = im.naturalWidth,
    h = im.naturalHeight;
  if (f === 'gif') notes.push('animation: first frame only');
  const p = readPixels(im, w, h);
  let color = {};
  const icc = f === 'webp' ? webpIcc(b) : f === 'avif' ? HEIF.info(b).icc : null;
  if (icc && !(await nativeConverts(icc))) color = ICC.convertToSrgb(p.data, icc);
  return ret(p, { via: 'native', color });
}
/** Every frame of an animation as a full picture, or null when the file is a still. limit = most bytes of pixels to hold at once. */
export async function frames(b, { limit = 7e8 } = {}) {
  b = u8(b);
  const f = sniff(b),
    big = () => {
      throw new Error('This animation is too long or too large to open here');
    };
  if (f === 'gif') {
    const r = GIF.decodeFrames(b, limit);
    if (!r) big();
    return r.frames.length > 1 ? r : null;
  }
  if (f === 'png') {
    if (!PNG.info(b).animated) return null;
    const a = PNG.splitAnimation(b);
    if (a.frames.length < 2) return null;
    if (a.frames.length * a.width * a.height * 4 > limit) big();
    return compose(a, async x => {
      const p = await PNG.decode(x.bytes),
        icc = PNG.info(b).hasIcc ? await PNG.icc(b) : null;
      if (icc) ICC.convertToSrgb(p.data, icc);
      return p;
    });
  }
  if (f === 'webp') {
    if (!WEBP.info(b).animated) return null;
    const a = WEBP.split(b);
    if (a.frames.length * a.width * a.height * 4 > limit) big();
    return compose(a, async x => {
      const p = await decode(x.bytes);
      return p;
    });
  }
  return null;
}
async function compose(a, dec) {
  const { width: W, height: H } = a,
    cv = new Uint8ClampedArray(W * H * 4),
    out = [];
  for (const x of a.frames) {
    const p = await dec(x),
      save = x.restore ? cv.slice() : null;
    for (let y = 0; y < p.height && y + x.y < H; y++)
      for (let c = 0; c < p.width && c + x.x < W; c++) {
        const s = (y * p.width + c) * 4,
          d = ((y + x.y) * W + c + x.x) * 4,
          A = p.data[s + 3];
        if (!x.over || A === 255) {
          cv[d] = p.data[s];
          cv[d + 1] = p.data[s + 1];
          cv[d + 2] = p.data[s + 2];
          cv[d + 3] = A;
        } else if (A) {
          const q = A / 255,
            z = cv[d + 3] / 255,
            o = q + z * (1 - q);
          for (let k = 0; k < 3; k++)
            cv[d + k] = whole((p.data[s + k] * q + cv[d + k] * z * (1 - q)) / o);
          cv[d + 3] = whole(o * 255);
        }
      }
    out.push({ data: cv.slice(), width: W, height: H, delay: x.delay || 100 });
    if (save) cv.set(save);
    else if (x.clear)
      for (let y = x.y; y < Math.min(H, x.y + x.h); y++)
        cv.fill(0, (y * W + x.x) * 4, (y * W + Math.min(W, x.x + x.w)) * 4);
  }
  return { frames: out, loop: a.loop, width: W, height: H };
}
const webpIcc = b =>
  WEBP.chunks(b)
    .find(({ type }) => type === 'ICCP')
    ?.data.slice() ?? null;
/** TRAP: Firefox gives canvas the raw Display P3 numbers (washed-out colours), Chrome and Safari convert. Ask the browser itself: build a tiny PNG with the same profile and look. */
const probes = new Map();
export async function nativeConverts(icc) {
  const key = icc.length + ':' + icc.slice(0, 600).join();
  if (probes.has(key)) return probes.get(key);
  const px = new Uint8ClampedArray([
      220, 40, 40, 255, 40, 220, 40, 255, 40, 40, 220, 255, 200, 160, 40, 255,
    ]),
    want = px.slice();
  if (!ICC.convertToSrgb(want, icc).converted) {
    probes.set(key, true);
    return true;
  }
  const png = await PNG.encode({ data: px, width: 4, height: 1 }),
    cut = 33,
    chunk = PNG.chunk('iCCP', concat(te.encode('p\0'), [0], await deflate(icc))),
    file = concat(png.subarray(0, cut), chunk, png.subarray(cut)),
    im = await loadImg(file, 'image/png'),
    got = readPixels(im, 4, 1).data;
  let toWant = 0,
    toRaw = 0;
  for (let i = 0; i < 16; i++) {
    toWant += Math.abs(got[i] - want[i]);
    toRaw += Math.abs(got[i] - px[i]);
  }
  const r = toWant <= toRaw;
  probes.set(key, r);
  return r;
}
/** The label of the encoding of an XML file: the mark at its start decides, then its first line. */
function xmlEncoding(b) {
  const start = be32(b, 0);
  if (start >>> 16 === 0xfffe || start === 0x3c003f00) return 'utf-16le';
  if (start >>> 16 === 0xfeff || start === 0x003c003f) return 'utf-16be';
  if (start >>> 8 === 0xefbbbf) return 'utf-8';
  return /^\s*<\?xml[^>]*\sencoding\s*=\s*["']([\w.:-]+)/.exec(ascii(b, 0, 200))?.[1] || 'utf-8';
}
/** The text of an SVG file, which may have another encoding than UTF-8. */
export function svgText(b) {
  b = u8(b);
  try {
    return new TextDecoder(xmlEncoding(b)).decode(b);
  } catch {
    return new TextDecoder().decode(b); // an encoding that no browser knows
  }
}
/** Give the SVG an explicit pixel size first: files with only a viewBox come out 300x150, or empty in Firefox, and scaling the bitmap later is blurry */
function readSvg(b) {
  const doc = new DOMParser().parseFromString(svgText(b), 'image/svg+xml'),
    r = doc.documentElement;
  if (r.nodeName !== 'svg' && r.localName !== 'svg') throw new Error('Damaged SVG');
  const U = { px: 1, '': 1, pt: 4 / 3, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4 },
    len = a => {
      const m = /^\s*([\d.]+)\s*([a-z]*)\s*$/i.exec(r.getAttribute(a) || '');
      return m && U[m[2]] ? m[1] * U[m[2]] : 0;
    },
    vb = (r.getAttribute('viewBox') || '')
      .trim()
      .split(/[\s,]+/)
      .map(Number);
  let w = len('width'),
    h = len('height');
  if (vb.length === 4 && vb[2] > 0) {
    if (!w && !h) {
      w = vb[2];
      h = vb[3];
    } else if (!w) w = (h * vb[2]) / vb[3];
    else if (!h) h = (w * vb[3]) / vb[2];
  }
  w ||= 300;
  h ||= 150;
  if (vb.length !== 4) r.setAttribute('viewBox', `0 0 ${w} ${h}`);
  // Clear stripes at two sides when the drawing has another shape than its size. Less than a pixel is only rounding.
  const scale = vb.length === 4 ? Math.min(w / vb[2], h / vb[3]) : 1,
    hasStripes = vb.length === 4 && Math.max(w - vb[2] * scale, h - vb[3] * scale) > 1;
  return { root: r, width: w, height: h, hasStripes };
}
/** The size that is written in an SVG file, in pixels. */
export function svgSize(b) {
  const { width, height } = readSvg(b);
  return { width: Math.round(width), height: Math.round(height) };
}
/** With a width alone, the drawing keeps its shape. With both, it is stretched to exactly this size. */
export async function rasterSvg(b, width, height) {
  const svg = readSvg(b),
    { root } = svg,
    W = Math.max(1, Math.round(width || svg.width)),
    H = Math.max(1, Math.round((svg.height * (width || svg.width)) / svg.width)),
    exact = height ? Math.max(1, Math.round(height)) : H;
  // The stripes have to be stretched as well, so such a drawing gets its shape afterwards.
  const drawnHeight = svg.hasStripes ? H : exact;
  root.setAttribute('width', W);
  root.setAttribute('height', drawnHeight);
  // Whole pixels are never exactly in the shape of the drawing. Without this, its edge would be half clear.
  if (!svg.hasStripes) root.setAttribute('preserveAspectRatio', 'none');
  const image = await loadImg(
    new TextEncoder().encode(new XMLSerializer().serializeToString(root)),
    MIME.svg,
  );
  const picture = readPixels(image, W, drawnHeight);
  return drawnHeight === exact ? picture : resize(picture, W, exact);
}
