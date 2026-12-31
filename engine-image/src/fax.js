// Unpacks fax data (CCITT T.4 and T.6), which scanners put into TIFF files with black and white pages.

// The codes for a run of pixels of one colour, by its length: 0 to 63, then 64 to 1728 in steps of 64.
const WHITE_CODES =
  '00110101 000111 0111 1000 1011 1100 1110 1111 10011 10100 00111 01000 001000 000011 110100 110101 101010 ' +
  '101011 0100111 0001100 0001000 0010111 0000011 0000100 0101000 0101011 0010011 0100100 0011000 00000010 ' +
  '00000011 00011010 00011011 00010010 00010011 00010100 00010101 00010110 00010111 00101000 00101001 00101010 ' +
  '00101011 00101100 00101101 00000100 00000101 00001010 00001011 01010010 01010011 01010100 01010101 00100100 ' +
  '00100101 01011000 01011001 01011010 01011011 01001010 01001011 00110010 00110011 00110100 ' +
  '11011 10010 010111 0110111 00110110 00110111 01100100 01100101 01101000 01100111 011001100 011001101 ' +
  '011010010 011010011 011010100 011010101 011010110 011010111 011011000 011011001 011011010 011011011 ' +
  '010011000 010011001 010011010 011000 010011011';
const BLACK_CODES =
  '0000110111 010 11 10 011 0011 0010 00011 000101 000100 0000100 0000101 0000111 00000100 00000111 000011000 ' +
  '0000010111 0000011000 0000001000 00001100111 00001101000 00001101100 00000110111 00000101000 00000010111 ' +
  '00000011000 000011001010 000011001011 000011001100 000011001101 000001101000 000001101001 000001101010 ' +
  '000001101011 000011010010 000011010011 000011010100 000011010101 000011010110 000011010111 000001101100 ' +
  '000001101101 000011011010 000011011011 000001010100 000001010101 000001010110 000001010111 000001100100 ' +
  '000001100101 000001010010 000001010011 000000100100 000000110111 000000111000 000000100111 000000101000 ' +
  '000001011000 000001011001 000000101011 000000101100 000001011010 000001100110 000001100111 ' +
  '0000001111 000011001000 000011001001 000001011011 000000110011 000000110100 000000110101 0000001101100 ' +
  '0000001101101 0000001001010 0000001001011 0000001001100 0000001001101 0000001110010 0000001110011 ' +
  '0000001110100 0000001110101 0000001110110 0000001110111 0000001010010 0000001010011 0000001010100 ' +
  '0000001010101 0000001011010 0000001011011 0000001100100 0000001100101';
/** For both colours: 1792 to 2560 in steps of 64. */
const LONG_CODES =
  '00000001000 00000001100 00000001101 000000010010 000000010011 000000010100 000000010101 000000010110 ' +
  '000000010111 000000011100 000000011101 000000011110 000000011111';

// How a change of colour is told by its distance from the change above it.
const PASS = 100;
const HORIZONTAL = 101;
const MODES = {
  1: 0,
  '011': 1,
  '000011': 2,
  '0000011': 3,
  '010': -1,
  '000010': -2,
  '0000010': -3,
  '0001': PASS,
  '001': HORIZONTAL,
};

/** For all possible next bits: the value of the code they begin with, and its length. A length of 0 is no code. */
function lookupTable(codes, longest) {
  const values = new Int16Array(1 << longest);
  const lengths = new Uint8Array(1 << longest);
  for (const [code, value] of codes) {
    const rest = longest - code.length;
    const first = parseInt(code, 2) << rest;
    values.fill(value, first, first + (1 << rest));
    lengths.fill(code.length, first, first + (1 << rest));
  }
  return { values, lengths, longest };
}

const runTable = codes =>
  lookupTable(
    [
      ...codes.split(' ').map((code, i) => [code, i < 64 ? i : (i - 63) * 64]),
      ...LONG_CODES.split(' ').map((code, i) => [code, 1792 + i * 64]),
    ],
    13,
  );
const RUNS = [runTable(WHITE_CODES), runTable(BLACK_CODES)];
const MODE_TABLE = lookupTable(Object.entries(MODES), 7);
const NONE = -1000; // no code of the table

class Bits {
  constructor(bytes) {
    this.bytes = bytes;
    this.at = 0;
    this.end = bytes.length * 8;
  }

  /** The next bits without moving on, 17 at most. After the end of the data there are only zeros. */
  peek(count) {
    let value = 0;
    const first = this.at >> 3;
    for (let i = first; i < first + 3; i++) value = (value << 8) | (this.bytes[i] ?? 0);
    return (value >> (24 - (this.at & 7) - count)) & ((1 << count) - 1);
  }

  /** The value of the next code, or NONE. */
  code({ values, lengths, longest }) {
    const next = this.peek(longest);
    if (!lengths[next]) return NONE;
    this.at += lengths[next];
    return values[next];
  }

