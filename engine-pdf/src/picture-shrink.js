// Makes the pictures of a PDF file smaller: fewer pixels where more are stored than anybody can see, and JPEG with a lower
// quality for photos. A new version is only taken when it really saves space.
import {
  N,
  nameOf,
  PDFArray,
  PDFBool,
  PDFDict,
  PDFHexString,
  PDFRawStream,
  PDFStream,
  PDFString,
  streamBytes,
} from './doc.js';
import { jpegInfo } from './jpeg-info.js';
import { filtersOf, looksLikePhoto, packSamples, readSamples, sizeOf } from './picture-samples.js';
import { encodeJpeg } from './qpdf.js';
import { resample } from './resample.js';

const SMALLEST = 6000; // bytes. Below that there is nothing to gain
const POINTS_PER_INCH = 72;
/** Scans in black and white cannot get smaller, JPEG 2000 and encrypted data cannot be read here. */
const KEPT_FILTERS = new Set(['JBIG2Decode', 'CCITTFaxDecode', 'JPXDecode', 'Crypt']);

const NAMED_COLOURS = { CalGray: 1, DeviceCMYK: 4, DeviceGray: 1, DeviceRGB: 3 };

/**
 * What the samples in a colour space are: { count } numbers for each pixel. For a list of colours there are also `palette`, its
 * colours as bytes, and `base`, the space that these are in. isFragile: JPEG would mix numbers that have nothing to do with
 * each other. Returns null for spaces that are better left alone.
 */
function coloursOf(context, object) {
  const space = context.lookup(object);
  const name = nameOf(space);
  if (name) return NAMED_COLOURS[name] ? { count: NAMED_COLOURS[name] } : null;
  if (!(space instanceof PDFArray)) return null;
  if (space.size() === 1) return coloursOf(context, space.lookup(0));
  switch (nameOf(space.lookup(0))) {
    case 'ICCBased': {
      const count = space.lookup(1)?.dict?.lookup(N('N'))?.asNumber?.();
      return [1, 3, 4].includes(count) ? { count } : null;
    }
    case 'CalGray':
    case 'Separation':
      return { count: 1 };
    case 'CalRGB':
      return { count: 3 };
    case 'Lab':
      return { count: 3, isFragile: true };
    case 'DeviceN': {
      const names = space.lookup(1);
      const count = names instanceof PDFArray ? names.size() : 0;
      return [1, 3, 4].includes(count) ? { count, isFragile: count > 1 } : null;
    }
    case 'Indexed':
      return listedColours(context, space);
    default:
      return null;
  }
}

function listedColours(context, space) {
  const base = coloursOf(context, space.get(1));
  const highest = space.lookup(2)?.asNumber?.();
  const table = space.lookup(3);
  const isText = table instanceof PDFString || table instanceof PDFHexString;
  const palette = isText ? table.asBytes() : table instanceof PDFStream ? streamBytes(table) : null;
  if (!base || base.palette || !palette || !(palette.length >= (highest + 1) * base.count))
    return null;
  return { count: base.count, isFragile: base.isFragile, palette, highest, base: space.get(1) };
}

/** A picture that can be made smaller, or null for one that is better left alone. `place` comes from picturePlaces(). */
export function shrinkablePicture(context, place) {
  const stream = context.lookup(place.ref);
  if (!(stream instanceof PDFRawStream) || stream.contents.length < SMALLEST) return null;
  const { dict, contents } = stream;
  const filters = filtersOf(dict);
  if (filters.some(filter => KEPT_FILTERS.has(filter))) return null;
  const isBlackAndWhite =
    dict.lookup(N('ImageMask')) === PDFBool.True ||
    dict.lookup(N('BitsPerComponent'))?.asNumber?.() === 1;
  // One colour can stand for "transparent", and colours can be mixed with a background already. Both need exact values.
  const needsExactColours =
    dict.lookup(N('Mask')) instanceof PDFArray || place.hasMatte || dict.get(N('Matte'));
  if (isBlackAndWhite || needsExactColours) return null;

  const colours = coloursOf(context, dict.get(N('ColorSpace')));
  if (!colours || (colours.palette && dict.get(N('Decode')))) return null;
  const isJpeg = filters.at(-1) === 'DCTDecode';
  const info = isJpeg && filters.length === 1 ? jpegInfo(contents) : null;
  if (info && info.comps !== colours.count) return null; // the file contradicts itself
  const settings = dict.lookup(N('DecodeParms'));
  if (isJpeg && settings instanceof PDFDict && settings.get(N('ColorTransform'))) return null;

  const { width, height } = sizeOf(stream);
  const perInch = [width / place.width, height / place.height].map(dots => dots * POINTS_PER_INCH);
  return {
    place,
    stream,
    width,
    height,
    colours,
    isJpeg,
    quality: info?.quality,
    dpi: Math.round(Math.min(...perInch)),
    versions: new Map(),
  };
}

