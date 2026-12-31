// Reads the numbers that the picture in a JPEG file consists of. For each block of 8 x 8 pixels, the file holds how
// strong 64 patterns are, from an even area (called DC) to the finest lines (all others are called AC). These
// coefficients can be moved, turned and packed again without any loss, while pixels get a little worse each time
// that they are compressed.
//
// It reads files with 8 bits and Huffman codes, baseline or progressive, with 1 to 4 channels and any sampling.
import { be16, u8 } from './bytes.js';
import { info, isRestart, MARKER, nextMarker, segments } from './jpeg.js';

export const BLOCK = 64; // coefficients in a block

/** The place in its block for each coefficient, in the order of the file: from coarse patterns to fine ones. */
export const ZIGZAG = new Uint8Array([
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20,
  13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52,
  45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
]);

/* ---------- tables and the frame header ---------- */

/**
 * For each 16 bits that can come next: the value of the code they start with, and how long this code is, as
 * value * 256 + length. 0: no code starts like this. counts: how many codes have 1, 2, … 16 bits.
 */
function codeTable(counts, values) {
  const table = new Uint16Array(65536);
  let start = 0;
  let next = 0;
  counts.forEach((count, i) => {
    const length = i + 1;
    const share = 1 << (16 - length);
    for (let n = 0; n < count; n++) {
      table.fill((values[next] << 8) | length, start, start + share);
      start += share;
      next++;
    }
  });
  return table;
}

function readCodeTables(data, tables) {
  let at = 0;
  while (at < data.length) {
    const kind = data[at] >> 4 ? tables.ac : tables.dc;
    const number = data[at] & 15;
    const counts = data.subarray(at + 1, at + 17);
    const total = counts.reduce((sum, count) => sum + count, 0);
    at += 17;
    kind[number] = codeTable(counts, data.subarray(at, at + total));
    at += total;
  }
}

/** Quantisation: what each coefficient has to be multiplied with. */
function readFactors(data, tables) {
  let at = 0;
  while (at < data.length) {
    const isWide = data[at] >> 4 > 0;
    const number = data[at] & 15;
    at++;
    const factors = new Uint16Array(BLOCK);
    for (let i = 0; i < BLOCK; i++) {
      factors[ZIGZAG[i]] = isWide ? be16(data, at) : data[at];
      at += isWide ? 2 : 1;
    }
    tables.factors[number] = factors;
  }
}

/**
 * The size of the picture and its channels, with room for their coefficients. The file is a row of units. In each,
 * a channel has samplingX x samplingY blocks. blocksX and blocksY: how many blocks the picture needs.
 * storedX and storedY: how many there are, because the last units reach over the edge.
 */
function readFrame(data) {
  const height = be16(data, 1);
  const width = be16(data, 3);
  const channels = Array.from({ length: data[5] }, (_, i) => ({
    id: data[6 + i * 3],
    samplingX: data[7 + i * 3] >> 4,
    samplingY: data[7 + i * 3] & 15,
    factorTable: data[8 + i * 3],
  }));
  const isStep = value => value >= 1 && value <= 4;
  const isPossible = ({ samplingX, samplingY }) => isStep(samplingX) && isStep(samplingY);
  if (!width || !height || !isStep(channels.length) || !channels.every(isPossible))
    throw new Error('Damaged JPEG (frame header)');

  const maxSamplingX = Math.max(...channels.map(channel => channel.samplingX));
  const maxSamplingY = Math.max(...channels.map(channel => channel.samplingY));
  const unitsX = Math.ceil(width / 8 / maxSamplingX);
  const unitsY = Math.ceil(height / 8 / maxSamplingY);
  for (const channel of channels) {
    const { samplingX, samplingY } = channel;
    channel.blocksX = Math.ceil(Math.ceil((width * samplingX) / maxSamplingX) / 8);
    channel.blocksY = Math.ceil(Math.ceil((height * samplingY) / maxSamplingY) / 8);
    channel.storedX = unitsX * samplingX;
    channel.storedY = unitsY * samplingY;
    channel.coefficients = new Int16Array(channel.storedX * channel.storedY * BLOCK);
    channel.lastDc = 0;
  }
  return { width, height, channels, maxSamplingX, maxSamplingY, unitsX, unitsY };
}

