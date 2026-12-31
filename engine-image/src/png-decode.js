// Turns PNG files into pixels without a canvas, because a canvas changes the colours of half clear pixels.
import { concat, inflate } from './bytes.js';
import {
  chunks,
  dataOf,
  GREY,
  GREY_ALPHA,
  PALETTE,
  readHeader,
  RGB,
  RGB_ALPHA,
} from './png-chunks.js';
import { UNDO } from './png-filters.js';

const CHANNELS = { [GREY]: 1, [RGB]: 3, [PALETTE]: 1, [GREY_ALPHA]: 2, [RGB_ALPHA]: 4 };

/** The passes of a picture: where the first pixel is, and how far it is to the next column and the next row. */
const ONE_PASS = [{ left: 0, top: 0, across: 1, down: 1 }];
const INTERLACED = [
  { left: 0, top: 0, across: 8, down: 8 },
  { left: 4, top: 0, across: 8, down: 8 },
  { left: 0, top: 4, across: 4, down: 8 },
  { left: 2, top: 0, across: 4, down: 4 },
  { left: 0, top: 2, across: 2, down: 4 },
  { left: 1, top: 0, across: 2, down: 2 },
  { left: 0, top: 1, across: 1, down: 2 },
];

/** The passes that have pixels in a picture of this size, with their number of columns and rows. */
const passesOf = ({ width, height, isInterlaced }) =>
  (isInterlaced ? INTERLACED : ONE_PASS)
    .map(pass => ({
      ...pass,
      columns: Math.ceil((width - pass.left) / pass.across),
      rows: Math.ceil((height - pass.top) / pass.down),
    }))
    .filter(({ columns, rows }) => columns > 0 && rows > 0);

/** The pixel for each value that a sample can have in a picture with one channel. */
function pixelTable({ colorType, bits }, palette, alphas = []) {
  if (colorType === PALETTE && !palette) throw new Error('Damaged PNG: no list of colours');
  const highest = bits < 8 ? (1 << bits) - 1 : 255;
  const table = new Uint8Array((highest + 1) * 4);
  for (let value = 0; value <= highest; value++) {
    const color =
      colorType === PALETTE
        ? palette.subarray(value * 3, value * 3 + 3)
        : new Uint8Array(3).fill((value * 255) / highest);
    table.set(color, value * 4);
    table[value * 4 + 3] = (colorType === PALETTE ? alphas[value] : null) ?? 255;
  }
  return new Uint32Array(table.buffer);
}

/** The one colour that stands for clear pixels, as one number for each channel, or null. */
function clearColor({ colorType }, data) {
  if (!data || (colorType !== GREY && colorType !== RGB)) return null;
  return Array.from(
    { length: CHANNELS[colorType] },
    (_, i) => (data[i * 2] << 8) | data[i * 2 + 1],
  );
}

/** The numbers in a row, as they are in the file: 0 to 1 for 1 bit, 0 to 65535 for 16 bits. */
function samplesOf(row, bits, count) {
  if (bits === 8) return row;
  const samples = new Uint16Array(count);
  if (bits === 16) {
    for (let i = 0; i < count; i++) samples[i] = (row[i * 2] << 8) | row[i * 2 + 1];
    return samples;
  }
  const highest = (1 << bits) - 1;
  const perByte = 8 / bits;
  for (let i = 0; i < count; i++) {
    const shift = 8 - bits - (i % perByte) * bits;
    samples[i] = (row[Math.floor(i / perByte)] >> shift) & highest;
  }
  return samples;
}

/** 16-bit samples as 8-bit ones, rounded. */
const toBytes = samples => Uint8Array.from(samples, value => (value * 255 + 32895) >> 16);

/** Write the samples of a row as pixels, the first one at `to` and the next ones `step` bytes further. */
const WRITERS = {
  1(samples, data, to, step, table) {
    const pixels = new Uint32Array(data.buffer);
    for (let i = 0; i < samples.length; i++) pixels[(to + i * step) / 4] = table[samples[i]];
  },
  2(samples, data, to, step) {
    for (let from = 0; from < samples.length; from += 2, to += step) {
      data[to] = samples[from];
      data[to + 1] = samples[from];
      data[to + 2] = samples[from];
      data[to + 3] = samples[from + 1];
    }
  },
  3(samples, data, to, step) {
    for (let from = 0; from < samples.length; from += 3, to += step) {
      data[to] = samples[from];
      data[to + 1] = samples[from + 1];
      data[to + 2] = samples[from + 2];
      data[to + 3] = 255;
    }
  },
  4(samples, data, to, step) {
    for (let from = 0; from < samples.length; from += 4, to += step) {
      data[to] = samples[from];
      data[to + 1] = samples[from + 1];
      data[to + 2] = samples[from + 2];
      data[to + 3] = samples[from + 3];
    }
  },
};

function clearPixels(samples, color, data, to, step) {
  for (let from = 0; from < samples.length; from += color.length, to += step)
    if (color.every((value, i) => value === samples[from + i])) data[to + 3] = 0;
}

/** The pixels of a PNG file, upright as stored, with 8 bits per channel. */
export async function decode(bytes) {
  const list = chunks(bytes);
  const header = readHeader(dataOf(list, 'IHDR'));
  const { width, height, bits, colorType } = header;
  const channels = CHANNELS[colorType];
  const isPicture = ({ type }) => type === 'IDAT';
  const packed = concat(...list.filter(isPicture).map(part => part.data));
  const stored = await inflate(packed);
  const lengthOf = columns => Math.ceil((columns * channels * bits) / 8);

  const passes = passesOf(header);
  const needed = passes.reduce((sum, pass) => sum + pass.rows * (1 + lengthOf(pass.columns)), 0);
  if (stored.length < needed) throw new Error('Damaged PNG: the picture data ends too early');

  const table = channels === 1 && pixelTable(header, dataOf(list, 'PLTE'), dataOf(list, 'tRNS'));
  const clear = clearColor(header, dataOf(list, 'tRNS'));
  const step = Math.max(1, (channels * bits) / 8);
  const data = new Uint8ClampedArray(width * height * 4);
  let at = 0;
  for (const { left, top, across, down, columns, rows } of passes) {
    const length = lengthOf(columns);
    let row = new Uint8Array(step + length);
    let above = new Uint8Array(step + length);
    for (let y = 0; y < rows; y++) {
      const filter = stored[at];
      row.set(stored.subarray(at + 1, at + 1 + length), step);
      UNDO[filter]?.(row, above, step);
      const samples = samplesOf(row.subarray(step), bits, columns * channels);
      const to = ((top + y * down) * width + left) * 4;
      const colors = bits === 16 ? toBytes(samples) : samples;
      WRITERS[channels](colors, data, to, across * 4, table);
      if (clear) clearPixels(samples, clear, data, to, across * 4);
      [row, above] = [above, row];
      at += 1 + length;
    }
  }
  return { data, width, height };
}
