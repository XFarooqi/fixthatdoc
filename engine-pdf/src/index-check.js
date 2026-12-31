// The index of a PDF says where each object begins. The library that changes files does without it, but the one that
// shows pages believes it, and stops in the middle of a document where it is wrong. That happens, for example, when
// someone has changed the file in a text editor. So the index is checked when a file is opened.
import { PDFObjectParser } from '@cantoo/pdf-lib';
import { N, numbers, PDFNumber, PDFRawStream, streamBytes } from './doc.js';

const LAST_LINES = 2048; // bytes at the end of a file, where the place of the index is written
const TRAILER = 4096; // bytes that are searched for what follows a table

const isDigit = byte => byte >= 48 && byte <= 57;
const isSpace = byte => byte === 32 || (byte >= 9 && byte <= 13) || byte === 0;

/** Reads words and numbers from a place in the file. */
class Reader {
  constructor(bytes, position) {
    this.bytes = bytes;
    this.position = position;
  }

  skipSpace() {
    while (isSpace(this.bytes[this.position])) this.position++;
  }

  /** The number at this place, or NaN. */
  number() {
    this.skipSpace();
    const start = this.position;
    let value = 0;
    while (isDigit(this.bytes[this.position]))
      value = value * 10 + this.bytes[this.position++] - 48;
    return this.position > start ? value : NaN;
  }

  /** Is this word here? Then goes on behind it. */
  has(word) {
    this.skipSpace();
    for (let i = 0; i < word.length; i++)
      if (this.bytes[this.position + i] !== word.charCodeAt(i)) return false;
    this.position += word.length;
    return true;
  }

  text(length) {
    const part = this.bytes.subarray(this.position, this.position + length);
    return new TextDecoder('latin1').decode(part);
  }
}

/** false also when the index has a form that is not known here. Then the file is just written anew for nothing. */
export function isIndexRight(bytes, context) {
  const seen = new Set();
  const waiting = [placeOfIndex(bytes)];
  while (waiting.length) {
    const place = waiting.pop();
    if (seen.has(place)) continue;
    seen.add(place);
    const reader = new Reader(bytes, place);
    const older = reader.has('xref') ? checkTable(reader) : checkStream(reader, context);
    if (!older) return false;
    waiting.push(...older);
  }
  return true;
}

function placeOfIndex(bytes) {
  const start = Math.max(0, bytes.length - LAST_LINES);
  const end = new Reader(bytes, start).text(LAST_LINES);
  return Number(/startxref\s+(\d+)\D*$/.exec(end)?.[1] ?? NaN);
}

function hasObject(bytes, place, number, generation) {
  const reader = new Reader(bytes, place);
  return reader.number() === number && reader.number() === generation && reader.has('obj');
}

/** Checks a table. Returns the places of older parts of the index, or null when something is wrong. */
function checkTable(reader) {
  while (!reader.has('trailer')) {
    const first = reader.number();
    const count = reader.number();
    if (Number.isNaN(first + count)) return null;
    for (let i = 0; i < count; i++) {
      const place = reader.number();
      const generation = reader.number();
      if (reader.has('f')) continue;
      if (!reader.has('n')) return null;
      if (place === 0) continue; // macOS writes this for objects that it did not use
      if (!hasObject(reader.bytes, place, first + i, generation)) return null;
    }
  }
  const [trailer] = reader.text(TRAILER).split('startxref');
  return [...trailer.matchAll(/\/(?:Prev|XRefStm)\s+(\d+)/g)].map(([, place]) => Number(place));
}

/** The same for an index that is packed into a stream. */
function checkStream(reader, context) {
  if (Number.isNaN(reader.number() + reader.number()) || !reader.has('obj')) return null;
  const { bytes } = reader;
  const stream = PDFObjectParser.forBytes(bytes.subarray(reader.position), context).parseObject();
  const entries = stream instanceof PDFRawStream && streamBytes(stream);
  const widths = entries && numbers(stream.dict.lookup(N('W')));
  if (widths?.length !== 3) return null;
  const size = stream.dict.lookup(N('Size'))?.asNumber?.();
  const ranges = stream.dict.has(N('Index')) ? numbers(stream.dict.lookup(N('Index'))) : [0, size];
  let position = 0;
  const field = (width, usual) => {
    if (!width) return usual;
    let value = 0;
    for (let i = 0; i < width; i++) value = value * 256 + entries[position++];
    return value;
  };
  for (let range = 0; range < ranges.length; range += 2)
    for (let i = 0; i < ranges[range + 1]; i++) {
      const kind = field(widths[0], 1);
      const place = field(widths[1], 0);
      const generation = field(widths[2], 0);
      if (position > entries.length) return null;
      if (kind === 1 && !hasObject(bytes, place, ranges[range] + i, generation)) return null;
    }
  const older = stream.dict.lookup(N('Prev'));
  return older instanceof PDFNumber ? [older.asNumber()] : [];
}
