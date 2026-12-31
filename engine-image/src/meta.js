// What does a picture file say about its owner, and how to remove it without touching the picture.
import * as EXIF from './exif.js';
import * as JPG from './jpeg.js';
import * as PNG from './png.js';
import * as HEIF from './heif.js';
import * as WEBP from './webp.js';
import { ascii, concat, u8 } from './bytes.js';
const SZ = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8];
function ifd(v, le, at) {
  const o = new Map();
  try {
    const n = v.getUint16(at, le);
    for (let i = 0; i < n; i++) {
      const e = at + 2 + i * 12,
        type = v.getUint16(e + 2, le),
        count = v.getUint32(e + 4, le),
        len = (SZ[type] || 1) * count,
        pos = len > 4 ? v.getUint32(e + 8, le) : e + 8;
      if (pos + len > v.byteLength) continue;
      o.set(v.getUint16(e, le), { e, type, count, pos, len });
    }
    o.next = v.getUint32(at + 2 + n * 12, le);
  } catch {
    /* cut short */
  }
  return o;
}
const NAMES = {
    0x010e: 'Description',
    0x010f: 'Camera maker',
    0x0110: 'Camera model',
    0x0131: 'Software',
    0x0132: 'Changed',
    0x013b: 'Author',
    0x013c: 'Computer',
    0x8298: 'Copyright',
  },
  SUB = {
    0x9003: 'Taken',
    0xa434: 'Lens',
    0xa430: 'Owner',
    0xa431: 'Camera serial number',
    0x9286: 'Comment',
    0xa420: 'Picture id',
  };
/** t = TIFF-style EXIF block */
export function readExif(t) {
  const r = {};
  if (!t || t.length < 14) return r;
  const v = new DataView(t.buffer, t.byteOffset, t.byteLength),
    le = v.getUint16(0) === 0x4949;
  const str = x =>
    new TextDecoder()
      .decode(t.subarray(x.pos, x.pos + x.len))
      .replace(/^(ASCII|UNICODE)\0+/, '')
      .replace(/[\0\s]+$/, '')
      .replace(/[\u0000-\u001f]+/g, ' ')
      .trim()
      .slice(0, 200);
  let d;
  try {
    d = ifd(v, le, v.getUint32(4, le));
  } catch {
    return r;
  }
  for (const [k, n] of Object.entries(NAMES)) {
    const x = d.get(+k);
    if (x && str(x)) r[n] = str(x);
  }
  const p = d.get(0x8769);
  if (p) {
    const s = ifd(v, le, v.getUint32(p.pos, le));
    for (const [k, n] of Object.entries(SUB)) {
      const x = s.get(+k);
      if (x && str(x)) r[n] = str(x);
    }
  }
  const g = d.get(0x8825);
  if (g) {
    const s = ifd(v, le, v.getUint32(g.pos, le)),
      deg = k => {
        const x = s.get(k);
        if (!x || x.type !== 5 || x.count < 3) return null;
        const q = i => v.getUint32(x.pos + i * 8, le) / (v.getUint32(x.pos + i * 8 + 4, le) || 1);
        return q(0) + q(1) / 60 + q(2) / 3600;
      },
      la = deg(2),
      lo = deg(4);
    if (la != null && lo != null && (la || lo))
      r['GPS location'] =
        (la * (s.get(1) && str(s.get(1)) === 'S' ? -1 : 1)).toFixed(5) +
        ', ' +
        (lo * (s.get(3) && str(s.get(3)) === 'W' ? -1 : 1)).toFixed(5);
    else if (s.size > 1) r['GPS location'] = 'partial data';
  }
  if (d.next && d.next < t.length) r['Hidden preview'] = 'small copy of the original picture';
  return r;
}
const TIFF_TAGS = new Set([
  270, 271, 272, 305, 306, 315, 316, 700, 33432, 33723, 34377, 34665, 34853, 37724,
]);
const EXIF_DIRECTORY = 34665;
const GPS_DIRECTORY = 34853;

/**
 * Throws when a directory, or a value with personal details that it points to, reaches behind the end of the file.
 * Nobody could say then that all of them are gone.
 */
function checkDirectory(view, isLittle, start, isPersonal) {
  const count = view.getUint16(start, isLittle);
  const link = start + 2 + count * 12; // to the next directory
  if (link + 4 > view.byteLength) throw new RangeError('The file ends inside a directory');
  for (let entry = start + 2; entry < link; entry += 12) {
    if (!isPersonal(view.getUint16(entry, isLittle))) continue;
    const length =
      (SZ[view.getUint16(entry + 2, isLittle)] || 1) * view.getUint32(entry + 4, isLittle);
    if (length > 4 && view.getUint32(entry + 8, isLittle) + length > view.byteLength)
      throw new RangeError('The file ends inside a value');
  }
}

