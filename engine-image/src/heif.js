// Reads what libheif-js does not expose: colour profile, size, bit depth, camera details. No decoding here.
import { ascii, be32, be16, u8 } from './bytes.js';
export const isHeif = b =>
  ascii(b, 4, 4) === 'ftyp' && /^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(ascii(b, 8, 4));
export const isAvif = b =>
  ascii(b, 4, 4) === 'ftyp' &&
  (/^avi[fs]$/.test(ascii(b, 8, 4)) ||
    ascii(b, 16, Math.min(64, be32(b, 0) - 16)).includes('avif'));
const boxes = (b, o, end, fn) => {
  while (o + 8 <= end) {
    let len = be32(b, o),
      hdr = 8;
    const t = ascii(b, o + 4, 4);
    if (len === 1) {
      len = be32(b, o + 8) * 4294967296 + be32(b, o + 12);
      hdr = 16;
    }
    if (len === 0) len = end - o;
    if (len < 8 || o + len > end) return;
    fn(t, o + hdr, o + len);
    o += len;
  }
};
export function info(b) {
  b = u8(b);
  const r = { format: 'heic', icc: null, nclx: null, width: 0, height: 0, rotated: false, bits: 8 };
  const walk = (o, end) =>
    boxes(b, o, end, (t, s, e) => {
      if (t === 'meta') walk(s + 4, e);
      else if (t === 'iprp' || t === 'ipco') walk(s, e);
      else if (t === 'colr') {
        const k = ascii(b, s, 4);
        if (k === 'prof' || k === 'rICC') r.icc ||= b.slice(s + 4, e);
        else if (k === 'nclx') r.nclx ||= [be16(b, s + 4), be16(b, s + 6), be16(b, s + 8)];
      } else if (t === 'ispe') {
        const w = be32(b, s + 4),
          h = be32(b, s + 8);
        if (w * h > r.width * r.height) {
          r.width = w;
          r.height = h;
        }
      } else if (t === 'irot') r.rotated ||= (b[s] & 3) !== 0;
      else if (t === 'pixi') r.bits = Math.max(r.bits, b[s + 5] || 8);
    });
  walk(0, b.length);
  return r;
}
/** Metadata items (EXIF and XMP) with the byte ranges they occupy in the file. */
export function metaItems(b) {
  b = u8(b);
  const types = new Map(),
    ext = new Map();
  let idat = 0;
  boxes(b, 0, b.length, (t, s, e) => {
    if (t !== 'meta') return;
    boxes(b, s + 4, e, (t, s, e) => {
      if (t === 'idat') idat = s;
      if (t === 'iinf') {
        const v = b[s],
          o = s + 4 + (v ? 4 : 2);
        boxes(b, o, e, (t, s, e) => {
          if (t !== 'infe' || b[s] < 2) return;
          const big = b[s] >= 3,
            id = big ? be32(b, s + 4) : be16(b, s + 4),
            k = s + (big ? 10 : 8),
            type = ascii(b, k, 4);
          types.set(id, type === 'mime' ? ascii(b, k + 4, e - k - 4) : type);
        });
      }
      if (t === 'iloc') {
        const v = b[s];
        let o = s + 4;
        const os = b[o] >> 4,
          ls = b[o] & 15,
          bs = b[o + 1] >> 4,
          is = v ? b[o + 1] & 15 : 0;
        o += 2;
        const rd = n => {
          let x = 0;
          for (let i = 0; i < n; i++) x = x * 256 + b[o++];
          return x;
        };
        let n = rd(v < 2 ? 2 : 4);
        while (n-- > 0 && o < e) {
          const id = rd(v < 2 ? 2 : 4),
            cm = v ? rd(2) & 15 : 0;
          rd(2);
          const base = rd(bs),
            list = [];
          let k = rd(2);
          // Without any numbers all of them are the same. A damaged file can ask for 65,535 of them for each item.
          if (is + os + ls === 0) k = Math.min(k, 1);
          while (k-- > 0 && o <= e) {
            rd(is);
            const off = rd(os),
              len = rd(ls);
            list.push([base + off, len]);
          }
          ext.set(id, [cm, list]);
        }
      }
    });
  });
  const out = [];
  for (const [id, type] of types) {
    const kind = type === 'Exif' ? 'exif' : /rdf\+xml/.test(type) ? 'xmp' : null,
      x = ext.get(id);
    if (!kind || !x || x[0] > 1) continue;
    out.push({
      kind,
      ranges: x[1]
        .map(([o, l]) => [o + (x[0] ? idat : 0), l])
        .filter(([o, l]) => l > 0 && o + l <= b.length),
    });
  }
  return out;
}
/** TIFF-style EXIF block (without the "Exif\0\0" prefix), or null */
export function exif(b) {
  const it = metaItems(b).find(i => i.kind === 'exif' && i.ranges.length === 1);
  if (!it) return null;
  const [o, l] = it.ranges[0],
    skip = be32(b, o) + 4;
  return skip < l ? b.slice(o + skip, o + l) : null;
}
/** Blank the metadata in place: picture data, colour profile and rotation are not touched. */
export function strip(b) {
  b = u8(b).slice();
  const found = metaItems(b);
  for (const it of found)
    it.ranges.forEach(([o, l], i) => {
      b.fill(0, o, o + l);
      if (it.kind === 'exif' && !i && l >= 18)
        b.set([0, 0, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8], o);
    }); // an empty but valid EXIF block
  return { bytes: b, removed: found.map(f => f.kind) };
}
