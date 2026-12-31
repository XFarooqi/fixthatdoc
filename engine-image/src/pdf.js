// Tiny PDF writer for pictures: original JPEG bytes go in untouched (DCTDecode); PNG/other pixels go in losslessly (Flate).
// EXIF orientation is done with the placement matrix, so a sideways phone photo is upright with zero re-encoding.
import * as JPG from './jpeg.js';
import { te, concat, deflate } from './bytes.js';
const M = {
  1: [1, 0, 0, 1, 0, 0],
  2: [-1, 0, 0, 1, 1, 0],
  3: [-1, 0, 0, -1, 1, 1],
  4: [1, 0, 0, -1, 0, 1],
  5: [0, -1, -1, 0, 1, 1],
  6: [0, -1, 1, 0, 0, 1],
  7: [0, 1, 1, 0, 0, 0],
  8: [0, 1, -1, 0, 1, 0],
};
const n = v => +v.toFixed(4);

/** A picture packed for a PDF without loss, as black and white, grey or RGB. This is much smaller than its pixels. */
export async function packPicture({ data, width, height }) {
  let isGrey = true;
  let isBlackWhite = true;
  let hasAlpha = false;
  for (let i = 0; i < data.length; i += 4) {
    const red = data[i];
    if (red !== data[i + 1] || red !== data[i + 2]) isGrey = false;
    if (red !== 0 && red !== 255) isBlackWhite = false;
    if (data[i + 3] < 255) hasAlpha = true;
  }
  const channels = isGrey ? 1 : 3;
  const bits = isGrey && isBlackWhite ? 1 : 8;
  const rows = bits === 1 ? bitRows(data, width, height) : byteRows(data, width, height, channels);
  let alpha = null;
  if (hasAlpha) {
    alpha = new Uint8Array(width * height);
    for (let i = 0; i < alpha.length; i++) alpha[i] = data[i * 4 + 3];
  }
  return {
    width,
    height,
    channels,
    bits,
    pixels: await deflate(rows),
    alpha: alpha && (await deflate(alpha)),
  };
}

// In a PDF, rows can be filtered like those of a PNG. The first byte of each row names the filter.
const NO_FILTER = 0;
const FROM_ROW_ABOVE = 2;

function bitRows(data, width, height) {
  const rowLength = 1 + Math.ceil(width / 8);
  const rows = new Uint8Array(rowLength * height);
  for (let y = 0, from = 0; y < height; y++) {
    rows[y * rowLength] = NO_FILTER;
    for (let x = 0; x < width; x++, from += 4)
      if (data[from]) rows[y * rowLength + 1 + (x >> 3)] |= 128 >> (x & 7);
  }
  return rows;
}

function byteRows(data, width, height, channels) {
  const rows = new Uint8Array((1 + width * channels) * height);
  const above = width * 4;
  let to = 0;
  for (let y = 0, from = 0; y < height; y++) {
    rows[to++] = FROM_ROW_ABOVE;
    for (let x = 0; x < width; x++, from += 4)
      for (let c = 0; c < channels; c++)
        rows[to++] = data[from + c] - (y ? data[from + c - above] : 0);
  }
  return rows;
}

/** pages: [{ mm:[w,h], items:[{ jpeg:Uint8Array | image:{data,width,height} or what packPicture() returned, x,y,w,h (mm, from top left), crop:{x,y,w,h} 0..1 of the upright picture }], lines:[[x1,y1,x2,y2]] thin grey, mm }]
 * -> the file in pieces, because joining them would need all of its memory twice */