function tiffWalk(b, wipe) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength),
    le = v.getUint16(0) === 0x4949,
    found = {};
  let at = v.getUint32(4, le);
  const seen = new Set();
  while (at && at < b.length && !seen.has(at)) {
    seen.add(at);
    checkDirectory(v, le, at, tag => TIFF_TAGS.has(tag));
    const n = v.getUint16(at, le),
      d = ifd(v, le, at),
      next = d.next;
    for (const tag of [EXIF_DIRECTORY, GPS_DIRECTORY])
      if (d.has(tag)) checkDirectory(v, le, v.getUint32(d.get(tag).pos, le), () => true);
    for (const [t, x] of d)
      if (TIFF_TAGS.has(t)) {
        found[
          NAMES[t] ||
            { 700: 'XMP data', 33723: 'IPTC data', 34665: 'Camera details', 34853: 'GPS location' }[
              t
            ] ||
            'Editing data'
        ] = NAMES[t]
          ? new TextDecoder()
              .decode(b.subarray(x.pos, x.pos + x.len))
              .replace(/\0+$/, '')
              .slice(0, 200)
          : 'present';
        if (wipe) {
          if (t === EXIF_DIRECTORY || t === GPS_DIRECTORY) {
            const p = v.getUint32(x.pos, le),
              s = ifd(v, le, p);
            for (const y of s.values()) b.fill(0, y.pos, y.pos + y.len);
            if (s.size) b.fill(0, p, Math.min(b.length, p + 2 + v.getUint16(p, le) * 12 + 4));
          }
          if (x.len > 4) b.fill(0, x.pos, x.pos + x.len);
        }
      }
    if (wipe) {
      const keep = [];
      for (let i = 0; i < n; i++) {
        const e = at + 2 + i * 12;
        if (!TIFF_TAGS.has(v.getUint16(e, le))) keep.push(b.slice(e, e + 12));
      }
      v.setUint16(at, keep.length, le);
      keep.forEach((k, i) => b.set(k, at + 2 + i * 12));
      v.setUint32(at + 2 + keep.length * 12, next || 0, le);
      b.fill(0, at + 6 + keep.length * 12, at + 6 + n * 12);
    }
    at = next;
  }
  return found;
}
function gifWalk(b, out) {
  let o = 13 + (b[10] & 128 ? 3 << ((b[10] & 7) + 1) : 0),
    n = 0;
  const push = (a, z) => out && out.push(b.subarray(a, z));
  push(0, o);
  const skip = () => {
    while (b[o]) o += b[o] + 1;
    o++;
  };
  while (o < b.length && b[o] !== 0x3b) {
    const s = o;
    if (b[o] === 0x21) {
      const l = b[o + 1];
      o += 2;
      const app = l === 0xff ? ascii(b, o + 1, 11) : '';
      skip();
      if (l === 0xfe || (l === 0xff && !/NETSCAPE|ANIMEXTS|ICCRGB/.test(app))) {
        n++;
        continue;
      }
      push(s, o);
    } else if (b[o] === 0x2c) {
      o += 10 + (b[o + 9] & 128 ? 3 << ((b[o + 9] & 7) + 1) : 0) + 1;
      skip();
      push(s, o);
    } else {
      push(s, b.length);
      return n;
    }
  }
  if (out) out.push(new Uint8Array([0x3b]));
  return n;
}
/** -> {label: text} of everything personal in the file */
export function read(b, kind) {
  b = u8(b);
  const r = {};
  if (kind === 'jpeg') {
    const { segs, scanStart } = JPG.segments(b);
    for (const s of segs) {
      const h = ascii(s.data, 0, Math.min(30, s.data.length));
      if (s.marker === 0xe1 && h.startsWith('Exif')) Object.assign(r, readExif(s.data.subarray(6)));
      else if (s.marker === 0xe1 && /ns\.adobe\.com|xap/.test(h)) r['XMP data'] = 'present';
      else if (s.marker === 0xed) r['IPTC data'] = 'present';
      else if (s.marker === 0xfe) {
        const t = new TextDecoder().decode(s.data).replace(/\0/g, '').trim();
        if (t) r.Comment = t.slice(0, 200);
      } else if (s.marker === 0xeb) r['Content credentials'] = 'present';
      else if (s.marker === 0xe2 && h.startsWith('MPF')) r['Extra pictures'] = 'present';
    }
    if (b.length - JPG.endOfImage(b, scanStart) > 64) r['Data after the picture'] = 'present';
  } else if (kind === 'png')
    for (const c of PNG.chunks(b)) {
      if (/^[tiz]TXt$/i.test(c.type) && c.type !== 'tRNS') {
        const z = c.data.indexOf(0),
          k = ascii(c.data, 0, Math.max(0, z)).slice(0, 60);
        r[/^XML:com\.adobe\.xmp$/i.test(k) ? 'XMP data' : k || 'Text'] =
          c.type === 'tEXt'
            ? new TextDecoder('latin1').decode(c.data.subarray(z + 1)).slice(0, 200)
            : 'present';
      } else if (c.type === 'eXIf') Object.assign(r, readExif(c.data));
      else if (c.type === 'tIME') r['Date changed'] = 'present';
      else if (c.type === 'caBX') r['Content credentials'] = 'present';
    }
  else if (kind === 'webp') {
    const i = WEBP.info(b);
    if (i.hasExif)
      Object.assign(
        r,
        readExif(WEBP.exif(b)),
        Object.keys(readExif(WEBP.exif(b))).length ? {} : { 'Camera details': 'present' },
      );
    if (i.hasXmp) r['XMP data'] = 'present';
  } else if (kind === 'heic' || kind === 'avif') {
    const m = HEIF.metaItems(b).filter(i =>
      i.ranges.some(([o, l]) => b.subarray(o, o + l).some(v => v)),
    );
    if (m.some(i => i.kind === 'exif')) {
      const e = readExif(HEIF.exif(b));
      Object.assign(r, e);
    }
    if (m.some(i => i.kind === 'xmp')) r['XMP data'] = 'present';
  } else if (kind === 'tiff') Object.assign(r, tiffWalk(b, false));
  else if (kind === 'gif' && gifWalk(b)) r['Comment or program data'] = 'present';
  return r;
}
/** Remove it. Colour profile, print resolution and rotation stay, because the picture would look different without them. */
export function strip(b, kind) {
  b = u8(b);
  if (kind === 'jpeg') return JPG.rewrite(b, { strip: true });
  if (kind === 'png') return PNG.rewrite(b, { strip: true });
  if (kind === 'webp') return WEBP.strip(b).bytes;
  if (kind === 'heic' || kind === 'avif') return HEIF.strip(b).bytes;
  if (kind === 'tiff') {
    const c = b.slice();
    tiffWalk(c, true);
    return c;
  }
  if (kind === 'gif') {
    const parts = [];
    gifWalk(b, parts);
    let n = 0;
    for (const p of parts) n += p.length;
    const o = new Uint8Array(n);
    n = 0;
    for (const p of parts) {
      o.set(p, n);
      n += p.length;
    }
    return o;
  }
  return b;
}
/** EXIF block of any file that has one */
export const exifOf = (b, kind) => {
  b = u8(b);
  try {
    if (kind === 'jpeg') {
      const s = JPG.segments(b).segs.find(s => s.marker === 0xe1 && ascii(s.data, 0, 4) === 'Exif');
      return s ? s.data.slice(6) : null;
    }
    if (kind === 'heic' || kind === 'avif') return HEIF.exif(b);
    if (kind === 'webp') return WEBP.exif(b);
    if (kind === 'png') {
      const c = PNG.chunks(b).find(c => c.type === 'eXIf');
      return c ? c.data.slice() : null;
    }
  } catch {
    /* none */
  }
  return null;
};
const LOC =
  /GPS[A-Z][A-Za-z]+|LocationCreated|LocationShown|(?:photoshop|Iptc4xmpCore|iptcCore):(?:City|State|Country|CountryCode|Location)\b/;
