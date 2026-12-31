// The functions of a PDF file (ISO 32000-1, section 7.10): tables and formulas that turn numbers into other numbers, for
// example the amount of a spot colour into a colour for the screen.
import { N, numbers, PDFArray, PDFDict, PDFStream, streamBytes } from './doc.js';
import { postscript } from './postscript.js';

/** Thrown for what cannot be calculated here. The caller has to find another way. */
export class Unsupported extends Error {}

const DEEPEST = 8; // functions inside of functions. A damaged one can contain itself
const MOST_INPUTS = 8; // a table with n inputs is read at 2^n places
const BITS = [1, 2, 4, 8, 12, 16, 24, 32];

const clamp = (value, [least, most]) => Math.min(most, Math.max(least, value));
const pairs = list =>
  Array.from({ length: list.length >> 1 }, (_, i) => [list[2 * i], list[2 * i + 1]]);
/** Where a value between two numbers lies between two others. */
const moved = (value, [from, to], [start, end]) =>
  to === from ? start : start + ((value - from) * (end - start)) / (to - from);

/** Type 0: a table, with straight lines between its entries. */
function sampled({ object, list, number, domain, range }) {
  const size = list('Size');
  const bits = number('BitsPerSample');
  const bytes = streamBytes(object);
  const outputs = range.length;
  const entries = size.reduce((product, length) => product * length, outputs);
  const isComplete =
    bytes &&
    outputs &&
    BITS.includes(bits) &&
    size.length === domain.length &&
    size.length <= MOST_INPUTS &&
    size.every(length => length >= 1) &&
    bytes.length * 8 >= entries * bits;
  if (!isComplete) throw new Unsupported('function with an unusual table');
  const encode = pairs(list('Encode'));
  const decode = pairs(list('Decode'));

  /** An entry of the table as a share of the largest possible one. It can begin in the middle of a byte. */
  const entry = index => {
    let value = 0;
    let bit = index * bits;
    for (let left = bits; left > 0;) {
      const taken = Math.min(left, 8 - (bit & 7));
      const rest = bytes[bit >> 3] >> (8 - (bit & 7) - taken);
      value = value * 2 ** taken + (rest & (2 ** taken - 1));
      bit += taken;
      left -= taken;
    }
    return value / (2 ** bits - 1);
  };

  return inputs => {
    const places = inputs.map((value, i) => {
      const last = size[i] - 1;
      return clamp(moved(value, domain[i], encode[i] ?? [0, last]), [0, last]);
    });
    const results = new Array(outputs).fill(0);
    // The entries around the place count the more, the nearer they are.
    for (let corner = 0; corner < 1 << places.length; corner++) {
      let share = 1;
      let index = 0;
      let step = 1;
      for (const [i, place] of places.entries()) {
        const below = Math.min(Math.floor(place), Math.max(0, size[i] - 2));
        const isAbove = (corner >> i) & 1;
        share *= isAbove ? place - below : 1 - (place - below);
        index += (below + isAbove) * step;
        step *= size[i];
      }
      if (share) for (let j = 0; j < outputs; j++) results[j] += share * entry(index * outputs + j);
    }
    return results.map((value, j) => moved(value, [0, 1], decode[j] ?? range[j]));
  };
}

/** Type 2: from one colour to another. */
function exponential({ list, number }) {
  const [first, last] = [list('C0'), list('C1')];
  const start = first.length ? first : [0];
  const end = last.length ? last : [1];
  const exponent = number('N');
  if (exponent === undefined || start.length !== end.length)
    throw new Unsupported('incomplete function');
  return ([value]) => start.map((from, i) => from + value ** exponent * (end[i] - from));
}

/** Type 3: other functions side by side. */
function stitched({ dict, list, domain, depth }) {
  const functions = dict.lookup(N('Functions'));
  const bounds = list('Bounds');
  const encode = pairs(list('Encode'));
  if (!(functions instanceof PDFArray)) throw new Unsupported('incomplete function');
  const each = functions.asArray().map((_, i) => pdfFunction(functions.lookup(i), depth + 1));
  if (!each.length || bounds.length !== each.length - 1 || encode.length < each.length)
    throw new Unsupported('incomplete function');
  const edges = [domain[0][0], ...bounds, domain[0][1]];
  return ([value]) => {
    const next = bounds.findIndex(bound => value < bound);
    const which = next < 0 ? each.length - 1 : next;
    return each[which]([moved(value, [edges[which], edges[which + 1]], encode[which])]);
  };
}

/** Type 4: a formula. */
function calculated({ object, range }) {
  const bytes = streamBytes(object);
  if (!bytes || !range.length) throw new Unsupported('incomplete function');
  try {
    return postscript(new TextDecoder('latin1').decode(bytes));
  } catch (error) {
    throw new Unsupported(error.message);
  }
}

const TYPES = { 0: sampled, 2: exponential, 3: stitched, 4: calculated };

/** A function of the file, or a list of functions with one result each, as a function from numbers to numbers. */
export function pdfFunction(object, depth = 0) {
  if (depth > DEEPEST) throw new Unsupported('function inside of itself');
  if (object instanceof PDFArray) {
    const each = object.asArray().map((_, i) => pdfFunction(object.lookup(i), depth + 1));
    return values => each.map(one => one(values)[0]);
  }
  const dict = object instanceof PDFStream ? object.dict : object;
  if (!(dict instanceof PDFDict)) throw new Unsupported('missing function');
  const list = key => numbers(dict.lookup(N(key)));
  const number = key => dict.lookup(N(key))?.asNumber?.();
  const domain = pairs(list('Domain'));
  const range = pairs(list('Range'));
  const type = TYPES[number('FunctionType')];
  if (!type || !domain.length) throw new Unsupported('unknown function');
  const calculate = type({ object, dict, list, number, domain, range, depth });
  return values => {
    const results = calculate(domain.map((limits, i) => clamp(values[i] ?? 0, limits)));
    const wanted = range.length
      ? range.map((limits, i) => clamp(results[results.length - range.length + i], limits))
      : results;
    if (!wanted.every(Number.isFinite)) throw new Unsupported('function without a result');
    return wanted;
  };
}