  /** The length of a run, which can be written as several codes, or NONE. */
  run(color) {
    let length = 0;
    for (;;) {
      const part = this.code(RUNS[color]);
      if (part === NONE) return NONE;
      length += part;
      if (part < 64) return length;
    }
  }

  /** Moves behind the mark at the end of a row (eleven or more zeros and a one) when it comes next. */
  skipRowEnd() {
    if (this.peek(11)) return false;
    let at = this.at + 11;
    while (at < this.end && !this.bitAt(at)) at++;
    if (at >= this.end) return false;
    this.at = at + 1;
    return true;
  }

  bitAt(at) {
    return (this.bytes[at >> 3] >> (7 - (at & 7))) & 1;
  }

  /** Moves to the mark at the end of the next row. Returns false when there is none. */
  findRowEnd() {
    for (let zeros = 0; this.at < this.end; this.at++) {
      if (!this.bitAt(this.at)) zeros++;
      else if (zeros < 11) zeros = 0;
      else {
        this.at -= 11;
        return true;
      }
    }
    return false;
  }
}

/**
 * Reads the places in a row where the colour changes, the first one from white to black. Returns false when the
 * data makes no sense. What was read until then stays in `changes`.
 */
function readRow(bits, width, changes) {
  let at = 0;
  for (let color = 0; at < width; color ^= 1) {
    const run = bits.run(color);
    if (run === NONE) return false;
    at += run;
    changes.push(Math.min(at, width));
  }
  return at === width;
}

/** The same for a row that is told by its difference from the row above. */
function readChangedRow(bits, width, above, changes) {
  let at = 0;
  let color = 0;
  let next = 0; // in `above`
  while (at < width) {
    // The next change above, to the right and to the other colour. At the very start also right above.
    next = Math.max(0, next - 2);
    while (
      next < above.length &&
      (next % 2 !== color || (above[next] <= at && (at || changes.length)))
    )
      next++;
    const change = above[next] ?? width;
    const mode = bits.code(MODE_TABLE);
    if (mode === NONE) return false;
    if (mode === PASS) {
      at = above[next + 1] ?? width;
    } else if (mode === HORIZONTAL) {
      for (const runColor of [color, color ^ 1]) {
        const run = bits.run(runColor);
        if (run === NONE || at + run > width) return false;
        at += run;
        changes.push(at);
      }
    } else {
      const place = change + mode;
      if (place < at || place > width) return false;
      at = place;
      changes.push(at);
      color ^= 1;
    }
  }
  return true;
}

/** The changes that can be seen. A run without pixels leaves two at the same place, and those at the end do not count. */
function visible(changes, width) {
  const seen = [];
  for (const place of changes)
    if (place === seen.at(-1)) seen.pop();
    else seen.push(place);
  while (seen.at(-1) === width) seen.pop();
  return seen;
}

/** Sets the bits of the black runs in a row. */
function paintRow(changes, width, row) {
  row.fill(0);
  for (let i = 0; i < changes.length; i += 2) {
    const to = changes[i + 1] ?? width;
    for (let x = changes[i]; x < to; x++) {
      if (x % 8 === 0 && to - x >= 8) {
        row[x >> 3] = 255;
        x += 7;
      } else row[x >> 3] |= 128 >> (x & 7);
    }
  }
}

/**
 * Unpacks rows of black and white pixels, one bit each, black is 1.
 *   kind         the compression in the words of TIFF: 2 (every row starts at a byte), 3 (T.4) or 4 (T.6)
 *   isTwoWay     T.4 with rows that are told by their difference from the row above
 *   target       the rows are written here, from its start. Those that cannot be read stay white
 * Returns how many bytes of the target could be filled.
 */
export function unpackFax(bytes, target, { kind, width, isTwoWay = false }) {
  const bits = new Bits(bytes);
  const rowLength = Math.ceil(width / 8);
  const rows = Math.floor(target.length / rowLength);
  let above = [];
  let filled = 0;
  target.fill(0);
  for (let y = 0; y < rows; y++) {
    let isChanged = kind === 4;
    if (kind === 3) {
      const hasMark = bits.skipRowEnd();
      if (isTwoWay && hasMark) isChanged = !bits.bitAt(bits.at++);
      if (hasMark && !bits.peek(11)) break; // several marks in a row end the page
    }
    const changes = [];
    const isRead = isChanged
      ? readChangedRow(bits, width, above, changes)
      : readRow(bits, width, changes);
    if (isRead) {
      paintRow(changes, width, target.subarray(y * rowLength, (y + 1) * rowLength));
      above = visible(changes, width);
      filled += rowLength;
    } else if (kind !== 3 || !bits.findRowEnd()) break; // only T.4 marks where the next row begins
    if (kind === 2) bits.at = Math.ceil(bits.at / 8) * 8;
  }
  return filled;
}
