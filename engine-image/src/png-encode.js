// Writes PNG files. Nothing is lost, not even the colours of clear pixels.
import { concat, deflate, pbe32 } from './bytes.js';
import {
  chunk,
  GREY,
  GREY_ALPHA,
  PALETTE,
  resolutionChunk,
  RGB,
  RGB_ALPHA,
  SIGNATURE,
} from './png-chunks.js';
import { APPLY, bestFilter } from './png-filters.js';

/** Which of red, green, blue and alpha (0 to 3) a colour type stores. */
const CHANNELS = {
  [GREY]: [0],
  [RGB]: [0, 1, 2],
  [GREY_ALPHA]: [0, 3],
  [RGB_ALPHA]: [0, 1, 2, 3],
};

/** The smallest colour type that holds all pixels exactly. */
function colorTypeFor(data) {
  let isGrey = true;
  let isOpaque = true;
  for (let i = 0; i < data.length && (isGrey || isOpaque); i += 4) {
    if (data[i] !== data[i + 1] || data[i] !== data[i + 2]) isGrey = false;
    if (data[i + 3] !== 255) isOpaque = false;
  }
  if (isGrey) return isOpaque ? GREY : GREY_ALPHA;
  return isOpaque ? RGB : RGB_ALPHA;
}

/** The rows of a picture as the file stores them: the number of a filter, then the bytes. */
function filteredRows({ data, width, height }, channels) {
  const step = channels.length;
  const stored = 1 + width * step;
  const rows = new Uint8Array(stored * height);
  let row = new Uint8Array(step + width * step);
  let above = new Uint8Array(row.length);
  for (let y = 0; y < height; y++) {
    const start = y * width * 4;
    channels.forEach((channel, place) => {
      const from = start + channel;
      const to = step + place;
      for (let x = 0; x < width; x++) row[to + x * step] = data[from + x * 4];
    });
    const filter = bestFilter(row, above, step);
    const at = y * stored;
    rows[at] = filter;
    APPLY[filter](row, above, step, rows.subarray(at + 1, at + stored));
    [row, above] = [above, row];
  }
  return rows;
}

const bitsForColors = count => [1, 2, 4].find(bits => count <= 1 << bits) || 8;

/** The rows of a picture whose pixels are places in a list of colours. Filters would not help here. */
function indexedRows(index, width, height, bits) {
  const perByte = 8 / bits;
  const stored = 1 + Math.ceil(width / perByte);
  const rows = new Uint8Array(stored * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const at = y * stored + 1 + Math.floor(x / perByte);
      rows[at] |= index[y * width + x] << (8 - bits - (x % perByte) * bits);
    }
  return rows;
}

function paletteChunks(palette) {
  const colors = chunk('PLTE', Uint8Array.from(palette.flatMap(color => color.slice(0, 3))));
  const alphas = Uint8Array.from(palette, ([, , , alpha = 255]) => alpha);
  return alphas.some(alpha => alpha < 255) ? [colors, chunk('tRNS', alphas)] : [colors];
}

/**
 * A PNG file from RGBA pixels. It becomes grey and opaque where the picture is. With a palette ([[r, g, b, a], …]) and
 * index (the place in it for each pixel), it is written from these, and the picture only needs its size.
 * dpi: number or [x, y], the print resolution in dots per inch
 */
export async function encode({ data, width, height }, { palette, index, dpi } = {}) {
  const bits = palette ? bitsForColors(palette.length) : 8;
  const colorType = palette ? PALETTE : colorTypeFor(data);
  const rows = palette
    ? indexedRows(index, width, height, bits)
    : filteredRows({ data, width, height }, CHANNELS[colorType]);
  return concat(
    SIGNATURE,
    chunk('IHDR', concat(pbe32(width), pbe32(height), [bits, colorType, 0, 0, 0])),
    dpi ? resolutionChunk(...[dpi].flat()) : [],
    palette ? paletteChunks(palette) : [],
    chunk('IDAT', await deflate(rows)),
    chunk('IEND'),
  );
}
