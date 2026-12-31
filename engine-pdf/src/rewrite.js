// Writes drawing instructions anew, in a way that all programs read alike. Files bend the rules: too many numbers in
// front of an instruction, a bracket that is never closed, a picture without an end. Every program makes something
// else of that. When something has to disappear from a page, another program could still show it, or take the black
// box for a part of a text. So nothing of the old instructions is copied, and what was not understood is left out.
import { readHex } from './content.js';
import { END, TokenReader, Word, isBetween, isSpace, textOf } from './tokens.js';

const isName = value => typeof value === 'string';
const isNumber = value => typeof value === 'number';
const isString = value => value instanceof Uint8Array;

/** The kinds of operands. Each gives back what may stay of a value, or undefined when it is something else. */
const KINDS = {
  n: value => (isNumber(value) ? value : undefined),
  '/': value => (isName(value) ? value : undefined),
  s: value => (isString(value) ? value : undefined),
  t: value => only(value, part => isString(part) || isNumber(part)), // a list of strings and the steps between them
  d: value => only(value, isNumber), // the lengths of dashes
  p: value => (isName(value) || value instanceof Map ? value : undefined), // the properties of a mark
  '?': value => value,
};
const only = (list, fits) => (Array.isArray(list) ? list.filter(fits) : undefined);

/** From { value: 'name name' } to a Map from each name to its value. */
function byName(groups) {
  return new Map(
    Object.entries(groups).flatMap(([value, names]) => names.split(' ').map(name => [name, value])),
  );
}

/** What every instruction needs. Colours are different: any count of numbers, and a name for a pattern. */
const NEEDS = byName({
  '': 'q Q h W W* S s f F f* B B* b b* n BT ET T* EMC',
  n: 'w J j M i G g Tc Tw Tz TL Tr Ts',
  nn: 'm l Td TD d0',
  nnn: 'RG rg',
  nnnn: 'v y re K k',
  nnnnnn: 'cm c Tm d1',
  dn: 'd',
  '/': 'gs ri CS cs sh Do MP BMC',
  '/n': 'Tf',
  '/p': 'DP BDC',
  s: "Tj '",
  nns: '"',
  t: 'TJ',
});
const COLORS = new Set(['SC', 'sc', 'SCN', 'scn']);
/** These draw nothing by themselves, but they take operands away. BX and EX stand around unknown instructions. */
const SILENT = new Map([
  ['BX', ''],
  ['EX', ''],
  ['ID', ''],
  ['EI', '?'],
]);
const IN_TEXT = new Set(['Td', 'TD', 'Tm', 'T*', 'Tj', 'TJ', "'", '"']);
const AFTER_START = new Set(['l', 'c', 'v', 'y', 'h', 'W', 'W*']); // they go on with a path
const PAINTS = new Set(['S', 's', 'f', 'F', 'f*', 'B', 'B*', 'b', 'b*', 'n']);

const BEGINNINGS = ['BM', 'BD', 'fa', 'fal', 'fals', 'nu', 'nul', 'true', 'false', 'null'];
const WORDS = new Set([...NEEDS.keys(), ...COLORS, ...SILENT.keys(), 'BI', ...BEGINNINGS]);

/**
 * Returns { bytes, isPlain }. isPlain: the old instructions could only be read in one way.
 * pictures: how to read a picture that stands between the instructions, see DEFAULT_PICTURES.
 */
export function rewrite(bytes, pictures = {}) {
  return new Rewriter(bytes, { ...DEFAULT_PICTURES, ...pictures }).run();
}

const DEFAULT_PICTURES = {
  /** How many numbers a colour has in a space that has its name from the resources, if that is known. */
  componentsOf: () => undefined,
  /** The plain samples of packed data, or null to leave it packed. (settings, data) */
  unpack: () => null,
};

