// What shade of grey a colour of a PDF file is. Colours come as red, green and blue, as printing inks, as numbers of a list, and
// as spot colours, for which the file has a formula (ISO 32000-1, section 8.6).
import {
  N,
  nameOf,
  numbers,
  PDFArray,
  PDFDict,
  PDFHexString,
  PDFString,
  streamBytes,
} from './doc.js';
import { pdfFunction, Unsupported } from './functions.js';

const between = (least, value, most) => Math.min(most, Math.max(least, value));

/**
 * A colour space with a known shade for every colour. `shade` turns the numbers of a colour into a grey from 0 (black) to 1
 * (white). `limits` has the least and the largest value of each number, `start` is the colour a page gets when it chooses the
 * space. Lists of colours also have a `palette` with the shade of each entry as a byte, and { isPattern, base } stands for the
 * colour space of patterns.
 */
function space(count, shade, { start = 0, limits } = {}) {
  return {
    count,
    limits: limits ?? new Array(count).fill([0, 1]),
    start: Array.isArray(start) ? start : new Array(count).fill(start),
    shade: values => between(0, shade(values) || 0, 1), // a damaged number counts as 0
  };
}

/** How bright the eye finds red, green and blue (Rec. 601). JPEG files use the same numbers for their brightness channel. */
const brightness = ([red, green, blue]) => 0.299 * red + 0.587 * green + 0.114 * blue;

/**
 * Each ink takes a part of the light away. The parts are fitted to what PDF viewers show for 625 mixtures. The formula of the
 * standard adds the inks up, which makes cyan much too light and dark mixtures black.
 */
const inks = ([cyan, magenta, yellow, black]) =>
  (1 - 0.5 * cyan) * (1 - 0.6 * magenta) * (1 - 0.13 * yellow) * (1 - black);

export const GRAY = space(1, ([value]) => value);
export const RGB = space(3, brightness);
export const CMYK = space(4, inks, { start: [0, 0, 0, 1] });
const BY_COUNT = { 1: GRAY, 3: RGB, 4: CMYK };

/** A shade as it is written into a file. */
export const written = shade => Number(shade.toFixed(4));

/** The shade of a list of numbers without a named space, as it stands in comments and form fields. */
export const shadeOf = values => BY_COUNT[values.length]?.shade(values);

/** The brightness of a colour that is given by its lightness and two numbers for its hue. White is taken as the screen's. */
function labBrightness([lightness, a, b]) {
  const middle = (lightness + 16) / 116;
  const [x, y, z] = [middle + a / 500, middle, middle - b / 200].map(part =>
    part > 6 / 29 ? part ** 3 : 3 * (6 / 29) ** 2 * (part - 4 / 29),
  );
  const onScreen = [
    3.0799 * x - 1.5372 * y - 0.5427 * z,
    -0.921 * x + 1.8758 * y + 0.0452 * z,
    0.0529 * x - 0.204 * y + 1.1511 * z,
  ].map(light => {
    const shown = between(0, light, 1);
    return shown <= 0.0031308 ? 12.92 * shown : 1.055 * shown ** (1 / 2.4) - 0.055;
  });
  return brightness(onScreen);
}

function lab(array) {
  const [aLeast = -100, aMost = 100, bLeast = -100, bMost = 100] = numbers(
    array.lookup(1)?.lookup?.(N('Range')),
  );
  const limits = [
    [0, 100],
    [aLeast, aMost],
    [bLeast, bMost],
  ];
  return space(3, labBrightness, { limits });
}

/** Colours with a profile. The profile itself changes little, so only the number of its channels counts. */
function withProfile(array) {
  const count = array.lookup(1)?.dict?.lookup(N('N'))?.asNumber?.();
  if (!BY_COUNT[count]) throw new Unsupported('colour profile');
  return count === 4 ? space(4, inks) : BY_COUNT[count];
}

/** Spot colours. The file has a formula for how they look in another space. */
function spot(array, names, resources) {
  const count = names.length;
  if (names.every(name => name === 'None')) throw new Unsupported('invisible colour');
  if (count === 1 && ['All', 'Black'].includes(names[0]))
    return space(1, ([ink]) => 1 - ink, { start: 1 });
  const similar = graySpace(array.lookup(2), resources);
  const formula = pdfFunction(array.lookup(3));
  if (!similar.shade) throw new Unsupported('spot colour');
  return space(count, values => similar.shade(formula(values)), { start: 1 });
}

function manySpots(array, resources) {
  const names = array.lookup(1);
  if (!(names instanceof PDFArray)) throw new Unsupported('spot colours without names');
  return spot(
    array,
    names.asArray().map((_, i) => nameOf(names.lookup(i))),
    resources,
  );
}

/** A list of colours. A colour is the number of its entry. */
function indexed(array, resources) {
  const base = graySpace(array.lookup(1), resources);
  const highest = array.lookup(2)?.asNumber?.();
  const table = array.lookup(3);
  const isText = table instanceof PDFString || table instanceof PDFHexString;
  const bytes = isText ? table.asBytes() : streamBytes(table);
  if (!bytes || !base.shade || base.palette || !(highest >= 0 && highest <= 255))
    throw new Unsupported('list of colours');
  const palette = Uint8Array.from({ length: highest + 1 }, (_, entry) => {
    const colour = base.limits.map(([least, most], i) => {
      const byte = bytes[entry * base.count + i] ?? 0; // viewers also take 0 when the list is too short
      return least + (byte / 255) * (most - least);
    });
    return Math.round(255 * base.shade(colour));
  });
  const shade = ([entry]) => palette[between(0, Math.round(entry), highest)] / 255;
  return { ...space(1, shade, { limits: [[0, highest]] }), palette };
}

const KINDS = {
  CalGray: () => GRAY,
  CalRGB: () => RGB,
  DeviceN: manySpots,
  ICCBased: withProfile,
  Indexed: indexed,
  Lab: lab,
  Pattern: (array, resources) => ({
    isPattern: true,
    base: graySpace(array.lookup(1), resources),
  }),
  Separation: (array, resources) => spot(array, [nameOf(array.lookup(1))], resources),
};

const NAMED = {
  DeviceCMYK: CMYK,
  DeviceGray: GRAY,
  DeviceRGB: RGB,
  Pattern: { isPattern: true },
};

const known = new WeakMap(); // arrays of the file that were read already

/** The colour space that a name or an array of the file stands for. Throws Unsupported when its shades are not known. */
export function graySpace(object, resources) {
  const name = nameOf(object);
  if (NAMED[name]) return NAMED[name];
  if (name) {
    const list = resources?.lookup(N('ColorSpace'));
    const found = list instanceof PDFDict && list.lookup(N(name));
    if (!found) throw new Unsupported('unknown colour space');
    return graySpace(found);
  }
  const read = object instanceof PDFArray && object.size() && KINDS[nameOf(object.lookup(0))];
  if (object instanceof PDFArray && object.size() === 1) return graySpace(object.lookup(0));
  if (!read) throw new Unsupported('unknown colour space');
  if (!known.has(object)) known.set(object, read(object, resources));
  return known.get(object);
}
