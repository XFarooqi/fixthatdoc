// Is a picture file complete? A file that was cut off during a download or a copy still opens in most
// programs, with an empty or grey rest and without a word, so the app has to look for itself.
import * as JPG from './jpeg.js';
import * as PNG from './png.js';
import * as WEBP from './webp.js';
import * as TIFF from './tiff.js';
import { be32, isUnsupported, le16, le32, u8 } from './bytes.js';

const isCut = condition => (condition ? 'cut' : 'ok');

/** A header, then blocks. Each block ends with parts of up to 255 bytes and a zero. */
function gif(bytes) {
  const EXTENSION = 0x21;
  const PICTURE = 0x2c;
  const tableLength = flags => (flags & 128 ? 3 << ((flags & 7) + 1) : 0);
  let pictures = 0;
  let at = 13 + tableLength(bytes[10]);
  while (at < bytes.length) {
    if (bytes[at] === EXTENSION) at += 2;
    else if (bytes[at] === PICTURE) {
      at += 11 + tableLength(bytes[at + 9]);
      pictures++;
    } else break; // the end mark, or something that no program reads
    while (bytes[at]) at += bytes[at] + 1;
    at++;
  }
  return pictures ? isCut(at > bytes.length) : 'empty';
}

function bmp(bytes) {
  const start = le32(bytes, 10);
  if (start >= bytes.length) return 'empty';
  const isOldHeader = le32(bytes, 14) === 12;
  const width = isOldHeader ? le16(bytes, 18) : le32(bytes, 18);
  const height = isOldHeader ? le16(bytes, 20) : Math.abs(le32(bytes, 22) | 0);
  const bitsPerPixel = le16(bytes, isOldHeader ? 24 : 28);
  const compression = isOldHeader ? 0 : le32(bytes, 30);
  const isPlain = [0, 3, 6].includes(compression);
  const rowLength = Math.ceil((width * bitsPerPixel) / 32) * 4;
  const dataLength = isPlain ? rowLength * height : le32(bytes, 34);
  const padding = 3; // some programs leave it out at the end of the last row
  return isCut(start + dataLength > bytes.length + padding);
}

function ico(bytes) {
  const count = le16(bytes, 4);
  const ends = Array.from({ length: count }, (_, i) => {
    const entry = 6 + i * 16;
    return le32(bytes, entry + 12) + le32(bytes, entry + 8);
  });
  return isCut(ends.some(end => end > bytes.length));
}

function webp(bytes) {
  const PICTURES = ['VP8 ', 'VP8L', 'ANMF'];
  const hasData = WEBP.chunks(bytes).some(
    ({ type, data }) => PICTURES.includes(type) && data.length > 10,
  );
  const padding = 1;
  return hasData ? isCut(8 + le32(bytes, 4) > bytes.length + padding) : 'empty';
}

/** HEIC and AVIF: boxes that start with their length. */
function boxes(bytes) {
  let at = 0;
  while (at + 8 <= bytes.length) {
    const length = be32(bytes, at);
    const hasLongLength = length === 1;
    if (length < 8 && !hasLongLength) break; // 0: this box goes to the end of the file
    at += hasLongLength ? be32(bytes, at + 8) * 2 ** 32 + be32(bytes, at + 12) || 16 : length;
  }
  return isCut(at > bytes.length);
}

const CHECKS = {
  jpeg: JPG.health,
  png: PNG.health,
  tiff: TIFF.health,
  webp,
  gif,
  bmp,
  ico,
  heic: boxes,
  avif: boxes,
};

/** 'ok', 'cut' when the end of the file is missing, or 'empty' when there is no picture data in it. */
export function health(bytes, kind) {
  const check = CHECKS[kind];
  if (!check) return 'ok';
  try {
    return check(u8(bytes));
  } catch (error) {
    return isUnsupported(error) ? 'ok' : 'empty'; // an unusual file is not a damaged one
  }
}
