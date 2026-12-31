// Reads animated GIF files: every frame as a complete picture, with the time it is shown. Browsers can do the same,
// but not the oldest ones that the app supports.
import { ascii, u8 } from './bytes.js';
import { unpackLzw } from './lzw.js';

const EXTENSION = 0x21; // the first byte of a part of the file
const FRAME = 0x2c;
const GRAPHIC_CONTROL = 0xf9; // kinds of extensions
const APPLICATION = 0xff;
const CLEAR_AREA = 2; // what happens to a frame before the next one is drawn
const BRING_BACK = 3;
const DEFAULT_DELAY = 100; // milliseconds, for frames without a time, as in browsers

class Reader {
  constructor(bytes) {
    this.bytes = bytes;
    this.at = 0;
  }

  get isAtEnd() {
    return this.at >= this.bytes.length;
  }

  byte() {
    return this.bytes[this.at++] ?? 0;
  }

  word() {
    return this.byte() | (this.byte() << 8);
  }

  take(count) {
    this.at += count;
    return this.bytes.subarray(this.at - count, this.at);
  }

  /** Data comes in blocks of up to 255 bytes. Each has its length in front of it, and an empty one ends the list. */
  blocks() {
    const list = [];
    for (let length = this.byte(); length; length = this.byte()) list.push(this.take(length));
    return list;
  }

  /** The colours that belong to flags with their number. */
  palette(flags) {
    return flags & 128 ? this.take(3 << ((flags & 7) + 1)) : null;
  }
}

function join(blocks) {
  const joined = new Uint8Array(blocks.reduce((sum, block) => sum + block.length, 0));
  let at = 0;
  for (const block of blocks) {
    joined.set(block, at);
    at += block.length;
  }
  return joined;
}

/** In which order the rows of a frame are stored. */
function rowOrder(height, isInterlaced) {
  const rows = Array.from({ length: height }, (_, y) => y);
  if (!isInterlaced) return rows;
  const every = (step, start) => rows.filter(y => y % step === start);
  return [...every(8, 0), ...every(8, 4), ...every(4, 2), ...every(2, 1)];
}

/** Draws a frame on the picture so far. Returns whether all of its pixels were there. */
function draw(picture, { left, top, width, height, colors, transparent, ...frame }) {
  const isFarTooLarge = width * height > 4 * picture.width * picture.height; // the size is damaged
  const count = isFarTooLarge ? 0 : width * height;
  const pixels = new Uint8Array(count);
  const filled = unpackLzw(join(frame.data), pixels, { minimum: frame.minimum });
  const order = rowOrder(height, frame.isInterlaced);
  const visible = Math.min(width, picture.width - left);
  for (let row = 0, start = 0; start < filled; row++, start += width) {
    const y = top + order[row];
    if (y >= picture.height) continue;
    let to = (y * picture.width + left) * 4;
    for (let i = start; i < start + visible && i < filled; i++, to += 4) {
      const color = pixels[i];
      if (color === transparent) continue;
      picture.data[to] = colors[color * 3];
      picture.data[to + 1] = colors[color * 3 + 1];
      picture.data[to + 2] = colors[color * 3 + 2];
      picture.data[to + 3] = 255;
    }
  }
  return filled === width * height;
}

/** Takes a frame away again, when it says so. */
function dispose(picture, { left, top, width, height, disposal }, before) {
  if (disposal === BRING_BACK && before) picture.data.set(before);
  if (disposal !== CLEAR_AREA) return;
  const right = Math.min(left + width, picture.width);
  for (let y = top; y < Math.min(top + height, picture.height); y++)
    picture.data.fill(0, (y * picture.width + left) * 4, (y * picture.width + right) * 4);
}

function readControl([data = []]) {
  const [flags = 0, low = 0, high = 0, transparent = 0] = data;
  return {
    disposal: (flags >> 2) & 7,
    transparent: flags & 1 ? transparent : -1,
    delay: (low | (high << 8)) * 10,
  };
}

/** How often the animation plays: 0 for ever. null when the extension says something else. */
function readLoop([name = [], data = []]) {
  const isLoop = /^(NETSCAPE|ANIMEXTS)/.test(ascii(name, 0, name.length)) && data[0] === 1;
  return isLoop ? data[1] | (data[2] << 8) : null;
}

/** The parts at the start of a file: its size and the colours for all frames. */
function readStart(reader) {
  if (ascii(reader.take(6), 0, 3) !== 'GIF') throw new Error('Not a GIF');
  const width = reader.word();
  const height = reader.word();
  if (!width || !height) throw new Error('This GIF does not say how large it is');
  const flags = reader.byte();
  reader.take(2); // the background colour and the shape of the pixels, which no program uses
  return { width, height, commonColors: reader.palette(flags) };
}

/** Size, and whether there is more than one frame. No pixel is unpacked for this. */
export function info(bytes) {
  const reader = new Reader(u8(bytes));
  const { width, height } = readStart(reader);
  let frames = 0;
  while (!reader.isAtEnd && frames < 2) {
    const part = reader.byte();
    if (part === EXTENSION) reader.byte();
    else if (part === FRAME) {
      frames++;
      reader.take(8); // place and size
      reader.palette(reader.byte());
      reader.byte();
    } else break;
    reader.blocks();
  }
  return { format: 'gif', width, height, animated: frames > 1 };
}

/**
 * All frames of a GIF file: { frames: [{ data, width, height, delay }], loop, width, height, isDamaged }.
 * limit: the most bytes that the pixels of all frames may take. Returns null when they need more.
 */
export function decodeFrames(bytes, limit = Infinity) {
  const reader = new Reader(u8(bytes));
  const { width, height, commonColors } = readStart(reader);
  const picture = { data: new Uint8ClampedArray(width * height * 4), width, height };
  const frames = [];
  let loop = 1;
  let isDamaged = false;
  let control = readControl([]);
  let last = null;
  let before = null; // the picture before the last frame that has to be taken away again
  while (!reader.isAtEnd) {
    const part = reader.byte();
    if (part === EXTENSION) {
      const kind = reader.byte();
      const blocks = reader.blocks();
      if (kind === GRAPHIC_CONTROL) control = readControl(blocks);
      if (kind === APPLICATION) loop = readLoop(blocks) ?? loop;
      continue;
    }
    if (part !== FRAME) break;
    if ((frames.length + 1) * picture.data.length > limit) return null;
    const frame = {
      ...control,
      left: reader.word(),
      top: reader.word(),
      width: reader.word(),
      height: reader.word(),
    };
    const frameFlags = reader.byte();
    frame.isInterlaced = Boolean(frameFlags & 64);
    frame.colors = reader.palette(frameFlags) || commonColors || [];
    frame.minimum = reader.byte();
    frame.data = reader.blocks();
    if (last) dispose(picture, last, before);
    if (frame.disposal === BRING_BACK) before = picture.data.slice();
    if (!draw(picture, frame)) isDamaged = true;
    frames.push({ data: picture.data.slice(), width, height, delay: frame.delay || DEFAULT_DELAY });
    last = frame;
    control = readControl([]);
  }
  return { frames, loop, width, height, isDamaged };
}
