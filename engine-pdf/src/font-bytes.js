// Reading and writing the numbers in font programs. A font can be damaged or made to do harm, so every position
// is checked before it is used.

/** A font that cannot be rebuilt with certainty. It stays as it is; the message completes "..., because". */
export class CannotRebuild extends Error {
  constructor(message = 'the data is damaged or of a rare kind') {
    super(message);
    this.name = 'CannotRebuild';
  }
}

/** Reads numbers with the highest byte first, as in all font programs. */
export class Reader {
  constructor(bytes, at = 0) {
    this.bytes = bytes;
    this.at = at;
  }

  /** The next bytes. They are not copied. */
  take(length) {
    const { at } = this;
    if (!(length >= 0) || !(at >= 0) || at + length > this.bytes.length) throw new CannotRebuild();
    this.at += length;
    return this.bytes.subarray(at, at + length);
  }

  number(length) {
    let value = 0;
    for (const byte of this.take(length)) value = value * 256 + byte;
    return value;
  }

  u8() {
    return this.number(1);
  }
  u16() {
    return this.number(2);
  }
  u32() {
    return this.number(4);
  }
  i16() {
    return (this.number(2) << 16) >> 16;
  }

  /** Several things of the same kind. read: a function, or the name of one of the methods above. */
  list(count, read) {
    if (count > this.bytes.length) throw new CannotRebuild();
    return Array.from({ length: count }, typeof read === 'string' ? () => this[read]() : read);
  }
}

export class Writer {
  bytes = [];

  get length() {
    return this.bytes.length;
  }

  add(bytes) {
    for (const byte of bytes) this.bytes.push(byte);
    return this;
  }

  /** Negative numbers come out as readers expect them. */
  number(value, length) {
    for (let shift = length - 1; shift >= 0; shift--)
      this.bytes.push(Math.floor(value / 256 ** shift) & 255);
    return this;
  }

  u8(value) {
    return this.number(value, 1);
  }
  u16(...values) {
    for (const value of values) this.number(value, 2);
    return this;
  }
  u32(value) {
    return this.number(value, 4);
  }

  /** Zeros up to the next multiple of `size`. */
  pad(size) {
    while (this.bytes.length % size) this.bytes.push(0);
    return this;
  }

  done() {
    return Uint8Array.from(this.bytes);
  }
}

export const latin = bytes => {
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return text;
};

export const latinBytes = text => Uint8Array.from(text, char => char.charCodeAt(0));
