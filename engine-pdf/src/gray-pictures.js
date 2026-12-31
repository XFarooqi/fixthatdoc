// Pictures of a PDF file in grey. The data are left alone as far as possible: where the colours come from a list or a formula,
// only the list is replaced, and a usual colour JPEG contains the grey picture already.
import { brightnessOnly, readCoefficients } from '../../engine-image/src/jpeg-read.js';
import { writeJpeg } from '../../engine-image/src/jpeg-write.js';
import { N, numbers, PDFArray, PDFBool, PDFHexString, PDFRawStream } from './doc.js';
import { Unsupported } from './functions.js';
import { GRAY, graySpace, RGB, written } from './gray-spaces.js';
import { jpegInfo } from './jpeg-info.js';
import { filtersOf, packSamples, readSamples } from './picture-samples.js';
import { encodeJpeg } from './qpdf.js';

const USUAL_QUALITY = 88; // for JPEG data that do not tell their own
const MOST_NUMBERS = 8; // for each pixel. Two to the power of this are mixed
const COLOURS_IN_A_GRID = 40_000;

/* ---------- first way: another list ---------- */

function listOf(shades) {
  const digits = Array.from(shades, shade => shade.toString(16).padStart(2, '0')).join('');
  return ['Indexed', 'DeviceGray', shades.length - 1, PDFHexString.of(digits)];
}

/** Pictures with one number for each pixel: it only needs a list that tells which shade the number stands for. */
function withGrayList(space, { bits, decode, isJpeg }) {
  if (space.palette) return { ColorSpace: listOf(space.palette) };
  if (space.count > 1 || bits > 8 || isJpeg) return null;
  const [from, to] = decode.length ? decode : [0, 1];
  const last = 2 ** bits - 1;
  const shades = Array.from({ length: last + 1 }, (_, sample) =>
    Math.round(255 * space.shade([from + (sample / last) * (to - from)])),
  );
  return { ColorSpace: listOf(shades), Decode: undefined };
}

/* ---------- second way: the brightness channel ---------- */

/**
 * JPEG data have the colours as brightness and two more channels, or as they are. A marker in the data tells which. Without one
 * an entry of the file can tell it, which our decoder does not see.
 */
function isCodedInRareWay(dict, info, count) {
  const entry = dict.lookup(N('DecodeParms'))?.lookup?.(N('ColorTransform'))?.asNumber?.();
  return info?.adobe === null && entry !== undefined && entry !== (count === 3 ? 1 : 0);
}

/** The brightness channel as a grey JPEG. Nothing gets lost, because the picture is not decoded for that. */
function brightnessChannel(jpeg, info) {
  let frame;
  try {
    frame = readCoefficients(jpeg);
  } catch {
    return null; // a rare or a damaged kind
  }
  const isRgb = String.fromCharCode(...frame.channels.map(channel => channel.id)) === 'RGB';
  if (frame.channels.length !== 3 || isRgb || info.adobe === 0) return null;
  const gray = brightnessOnly(frame);
  if (!gray) return null;
  gray.channels[0].id = 1;
  return writeJpeg(gray, { progressive: false });
}

/* ---------- third way: new samples ---------- */

const grids = new WeakMap(); // by colour space

/** The shades of evenly spaced colours of a space, from 0 to 255: { shades, steps }, steps for each number of a colour. */
function gridOf(space) {
  if (!grids.has(space)) {
    const steps = Math.min(256, Math.floor(COLOURS_IN_A_GRID ** (1 / space.count)));
    const shades = Float32Array.from({ length: steps ** space.count }, (_, index) => {
      const colour = space.limits.map(([least, most], i) => {
        const step = Math.floor(index / steps ** i) % steps;
        return least + (step / (steps - 1)) * (most - least);
      });
      return 255 * space.shade(colour);
    });
    grids.set(space, { shades, steps });
  }
  return grids.get(space);
}

/**
 * The shades of all pixels. `decode` has the values that the bytes 0 and 255 stand for, for each number of a colour. The shade
 * of a colour between the points of the grid is mixed from the points around it.
 */
function shadesOf(samples, space, decode) {
  const { count, limits } = space;
  const { shades: grid, steps } = gridOf(space);
  // For each number of a colour and each byte: the point below it, and how far it is from there to the next one.
  const below = limits.map(() => new Uint32Array(256));
  const share = limits.map(() => new Float32Array(256));
  for (const [i, [least, most]] of limits.entries()) {
    const [from, to] = decode.length ? decode.slice(2 * i, 2 * i + 2) : [least, most];
    for (let byte = 0; byte < 256; byte++) {
      const value = from + (byte / 255) * (to - from);
      const place = Math.min(1, Math.max(0, (value - least) / (most - least))) * (steps - 1);
      const point = Math.min(steps - 2, Math.floor(place));
      below[i][byte] = point * steps ** i;
      share[i][byte] = place - point;
    }
  }
  const corners = Array.from({ length: 2 ** count }, (_, corner) =>
    limits.reduce((sum, _limit, i) => sum + ((corner >> i) & 1) * steps ** i, 0),
  );
  const mixed = new Float32Array(corners.length);
  const shades = new Uint8Array(samples.length / count);
  for (let pixel = 0, at = 0; pixel < shades.length; pixel++, at += count) {
    let point = 0;
    for (let i = 0; i < count; i++) point += below[i][samples[at + i]];
    for (let corner = 0; corner < corners.length; corner++)
      mixed[corner] = grid[point + corners[corner]];
    for (let i = count - 1; i >= 0; i--) {
      const half = 1 << i;
      const part = share[i][samples[at + i]];
      for (let corner = 0; corner < half; corner++)
        mixed[corner] += part * (mixed[corner + half] - mixed[corner]);
    }
    shades[pixel] = Math.round(mixed[0]);
  }
  return shades;
}

