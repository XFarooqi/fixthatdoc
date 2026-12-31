// Reads single letters of a Type 1 font program, see Adobe's "Type 1 Font Format". It is a program in the
// language PostScript, half of it encrypted. Only what fonts usually look like is understood, the rest is refused.
// font-type1-write.js puts the letters into a new font.
import { boxWithAccent } from './font-box.js';
import { CannotRebuild, Reader, latin } from './font-bytes.js';
import { Pen } from './font-charstrings.js';
import { STANDARD } from './glyph-names.js';
import { PostScript } from './font-postscript.js';

const KEY_OF_PROGRAM = 55665;
const KEY_OF_LETTER = 4330;
const DEEPEST = 10; // pieces inside pieces
const HINTS =
  /^\/(BlueValues|OtherBlues|FamilyBlues|FamilyOtherBlues|BlueScale|BlueShift|BlueFuzz|StdHW|StdVW|StemSnapH|StemSnapV|ForceBold|LanguageGroup|ExpansionFactor|RndStemUp|OtherSubrs)$/;
/** Fonts with several weights in one, and fonts with a second set of widths. */
const RARE = /^\/(WeightVector|Blend|BlendDesignMap|Metrics|Metrics2|CDevProc)$/;

export class Type1 {
  isPart = false; // Does the name of the font say that it holds only some letters?
  #letters = new Map();

  constructor(bytes) {
    const { clear, secret } = halves(withoutSegments(bytes));
    Object.assign(this, readClear(clear), readSecret(secret));
  }

  has = glyph => this.charstrings.has(glyph);

  /** Glyphs have no numbers here, only names. */
  glyphOfName = name => (this.has(name) ? name : -1);
  nameOf = glyph => glyph;
  glyphs = () => [...this.charstrings.keys()];

