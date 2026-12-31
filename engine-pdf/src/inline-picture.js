// Small pictures can stand between the drawing instructions of a page (ISO 32000-1, section 8.9.7), with short names for
// everything. Here they become usual picture objects and the other way round.
import { N, PDFArray, PDFDict, PDFHexString, PDFName, PDFRawStream } from './doc.js';
import { operands } from './content.js';
import { filtersOf, sourceOf } from './picture-samples.js';

const KEYS = {
  BPC: 'BitsPerComponent',
  CS: 'ColorSpace',
  D: 'Decode',
  DP: 'DecodeParms',
  F: 'Filter',
  H: 'Height',
  I: 'Interpolate',
  IM: 'ImageMask',
  W: 'Width',
};
const SPACES = { CMYK: 'DeviceCMYK', G: 'DeviceGray', I: 'Indexed', RGB: 'DeviceRGB' };
const FILTERS = {
  A85: 'ASCII85Decode',
  AHx: 'ASCIIHexDecode',
  CCF: 'CCITTFaxDecode',
  DCT: 'DCTDecode',
  Fl: 'FlateDecode',
  LZW: 'LZWDecode',
  RL: 'RunLengthDecode',
};
const LONG_NAMES = { ColorSpace: SPACES, Filter: FILTERS };

const [LETTER_I, LETTER_D] = [73, 68];
const isSpace = byte => [undefined, 0, 9, 10, 12, 13, 32].includes(byte);
const hexOf = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');

/** Where the word ID ends. The data of the picture begin after one more space. */
function endOfDictionary(bytes) {
  for (let at = 3; at < bytes.length; at++) {
    const isWord = bytes[at] === LETTER_I && bytes[at + 1] === LETTER_D;
    if (isWord && isSpace(bytes[at - 1]) && isSpace(bytes[at + 2])) return at + 2;
  }
  return bytes.length;
}

/** A value from operands() as an object of the file. `names` has the long forms of short names. */
function objectOf(context, value, names = {}) {
  if (value instanceof Uint8Array) return PDFHexString.of(hexOf(value));
  if (Array.isArray(value)) return context.obj(value.map(item => objectOf(context, item, names)));
  if (value instanceof Map) {
    const dict = context.obj({});
    for (const [key, item] of value) dict.set(N(key.slice(1)), objectOf(context, item));
    return dict;
  }
  if (typeof value === 'number') return context.obj(value);
  if (value.startsWith('/')) return N(names[value.slice(1)] ?? value.slice(1));
  return context.obj({ true: true, false: false }[value] ?? null);
}

/** The instruction from BI to EI as a picture object. A named colour space is replaced by what the resources have for it. */
export function readInlinePicture(context, bytes, resources) {
  const dataStart = endOfDictionary(bytes);
  const entries = operands(bytes, 2, dataStart - 2);
  const dict = context.obj({});
  for (let i = 0; i + 1 < entries.length; i += 2) {
    const short = String(entries[i]).slice(1);
    const key = KEYS[short] ?? short;
    dict.set(N(key), objectOf(context, entries[i + 1], LONG_NAMES[key]));
  }
  const space = dict.get(N('ColorSpace'));
  const spaces = resources?.lookup(N('ColorSpace'));
  const named = space instanceof PDFName && spaces instanceof PDFDict && spaces.lookup(space);
  if (named) dict.set(N('ColorSpace'), named);
  const end = bytes.length - 2; // before EI
  const hasSpace = isSpace(bytes[end - 1]);
  return PDFRawStream.of(dict, bytes.slice(dataStart + 1, hasSpace ? end - 1 : end));
}

/** A picture object as an instruction. Its data are written as digits, so that nothing in them looks like the end. */
export function writeInlinePicture(context, { dict, contents }) {
  const settings = dict.lookup(N('DecodeParms'));
  const copy = dict.clone(context);
  for (const key of ['Length', 'Filter', 'DecodeParms']) copy.delete(N(key));
  copy.set(N('Filter'), context.obj(['ASCIIHexDecode', ...filtersOf(dict)]));
  if (settings) {
    const list = settings instanceof PDFArray ? settings.asArray() : [settings];
    copy.set(N('DecodeParms'), context.obj([null, ...list]));
  }
  const entries = copy.entries().map(([key, value]) => `${key} ${sourceOf(context, value)}`);
  return `BI ${entries.join(' ')} ID ${hexOf(contents)}> EI`;
}
