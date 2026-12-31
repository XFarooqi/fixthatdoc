// PNG files: what they say about the picture, and changes to them that do not touch the picture.
import { be32, concat, inflate, pbe32 } from './bytes.js';
import * as EXIF from './exif.js';
import {
  chunk,
  chunks,
  dataOf,
  GREY_ALPHA,
  readHeader,
  resolutionChunk,
  RGB_ALPHA,
  SIGNATURE,
} from './png-chunks.js';

export { chunk, chunks, SIGNATURE } from './png-chunks.js';
export { decode } from './png-decode.js';
export { encode } from './png-encode.js';

const PERSONAL = new Set(['tEXt', 'zTXt', 'iTXt', 'tIME', 'caBX']);

/** See health.js */
export function health(bytes) {
  const list = chunks(bytes);
  if (!list.some(({ type, data }) => type === 'IDAT' && data.length)) return 'empty';
  return list.at(-1).isAdded ? 'cut' : 'ok';
}

/** Print resolution in dots per inch as [x, y], or null. */
function readResolution(data) {
  const isPerMetre = data?.[8] === 1;
  return isPerMetre ? [be32(data, 0) * 0.0254, be32(data, 4) * 0.0254] : null;
}

export function info(bytes) {
  const list = chunks(bytes);
  const has = wanted => list.some(({ type }) => type === wanted);
  const { width, height, bits, colorType } = readHeader(dataOf(list, 'IHDR'));
  const exif = dataOf(list, 'eXIf');
  return {
    format: 'png',
    width,
    height,
    bits,
    dpi: readResolution(dataOf(list, 'pHYs')),
    orientation: exif ? EXIF.orientation(exif) : 1,
    animated: has('acTL'),
    hasExif: !!exif,
    hasAlpha: colorType === GREY_ALPHA || colorType === RGB_ALPHA || has('tRNS'),
    hasIcc: has('iCCP'),
  };
}

/**
 * Rewrite metadata without touching pixels. Options:
 * dpi: number or [x, y]  the print resolution in dots per inch
 * strip: true            drops text, dates and EXIF. All parts that change how the picture looks stay, also the
 *                        orientation, unless another one is given.
 */
export function rewrite(bytes, { dpi, strip, orientation = info(bytes).orientation } = {}) {
  const parts = [SIGNATURE];
  for (const { type, raw } of chunks(bytes)) {
    if (strip && PERSONAL.has(type)) continue;
    if (type === 'pHYs' && dpi != null) continue;
    if (type === 'eXIf' && strip) {
      if (orientation !== 1) parts.push(chunk('eXIf', EXIF.create({ orientation })));
      continue;
    }
    parts.push(raw);
    if (type === 'IHDR' && dpi != null) parts.push(resolutionChunk(...[dpi].flat()));
  }
  return concat(parts);
}

/** The colour profile, or null. */
export async function icc(bytes) {
  const data = dataOf(chunks(bytes), 'iCCP');
  if (!data) return null;
  const nameEnd = data.indexOf(0); // then comes one byte for the packing, which can only be zlib
  return inflate(data.subarray(nameEnd + 2));
}

/** The place, time and way of drawing of one frame. compose() in decode.js uses them. */
function readFrame(data) {
  const parts = (data[20] << 8) | data[21];
  const partsPerSecond = (data[22] << 8) | data[23] || 100;
  return {
    w: be32(data, 4),
    h: be32(data, 8),
    x: be32(data, 12),
    y: be32(data, 16),
    delay: Math.round((parts * 1000) / partsPerSecond),
    clear: data[24] === 1,
    restore: data[24] === 2,
    over: data[25] === 1,
  };
}

/** The frames of an animated PNG, each as a PNG file of its own, with its place, time and way of drawing. */
export function splitAnimation(bytes) {
  const list = chunks(bytes);
  const header = dataOf(list, 'IHDR');
  const { width, height } = readHeader(header);
  const shared = list
    .filter(({ type }) => type === 'PLTE' || type === 'tRNS')
    .map(({ raw }) => raw);
  const frames = [];
  for (const { type, data } of list) {
    if (type === 'fcTL') frames.push({ ...readFrame(data), picture: [] });
    else if (type === 'IDAT') frames.at(-1)?.picture.push(data);
    else if (type === 'fdAT') frames.at(-1)?.picture.push(data.subarray(4));
  }
  if (frames.some(({ x, y, w, h }) => x + w > width || y + h > height))
    throw new Error('Damaged animation');
  return {
    width,
    height,
    loop: be32(dataOf(list, 'acTL'), 4),
    frames: frames.map(({ picture, ...frame }) => ({
      ...frame,
      bytes: concat(
        SIGNATURE,
        chunk('IHDR', concat(pbe32(frame.w), pbe32(frame.h), header.subarray(8))),
        shared,
        picture.map(data => chunk('IDAT', data)),
        chunk('IEND'),
      ),
    })),
  };
}
