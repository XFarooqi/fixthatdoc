// The samples of the pictures in a PDF file, the numbers that make up their pixels: unpacking them to one byte each, and packing
// them again.
import { zlibSync } from 'fflate';
import { APPLY, bestFilter } from '../../engine-image/src/png-filters.js';
import { N, nameOf, PDFArray, PDFDict, PDFRef } from './doc.js';
import { jpegInfo } from './jpeg-info.js';
import { decodeSamples } from './qpdf.js';

const DEPTHS = [1, 2, 4, 8, 16]; // bits for each sample

/** The names of the filters that the data of a stream are packed with. */
export function filtersOf(dict) {
  const filter = dict.lookup(N('Filter'));
  if (!(filter instanceof PDFArray)) return filter ? [nameOf(filter)] : [];
  return filter.asArray().map((_, i) => nameOf(filter.lookup(i)));
}

/** An object as it is written in a file, with everything that it refers to in its place. */
export function sourceOf(context, object) {
  const write = part => {
    if (part instanceof PDFRef) return write(context.lookup(part));
    if (part instanceof PDFArray) return `[${part.asArray().map(write).join(' ')}]`;
    if (!(part instanceof PDFDict)) return String(part);
    const entries = part.entries().map(([key, value]) => `${key} ${write(value)}`);
    return `<<${entries.join(' ')}>>`;
  };
  return write(object);
}

/** Rows start at a whole byte. The numbers of a palette stay as they are, all others are spread over 0 to 255. */
function toBytes(data, { width, height, count, bits, isPalette }) {
  const perRow = width * count;
  if (bits === 8) return data.subarray(0, perRow * height);
  const samples = new Uint8Array(perRow * height);
  if (bits === 16) {
    for (let i = 0; i < samples.length; i++) samples[i] = data[2 * i];
    return samples;
  }
  const rowLength = Math.ceil((perRow * bits) / 8);
  const most = 2 ** bits - 1;
  const step = isPalette ? 1 : 255 / most;
  for (let y = 0, to = 0; y < height; y++)
    for (let x = 0; x < perRow; x++) {
      const bit = x * bits;
      const byte = data[y * rowLength + (bit >> 3)];
      samples[to++] = ((byte >> (8 - bits - (bit & 7))) & most) * step;
    }
  return samples;
}

/** The size of a picture. Files can name a wrong one. Viewers then take what a JPEG tells about itself. */
export function sizeOf({ dict, contents }) {
  const filters = filtersOf(dict);
  const info = filters.length === 1 && filters[0] === 'DCTDecode' ? jpegInfo(contents) : null;
  return {
    width: info?.width || dict.lookup(N('Width'))?.asNumber?.(),
    height: info?.height || dict.lookup(N('Height'))?.asNumber?.(),
  };
}

/**
 * The samples of a picture as { samples, width, height }, one byte for each of the `count` numbers of a pixel. Throws when the
 * data are damaged or packed in a way that qpdf does not know.
 */
export function readSamples(context, qpdf, picture, { count, isPalette = false }) {
  const { dict, contents } = picture;
  const filters = filtersOf(dict);
  const isJpeg = filters.at(-1) === 'DCTDecode';
  if (isJpeg && filters.length === 1 && jpegInfo(contents)?.comps !== count)
    throw new Error('A picture has other colours than the file says');
  const { width, height } = sizeOf(picture);
  const bits = isJpeg ? 8 : (dict.lookup(N('BitsPerComponent'))?.asNumber?.() ?? 8);
  if (!DEPTHS.includes(bits)) throw new Error('A picture has an impossible number of bits');
  const settings = dict.lookup(N('DecodeParms'));
  const packing = {
    width,
    height,
    bpc: bits,
    comps: count,
    filter: dict.lookup(N('Filter'))?.toString(),
    parms: settings && !isJpeg ? sourceOf(context, settings) : '',
  };
  const data = decodeSamples(qpdf, packing, contents);
  if (data.length < Math.ceil((width * count * bits) / 8) * height)
    throw new Error('A picture is not complete');
  const samples = toBytes(data, { width, height, count, bits, isPalette });
  return { samples, width, height };
}

/** Packs samples like a PNG file does, as the differences between neighbours. Returns the data and the entries for them. */
export function packSamples(samples, { width, height, count }, level = 9) {
  const length = width * count;
  const packed = new Uint8Array((length + 1) * height);
  let above = new Uint8Array(count + length); // rows start with one pixel of zeros
  let row = new Uint8Array(count + length);
  for (let y = 0; y < height; y++) {
    const start = y * (length + 1);
    row.set(samples.subarray(y * length, (y + 1) * length), count);
    packed[start] = bestFilter(row, above, count);
    APPLY[packed[start]](row, above, count, packed.subarray(start + 1, start + 1 + length));
    [above, row] = [row, above];
  }
  return {
    data: zlibSync(packed, { level }),
    Filter: 'FlateDecode',
    DecodeParms: { Predictor: 15, Colors: count, BitsPerComponent: 8, Columns: width },
  };
}

const PIXELS_LOOKED_AT = 20_000;

/**
 * Photos have many colours, and they change from pixel to pixel. Drawings have few colours or large even areas, and JPEG would
 * leave dirt around their edges.
 */
export function looksLikePhoto(samples, { width, height, count }) {
  const pixels = width * height;
  const step = Math.max(1, Math.floor(pixels / PIXELS_LOOKED_AT));
  const colours = new Set();
  let even = 0;
  let looked = 0;
  for (let pixel = 0; pixel < pixels - 1; pixel += step) {
    const at = pixel * count;
    let colour = 0;
    let change = 0;
    for (let i = 0; i < count; i++) {
      colour = colour * 256 + samples[at + i];
      change += Math.abs(samples[at + i] - samples[at + count + i]);
    }
    colours.add(colour);
    if (!change) even++;
    looked++;
  }
  return colours.size > (count === 1 ? 96 : 200) && even / looked < 0.55;
}