/** One bit for each pixel. It is set where all numbers of the colour lie within `ranges`: these pixels are not drawn. */
function maskOf(context, { samples, width, height }, count, ranges) {
  const row = Math.ceil(width / 8);
  const bits = new Uint8Array(row * height);
  for (let y = 0, at = 0; y < height; y++)
    for (let x = 0; x < width; x++, at += count) {
      let isHidden = true;
      for (let i = 0; i < count && isHidden; i++)
        isHidden = samples[at + i] >= ranges[2 * i] && samples[at + i] <= ranges[2 * i + 1];
      if (isHidden) bits[y * row + (x >> 3)] |= 128 >> (x & 7);
    }
  const mask = context.flateStream(bits, {
    Type: 'XObject',
    Subtype: 'Image',
    Width: width,
    Height: height,
    ImageMask: true,
    BitsPerComponent: 1,
  });
  return context.register(mask);
}

function withNewSamples(context, qpdf, picture, space, { bits, decode, isJpeg, info }) {
  const { count } = space;
  const { samples, width, height } = readSamples(context, qpdf, picture, { count });
  const entries = {
    ColorSpace: 'DeviceGray',
    BitsPerComponent: 8,
    Width: width,
    Height: height,
    Decode: undefined,
    DecodeParms: undefined,
  };
  const hidden = picture.dict.lookup(N('Mask'));
  if (hidden instanceof PDFArray) {
    const ranges = numbers(hidden).map(value => (value * 255) / (2 ** bits - 1));
    entries.Mask = maskOf(context, { samples, width, height }, count, ranges);
  }
  const shades = shadesOf(samples, space, decode);
  const quality = info?.quality ?? USUAL_QUALITY;
  const jpeg = isJpeg && encodeJpeg(qpdf, shades, width, height, 1, quality);
  const packed = jpeg
    ? { data: jpeg, Filter: 'DCTDecode' }
    : packSamples(shades, { width, height, count: 1 }, 6);
  return { ...entries, ...packed };
}

/* ---------- all together ---------- */

/** The see-through edges of some pictures are mixed with a colour already. It is noted in the mask and has to be grey, too. */
function grayMatte(context, dict, space) {
  const mask = dict.lookup(N('SMask'));
  const matte = mask instanceof PDFRawStream ? numbers(mask.dict.lookup(N('Matte'))) : [];
  if (!matte.length) return;
  const copy = mask.dict.clone(context);
  copy.set(N('Matte'), context.obj([written(space.shade(matte))]));
  dict.set(N('SMask'), context.register(PDFRawStream.of(copy, mask.contents)));
}

/** The picture without colours, or null when it has none. Throws Unsupported when it cannot be converted. */
export function grayPicture(context, qpdf, picture) {
  const { dict, contents } = picture;
  if (dict.lookup(N('ImageMask')) === PDFBool.True) return null; // drawn in a colour of the page
  const given = dict.lookup(N('ColorSpace'));
  if (!given) throw new Unsupported('picture without a colour space'); // possible in JPEG 2000
  const space = graySpace(given);
  if (space === GRAY) return null;

  const filters = filtersOf(dict);
  const isJpeg = filters.at(-1) === 'DCTDecode';
  const info = isJpeg && filters.length === 1 ? jpegInfo(contents) : null;
  const isRare =
    space.isPattern ||
    space.count > MOST_NUMBERS ||
    filters.includes('JPXDecode') ||
    isCodedInRareWay(dict, info, space.count);
  if (isRare) throw new Unsupported('picture of a rare kind');

  const bits = isJpeg ? 8 : (dict.lookup(N('BitsPerComponent'))?.asNumber?.() ?? 8);
  const decode = numbers(dict.lookup(N('Decode')));
  const facts = { bits, decode, isJpeg, info };
  const isUsual = info && space === RGB && !decode.length && !dict.has(N('Mask'));
  const channel = isUsual && brightnessChannel(contents, info);
  const { data = contents, ...entries } = channel
    ? { data: channel, ColorSpace: 'DeviceGray', DecodeParms: undefined }
    : (withGrayList(space, facts) ?? withNewSamples(context, qpdf, picture, space, facts));

  const gray = dict.clone(context);
  gray.delete(N('Alternates'));
  grayMatte(context, gray, space);
  for (const [key, value] of Object.entries(entries))
    if (value === undefined) gray.delete(N(key));
    else gray.set(N(key), context.obj(value));
  return PDFRawStream.of(gray, data);
}
