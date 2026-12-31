// Unpacks the picture data of a TIFF page. It is cut into strips or tiles, and each of them is packed on its own, so
// that a damaged one does not take the others with it.
import { Unzlib } from 'fflate';
import * as JPG from './jpeg.js';
import { concat, refuse, te } from './bytes.js';
import { decodeJpeg } from './codecs.js';
import { unpackFax } from './fax.js';
import { unpackLzw } from './lzw.js';

const OLD_JPEG = 6;
const YCBCR = 6;
const REVERSED = Uint8Array.from({ length: 256 }, (_, byte) =>
  parseInt([...byte.toString(2).padStart(8, '0')].reverse().join(''), 2),
);

/* ---------- unpacking a strip or a tile ---------- */
// Every function fills target from its start and returns how many bytes it could fill.

function copy(packed, target) {
  const visible = packed.subarray(0, target.length);
  target.set(visible);
  return visible.length;
}

function unpackTiffLzw(packed, target) {
  // Before 1992, TIFF files had their LZW data arranged as in GIF.
  const isOld = packed[0] === 0 && (packed[1] & 1) === 1;
  return unpackLzw(packed, target, { isTiff: !isOld });
}

function inflate(packed, target) {
  const STEP = 4096; // Damage makes the library throw away what it was working on, so it gets little at a time.
  let filled = 0;
  const stream = new Unzlib(part => {
    filled += copy(part, target.subarray(filled));
  });
  try {
    for (let at = 0; at < packed.length && filled < target.length; at += STEP)
      stream.push(packed.subarray(at, at + STEP));
  } catch {
    // The data is damaged from here on.
  }
  return filled;
}

/** "PackBits": a byte that tells how many bytes follow, or how often the next one is repeated. */
function unpackBits(packed, target) {
  let filled = 0;
  for (let from = 0; from + 1 < packed.length && filled < target.length;) {
    const head = packed[from++];
    if (head < 128) {
      filled += copy(packed.subarray(from, from + head + 1), target.subarray(filled));
      from += head + 1;
    } else if (head > 128) {
      const end = Math.min(filled + 257 - head, target.length);
      target.fill(packed[from++], filled, end);
      filled = end;
    }
  }
  return filled;
}

/** A complete JPEG file from the data of one part. The page has the tables for all of its parts in one place. */
function toJpegFile(packed, { page, ink }) {
  const isForPrograms = ({ marker }) => marker >= 0xe0 && marker <= 0xef;
  const tablesIn = data =>
    JPG.segments(data)
      .segs.filter(segment => !isForPrograms(segment))
      .map(({ start, end }) => data.subarray(start, end));
  // The TIFF file says how the colours are stored, and a decoder looks for that in a mark made by Adobe.
  const colors = [
    0xff,
    0xee,
    0,
    14,
    ...te.encode('Adobe'),
    0,
    100,
    0,
    0,
    0,
    0,
    ink === YCBCR ? 1 : 0,
  ];
  return concat(
    [0xff, 0xd8],
    colors,
    ...(page.jpegTables ? tablesIn(page.jpegTables) : []),
    ...tablesIn(packed),
    packed.subarray(JPG.segments(packed).scanStart),
  );
}

/** Before 1995, a page had one JPEG file for all of it. */
function oldJpegFile(bytes, { oldJpegOffset, stripOffsets }) {
  const isStart = at => bytes[at] === 0xff && bytes[at + 1] === 0xd8;
  const start = [oldJpegOffset?.[0], stripOffsets?.[0]].find(isStart);
  if (start === undefined) refuse('a kind of JPEG compression from before 1995');
  return bytes.subarray(start);
}

async function unpackJpeg(file, target, { channels, partWidth }) {
  let picture;
  try {
    picture = await decodeJpeg(file);
  } catch {
    return 0;
  }
  const rowLength = partWidth * channels;
  const rows = Math.min(picture.height, target.length / rowLength);
  const columns = Math.min(picture.width, partWidth);
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < columns; x++)
      for (let c = 0; c < channels; c++)
        target[y * rowLength + x * channels + c] = picture.data[(y * picture.width + x) * 4 + c];
  const isCut = JPG.health(file) !== 'ok'; // the decoder fills the rest with grey
  return isCut ? rows * rowLength - 1 : rows * rowLength;
}

const fax =
  kind =>
  (packed, target, { page, partWidth }) =>
    unpackFax(packed, target, {
      kind,
      width: partWidth,
      isTwoWay: Boolean((page.faxOptions?.[0] ?? 0) & 1),
    });

/** By the number of the compression in the file. */
const UNPACK = {
  1: copy,
  2: fax(2),
  3: fax(3),
  4: fax(4),
  5: unpackTiffLzw,
  [OLD_JPEG]: unpackJpeg,
  7: (packed, target, kind) => unpackJpeg(toJpegFile(packed, kind), target, kind),
  8: inflate,
  32773: unpackBits,
  32946: inflate,
};

export const isKnown = compression => compression in UNPACK;
export const isJpeg = compression => compression === OLD_JPEG || compression === 7;
export const isFax = compression => compression >= 2 && compression <= 4;

