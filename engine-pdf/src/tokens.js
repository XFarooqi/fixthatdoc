// Splits drawing instructions into numbers, names, strings, lists and words. Files bend the rules in many ways, and
// every program makes something else of that. This reader does what pdf.js does, because pdf.js draws the pages on
// the screen: what the user has seen is what counts.
import { endOfText, readHex, readText, unescapeName } from './content.js';

export const END = Symbol('end of the instructions');

/** An operator, or something that is none. */
export class Word {
  constructor(text) {
    this.text = text;
  }
}

const codeOf = char => char.charCodeAt(0);
const SPACES = new Set([0, 9, 10, 12, 13, 32]);
const DELIMITERS = new Set(Array.from('()<>[]{}/%', codeOf));
const [LINE_FEED, RETURN, PERCENT, OPEN, CLOSE, SLASH, LESS, MORE, PLUS, MINUS, POINT, ZERO, NINE] =
  Array.from('\n\r%()/<>+-.09', codeOf);

const isDigit = byte => byte >= ZERO && byte <= NINE;
const isReadable = byte => byte >= 32 && byte < 128;
const isLineEnd = byte => byte === LINE_FEED || byte === RETURN;
export const isSpace = byte => byte === undefined || SPACES.has(byte);
/** Does it end a number, a name or a word? */
export const isBetween = byte => isSpace(byte) || DELIMITERS.has(byte);

const ENDS = new Map([
  ['[', ']'],
  ['<<', '>>'],
]);
const DEEPEST = 50; // lists inside lists. No instruction needs more than two
const CONSTANTS = new Map([
  ['true', true],
  ['false', false],
  ['null', null],
]);

export class TokenReader {
  /**
   * words: all operators. Some files write them without a space in between, "ETQ", and they are taken apart where a
   * known word ends. It also has the beginnings of longer words that would be taken apart otherwise.
   */
  constructor(bytes, words, at = 0) {
    this.bytes = bytes;
    this.words = words;
    this.at = at;
    this.isPlain = true; // false as soon as other programs may have read something else
  }

  /**
   * The next value or Word, or END. Values are numbers, names with their slash, Uint8Arrays for strings, arrays, Maps
   * for dictionaries, true, false and null. A bracket that is never closed swallows the rest, as in other programs.
   */
  next() {
    const open = [];
    for (;;) {
      const token = this.token();
      if (token === END) {
        if (open.length) this.isPlain = false;
        return END;
      }
      const list = open[open.length - 1];
      const text = token instanceof Word ? token.text : null;
      if (ENDS.has(text) && open.length < DEEPEST) open.push({ end: ENDS.get(text), items: [] });
      else if (list && text === list.end) {
        open.pop();
        const value = text === ']' ? list.items : this.pairs(list.items);
        if (!open.length) return value;
        open[open.length - 1].items.push(value);
      } else if (!list) return token;
      else if (text === null) list.items.push(token);
      else this.isPlain = false; // a word means nothing in a list
    }
  }

  pairs(items) {
    const map = new Map();
    let i = 0;
    while (i < items.length) {
      const key = items[i++];
      const isKey = typeof key === 'string' && i < items.length;
      if (isKey) map.set(key, items[i++]);
      else this.isPlain = false;
    }
    return map;
  }

  token() {
    this.skipSpace();
    const { bytes, at } = this;
    if (at >= bytes.length) return END;
    const byte = bytes[at];
    if (isDigit(byte) || byte === PLUS || byte === MINUS || byte === POINT) return this.number();
    if (byte === SLASH) return this.name();
    if (byte === OPEN) return this.string();
    if (byte === LESS && bytes[at + 1] !== LESS) return this.hexString();
    if (!DELIMITERS.has(byte)) return this.word();
    const isDouble = (byte === LESS || byte === MORE) && bytes[at + 1] === byte;
    this.at += isDouble ? 2 : 1;
    if (byte === CLOSE) this.isPlain = false;
    return new Word(String.fromCharCode(byte).repeat(isDouble ? 2 : 1));
  }

  skipSpace() {
    const { bytes } = this;
    while (this.at < bytes.length) {
      if (bytes[this.at] === PERCENT) {
        this.isPlain = false; // nobody sees a remark, but it can be read
        while (this.at < bytes.length && !isLineEnd(bytes[this.at])) this.at++;
      } else if (SPACES.has(bytes[this.at])) this.at++;
      else return;
    }
  }

  /** Like Adobe Reader: "--5" is -5, "1-2" is 12, "1.2.3" is 1.2 and .3, and a sign without a number is 0. */
  number() {
    const { bytes } = this;
    const sign = bytes[this.at] === MINUS ? -1 : 1;
    if (bytes[this.at] === MINUS && bytes[this.at + 1] === MINUS) {
      this.isPlain = false;
      this.at++;
    }
    if (bytes[this.at] === MINUS || bytes[this.at] === PLUS) this.at++;
    while (isLineEnd(bytes[this.at])) {
      this.isPlain = false;
      this.at++;
    }
    let digits = '';
    for (; this.at < bytes.length; this.at++) {
      const byte = bytes[this.at];
      const isPart = isDigit(byte) || (byte === POINT && !digits.includes('.'));
      if (isPart) digits += String.fromCharCode(byte);
      else if (byte === MINUS && digits) this.isPlain = false;
      else break;
    }
    if (!isBetween(bytes[this.at]) || !/\d/.test(digits)) this.isPlain = false;
    return sign * (parseFloat(digits) || 0) || 0; // never -0
  }

  name() {
    const start = ++this.at;
    while (!isBetween(this.bytes[this.at])) this.at++;
    return '/' + unescapeName(textOf(this.bytes.subarray(start, this.at)));
  }

  string() {
    const start = this.at;
    const end = endOfText(this.bytes, start);
    this.at = Math.min(this.bytes.length, end);
    if (end === Infinity) this.isPlain = false;
    return readText(this.bytes.subarray(start + 1, end - 1));
  }

  hexString() {
    const found = this.bytes.indexOf(MORE, this.at);
    const end = found < 0 ? this.bytes.length : found;
    const digits = this.bytes.subarray(this.at + 1, end);
    this.at = end + 1;
    if (found < 0 || /[^0-9a-f\s\0]/i.test(textOf(digits))) this.isPlain = false;
    return readHex(digits);
  }

  word() {
    const { bytes, words } = this;
    const first = bytes[this.at++];
    let text = String.fromCharCode(first);
    if (!isReadable(first) && isReadable(bytes[this.at])) return new Word(text); // a stray byte
    while (!isBetween(bytes[this.at])) {
      const longer = text + String.fromCharCode(bytes[this.at]);
      if (words.has(text) && !words.has(longer)) {
        this.isPlain = false;
        break;
      }
      text = longer;
      this.at++;
    }
    return CONSTANTS.has(text) ? CONSTANTS.get(text) : new Word(text);
  }
}

/** Bytes as characters, one for each. In pieces, because a call can only have so many arguments. */
export function textOf(bytes) {
  let text = '';
  for (let at = 0; at < bytes.length; at += 8192)
    text += String.fromCharCode(...bytes.subarray(at, at + 8192));
  return text;
}