  /**
   * The drawing of a letter: { width, box, accents, shift, look, calls }. look is the drawing with all shared pieces
   * in place; calls are the numbers in it that stand for shared pieces: [{ owner, from, to, piece }], where owner is
   * the name of a letter or the number of a piece. shift: how far the accent is moved.
   */
  letter(glyph) {
    if (!this.has(glyph)) throw new CannotRebuild();
    if (!this.#letters.has(glyph)) this.#letters.set(glyph, new Drawing(this).follow(glyph));
    return this.#letters.get(glyph);
  }

  partsOf(glyph) {
    const { accents } = this.letter(glyph);
    const parts = (accents || []).map(code => STANDARD[code]);
    if (!parts.every(this.has)) throw new CannotRebuild();
    return parts;
  }

  shape(glyph) {
    const parts = this.partsOf(glyph).map(part => this.letter(part).look);
    const { matrix, paintType, strokeWidth } = this;
    return [matrix.join(' '), paintType, strokeWidth, this.letter(glyph).look, ...parts].join('|');
  }

  box(glyph) {
    const { box, accents, shift } = this.letter(glyph);
    if (!accents) return box;
    const [letter, accent] = this.partsOf(glyph).map(part => this.letter(part).box);
    return boxWithAccent(letter, accent, shift);
  }

  encoding() {
    return this.names ?? STANDARD.map(name => (this.has(name) ? name : undefined));
  }
}

/* ---------- the file ---------- */

/** Fonts for Windows are cut into segments with a header of six bytes each. */
function withoutSegments(bytes) {
  if (bytes[0] !== 128) return bytes;
  const parts = [];
  const reader = new Reader(bytes);
  while (reader.at < bytes.length && reader.u8() === 128 && reader.u8() < 3) {
    const [a, b, c, d] = reader.take(4);
    parts.push(...reader.take(a + b * 256 + c * 65536 + d * 2 ** 24));
  }
  return Uint8Array.from(parts);
}

function halves(bytes) {
  const text = latin(bytes);
  const at = text.indexOf('eexec');
  if (!text.startsWith('%!') || at < 0) throw new CannotRebuild();
  let from = at + 'eexec'.length;
  while (/[ \t\r\n]/.test(text[from])) from++;
  let secret = bytes.subarray(from);
  if (/^[\da-f\s]{4}/i.test(text.slice(from, from + 4))) {
    const digits = text.slice(from).replace(/[^\da-f]/gi, '');
    secret = Uint8Array.from(digits.match(/../g) || [], pair => parseInt(pair, 16));
  }
  return { clear: bytes.subarray(0, at), secret: decrypted(secret, KEY_OF_PROGRAM, 4) };
}

/** skipped: the first bytes are only there to make the rest harder to guess. */
function decrypted(bytes, key, skipped) {
  let state = key;
  const plain = bytes.map(byte => {
    const value = byte ^ (state >> 8);
    state = ((byte + state) * 52845 + 22719) & 65535;
    return value;
  });
  return plain.subarray(skipped);
}

/** The first half: how letters are measured, and which code shows which of them. */
function readClear(bytes) {
  const found = {
    matrix: [0.001, 0, 0, 0.001, 0, 0],
    ownBox: null, // the one that the font names for all its letters
    paintType: 0,
    strokeWidth: 0,
    names: null,
  };
  const code = new PostScript(bytes);
  for (let word = code.next(); word; word = code.next()) {
    if (RARE.test(word)) throw new CannotRebuild();
    if (word === '/FontMatrix') found.matrix = code.numbers();
    else if (word === '/FontBBox') found.ownBox = code.numbers();
    else if (word === '/PaintType') found.paintType = Number(code.next());
    else if (word === '/StrokeWidth') found.strokeWidth = Number(code.next());
    // Some fonts begin with a question to the printer, in which this name is not followed by a number.
    else if (word === '/FontType' && /^(0|[2-9]|\d\d+)$/.test(code.next()))
      throw new CannotRebuild();
    else if (word === '/Encoding') found.names = readEncoding(code);
  }
  if (found.matrix.length !== 6 || !found.matrix.every(Number.isFinite)) throw new CannotRebuild();
  if (![found.paintType, found.strokeWidth].every(Number.isFinite)) throw new CannotRebuild();
  return found;
}

/** Names by code, or null for the standard encoding. */
function readEncoding(code) {
  const first = code.next();
  if (first === 'StandardEncoding') return null;
  if (first !== '256' || code.next() !== 'array') throw new CannotRebuild();
  const names = Array(256).fill(undefined);
  for (let word = code.next(); word !== 'def'; word = code.next()) {
    if (word === null) throw new CannotRebuild();
    if (word !== 'dup') continue;
    const number = code.next();
    const [, base, digits] = /^(\d+)#(\w+)$/.exec(number) || [null, 10, number];
    const name = code.next();
    if (!/^\/./.test(name)) throw new CannotRebuild();
    names[parseInt(digits, base) & 255] = name.slice(1);
  }
  return names.map(name => (name === '.notdef' ? undefined : name));
}

/** The second half: hints, shared pieces and letters. */
function readSecret(bytes) {
  const found = { hints: new Map(), pieces: new Map(), charstrings: new Map() };
  const code = new PostScript(bytes);
  let skipped = 4;
  // What stands after "closefile" is not text any more.
  for (let word = code.next(); word && word !== 'closefile'; word = code.next()) {
    if (RARE.test(word)) throw new CannotRebuild();
    if (word === '/lenIV') skipped = Number(code.next());
    else if (HINTS.test(word)) found.hints.set(word, code.value());
    else if (word === '/Subrs') readPieces(code, found.pieces);
    else if (word === '/CharStrings') readLetters(code, found.charstrings);
  }
  if (!found.charstrings.size || !(skipped >= -1 && skipped < 256)) throw new CannotRebuild();
  if (skipped >= 0)
    for (const list of [found.pieces, found.charstrings])
      for (const [key, data] of list) list.set(key, decrypted(data, KEY_OF_LETTER, skipped));
  return found;
}

/** "/Subrs 5 array", then "dup 0 15 RD ~ NP" for each piece. */
function readPieces(code, pieces) {
  if (pieces.size) throw new CannotRebuild(); // two sets of pieces, for printers of different kinds
  code.next();
  if (code.next() !== 'array') return; // "[]", there are none
  for (let word = code.next(); word; word = code.next()) {
    if (word === 'dup') pieces.set(Number(code.next()), code.binary());
    else if (/^(def|ND|\|-)$/.test(word)) return;
    else if (word.startsWith('/')) {
      code.back(word);
      return;
    }
  }
  throw new CannotRebuild();
}

/** "/CharStrings 40 dict dup begin", then "/A 80 RD ~ ND" for each letter, then "end". */
function readLetters(code, letters) {
  if (letters.size) throw new CannotRebuild();
  for (let word = code.next(); word !== 'end'; word = code.next()) {
    if (word === null) throw new CannotRebuild();
    if (word.startsWith('/')) letters.set(word.slice(1), code.binary());
  }
}

/* ---------- drawings ---------- */

const STEMS = { 1: 'hstem', 3: 'vstem' };
const ESCAPED_HINTS = { 0: 'dotsection', 1: 'vstem3', 2: 'hstem3' };
const PATHS = {
  4: (pen, [dy]) => pen.move(0, dy),
  5: (pen, [dx, dy]) => pen.line(dx, dy),
  6: (pen, [dx]) => pen.line(dx, 0),
  7: (pen, [dy]) => pen.line(0, dy),
  8: (pen, values) => pen.curve(...values),
  9: () => {}, // closepath
  21: (pen, [dx, dy]) => pen.move(dx, dy),
  22: (pen, [dx]) => pen.move(dx, 0),
  30: (pen, [a, b, c, d]) => pen.curve(0, a, b, c, d, 0),
  31: (pen, [a, b, c, d]) => pen.curve(a, 0, b, c, 0, d),
};
const COUNTS = { 1: 2, 3: 2, 4: 1, 5: 2, 6: 1, 7: 1, 8: 6, 9: 0, 21: 2, 22: 1, 30: 4, 31: 4 };

/** Follows the instructions of one letter. */
class Drawing {
  constructor(font) {
    this.font = font;
    this.stack = []; // { value, place }, where place tells which bytes hold the number
    this.returned = []; // what a procedure of the printer left behind
    this.pen = new Pen();
    this.steps = [];
    this.calls = [];
    this.width = null;
    this.accents = null;
    this.isBending = false; // between the calls that draw a flat curve
  }

