// Packs coefficients into a JPEG file, with the shortest Huffman codes for this picture. See jpeg-read.js for what
// coefficients and a frame are.
import { concat, pbe16 } from './bytes.js';
import { BLOCK, forBlocksOf, ZIGZAG } from './jpeg-read.js';
import { MARKER, segment } from './jpeg.js';

const DC = 0; // kinds of codes
const AC = 1;
const LONGEST_CODE = 16;
const ALL = -1; // channels

/* ---------- Huffman codes ---------- */

/**
 * How long the code of each value should be, when it occurs as often as `counts` says (ITU T.81, annex K.2). Place 256
 * stands for a value that never occurs. It gets the longest code, which consists of ones only and is not allowed.
 */
function codeLengths(counts) {
  const lengths = new Uint8Array(257);
  const nextInGroup = new Int16Array(257).fill(-1);
  const weights = new Float64Array(257);
  weights.set(counts);
  weights[256] = 1;

  const lightest = except => {
    let found = -1;
    weights.forEach((weight, i) => {
      if (weight && i !== except && (found < 0 || weight <= weights[found])) found = i;
    });
    return found;
  };
  /** Makes the codes of a group one bit longer. Returns the last member. */
  const lengthen = first => {
    let member = first;
    lengths[member]++;
    while (nextInGroup[member] >= 0) {
      member = nextInGroup[member];
      lengths[member]++;
    }
    return member;
  };

  for (;;) {
    const first = lightest();
    const second = lightest(first);
    if (second < 0) return lengths;
    weights[first] += weights[second];
    weights[second] = 0;
    nextInGroup[lengthen(first)] = second;
    lengthen(second);
  }
}

/** How many codes of each length there are, after those that are too long were made shorter. */
function limitedCounts(lengths) {
  const counts = new Uint16Array(33);
  for (const length of lengths) if (length) counts[length]++;
  for (let length = 32; length > LONGEST_CODE; length--)
    while (counts[length] > 0) {
      let shorter = length - 2;
      while (!counts[shorter]) shorter--;
      counts[length] -= 2;
      counts[length - 1]++;
      counts[shorter + 1] += 2;
      counts[shorter]--;
    }
  let longest = LONGEST_CODE;
  while (!counts[longest]) longest--;
  counts[longest]--; // the one that is not allowed
  return counts;
}

/** The best codes for values from 0 to 255. counts: how often each one occurs */
function bestCodes(counts) {
  const wanted = codeLengths(counts);
  const perLength = limitedCounts(wanted);
  const values = Array.from(counts.keys())
    .filter(value => wanted[value])
    .sort((a, b) => wanted[a] - wanted[b] || a - b);
  const codes = new Uint16Array(256);
  const lengths = new Uint8Array(256);
  let code = 0;
  let next = 0;
  for (let length = 1; length <= LONGEST_CODE; length++) {
    for (let n = 0; n < perLength[length]; n++) {
      codes[values[next]] = code;
      lengths[values[next]] = length;
      code++;
      next++;
    }
    code <<= 1;
  }
  return {
    perLength: Uint8Array.from(perLength.subarray(1, LONGEST_CODE + 1)),
    values,
    codes,
    lengths,
  };
}

/* ---------- where codes and bits go ---------- */

/** Only counts how often each value gets a code. */
class Counter {
  constructor() {
    this.counts = [[], []]; // for each kind and table
  }

  code(kind, table, value) {
    this.counts[kind][table] ||= new Float64Array(256);
    this.counts[kind][table][value]++;
  }

  bits() {}
}

/** Writes codes and bits one after the other. tables: the result of bestCodes() for each kind and table */
class BitWriter {
  constructor(tables) {
    this.tables = tables;
    this.bytes = new Uint8Array(1 << 20);
    this.length = 0;
    this.held = 0; // bits that do not fill a byte yet
    this.heldCount = 0;
  }

  code(kind, table, value) {
    const { codes, lengths } = this.tables[kind][table];
    this.bits(codes[value], lengths[value]);
  }

  bits(value, count) {
    if (!count) return;
    this.held = (this.held << count) | (value & ((1 << count) - 1));
    this.heldCount += count;
    while (this.heldCount >= 8) {
      this.heldCount -= 8;
      this.byte((this.held >> this.heldCount) & 255);
    }
    this.held &= (1 << this.heldCount) - 1;
  }

  byte(value) {
    if (this.length + 2 > this.bytes.length) {
      const larger = new Uint8Array(this.bytes.length * 2);
      larger.set(this.bytes);
      this.bytes = larger;
    }
    this.bytes[this.length++] = value;
    if (value === 255) this.bytes[this.length++] = 0; // without it, a marker would start here
  }

  finish() {
    if (this.heldCount) this.bits(127, 8 - this.heldCount);
    return this.bytes.slice(0, this.length);
  }
}

