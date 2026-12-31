// The structure of a TIFF file: a list of pages, each with numbered fields that hold one or more values.

/** The fields that matter for the picture. All others are skipped, so damage to them does no harm. */
const FIELDS = {
  254: 'purpose',
  256: 'width',
  257: 'height',
  258: 'bits',
  259: 'compression',
  262: 'ink',
  266: 'bitOrder',
  273: 'stripOffsets',
  274: 'orientation',
  277: 'channels',
  278: 'rowsPerStrip',
  279: 'stripLengths',
  282: 'resolutionX',
  283: 'resolutionY',
  284: 'arrangement',
  292: 'faxOptions',
  296: 'resolutionUnit',
  317: 'predictor',
  320: 'palette',
  322: 'tileWidth',
  323: 'tileHeight',
  324: 'tileOffsets',
  325: 'tileLengths',
  338: 'extraChannels',
  339: 'numberKind',
  347: 'jpegTables',
  513: 'oldJpegOffset',
  530: 'colorSteps',
  34675: 'profile',
};

/** How the values of a field are stored, by the number of their type: length in bytes, and how to read one. */
const TYPES = {
  1: [1],
  3: [2, (view, at, isLittle) => view.getUint16(at, isLittle)],
  4: [4, (view, at, isLittle) => view.getUint32(at, isLittle)],
  5: [8, (view, at, isLittle) => view.getUint32(at, isLittle) / view.getUint32(at + 4, isLittle)],
  7: [1],
  11: [4, (view, at, isLittle) => view.getFloat32(at, isLittle)],
  12: [8, (view, at, isLittle) => view.getFloat64(at, isLittle)],
  16: [8, (view, at, isLittle) => Number(view.getBigUint64(at, isLittle))],
};

const LITTLE_ENDIAN = 0x4949;
const BIG_TIFF = 43; // the usual kind has 42 here

class Structure {
  constructor(bytes) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.isLittle = this.view.getUint16(0) === LITTLE_ENDIAN;
    // BigTIFF is for files above 4 GB. Some programs use it for small files as well.
    this.isBig = this.short(2) === BIG_TIFF;
    this.offsetLength = this.isBig ? 8 : 4;
  }

  short(at) {
    return this.view.getUint16(at, this.isLittle);
  }

  offset(at) {
    const [, read] = TYPES[this.isBig ? 16 : 4];
    return read(this.view, at, this.isLittle);
  }

  /** The values of the field at this place, or null when they cannot be read. */
  values(at) {
    const [length, read] = TYPES[this.short(at + 2)] || [];
    const count = this.offset(at + 4);
    const place = at + 4 + this.offsetLength;
    const start = count * length > this.offsetLength ? this.offset(place) : place;
    if (!length || !count || start + count * length > this.bytes.length) return null;
    if (!read) return this.bytes.subarray(start, start + count);
    return Array.from({ length: count }, (_, i) =>
      read(this.view, start + i * length, this.isLittle),
    );
  }

  /** The page at this place, where the next one is, and whether the list of its fields is complete. */
  page(at) {
    const count = this.isBig ? this.offset(at) : this.short(at);
    const first = at + (this.isBig ? 8 : 2);
    const fieldLength = 4 + 2 * this.offsetLength;
    const end = first + count * fieldLength;
    const isWhole = end + this.offsetLength <= this.bytes.length;
    const page = {};
    for (let field = first; field < end; field += fieldLength) {
      if (field + fieldLength > this.bytes.length) break;
      const name = FIELDS[this.short(field)];
      const values = name && this.values(field);
      if (values) page[name] = values;
    }
    return { page, next: isWhole ? this.offset(end) : 0, isWhole };
  }
}

/**
 * All pages of a file: { pages, isLittle, isWhole }. A page has the names above with lists of values, as in
 * { width: [800], bits: [8, 8, 8] }. isWhole is false when the list of pages is damaged, so that some may be missing.
 */
export function readStructure(bytes) {
  const file = new Structure(bytes);
  const pages = [];
  const seen = new Set();
  let isWhole = true;
  let at = file.offset(file.isBig ? 8 : 4);
  while (at) {
    if (seen.has(at) || at + 2 > bytes.length)
      return { pages, isLittle: file.isLittle, isWhole: false };
    seen.add(at);
    const { page, next, isWhole: hasAllFields } = file.page(at);
    pages.push(page);
    isWhole &&= hasAllFields;
    at = next;
  }
  return { pages, isLittle: file.isLittle, isWhole };
}