class Rewriter {
  constructor(bytes, pictures) {
    this.bytes = bytes;
    this.pictures = pictures;
    this.reader = new TokenReader(bytes, WORDS);
    this.lines = [];
    this.isPlain = true;
    this.depth = 0; // q without its Q
    this.isInText = false;
    this.hasPath = false;
    this.spare = []; // operands that no instruction needed
  }

  run() {
    let operands = [];
    for (;;) {
      const token = this.reader.next();
      if (token === END) break;
      if (!(token instanceof Word)) {
        if (token !== null) operands.push(token);
        continue;
      }
      if (!this.follow(token.text, operands)) {
        this.isPlain = false;
        continue; // the operands may belong to the next instruction
      }
      operands = [];
    }
    if (operands.length) this.isPlain = false;
    this.finish();
    const isPlain = this.isPlain && this.reader.isPlain;
    return { bytes: new TextEncoder().encode(this.lines.join('\n')), isPlain };
  }

  /** Returns false when there is no such instruction. */
  follow(name, operands) {
    if (name === 'BI') this.picture();
    else if (SILENT.has(name)) {
      this.isPlain = false;
      this.taken(SILENT.get(name), operands);
    } else if (COLORS.has(name)) this.color(name, operands);
    else if (NEEDS.has(name)) this.instruction(name, this.taken(NEEDS.get(name), operands));
    else return false;
    return true;
  }

  /** What an instruction uses of the values before it, or null when that is not what it needs. */
  taken(needs, operands) {
    const count = needs.length;
    if (operands.length !== count) this.isPlain = false;
    const surplus = Math.max(0, operands.length - count);
    this.spare.push(...operands.slice(0, surplus));
    const own = operands.slice(surplus);
    // Some files put one instruction into another, "/F2 /G1 gs 5 Tf". So what was too much is used later.
    while (own.length < count && this.spare.length) own.unshift(this.spare.pop());
    const values = Array.from(needs, (kind, i) => KINDS[kind](own[i]));
    if (own.length < count || values.includes(undefined)) return null;
    if (values.some((value, i) => value.length !== own[i].length)) this.isPlain = false;
    return values;
  }

  color(name, operands) {
    const pattern = operands[operands.length - 1];
    const values = operands.filter(isNumber);
    if (/N$/i.test(name) && isName(pattern)) values.push(pattern);
    if (values.length !== operands.length) this.isPlain = false;
    this.instruction(name, values.length ? values : null);
  }

  instruction(name, operands) {
    if (!operands || !this.isAllowed(name)) {
      this.isPlain = false;
      return;
    }
    if (name === 'q') this.depth++;
    if (name === 'Q') this.depth--;
    if (name === 'BT' || name === 'ET') this.isInText = name === 'BT';
    if (name === 'm' || name === 're') this.hasPath = true;
    if (PAINTS.has(name)) this.hasPath = false;
    this.write(name, operands);
  }

  /** Programs do not agree on what these do in the wrong place, or do nothing. */
  isAllowed(name) {
    if (name === 'Q') return this.depth > 0;
    if (name === 'BT') return !this.isInText || this.endText();
    if (name === 'ET' || IN_TEXT.has(name)) return this.isInText;
    if (AFTER_START.has(name)) return this.hasPath;
    return true;
  }

  endText() {
    this.isPlain = false;
    this.write('ET');
    return true;
  }

  /** Whatever comes after these instructions must not become a part of something that is still open. */
  finish() {
    if (this.hasPath || this.isInText || this.depth) this.isPlain = false;
    if (this.hasPath) this.write('n');
    if (this.isInText) this.write('ET');
    for (; this.depth > 0; this.depth--) this.write('Q');
  }

  write(name, operands = []) {
    this.lines.push([...operands.map(textOfValue), name].join(' '));
  }

  /* ---------- pictures between the instructions ---------- */