/** The colours of all pixels as { samples, width, height, count }. */
function readColours(context, qpdf, { stream, colours }) {
  const { count, palette, highest } = colours;
  if (!palette) return { ...readSamples(context, qpdf, stream, { count }), count };
  const { samples, ...size } = readSamples(context, qpdf, stream, { count: 1, isPalette: true });
  const pixels = new Uint8Array(samples.length * count);
  for (let i = 0, to = 0; i < samples.length; i++) {
    const entry = Math.min(samples[i], highest) * count;
    for (let k = 0; k < count; k++) pixels[to++] = palette[entry + k];
  }
  return { samples: pixels, ...size, count };
}

const between = (least, value, most) => Math.min(most, Math.max(least, value));

/**
 * A version of a picture for { dpi, quality }: { width, height, data, entries, saved }, or null when the original is better.
 * isExact: every bit counts, because a file has to get below a certain size.
 */
export function smallerVersion(context, qpdf, picture, { dpi, quality, isExact = false }) {
  const { place, colours, stream } = picture;
  // A picture as large as the page is usually a scan with small text, which has to stay readable.
  const wanted = place.cover > 0.6 ? (dpi * 4) / 3 : dpi;
  const tolerance = isExact ? 1.03 : 1.25; // the step from 160 to 150 dpi costs more than it brings
  let { width, height } = picture;
  if (!place.isFixed && picture.dpi > wanted * tolerance) {
    width = between(1, Math.round((place.width / POINTS_PER_INCH) * wanted), width);
    height = between(1, Math.round((place.height / POINTS_PER_INCH) * wanted), height);
  }
  const isSmaller = width < picture.width || height < picture.height;
  if (!isSmaller) {
    // Each time a photo is packed as JPEG it gets a little worse, so there has to be a real difference in quality.
    const isGoodEnough = picture.isJpeg && !(picture.quality > quality + (isExact ? 2 : 7));
    if (isGoodEnough || place.isMask || colours.isFragile) return null;
  }
  const key = `${width} x ${height}, ${quality}`;
  if (!picture.versions.has(key)) {
    const version = pack(context, qpdf, picture, { width, height, quality });
    const saved = stream.contents.length - version.data.length;
    const isWorthIt = version.data.length < stream.contents.length * 0.95;
    picture.versions.set(key, isWorthIt ? { ...version, saved } : null);
  }
  return picture.versions.get(key);
}

function pack(context, qpdf, picture, { width, height, quality }) {
  const { place, colours, isJpeg } = picture;
  const original = readColours(context, qpdf, picture);
  const { count } = original;
  picture.isPhoto ??= isJpeg || looksLikePhoto(original.samples, original);
  const samples = resample(original.samples, original, width, height);
  const canBeJpeg = picture.isPhoto && !place.isMask && !colours.isFragile;
  const jpeg = canBeJpeg && encodeJpeg(qpdf, samples, width, height, count, quality);
  const { data, ...entries } = jpeg
    ? { data: jpeg, Filter: 'DCTDecode' }
    : packSamples(samples, { width, height, count });
  return { data, entries: { Width: width, Height: height, BitsPerComponent: 8, ...entries } };
}

/** Puts a version from smallerVersion() in the place of the picture. */
export function replacePicture(context, { place, stream, colours }, { data, entries }) {
  const dict = stream.dict.clone(context);
  for (const key of ['Filter', 'DecodeParms', 'Length', ...Object.keys(entries)])
    dict.delete(N(key));
  for (const [key, value] of Object.entries(entries)) dict.set(N(key), context.obj(value));
  if (colours.palette) dict.set(N('ColorSpace'), colours.base);
  context.assign(place.ref, PDFRawStream.of(dict, data));
}