function readSegment(marker, data, tables) {
  if (marker === MARKER.FACTORS) readFactors(data, tables);
  else if (marker === MARKER.CODES) readCodeTables(data, tables);
  else if (marker === MARKER.RESTART_INTERVAL) tables.restartInterval = be16(data, 0);
  else if (marker >= MARKER.BASELINE && marker <= MARKER.PROGRESSIVE)
    tables.frame = readFrame(data);
}

/* ---------- the picture data ---------- */

/** Takes codes and numbers of any length from the data of a scan. */
class BitReader {
  constructor(bytes, at) {
    this.bytes = bytes;
    this.at = at; // the next byte
    this.forget();
  }

  forget() {
    this.held = 0; // bits that were read, but not taken yet
    this.heldCount = 0;
    this.madeCount = 0; // bits that are not in the file
    this.hasEnded = false;
  }

  /** True when everything in the file was taken, and more. */
  get isEmpty() {
    return this.heldCount < this.madeCount;
  }

  /** The next byte. 255 stands in the file as 255 and 0. A marker ends the data, and then there are only zeros. */
  nextByte() {
    const { bytes, at } = this;
    if (!this.hasEnded && at < bytes.length) {
      if (bytes[at] !== 0xff) {
        this.at++;
        return bytes[at];
      }
      let next = at + 1;
      while (bytes[next] === 0xff) next++;
      if (bytes[next] === 0) {
        this.at = next + 1;
        return 0xff;
      }
      this.hasEnded = true;
    }
    this.madeCount += 8;
    return 0;
  }

  fill() {
    while (this.heldCount <= 16) {
      this.held = ((this.held << 8) | this.nextByte()) & 0x3fffffff;
      this.heldCount += 8;
    }
  }

  /** The value of the next code. */
  code(table) {
    if (this.heldCount < 16) this.fill();
    const entry = table[(this.held >> (this.heldCount - 16)) & 0xffff];
    const length = entry & 255;
    if (!length) throw new Error('Damaged JPEG data');
    this.heldCount -= length;
    return entry >> 8;
  }

  bits(count) {
    if (!count) return 0;
    if (this.heldCount < count) this.fill();
    this.heldCount -= count;
    return (this.held >> this.heldCount) & ((1 << count) - 1);
  }

  /** A number with a sign: with 3 bits, 0 to 3 stand for -7 to -4, and 4 to 7 for themselves. */
  number(length) {
    if (!length) return 0;
    const value = this.bits(length);
    return value < 1 << (length - 1) ? value - (1 << length) + 1 : value;
  }

  /** Goes on after the next restart mark. False when the scan ends before one. */
  restart() {
    const { bytes } = this;
    const isMarker = at => bytes[at] === 0xff && bytes[at + 1] !== 0 && bytes[at + 1] !== 0xff;
    let { at } = this;
    while (at < bytes.length - 1 && !isMarker(at)) at++;
    this.at = at;
    if (at < bytes.length - 1 && !isRestart(bytes[at + 1])) return false;
    this.at += 2;
    this.forget();
    return true;
  }
}

/**
 * Reads the blocks of one scan. In a progressive file, a scan holds only the coefficients from `first` to `last`, and
 * these without their lowest `shift` bits. Later scans refine them: they add one bit to each.
 */
class ScanReader {
  constructor(reader, { first, last, shift }) {
    Object.assign(this, { reader, first, last, shift });
    this.emptyBlocks = 0; // how many of the next blocks have nothing more in this scan
  }