/* ---------- scans ---------- */

const bitsFor = value => 32 - Math.clz32(Math.abs(value));

/** Sends the blocks of one scan to a Counter or a BitWriter. ScanReader in jpeg-read.js is the opposite of it. */
class ScanWriter {
  constructor(target, { first, last, shift, isRefinement }) {
    Object.assign(this, { target, first, last, shift, isRefinement });
    this.emptyBlocks = 0; // how many of the blocks before have nothing more in this scan
    this.waiting = []; // bits that come after the code for the empty blocks
  }

  block(channel, at, table) {
    if (this.first === 0) {
      if (this.isRefinement) this.target.bits((channel.coefficients[at] >> this.shift) & 1, 1);
      else this.dc(channel, at, table);
    }
    if (this.last === 0) return;
    if (this.isRefinement) this.refineAc(channel, at);
    else this.ac(channel, at, table);
  }

  number(value, length) {
    if (length) this.target.bits(value < 0 ? value + (1 << length) - 1 : value, length);
  }

  eachBit(bits) {
    for (const bit of bits) this.target.bits(bit, 1);
  }

  /** Only the difference to the block before is written. */
  dc(channel, at, table) {
    const value = channel.coefficients[at] >> this.shift;
    const difference = value - channel.lastDc;
    channel.lastDc = value;
    const length = bitsFor(difference);
    this.target.code(DC, table, length);
    this.number(difference, length);
  }

  ac({ coefficients }, at, table) {
    const { target, shift } = this;
    const isProgressive = this.first > 0;
    let zeros = 0;
    for (let i = this.first || 1; i <= this.last; i++) {
      const full = coefficients[at + ZIGZAG[i]];
      const value = full < 0 ? -(-full >> shift) : full >> shift;
      if (!value) {
        zeros++;
        continue;
      }
      if (this.emptyBlocks) this.finishEmptyBlocks();
      for (; zeros > 15; zeros -= 16) target.code(AC, table, 0xf0);
      const length = bitsFor(value);
      target.code(AC, table, (zeros << 4) | length);
      this.number(value, length);
      zeros = 0;
    }
    if (!zeros) return;
    if (isProgressive) this.addEmptyBlock([]);
    else target.code(AC, table, 0);
  }

  /**
   * One more bit for each coefficient. One that was zero so far gets a code. The bits for those before it, which were not
   * zero, come after that code.
   */
  refineAc({ coefficients }, at) {
    const { target, shift, first, last } = this;
    const sizeAt = i => Math.abs(coefficients[at + ZIGZAG[i]]) >> shift;
    let lastNew = last;
    while (lastNew >= first && sizeAt(lastNew) !== 1) lastNew--;
    let zeros = 0;
    let old = []; // bits of coefficients that were not zero before
    const sendCode = value => {
      this.finishEmptyBlocks();
      target.code(AC, 0, value);
    };
    for (let i = first; i <= last; i++) {
      const size = sizeAt(i);
      if (!size) {
        zeros++;
        continue;
      }
      for (; zeros > 15 && i <= lastNew; zeros -= 16) {
        sendCode(0xf0);
        this.eachBit(old);
        old = [];
      }
      if (size > 1) {
        old.push(size & 1);
        continue;
      }
      sendCode((zeros << 4) | 1);
      target.bits(coefficients[at + ZIGZAG[i]] < 0 ? 0 : 1, 1);
      this.eachBit(old);
      old = [];
      zeros = 0;
    }
    if (zeros || old.length) this.addEmptyBlock(old);
  }

  addEmptyBlock(bits) {
    this.emptyBlocks++;
    this.waiting.push(...bits);
    if (this.emptyBlocks === 32767 || this.waiting.length > 900) this.finishEmptyBlocks();
  }

  finishEmptyBlocks() {
    if (!this.emptyBlocks) return;
    const length = bitsFor(this.emptyBlocks) - 1;
    this.target.code(AC, 0, length << 4);
    this.target.bits(this.emptyBlocks, length);
    this.emptyBlocks = 0;
    this.eachBit(this.waiting);
    this.waiting = [];
  }
}

/** Sends all blocks of a scan to a Counter or a BitWriter, in the order of the file. */
function sendScan(target, frame, channels, scan, tableOf) {
  const writer = new ScanWriter(target, scan);
  const sendBlock = (channel, at) => writer.block(channel, at, tableOf(channel));
  for (const channel of channels) channel.lastDc = 0;
  if (channels.length === 1) {
    const [channel] = channels;
    for (let y = 0; y < channel.blocksY; y++)
      for (let x = 0; x < channel.blocksX; x++)
        sendBlock(channel, (y * channel.storedX + x) * BLOCK);
  } else {
    const units = frame.unitsX * frame.unitsY;
    for (let unit = 0; unit < units; unit++) forBlocksOf(unit, frame, channels, sendBlock);
  }
  writer.finishEmptyBlocks();
}

