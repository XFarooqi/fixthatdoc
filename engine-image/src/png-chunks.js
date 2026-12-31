// The parts of a PNG file. They are called chunks: each has a length, a type of four letters, data and a checksum.
import { ascii, be32, concat, crc32, pbe32, te, u8 } from './bytes.js';

export const SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const HEADER_LENGTH = 13;
const PICTURE_DATA = new Set(['IDAT', 'fdAT']);
const NOTHING = new Uint8Array(0);

// Colour types: what a pixel consists of.
export const GREY = 0;
export const RGB = 2;
export const PALETTE = 3;
export const GREY_ALPHA = 4;
export const RGB_ALPHA = 6;
const BIT_DEPTHS = {
  [GREY]: [1, 2, 4, 8, 16],
  [RGB]: [8, 16],
  [PALETTE]: [1, 2, 4, 8],
  [GREY_ALPHA]: [8, 16],
  [RGB_ALPHA]: [8, 16],
};

export function chunk(type, data = NOTHING) {
  const body = concat(te.encode(type), data);
  return concat(pbe32(data.length), body, pbe32(crc32(body)));
}

/** The print resolution, given in dots per inch. The file holds dots per metre. */
export function resolutionChunk(x, y = x) {
  const perMetre = dpi => pbe32(Math.round(dpi / 0.0254));
  return chunk('pHYs', concat(perMetre(x), perMetre(y), [1]));
}

export const readHeader = data => ({
  width: be32(data, 0),
  height: be32(data, 4),
  bits: data[8],
  colorType: data[9],
  isInterlaced: data[12] === 1,
});

/** Refuses a file without a correct header, as browsers do. With a damaged one, the picture could have any size. */
function checkHeader(bytes) {
  if (be32(bytes, 0) !== 0x89504e47) throw new Error('Not a PNG');
  const start = SIGNATURE.length;
  const end = start + 8 + HEADER_LENGTH;
  const isHeader = be32(bytes, start) === HEADER_LENGTH && ascii(bytes, start + 4, 4) === 'IHDR';
  const isIntact = be32(bytes, end) === crc32(bytes.subarray(start + 4, end));
  const { width, height, bits, colorType } = readHeader(bytes.subarray(start + 8, end));
  if (!isHeader || !isIntact || !width || !height || !BIT_DEPTHS[colorType]?.includes(bits))
    throw new Error('Damaged PNG header');
}

/**
 * The parts of a PNG file as { type, data, raw }. A file that was cut off has picture data in its last part and
 * no end mark. What is there of the picture is kept, and the end mark is added, so that the parts can be written
 * again as a valid file. isAdded tells that the end was missing.
 */
export function chunks(bytes) {
  const file = u8(bytes);
  checkHeader(file);
  const list = [];
  let at = SIGNATURE.length;
  while (at + 8 <= file.length) {
    const length = be32(file, at);
    const type = ascii(file, at + 4, 4);
    const end = at + 12 + length;
    const data = file.subarray(at + 8, at + 8 + length);
    if (type === 'IEND') {
      list.push({ type, data: NOTHING, raw: chunk(type) });
      return list;
    }
    if (end <= file.length) list.push({ type, data, raw: file.subarray(at, end) });
    else if (PICTURE_DATA.has(type)) list.push({ type, data, raw: chunk(type, data) });
    at = end;
  }
  list.push({ type: 'IEND', data: NOTHING, raw: chunk('IEND'), isAdded: true });
  return list;
}

/** The data of the first chunk of a type, or undefined. */
export const dataOf = (list, wanted) => list.find(({ type }) => type === wanted)?.data;