/* ---------- from strips and tiles to the page ---------- */

/** Reads a row of a part as samples with 8 bits. Samples with less than 8 bits keep their value. */
function rowReader({ bits, count, step, isDifference, isLittle }) {
  const samples = new Uint8Array(count);
  if (bits === 8)
    return row => {
      if (isDifference) for (let i = step; i < count; i++) row[i] += row[i - step];
      return row;
    };
  if (bits === 16) {
    const wide = new Uint16Array(count);
    const [low, high] = isLittle ? [0, 1] : [1, 0];
    return row => {
      for (let i = 0; i < count; i++) wide[i] = row[i * 2 + low] | (row[i * 2 + high] << 8);
      if (isDifference) for (let i = step; i < count; i++) wide[i] += wide[i - step];
      for (let i = 0; i < count; i++) samples[i] = (wide[i] * 255 + 32895) >> 16; // value / 257, rounded
      return samples;
    };
  }
  const highest = (1 << bits) - 1;
  return row => {
    for (let i = 0, bit = 0; i < count; i++, bit += bits)
      samples[i] = (row[bit >> 3] >> (8 - bits - (bit & 7))) & highest;
    return samples;
  };
}

/** Damage to a size could make the page a million times larger than its data. */
function checkSizes({ width, height }, { partWidth, partHeight, offsets, count }) {
  const MOST_PIXELS = 1e9; // more than any browser can hold
  const isSensible = (length, whole) => length > 0 && length <= Math.max(4096, 2 * whole);
  const isPossible =
    width * height <= MOST_PIXELS &&
    isSensible(partWidth, width) &&
    isSensible(partHeight, height) &&
    offsets.length > count / 100;
  if (!isPossible) throw new Error('The size of this page cannot be right');
}

/** Where the strips or tiles of a page are, and how large. A page has its channels side by side or one after another. */
function layoutOf(page, kind) {
  const { width, height, channels, hasPlanes, bits } = kind;
  const isTiled = Boolean(page.tileOffsets);
  const partWidth = isTiled ? page.tileWidth?.[0] : width;
  const partHeight = isTiled
    ? page.tileHeight?.[0]
    : Math.min(page.rowsPerStrip?.[0] || height, height);
  const planes = hasPlanes ? channels : 1;
  const step = channels / planes; // samples of one pixel in a part
  const across = Math.ceil(width / partWidth);
  const down = Math.ceil(height / partHeight);
  const layout = {
    offsets: page.tileOffsets || page.stripOffsets || [],
    lengths: page.tileLengths || page.stripLengths || [],
    partWidth,
    partHeight,
    planes,
    step,
    across,
    down,
    count: across * down * planes,
    rowLength: Math.ceil((partWidth * step * bits) / 8),
  };
  checkSizes(kind, layout);
  return layout;
}

/**
 * All samples of a page with 8 bits each, for every pixel its channels side by side: { samples, isWhole }.
 * What could not be read stays 0. Throws when that is everything.
 * kind: see describe() in tiff.js
 */
export async function readSamples(bytes, page, kind) {
  const { width, height, bits, channels, compression } = kind;
  const layout = layoutOf(page, kind);
  const { offsets, lengths, partWidth, partHeight, planes, step, across, down, count, rowLength } =
    layout;
  const readRow = rowReader({
    bits,
    count: partWidth * step,
    step,
    isDifference: page.predictor?.[0] === 2,
    isLittle: kind.isLittle,
  });
  const samples = new Uint8Array(width * height * channels);
  const part = new Uint8Array(rowLength * partHeight);
  const isReversed = page.bitOrder?.[0] === 2 && !kind.isJpeg;
  let isWhole = offsets.length >= count;
  let hasData = false;
  const parts = compression === OLD_JPEG ? 1 : Math.min(count, offsets.length);
  for (let i = 0; i < parts; i++) {
    const plane = Math.floor(i / (across * down));
    const left = (i % across) * partWidth;
    const top = (Math.floor(i / across) % down) * partHeight;
    const rows = Math.min(partHeight, height - top);
    const target = part.subarray(0, rows * rowLength).fill(0);
    let packed = bytes.subarray(offsets[i], offsets[i] + (lengths[i] || target.length));
    if (compression === OLD_JPEG) packed = oldJpegFile(bytes, page);
    if (isReversed) packed = packed.map(byte => REVERSED[byte]);
    const filled = await UNPACK[compression](packed, target, { ...kind, page, partWidth });
    if (filled < target.length) isWhole = false;
    if (filled) hasData = true;
    const visible = Math.min(partWidth, width - left) * step;
    for (let y = 0; y < rows; y++) {
      const row = readRow(target.subarray(y * rowLength, (y + 1) * rowLength));
      const to = ((top + y) * width + left) * channels + plane;
      if (planes === 1) samples.set(row.subarray(0, visible), to);
      else for (let x = 0; x < visible; x++) samples[to + x * channels] = row[x];
    }
  }
  if (!hasData) throw new Error('No part of this picture could be read');
  return { samples, isWhole };
}