/** A scan with the codes it needs: a first walk through the blocks counts, and the second one writes. */
function encodeScan(frame, scan) {
  const { first, last, shift, isRefinement } = scan;
  const channels = scan.channel === ALL ? frame.channels : [frame.channels[scan.channel]];
  const hasDc = first === 0;
  // The colours share their codes, which differ from those for the brightness. Four channels are printing colours.
  const isColor = channel => channel !== frame.channels[0] && frame.channels.length !== 4;
  const tableOf = channel => (hasDc && isColor(channel) ? 1 : 0);

  const counter = new Counter();
  sendScan(counter, frame, channels, scan, tableOf);
  const tables = counter.counts.map(ofKind => ofKind.map(counts => bestCodes(counts)));
  const writer = new BitWriter(tables);
  sendScan(writer, frame, channels, scan, tableOf);

  const codeSegments = tables.flatMap((ofKind, kind) =>
    ofKind.map(({ perLength, values }, number) =>
      segment(MARKER.CODES, concat([(kind << 4) | number], perLength, values)),
    ),
  );
  const tableNumbers = channel => (tableOf(channel) << 4) | (last ? tableOf(channel) : 0);
  const header = [
    channels.length,
    ...channels.flatMap(channel => [channel.id, tableNumbers(channel)]),
    first,
    last,
    ((isRefinement ? shift + 1 : 0) << 4) | shift,
  ];
  return concat(codeSegments, segment(MARKER.SCAN, header), writer.finish());
}

/* ---------- files ---------- */

/** The coefficients from `first` to `last` of a channel, without their lowest `shift` bits, or the next one of these bits. */
const part = (channel, first, last, shift) => ({
  channel,
  first,
  last,
  shift,
  isRefinement: false,
});
const nextBit = (channel, first, last, shift) => ({
  channel,
  first,
  last,
  shift,
  isRefinement: true,
});

const BASELINE = [part(ALL, 0, 63, 0)];
/** The scans of a progressive file in the order that libjpeg uses. The most important parts of the picture come first. */
const PROGRESSIVE_COLOR = [
  part(ALL, 0, 0, 1),
  part(0, 1, 5, 2),
  part(2, 1, 63, 1),
  part(1, 1, 63, 1),
  part(0, 6, 63, 2),
  nextBit(0, 1, 63, 1),
  nextBit(ALL, 0, 0, 0),
  nextBit(2, 1, 63, 0),
  nextBit(1, 1, 63, 0),
  nextBit(0, 1, 63, 0),
];
function progressiveScans(channelCount) {
  if (channelCount === 3) return PROGRESSIVE_COLOR;
  const channels = [...Array(channelCount).keys()];
  return [
    part(ALL, 0, 0, 1),
    ...channels.map(channel => part(channel, 1, 5, 2)),
    ...channels.map(channel => part(channel, 6, 63, 2)),
    ...channels.map(channel => nextBit(channel, 1, 63, 1)),
    nextBit(ALL, 0, 0, 0),
    ...channels.map(channel => nextBit(channel, 1, 63, 0)),
  ];
}

function factorSegment(factors, number) {
  const isWide = factors.some(factor => factor > 255);
  const inOrder = Array.from(ZIGZAG, place => factors[place]);
  const data = isWide ? inOrder.flatMap(factor => [...pbe16(factor)]) : inOrder;
  return segment(MARKER.FACTORS, [isWide ? 16 | number : number, ...data]);
}

/** A JPEG file with these coefficients. head: segments with details that come first, for example a colour profile. */
export function writeJpeg(frame, { progressive = true, head = [] } = {}) {
  const { width, height, channels } = frame;
  // Channels with the same factors share them in the file.
  const allFactors = [
    ...new Map(channels.map(({ factors }) => [String(factors), factors])).values(),
  ];
  const tableOf = ({ factors }) =>
    allFactors.findIndex(others => String(others) === String(factors));
  const isWide = allFactors.some(factors => factors.some(factor => factor > 255));
  const usual = isWide ? MARKER.EXTENDED : MARKER.BASELINE;
  const frameHeader = [
    8, // bits
    ...pbe16(height),
    ...pbe16(width),
    channels.length,
    ...channels.flatMap(channel => [
      channel.id,
      (channel.samplingX << 4) | channel.samplingY,
      tableOf(channel),
    ]),
  ];
  const scans = progressive ? progressiveScans(channels.length) : BASELINE;
  return concat(
    [0xff, MARKER.START],
    head,
    allFactors.map(factorSegment),
    segment(progressive ? MARKER.PROGRESSIVE : usual, frameHeader),
    scans.map(scan => encodeScan(frame, scan)),
    [0xff, MARKER.END],
  );
}