  /** Between BI and EI. The data is written as digits, so that nothing in it looks like an instruction. */
  picture() {
    const settings = this.pictureSettings();
    const size = settings && [settings.get('/W'), settings.get('/H')];
    const isComplete = size?.every(length => Number.isInteger(length) && length > 0);
    const data = isComplete ? this.pictureData(settings, size) : null;
    if (!data) {
      this.isPlain = false;
      return;
    }
    const { filters, parms } = packingOf(settings);
    setPacking(settings, { filters: ['/AHx', ...filters], parms: [null, ...parms] });
    const entries = [...settings].map(([key, value]) => key + ' ' + textOfValue(value));
    this.lines.push('BI ' + entries.join(' ') + ' ID ' + digitsOf(data) + '> EI');
  }

  /** With short names. null when there is no picture. The reader stands behind ID then, or behind EI. */
  pictureSettings() {
    const settings = new Map();
    let key = null;
    for (;;) {
      const token = this.reader.next();
      const word = token instanceof Word ? token.text : null;
      if (token === END || word === 'EI') return null;
      if (word === 'ID') return settings;
      if (key) {
        const short = SHORT_NAMES.get(key) ?? key;
        if (PICTURE_KEYS.has(short) && !word) settings.set(short, token);
        else this.isPlain = false;
        key = null;
      } else if (isName(token)) key = token;
      else this.isPlain = false;
    }
  }

  /** Moves the reader behind EI. Returns the data, or null when nobody can know where it ends. */
  pictureData(settings, size) {
    const start = this.reader.at + 1; // one space stands after ID
    const { filters, parms } = packingOf(settings);
    const exact = this.exactLength(settings, size);
    const isInDigits = /^.(AHx|ASCIIHexDecode)$/.test(filters[0]);
    let end = null;
    if (isInDigits) end = this.bytes.indexOf('>'.charCodeAt(0), start) + 1 || null;
    else if (!filters.length && exact) end = start + exact;
    let data = this.dataUpTo(start, end);
    if (!data) return null;
    if (isInDigits) {
      data = readHex(data);
      setPacking(settings, { filters: filters.slice(1), parms: parms.slice(1) });
    }
    if (packingOf(settings).filters.length) {
      const samples = this.pictures.unpack(settings, data);
      if (!samples) return data;
      setPacking(settings, { filters: [], parms: [] });
      return samples;
    }
    if (!exact || data.length === exact) return data;
    this.isPlain = false;
    return ofLength(data, exact);
  }

  /** How much data plain samples need, or null when the colours are not known. */
  exactLength(settings, [width, height]) {
    const isStencil = settings.get('/IM') === true;
    const comps = isStencil ? 1 : +this.componentsOf(settings.get('/CS'));
    const bits = isStencil ? 1 : (settings.get('/BPC') ?? 8);
    return Math.ceil((width * comps * bits) / 8) * height || null;
  }

  /** The data from start on, and moves the reader behind EI. end: where the data should end, if that is known. */
  dataUpTo(start, end) {
    const { bytes, reader } = this;
    const right = end === null ? -1 : this.markAt(end);
    if (right >= 0) {
      reader.at = right + 2;
      return bytes.subarray(start, end);
    }
    if (end !== null) this.isPlain = false;
    const mark = this.searchMark(start);
    if (mark >= 0) {
      reader.at = mark + 2;
      return bytes.subarray(start, isSpace(bytes[mark - 1]) ? mark - 1 : mark);
    }
    if (end === null) return null;
    reader.at = Math.min(end, bytes.length);
    return bytes.subarray(start, end);
  }

  componentsOf(space) {
    const name = Array.isArray(space) ? space[0] : space;
    return COMPONENTS.get(name) ?? this.pictures.componentsOf(space);
  }

  /** Where EI stands, when nothing but spaces lies before it, or -1. */
  markAt(at) {
    let mark = at;
    while (mark < this.bytes.length && isSpace(this.bytes[mark])) mark++;
    return this.isMark(mark) ? mark : -1;
  }

  isMark(at) {
    return textOf(this.bytes.subarray(at, at + 2)) === 'EI' && isBetween(this.bytes[at + 2]);
  }

