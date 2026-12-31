// Reads TIFF files: what a page looks like, and its samples turned into colours. tiff-structure.js reads the fields of
// the pages, tiff-samples.js unpacks the picture data.
import * as ICC from './icc.js';
import { refuse, whole } from './bytes.js';
import { orient } from './ops.js';
import { isFax, isJpeg, isKnown, readSamples } from './tiff-samples.js';
import { readStructure } from './tiff-structure.js';

const COMPRESSION_NAMES = {
  34712: 'JPEG 2000',
  34925: 'LZMA',
  50000: 'Zstandard',
  50001: 'WebP',
  50002: 'JPEG XL',
};
const MOST_CHANNELS = 64;
const SIGNED = 2; // kinds of numbers
const FLOATING_POINT = 3;
// How the numbers in the file stand for colours.
const WHITE_IS_ZERO = 0;
const BLACK_IS_ZERO = 1;
const RGB = 2;
const PALETTE = 3;
const CMYK = 5;
const YCBCR = 6;
const COLOR_CHANNELS = {
  [WHITE_IS_ZERO]: 1,
  [BLACK_IS_ZERO]: 1,
  [RGB]: 3,
  [PALETTE]: 1,
  [CMYK]: 4,
  [YCBCR]: 3,
};

/** The first value of a field, for those that have only one. */
const field = (page, name, fallback) => page[name]?.[0] ?? fallback;

/** What a page looks like inside the file. Throws when it is of a kind that cannot be read correctly. */
function describe(page, isLittle) {
  const compression = field(page, 'compression', 1);
  const bits = field(page, 'bits', 1);
  const ink = field(page, 'ink', bits === 1 ? WHITE_IS_ZERO : RGB);
  const channels = field(page, 'channels', page.bits?.length || 1);
  const colors = COLOR_CHANNELS[ink];
  const hasPlanes = field(page, 'arrangement', 1) === 2 && channels > 1;
  const isPhoto = isJpeg(compression);

  if (!isKnown(compression))
    refuse((COMPRESSION_NAMES[compression] || 'an unusual') + ' compression');
  if (!colors) refuse(ink === 8 || ink === 9 ? 'LAB colours' : 'unusual colours');
  if (![1, 2, 4, 8, 16].includes(bits)) refuse(bits + '-bit colours');
  if (page.bits?.some(depth => depth !== bits)) refuse('colour channels of different depth');
  if (channels > MOST_CHANNELS) refuse('an unusual number of colour channels');
  if ([SIGNED, FLOATING_POINT].includes(field(page, 'numberKind')))
    refuse('an unusual kind of numbers');
  if (ink === PALETTE && (bits > 8 || !page.palette)) refuse('an unusual list of colours');
  if (ink === YCBCR && !isPhoto && (page.colorSteps || [2, 2]).some(step => step !== 1))
    refuse('YCbCr colours of reduced resolution');
  if (isPhoto && (![1, 3].includes(channels) || hasPlanes || bits !== 8))
    refuse('an unusual kind of JPEG data');
  if (isFax(compression) && (bits !== 1 || channels !== 1))
    refuse('fax compression for coloured pictures');
  if (field(page, 'predictor', 1) > (bits < 8 ? 1 : 2)) refuse('an unusual order of the data');
  return {
    width: field(page, 'width'),
    height: field(page, 'height'),
    compression,
    bits,
    ink,
    isJpeg: isPhoto,
    channels,
    colors,
    hasPlanes,
    isLittle,
  };
}

/** What the channel after the colours means: 'none', 'alpha', or 'premultiplied' (colours already dimmed). */
function alphaOf(page, { channels, colors }) {
  if (channels <= colors) return 'none';
  const usual = colors === 4 ? 0 : 2; // a fifth printing ink, but transparency in pictures for the screen
  const meaning = field(page, 'extraChannels', usual);
  if (meaning === 0) return 'none';
  return meaning === 1 ? 'premultiplied' : 'alpha';
}

/** The pixels for every value that a sample of a grey or palette page can have. */
function pixelTable(page, { ink, bits }) {
  const highest = bits < 8 ? (1 << bits) - 1 : 255;
  const { palette } = page;
  const isSixteenBit = palette?.some(value => value > 255);
  const table = new Uint8Array((highest + 1) * 4);
  for (let value = 0; value <= highest; value++) {
    const share = (ink === WHITE_IS_ZERO ? highest - value : value) / highest;
    for (let c = 0; c < 3; c++) {
      const entry = ink === PALETTE ? palette[c * (highest + 1) + value] : Math.round(share * 255);
      table[value * 4 + c] = ink === PALETTE && isSixteenBit ? entry >> 8 : entry;
    }
    table[value * 4 + 3] = 255;
  }
  return new Uint32Array(table.buffer);
}