export async function build(pages) {
  const objs = [];
  const add = (dict, stream) => {
    objs.push([dict, stream]);
    return objs.length;
  };
  add('');
  add('');
  const kids = [],
    cache = new Map(),
    pt = 72 / 25.4;
  for (const pg of pages) {
    const W = pg.mm[0] * pt,
      H = pg.mm[1] * pt,
      xo = [];
    let c = '';
    for (const it of pg.items) {
      let o = 1;
      const key = it.jpeg || it.image;
      if (it.jpeg) {
        const inf = JPG.info(it.jpeg);
        o = inf.orientation;
        if (inf.bits !== 8) throw new Error('12-bit JPEG cannot go into a PDF');
        if (!cache.has(key)) {
          const N = inf.components,
            dev = N === 1 ? '/DeviceGray' : N === 4 ? '/DeviceCMYK' : '/DeviceRGB';
          let cs = dev;
          if (inf.icc) {
            const z = await deflate(inf.icc);
            cs = `[/ICCBased ${add(`/N ${N} /Alternate ${dev} /Filter /FlateDecode`, z)} 0 R]`;
          }
          cache.set(
            key,
            add(
              `/Type /XObject /Subtype /Image /Width ${inf.width} /Height ${inf.height} /BitsPerComponent 8 /ColorSpace ${cs} /Filter /DCTDecode${N === 4 && inf.adobe != null ? ' /Decode [1 0 1 0 1 0 1 0]' : ''}`,
              it.jpeg,
            ),
          );
        }
      } else if (!cache.has(key)) {
        const { width, height, channels, bits, pixels, alpha } = it.image.pixels
          ? it.image
          : await packPicture(it.image);
        const shared = `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /Filter /FlateDecode`;
        let mask = '';
        if (alpha)
          mask = ` /SMask ${add(shared + ' /ColorSpace /DeviceGray /BitsPerComponent 8', alpha)} 0 R`;
        const color = channels === 1 ? '/DeviceGray' : '/DeviceRGB';
        const rows = `/Predictor 15 /Colors ${channels} /BitsPerComponent ${bits} /Columns ${width}`;
        const dict = `${shared} /ColorSpace ${color} /BitsPerComponent ${bits} /DecodeParms << ${rows} >>`;
        cache.set(key, add(dict + mask, pixels));
      }
      const id = cache.get(key);
      if (!xo.includes(id)) xo.push(id);
      const m = M[o],
        X = it.x * pt,
        Y = H - (it.y + it.h) * pt,
        w = it.w * pt,
        h = it.h * pt,
        cr = it.crop || { x: 0, y: 0, w: 1, h: 1 },
        sw = w / cr.w,
        sh = h / cr.h,
        ox = X - cr.x * sw,
        oy = Y - (1 - cr.y - cr.h) * sh;
      c +=
        `q ${n(X)} ${n(Y)} ${n(w)} ${n(h)} re W n ${n(sw)} 0 0 ${n(sh)} ${n(ox)} ${n(oy)} cm ${m.join(' ')} 0 0 cm /I${id} Do Q\n`.replace(
          `${m.join(' ')} 0 0 cm`,
          `${m.join(' ')} cm`,
        );
    }
    if (pg.lines?.length)
      c += `q .4 w .6 G ${pg.lines.map(([a, b, e, f]) => `${n(a * pt)} ${n(H - b * pt)} m ${n(e * pt)} ${n(H - f * pt)} l`).join(' ')} S Q\n`;
    const cid = add('/Filter /FlateDecode', await deflate(te.encode(c)));
    kids.push(
      add(
        `/Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(W)} ${n(H)}] /Contents ${cid} 0 R /Resources << /XObject << ${xo.map(i => `/I${i} ${i} 0 R`).join(' ')} >> >>`,
      ),
    );
  }
  objs[0] = ['/Type /Catalog /Pages 2 0 R'];
  objs[1] = [`/Type /Pages /Count ${kids.length} /Kids [${kids.map(k => k + ' 0 R').join(' ')}]`];
  const parts = [concat(te.encode('%PDF-1.5\n%'), [0xe2, 0xe3, 0xcf, 0xd3, 10])];
  let off = parts[0].length;
  const xr = [];
  const p = b => {
    parts.push(b);
    off += b.length;
  };
  objs.forEach(([d, s], i) => {
    xr.push(off);
    if (s) {
      p(te.encode(`${i + 1} 0 obj\n<< ${d} /Length ${s.length} >>\nstream\n`));
      p(s);
      p(te.encode('\nendstream\nendobj\n'));
    } else p(te.encode(`${i + 1} 0 obj\n<< ${d} >>\nendobj\n`));
  });
  const x = off;
  p(
    te.encode(
      `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${xr.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`,
    ),
  );
  return parts;
}