/** Blank every place name and coordinate in an XMP packet, same length, still valid XML */
function blankXmp(b) {
  const s = Array.from(b, c => String.fromCharCode(c)).join('');
  if (!LOC.test(s)) return false;
  const sp = m => ' '.repeat(m.length),
    N =
      '[A-Za-z0-9_]+:(?:GPS[A-Za-z]+|LocationCreated|LocationShown|City|State|Country|CountryCode|CountryName|ProvinceState|Sublocation|WorldRegion|Location)';
  const t = s
    .replace(new RegExp(`<(${N})(?=[\\s>])[^>]*(?:/>|>[\\s\\S]*?</\\1>)`, 'g'), sp)
    .replace(new RegExp(`\\s${N}\\s*=\\s*("[^"]*"|'[^']*')`, 'g'), sp);
  for (let i = 0; i < b.length; i++) b[i] = t.charCodeAt(i);
  return true;
}
/** Removes the place from an EXIF block, in the block itself. Returns whether there was one. */
export function wipeGps(block) {
  const wasThere = wipeGpsDirectory(block);
  const preview = EXIF.preview(block);
  if (!preview || !hasPlace(preview)) return wasThere;
  EXIF.wipePreview(block);
  return true;
}
/** The small preview is a JPEG file of its own, and some programs write the place into it once more. */
function hasPlace(preview) {
  try {
    return dropLocation(preview, 'jpeg').removed;
  } catch {
    return true; // nobody can say what is in there
  }
}
function wipeGpsDirectory(t) {
  try {
    const v = new DataView(t.buffer, t.byteOffset, t.byteLength),
      le = v.getUint16(0) === 0x4949,
      at = v.getUint32(4, le),
      n = v.getUint16(at, le),
      d = ifd(v, le, at),
      g = d.get(0x8825);
    if (!g) return false;
    const p = v.getUint32(g.pos, le),
      s = ifd(v, le, p);
    for (const y of s.values()) t.fill(0, y.pos, y.pos + y.len);
    if (p + 2 <= t.length) t.fill(0, p, Math.min(t.length, p + 2 + v.getUint16(p, le) * 12 + 4));
    t.copyWithin(g.e, g.e + 12, at + 2 + n * 12 + 4);
    v.setUint16(at, n - 1, le);
    t.fill(0, at + 2 + (n - 1) * 12 + 4, at + 2 + n * 12 + 4);
    return true;
  } catch {
    return false;
  }
}
const has = (b, o, s) => {
  const k = [...s].map(c => c.charCodeAt(0));
  outer: for (let i = b.indexOf(k[0], o); i >= 0; i = b.indexOf(k[0], i + 1)) {
    for (let j = 1; j < k.length; j++) if (b[i + j] !== k[j]) continue outer;
    return true;
  }
  return false;
};
/** Take the place out of a JPEG or PNG and keep everything else. -> { bytes, removed } */
export function dropLocation(b, kind) {
  b = u8(b);
  if (kind !== 'jpeg' && kind !== 'png') {
    const r = read(b, kind),
      all =
        'GPS location' in r || ('XMP data' in r && LOC.test(new TextDecoder('latin1').decode(b)));
    return { bytes: all ? strip(b, kind) : b, removed: all, all };
  } // these formats: all details or none
  b = b.slice();
  let removed = false;
  if (kind === 'jpeg') {
    const { segs, scanStart } = JPG.segments(b),
      cut = [];
    let end = JPG.endOfImage(b, scanStart);
    if (b.length - end > 64 && ['ftyp', 'GPS', 'Exif\0'].some(s => has(b, end, s))) removed = true;
    else end = b.length;
    for (const s of segs) {
      const h = ascii(s.data, 0, Math.min(40, s.data.length));
      if (s.marker === 0xe1 && h.startsWith('Exif'))
        removed = wipeGps(s.data.subarray(6)) || removed;
      else if (s.marker === 0xe1 && h.startsWith('http://ns.adobe.com/xap/1.0/'))
        removed = blankXmp(s.data.subarray(29)) || removed;
      else if (
        s.marker === 0xe1 &&
        /xmp\/extension/.test(h) &&
        LOC.test(new TextDecoder('latin1').decode(s.data))
      ) {
        cut.push('ext');
        removed = true;
      } else if (s.marker === 0xed)
        for (let i = 0; i + 5 < s.data.length; i++)
          if (
            s.data[i] === 0x1c &&
            s.data[i + 1] === 2 &&
            [90, 92, 95, 100, 101].includes(s.data[i + 2])
          ) {
            const n = (s.data[i + 3] << 8) | s.data[i + 4];
            if (n && i + 5 + n <= s.data.length) {
              s.data.fill(32, i + 5, i + 5 + n);
              removed = true;
            }
          }
    }
    if (cut.length || end < b.length) {
      const parts = [b.subarray(0, 2)];
      for (const s of segs) {
        const h = ascii(s.data, 0, Math.min(40, s.data.length));
        if (
          (cut.length && s.marker === 0xe1 && /xmp\/extension/.test(h)) ||
          (end < b.length && s.marker === 0xe2 && h.startsWith('MPF'))
        )
          continue;
        parts.push(b.subarray(s.start, s.end));
      }
      parts.push(b.subarray(scanStart, end));
      b = concat(parts);
    }
  } else if (kind === 'png') {
    const out = [PNG.SIGNATURE];
    for (const c of PNG.chunks(b)) {
      const d = c.data.slice();
      let hit = false;
      if (c.type === 'eXIf') hit = wipeGps(d);
      else if (c.type === 'iTXt' && has(d, 0, 'xmp')) hit = blankXmp(d);
      if (hit) {
        removed = true;
        out.push(PNG.chunk(c.type, d));
      } else out.push(c.raw);
    }
    if (removed) b = concat(out);
  }
  return { bytes: b, removed };
}