  follow(glyph) {
    if (!this.run(this.font.charstrings.get(glyph), glyph, 0)) throw new CannotRebuild();
    const { width, accents, shift, calls, pen } = this;
    if (width === null) throw new CannotRebuild();
    return { width, accents, shift, calls, box: pen.box, look: this.steps.join(' ') };
  }

  /** Returns true when the letter has come to its end. */
  run(code, owner, depth) {
    if (!code || depth > DEEPEST) throw new CannotRebuild();
    const reader = new Reader(code);
    while (reader.at < code.length) {
      const from = reader.at;
      const first = reader.u8();
      if (first >= 32) {
        const value = readNumber(first, reader);
        this.stack.push({ value, place: { owner, from, to: reader.at } });
      } else if (first === 11) return false;
      else if (first === 10) {
        const piece = this.called();
        if (this.run(this.font.pieces.get(piece), piece, depth + 1)) return true;
      } else if (first === 12) {
        if (this.escape(reader.u8())) return true;
      } else if (first === 14) {
        this.note('endchar', 0);
        return true;
      } else if (first === 13) this.start(this.note('hsbw', 2));
      else this.draw(first);
    }
    return false;
  }

  called() {
    const { value, place } = this.stack.pop() || {};
    if (!place || !this.font.pieces.has(value)) throw new CannotRebuild();
    this.calls.push({ ...place, piece: value });
    return value;
  }

  /** Takes the numbers of an instruction and writes both down. */
  note(name, count) {
    const values = this.stack.map(({ value }) => value);
    if (values.length !== count) throw new CannotRebuild();
    this.stack = [];
    this.steps.push(...values, name);
    return values;
  }

  /** The first instruction of a letter: where it begins, and how wide it is. */
  start([left, width, bottom = 0]) {
    this.width = width;
    this.pen.move(left, bottom);
  }

  draw(instruction) {
    if (!(instruction in COUNTS)) throw new CannotRebuild();
    const values = this.note(STEMS[instruction] || instruction, COUNTS[instruction]);
    PATHS[instruction]?.(this.pen, values);
    if (this.isBending) this.pen.mark();
  }

  escape(second) {
    if (second in ESCAPED_HINTS) this.note(ESCAPED_HINTS[second], second ? 6 : 0);
    else if (second === 6) {
      const [side, dx, dy, ...codes] = this.note('seac', 5);
      this.accents = codes;
      this.shift = [this.pen.x + dx - side, dy];
      return true;
    } else if (second === 7) {
      const [left, bottom, width] = this.note('sbw', 4);
      this.start([left, width, bottom]);
    } else if (second === 12) {
      const [a, b] = this.stack.splice(-2);
      if (!b?.value) throw new CannotRebuild();
      this.stack.push({ value: a.value / b.value, place: null });
    } else if (second === 16) this.callPrinter();
    else if (second === 17) this.stack.push(this.returned.pop() || { value: 0, place: null });
    else if (second === 33) this.note('setcurrentpoint', 2);
    else throw new CannotRebuild();
    return false;
  }

  /**
   * Procedures that a printer can replace by better ones: 0, 1 and 2 draw a flat curve, 3 chooses other hints for
   * the rest of the letter, 12 and 13 are hints for letters with many stems.
   */
  callPrinter() {
    const number = this.stack.pop()?.value;
    const count = this.stack.pop()?.value;
    if (!(count >= 0 && count <= this.stack.length)) throw new CannotRebuild();
    const taken = this.stack.splice(this.stack.length - count);
    if (number === 3 && count === 1) {
      this.returned = taken; // the number of the piece that holds the hints
      this.steps.push('printer3');
      return;
    }
    const values = taken.map(({ value }) => value);
    if (number === 1 && !count) this.isBending = true;
    else if (number === 0 && count === 3) {
      this.isBending = false;
      this.returned = [taken[2], taken[1]];
    } else if (!(number === 2 && !count) && number !== 12 && number !== 13)
      throw new CannotRebuild();
    this.steps.push(...values, 'printer' + number);
  }
}

function readNumber(first, reader) {
  if (first < 247) return first - 139;
  if (first < 251) return (first - 247) * 256 + reader.u8() + 108;
  if (first < 255) return -(first - 251) * 256 - reader.u8() - 108;
  return reader.u32() | 0;
}

/* ---------- for the writer ---------- */

export const encryptedProgram = bytes => encrypted(bytes, KEY_OF_PROGRAM);
export const encryptedLetter = bytes => encrypted(bytes, KEY_OF_LETTER);

/** Four zeros come first. Their encrypted form cannot be mistaken for text, which readers check. */
function encrypted(bytes, key) {
  let state = key;
  return Uint8Array.from([0, 0, 0, 0, ...bytes], byte => {
    const value = byte ^ (state >> 8);
    state = ((value + state) * 52845 + 22719) & 65535;
    return value;
  });
}
