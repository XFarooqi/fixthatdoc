// Reads and changes single values of an EXIF block. Such a block is a small TIFF file: a mark for the byte
// order, then directories with entries of 12 bytes. JPEG keeps it behind the word "Exif", PNG keeps it alone.
import { concat, pbe16, pbe32, te } from './bytes.js';

const ORIENTATION = 0x0112;
const X_RESOLUTION = 0x011a;
const Y_RESOLUTION = 0x011b;
const RESOLUTION_UNIT = 0x0128;
const PREVIEW_START = 0x0201;
const PREVIEW_LENGTH = 0x0202;
const CAMERA_DIRECTORY = 0x8769;
const PIXEL_WIDTH = 0xa002;
const PIXEL_HEIGHT = 0xa003;

const SHORT = 3; // types of values
const RATIONAL = 5;
const NO_UNIT = 1; // values of RESOLUTION_UNIT
const PER_INCH = 2;
const PER_CENTIMETRE = 3;
const MAX_DPI = 65535; // the most that a JPEG header can hold

function open(block) {
  const view = new DataView(block.buffer, block.byteOffset, block.byteLength);
  const isLittle = view.getUint16(0) === 0x4949; // "II". Else "MM", with the high byte first.
  return {
    u16: at => view.getUint16(at, isLittle),
    u32: at => view.getUint32(at, isLittle),
    setU16: (at, value) => view.setUint16(at, value, isLittle),
    setU32: (at, value) => view.setUint32(at, value, isLittle),
    mainDirectory: view.getUint32(4, isLittle),
  };
}

/** Position of the entry with this number, or null. */
function find(exif, directory, tag) {
  const count = exif.u16(directory);
  for (let i = 0; i < count; i++) {
    const entry = directory + 2 + i * 12;
    if (exif.u16(entry) === tag) return entry;
  }
  return null;
}

/** Works with a block that may be cut short. In that case the answer is null. */
function attempt(work, block) {
  try {
    return work(open(block));
  } catch {
    return null;
  }
}

/** 1 to 8. 1 is upright. */
export function orientation(block) {
  const value = attempt(exif => {
    const entry = find(exif, exif.mainDirectory, ORIENTATION);
    return entry && exif.u16(entry + 8);
  }, block);
  return value >= 1 && value <= 8 ? value : 1;
}

/** Returns false when the block has no entry for it. */
export const setOrientation = (block, value) =>
  !!attempt(exif => {
    const entry = find(exif, exif.mainDirectory, ORIENTATION);
    if (entry) exif.setU16(entry + 8, value);
    return entry;
  }, block);

/** Print resolution as [x, y] in dots per inch, or null. */
export const resolution = block =>
  attempt(exif => {
    const read = tag => {
      const entry = find(exif, exif.mainDirectory, tag);
      const at = entry && exif.u32(entry + 8);
      return at && exif.u32(at) / exif.u32(at + 4);
    };
    const x = read(X_RESOLUTION);
    const y = read(Y_RESOLUTION) || x;
    const unitEntry = find(exif, exif.mainDirectory, RESOLUTION_UNIT);
    const unit = unitEntry ? exif.u16(unitEntry + 8) : PER_INCH;
    const isSensible = [x, y].every(value => value >= 1 && value <= MAX_DPI);
    if (unit === NO_UNIT || !isSensible) return null;
    return unit === PER_CENTIMETRE ? [x * 2.54, y * 2.54] : [x, y];
  }, block);

/** Changes the entries that are there. It does not add any. */
export const setResolution = (block, [x, y]) =>
  attempt(exif => {
    const write = (tag, value) => {
      const entry = find(exif, exif.mainDirectory, tag);
      if (!entry) return;
      const at = exif.u32(entry + 8);
      if (at + 8 > block.length) return;
      exif.setU32(at, value);
      exif.setU32(at + 4, 1);
    };
    write(X_RESOLUTION, x);
    write(Y_RESOLUTION, y);
    const unit = find(exif, exif.mainDirectory, RESOLUTION_UNIT);
    if (unit) exif.setU16(unit + 8, PER_INCH);
  }, block);

export const setPixelSize = (block, width, height) =>
  attempt(exif => {
    const link = find(exif, exif.mainDirectory, CAMERA_DIRECTORY);
    if (!link) return;
    const directory = exif.u32(link + 8);
    const write = (tag, value) => {
      const entry = find(exif, directory, tag);
      if (!entry) return;
      if (exif.u16(entry + 2) === SHORT) exif.setU16(entry + 8, value);
      else exif.setU32(entry + 8, value);
    };
    write(PIXEL_WIDTH, width);
    write(PIXEL_HEIGHT, height);
  }, block);

/** Where the second directory is linked, and the bytes of the small preview that it describes, if there is one. */
function previewIn(exif, block) {
  const link = exif.mainDirectory + 2 + exif.u16(exif.mainDirectory) * 12;
  const directory = exif.u32(link);
  const start = directory && find(exif, directory, PREVIEW_START);
  const length = directory && find(exif, directory, PREVIEW_LENGTH);
  if (!start || !length) return { link, bytes: null };
  const from = exif.u32(start + 8);
  return { link, bytes: block.subarray(from, from + exif.u32(length + 8)) };
}

/** The small preview, a JPEG file inside of the block, or null. Changes to it change the block. */
export const preview = block => attempt(exif => previewIn(exif, block).bytes, block);

/** TRAP: the preview shows the ORIGINAL picture. After a crop it still shows what was cut away. */
export const wipePreview = block =>
  attempt(exif => {
    const { link, bytes } = previewIn(exif, block);
    bytes?.fill(0);
    exif.setU32(link, 0);
  }, block);

/** A new block of 26 to 78 bytes that holds nothing but the orientation and, if given, the print resolution. */
export function create({ orientation: turn = 1, dpi } = {}) {
  const entries = [[ORIENTATION, SHORT, concat(pbe16(turn), [0, 0])]];
  const header = 8;
  const valuesAt = header + 2 + (dpi ? 4 : 1) * 12 + 4;
  if (dpi)
    entries.push(
      [X_RESOLUTION, RATIONAL, pbe32(valuesAt)],
      [Y_RESOLUTION, RATIONAL, pbe32(valuesAt + 8)],
      [RESOLUTION_UNIT, SHORT, concat(pbe16(PER_INCH), [0, 0])],
    );
  return concat(
    te.encode('MM'),
    pbe16(42),
    pbe32(header),
    pbe16(entries.length),
    ...entries.map(([tag, type, value]) => concat(pbe16(tag), pbe16(type), pbe32(1), value)),
    pbe32(0), // no further directory
    dpi ? concat(pbe32(dpi[0]), pbe32(1), pbe32(dpi[1]), pbe32(1)) : [],
  );
}