  /** All coefficients of a block. An AC code tells how many zeros come first, and how long the number after them is. */
  baseline(channel, at) {
    const { reader } = this;
    const { coefficients, dcCodes, acCodes } = channel;
    channel.lastDc += reader.number(reader.code(dcCodes));
    coefficients[at] = channel.lastDc;
    let i = 1;
    while (i < BLOCK) {
      const code = reader.code(acCodes);
      const length = code & 15;
      const zeros = code >> 4;
      if (length) {
        i += zeros;
        coefficients[at + ZIGZAG[i & 63]] = reader.number(length);
        i++;
      } else if (zeros === 15) i += 16;
      else break;
    }
  }

  firstDc(channel, at) {
    channel.lastDc += this.reader.number(this.reader.code(channel.dcCodes));
    channel.coefficients[at] = channel.lastDc << this.shift;
  }

  refineDc({ coefficients }, at) {
    if (this.reader.bits(1)) coefficients[at] |= 1 << this.shift;
  }

  firstAc({ coefficients, acCodes }, at) {
    if (this.emptyBlocks) {
      this.emptyBlocks--;
      return;
    }
    const { reader, last, shift } = this;
    let i = this.first;
    while (i <= last) {
      const code = reader.code(acCodes);
      const length = code & 15;
      const zeros = code >> 4;
      if (length) {
        i += zeros;
        coefficients[at + ZIGZAG[i & 63]] = reader.number(length) * (1 << shift);
        i++;
      } else if (zeros === 15) i += 16;
      else {
        this.emptyBlocks = (1 << zeros) - 1 + reader.bits(zeros);
        break;
      }
    }
  }

  /** Adds a bit to a coefficient that is not zero. */
  refine(coefficients, place) {
    const bit = 1 << this.shift;
    const value = coefficients[place];
    if (this.reader.bits(1) && !(value & bit))
      coefficients[place] = value + (value >= 0 ? bit : -bit);
  }

  /** Between the codes for new coefficients are the bits for those that were there before. */
  refineAc({ coefficients, acCodes }, at) {
    const { reader, last, shift } = this;
    let i = this.first;
    while (!this.emptyBlocks && i <= last) {
      const code = reader.code(acCodes);
      let zeros = code >> 4;
      let value = 0;
      if (code & 15) value = reader.bits(1) ? 1 << shift : -1 << shift;
      else if (zeros < 15) {
        this.emptyBlocks = (1 << zeros) + reader.bits(zeros);
        break;
      }
      for (; i <= last; i++) {
        const place = at + ZIGZAG[i];
        if (coefficients[place]) this.refine(coefficients, place);
        else if (zeros) zeros--;
        else {
          if (value) coefficients[place] = value;
          break;
        }
      }
      i++;
    }
    if (!this.emptyBlocks) return;
    for (; i <= last; i++) {
      const place = at + ZIGZAG[i];
      if (coefficients[place]) this.refine(coefficients, place);
    }
    this.emptyBlocks--;
  }
}

/** The name of the method that reads the blocks of a scan. */
function methodFor(isProgressive, first, isRefinement) {
  if (!isProgressive) return 'baseline';
  if (first === 0) return isRefinement ? 'refineDc' : 'firstDc';
  return isRefinement ? 'refineAc' : 'firstAc';
}

/** Calls work(channel, place of the first coefficient) for all blocks of a unit. */
export function forBlocksOf(unit, frame, channels, work) {
  const column = unit % frame.unitsX;
  const row = Math.floor(unit / frame.unitsX);
  for (const channel of channels) {
    const { samplingX, samplingY, storedX } = channel;
    for (let y = 0; y < samplingY; y++)
      for (let x = 0; x < samplingX; x++)
        work(channel, ((row * samplingY + y) * storedX + column * samplingX + x) * BLOCK);
  }
}