/** Colour of the samples at one place in a page with three or four colour channels, written into a pixel. */
const WRITERS = {
  [RGB](samples, from, data, to) {
    data[to] = samples[from];
    data[to + 1] = samples[from + 1];
    data[to + 2] = samples[from + 2];
  },
  [CMYK](samples, from, data, to) {
    const light = (255 - samples[from + 3]) / 255;
    data[to] = whole((255 - samples[from]) * light);
    data[to + 1] = whole((255 - samples[from + 1]) * light);
    data[to + 2] = whole((255 - samples[from + 2]) * light);
  },
  [YCBCR](samples, from, data, to) {
    const y = samples[from];
    const blue = samples[from + 1] - 128;
    const red = samples[from + 2] - 128;
    data[to] = whole(y + 1.402 * red);
    data[to + 1] = whole(y - 0.344136 * blue - 0.714136 * red);
    data[to + 2] = whole(y + 1.772 * blue);
  },
};

/** Makes the pixels as transparent as the file says. Colours that were stored dimmed get their strength back. */
function addAlpha(data, samples, alpha, { channels, colors }) {
  for (let to = 0, from = colors; to < data.length; to += 4, from += channels) {
    const value = samples[from];
    data[to + 3] = value;
    if (alpha !== 'premultiplied' || value === 0 || value === 255) continue;
    for (let c = 0; c < 3; c++) data[to + c] = whole((data[to + c] * 255) / value);
  }
}

const isTurned = page => field(page, 'orientation', 1) >= 5;

/** Print resolution of the upright page in dots per inch as [x, y], or null. A fax has 204 across and 98 down. */
function resolution(page) {
  const isUsable = dots => dots > 0 && Number.isFinite(dots);
  const [x, y] = ['resolutionX', 'resolutionY']
    .map(name => field(page, name))
    .map(dots => isUsable(dots) && dots);
  if (!x && !y) return null;
  const perInch = field(page, 'resolutionUnit') === 3 ? 2.54 : 1;
  const stored = [(x || y) * perInch, (y || x) * perInch];
  return isTurned(page) ? stored.reverse() : stored;
}

/** True when the file ends before the picture data does. */
function isCut(page, fileLength) {
  const starts = page.tileOffsets || page.stripOffsets || [];
  const lengths = page.tileLengths || page.stripLengths || [];
  return starts.some((start, i) => start + (lengths[i] || 0) > fileLength);
}

async function readPage(bytes, page, isLittle) {
  const kind = describe(page, isLittle);
  const { width, height, channels, colors } = kind;
  const { samples, isWhole } = await readSamples(bytes, page, kind);
  const ink = kind.isJpeg && colors === 3 ? RGB : kind.ink; // the JPEG decoder has already changed it
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  if (colors === 1) {
    const table = pixelTable(page, kind);
    const pixels = new Uint32Array(data.buffer);
    for (let i = 0; i < pixels.length; i++) pixels[i] = table[samples[i * channels]];
  } else {
    const write = WRITERS[ink];
    for (let i = 0; i < width * height; i++) write(samples, i * channels, data, i * 4);
  }
  const alpha = alphaOf(page, kind);
  if (alpha !== 'none') addAlpha(data, samples, alpha, kind);
  const color = page.profile ? ICC.convertToSrgb(data, page.profile) : { converted: false };
  const picture = orient({ data, width, height }, field(page, 'orientation', 1));
  return { ...picture, color, isDamaged: !isWhole };
}

const IS_SMALLER_COPY = 1; // bits of the purpose of a page
const IS_MASK = 4;

/** The pages of a file, not unpacked yet. Previews and masks that some programs add are left out. */
function pagesOf(bytes) {
  const { pages, ...structure } = readStructure(bytes);
  const pictures = pages.filter(page => field(page, 'width') && field(page, 'height'));
  const isExtra = page => field(page, 'purpose', 0) & (IS_SMALLER_COPY | IS_MASK);
  const real = pictures.filter(page => !isExtra(page));
  return { pages: real.length ? real : pictures, ...structure };
}

/** What is known about every page without unpacking it. isCmyk and isJpeg tell how a page is stored. */
export function listPages(bytes) {
  const { pages, isLittle } = pagesOf(bytes);
  return pages.map(page => {
    const { width, height, bits, ink, isJpeg: isPhoto } = describe(page, isLittle);
    return {
      width: isTurned(page) ? height : width,
      height: isTurned(page) ? width : height,
      dpi: resolution(page),
      bits,
      isCmyk: ink === CMYK,
      isYcbcr: ink === YCBCR && !isPhoto,
      isJpeg: isPhoto,
    };
  });
}

/** One page of a TIFF file, upright and in sRGB. A long scan would not fit into the memory as a whole. */
export async function decodePage(bytes, index = 0) {
  const { pages, isLittle } = pagesOf(bytes);
  const page = pages[index];
  if (!page) throw new Error('No readable page in this TIFF');
  const picture = await readPage(bytes, page, isLittle);
  return { ...picture, dpi: resolution(page), bits: field(page, 'bits', 1) };
}

/** See health.js */
export function health(bytes) {
  const { pages, isWhole } = pagesOf(bytes);
  if (!pages.length) return 'empty';
  return !isWhole || pages.some(page => isCut(page, bytes.length)) ? 'cut' : 'ok';
}
