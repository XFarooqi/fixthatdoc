// WebP container work: lossless metadata removal, reading and writing animations. The pictures themselves are coded elsewhere.
import { ascii, concat, te, u8 } from './bytes.js';
const le = (b, o, n) => {
    let v = 0;
    for (let i = n - 1; i >= 0; i--) v = v * 256 + b[o + i];
    return v;
  },
  ple = (v, n) => Uint8Array.from({ length: n }, (_, i) => Math.floor(v / 256 ** i) & 255);
/** The parts of the file. In a file that was cut off, the last part is shorter than it should be. */
export function chunks(b, o = 12, end = b.length) {
  const out = [];
  while (o + 8 <= end) {
    const n = le(b, o + 4, 4),
      t = ascii(b, o, 4);
    out.push({ type: t, data: b.subarray(o + 8, Math.min(end, o + 8 + n)) });
    o += 8 + n + (n & 1);
  }
  return out;
}
const chunk = (t, d) => concat(te.encode(t), ple(d.length, 4), d, new Uint8Array(d.length & 1)),
  file = parts => {
    const body = concat(te.encode('WEBP'), ...parts);
    return concat(te.encode('RIFF'), ple(body.length, 4), body);
  };
/** Width and height from the first chunk of a file: the canvas of a VP8X file, or the picture itself. */
function sizeFrom({ type, data }) {
  if (type === 'VP8X') return { width: le(data, 4, 3) + 1, height: le(data, 7, 3) + 1 };
  if (type === 'VP8 ') return { width: le(data, 6, 2) & 0x3fff, height: le(data, 8, 2) & 0x3fff };
  const bits = le(data, 1, 4); // VP8L: 14 bits each, minus 1
  return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
}
export function info(b) {
  b = u8(b);
  const c = chunks(b),
    x = c.find(k => k.type === 'VP8X'),
    an = c.filter(k => k.type === 'ANMF'),
    has = t => c.some(k => k.type === t);
  const inner = an.length ? chunks(an[0].data, 16) : c;
  return {
    format: 'webp',
    ...sizeFrom(c[0]),
    animated: an.length > 1,
    frames: an.length || 1,
    lossless: inner.some(k => k.type === 'VP8L'),
    alpha: !!(x && x.data[0] & 16) || c.some(k => k.type === 'VP8L' && k.data[4] & 16),
    hasExif: has('EXIF'),
    hasXmp: has('XMP '),
    hasIcc: has('ICCP'),
  };
}
export const exif = b => {
  const c = chunks(u8(b)).find(k => k.type === 'EXIF');
  if (!c) return null;
  return ascii(c.data, 0, 4) === 'Exif' ? c.data.slice(6) : c.data.slice();
};
export function strip(b) {
  b = u8(b);
  const c = chunks(b),
    removed = [];
  const keep = c.filter(k => {
    if (k.type === 'EXIF' || k.type === 'XMP ') {
      removed.push(k.type.trim().toLowerCase());
      return false;
    }
    return true;
  });
  if (!removed.length) return { bytes: b, removed };
  return {
    bytes: file(
      keep.map(k => {
        const d = k.data.slice();
        if (k.type === 'VP8X') d[0] &= ~12;
        return chunk(k.type, d);
      }),
    ),
    removed,
  };
}
/** Frames of an animation, each as a complete still WebP file that any browser can decode */
export function split(b) {
  b = u8(b);
  const c = chunks(b),
    x = c.find(k => k.type === 'VP8X').data,
    W = le(x, 4, 3) + 1,
    H = le(x, 7, 3) + 1,
    an = c.find(k => k.type === 'ANIM'),
    icc = c.find(k => k.type === 'ICCP');
  const frames = c
    .filter(k => k.type === 'ANMF')
    .map(({ data: d }) => {
      const w = le(d, 6, 3) + 1,
        h = le(d, 9, 3) + 1,
        sub = chunks(d, 16).filter(k => ['ALPH', 'VP8 ', 'VP8L'].includes(k.type)),
        al = sub.some(k => k.type === 'ALPH' || k.type === 'VP8L');
      return {
        x: le(d, 0, 3) * 2,
        y: le(d, 3, 3) * 2,
        w,
        h,
        delay: le(d, 12, 3),
        clear: !!(d[15] & 1),
        over: !(d[15] & 2),
        bytes: file([
          chunk(
            'VP8X',
            concat([(al ? 16 : 0) | (icc ? 32 : 0), 0, 0, 0], ple(w - 1, 3), ple(h - 1, 3)),
          ),
          ...(icc ? [chunk('ICCP', icc.data)] : []),
          ...sub.map(k => chunk(k.type, k.data)),
        ]),
      };
    });
  return { width: W, height: H, loop: an ? le(an.data, 4, 2) : 0, frames };
}
/** stills: [{bytes (still webp), delay}] all W x H. loop 0 = forever */
export function join(stills, W, H, loop = 0) {
  let alpha = false;
  const fr = stills.map(({ bytes, delay }) => {
    const sub = chunks(bytes).filter(k => ['ALPH', 'VP8 ', 'VP8L'].includes(k.type));
    alpha ||= sub.some(k => k.type === 'ALPH' || (k.type === 'VP8L' && k.data[4] & 16));
    return chunk(
      'ANMF',
      concat(
        new Uint8Array(6),
        ple(W - 1, 3),
        ple(H - 1, 3),
        ple(Math.max(10, Math.round(delay)), 3),
        [2],
        ...sub.map(k => chunk(k.type, k.data)),
      ),
    );
  });
  return file([
    chunk('VP8X', concat([2 | (alpha ? 16 : 0), 0, 0, 0], ple(W - 1, 3), ple(H - 1, 3))),
    chunk('ANIM', concat([0, 0, 0, 0], ple(loop, 2))),
    ...fr,
  ]);
}