  /** The next EI that instructions come after, because the data can contain the same letters. */
  searchMark(start) {
    const { bytes } = this;
    const first = 'E'.charCodeAt(0);
    for (let at = bytes.indexOf(first, start); at >= 0; at = bytes.indexOf(first, at + 1))
      if (this.isMark(at) && this.isInstructionAt(at + 2)) return at;
    return -1;
  }

  isInstructionAt(at) {
    const next = this.bytes.subarray(at, at + LOOK_AHEAD);
    if (/[^\s\0 -~]/.test(textOf(next.subarray(0, 15)))) return false;
    const reader = new TokenReader(next, WORDS);
    let count = 0;
    for (;;) {
      const token = reader.next();
      if (token === END) return !count && next.length < LOOK_AHEAD;
      if (!(token instanceof Word)) {
        count++;
        continue;
      }
      if (!WORDS.has(token.text)) return false;
      if (count === (NEEDS.get(token.text) ?? '').length || COLORS.has(token.text)) return true;
      count = 0;
    }
  }
}

const LOOK_AHEAD = 75; // bytes

const SHORT_NAMES = new Map([
  ['/Width', '/W'],
  ['/Height', '/H'],
  ['/BitsPerComponent', '/BPC'],
  ['/ColorSpace', '/CS'],
  ['/Filter', '/F'],
  ['/DecodeParms', '/DP'],
  ['/Decode', '/D'],
  ['/ImageMask', '/IM'],
  ['/Interpolate', '/I'],
]);
const PICTURE_KEYS = new Set(SHORT_NAMES.values());
const COMPONENTS = byName({
  1: '/G /DeviceGray /CalGray /I /Indexed /Separation',
  3: '/RGB /DeviceRGB /CalRGB /Lab',
  4: '/CMYK /DeviceCMYK',
});

/** How the data is packed: the names of the filters, and what each of them has to know. */
const packingOf = settings => ({
  filters: [settings.get('/F') ?? []].flat(),
  parms: [settings.get('/DP') ?? []].flat(),
});

function setPacking(settings, { filters, parms }) {
  settings.delete('/F');
  settings.delete('/DP');
  if (filters.length) settings.set('/F', filters.length > 1 ? filters : filters[0]);
  if (parms.some(entry => entry !== null)) settings.set('/DP', parms);
}

/** The data with exactly this length. What is missing is 0. */
function ofLength(data, length) {
  const exact = new Uint8Array(length);
  exact.set(data.subarray(0, length));
  return exact;
}

/* ---------- values as text ---------- */

function textOfValue(value) {
  if (isNumber(value)) return textOfNumber(value);
  if (isName(value)) return textOfName(value);
  if (isString(value)) return textOfString(value);
  if (Array.isArray(value)) return '[' + value.map(textOfValue).join(' ') + ']';
  if (!(value instanceof Map)) return String(value); // true, false and null
  return '<<' + [...value].map(pair => pair.map(textOfValue).join(' ')).join(' ') + '>>';
}

const LARGEST = 2 ** 31 - 1; // programs do not agree on numbers beyond it

/** PDF does not know numbers with an exponent, such as 1e-7. */
function textOfNumber(value) {
  const text = String(Math.max(-LARGEST, Math.min(LARGEST, value)));
  if (!text.includes('e')) return text;
  return value.toFixed(12).replace(/\.?0+$/, '');
}

const twoDigits = byte => byte.toString(16).padStart(2, '0');
const digitsOf = bytes => Array.from(bytes, twoDigits).join('');

const textOfName = name =>
  '/' +
  name.slice(1).replace(/[^!-~]|[#()<>[\]{}/%]/g, char => '#' + twoDigits(char.charCodeAt(0)));

function textOfString(bytes) {
  const text = textOf(bytes);
  if (/[^ -~]/.test(text)) return '<' + digitsOf(bytes) + '>';
  return '(' + text.replace(/[\\()]/g, '\\$&') + ')';
}