/** The channels that a scan has data for, with the codes that it uses for them. */
const channelsOf = (header, { frame, dc, ac }) =>
  Array.from({ length: header[0] }, (_, i) => {
    const channel = frame.channels.find(({ id }) => id === header[1 + i * 2]);
    if (!channel) throw new Error('Damaged JPEG scan');
    const tables = header[2 + i * 2];
    return Object.assign(channel, {
      lastDc: 0,
      dcCodes: dc[tables >> 4],
      acCodes: ac[tables & 15],
    });
  });

/** Reads a scan into the coefficients of its channels. Returns where the next segment starts. */
function readScan(bytes, start, header, tables, isProgressive) {
  const { frame, restartInterval } = tables;
  const channels = channelsOf(header, tables);
  if (!channels.length) throw new Error('Damaged JPEG scan');
  const [first, last, approximation] = header.subarray(1 + channels.length * 2);
  const reader = new BitReader(bytes, start);
  const scan = new ScanReader(reader, { first, last, shift: approximation & 15 });
  const method = methodFor(isProgressive, first, approximation >> 4 > 0);
  const readBlock = (channel, at) => scan[method](channel, at);

  // A scan with one channel has no units: its blocks follow each other, without those behind the edge.
  const isSingle = channels.length === 1;
  const { blocksX, blocksY, storedX } = channels[0];
  const total = isSingle ? blocksX * blocksY : frame.unitsX * frame.unitsY;
  for (let i = 0; i < total; i++) {
    if (restartInterval && i && i % restartInterval === 0) {
      if (!reader.restart()) break;
      scan.emptyBlocks = 0;
      for (const channel of channels) channel.lastDc = 0;
    }
    if (reader.isEmpty && !scan.emptyBlocks) continue; // cut off: what is missing stays grey
    if (isSingle)
      readBlock(channels[0], (Math.floor(i / blocksX) * storedX + (i % blocksX)) * BLOCK);
    else forBlocksOf(i, frame, channels, readBlock);
  }
  return nextMarker(bytes, reader.at);
}

/** See readFrame() for what it returns. Each channel gets its factors in addition. */
export function readCoefficients(input) {
  const bytes = u8(input);
  const { sof, bits, progressive, scanStart } = info(bytes);
  if (sof > 2) throw new Error('Unsupported JPEG coding (arithmetic or lossless)');
  if (bits !== 8) throw new Error('12-bit JPEG not supported');
  const tables = { factors: [], dc: [], ac: [], restartInterval: 0, frame: null };
  for (const { marker, data } of segments(bytes).segs) readSegment(marker, data, tables);
  if (!tables.frame) throw new Error('Damaged JPEG (no frame header)');

  let at = nextMarker(bytes, scanStart);
  while (at < bytes.length - 1 && bytes[at + 1] !== MARKER.END) {
    const marker = bytes[at + 1];
    const end = at + 2 + be16(bytes, at + 2);
    const data = bytes.subarray(at + 4, end);
    if (marker === MARKER.SCAN) at = readScan(bytes, end, data, tables, progressive);
    else {
      readSegment(marker, data, tables);
      at = nextMarker(bytes, end);
    }
  }
  const { frame, factors } = tables;
  for (const channel of frame.channels) channel.factors = factors[channel.factorTable];
  if (!frame.channels.every(channel => channel.factors))
    throw new Error('Damaged JPEG (no quantisation table)');
  return frame;
}

/**
 * The brightness of a colour picture as a picture of its own, which is the first channel in the usual files. Null when
 * the file stores it with less detail than another channel.
 */
export function brightnessOnly(frame) {
  const [channel] = frame.channels;
  const isFull =
    channel.samplingX === frame.maxSamplingX && channel.samplingY === frame.maxSamplingY;
  return isFull ? withOneChannel(frame, channel) : null;
}

/** In a picture with one channel, each block is a unit. */
export const withOneChannel = (frame, channel) => ({
  ...frame,
  channels: [{ ...channel, samplingX: 1, samplingY: 1 }],
  maxSamplingX: 1,
  maxSamplingY: 1,
  unitsX: channel.blocksX,
  unitsY: channel.blocksY,
});
