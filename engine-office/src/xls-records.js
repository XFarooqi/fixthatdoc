// The records of an XLS file (Excel 97 to 2003). Each has a number for its kind, a length and its data.
// They are described in [MS-XLS] on learn.microsoft.com.

export const RECORD = {
  formula: 0x0006,
  endOfPart: 0x000a,
  comment: 0x001c,
  font: 0x0031,
  continued: 0x003c,
  pane: 0x0041,
  object: 0x005d,
  sheet: 0x0085,
  palette: 0x0092,
  pageSetup: 0x00a1,
  numbers: 0x00bd,
  emptyCells: 0x00be,
  richText: 0x00d6,
  cellFormat: 0x00e0,
  sharedTexts: 0x00fc,
  sharedText: 0x00fd,
  objectText: 0x01b6,
  emptyCell: 0x0201,
  number: 0x0203,
  text: 0x0204,
  boolean: 0x0205,
  window: 0x023e,
  shortNumber: 0x027e,
  start: 0x0809,
};

/** The records from an offset on: { type, data }. */
export function* recordsOf(bytes, offset = 0) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let start = offset;
  while (start + 4 <= bytes.length) {
    const type = view.getUint16(start, true);
    const length = view.getUint16(start + 2, true);
    if (start + 4 + length > bytes.length) return;
    yield { type, data: new DataView(bytes.buffer, bytes.byteOffset + start + 4, length) };
    start += 4 + length;
  }
}

/** Reads on from record to record. */
class Reader {
  #records;
  #data;
  #place = 0;

  constructor(records) {
    this.#records = [...records];
    this.#data = this.#records.shift();
  }

  /** Goes to the next record at the end of this one. */
  #turnPage() {
    while (this.#data && this.#place >= this.#data.byteLength) {
      this.#data = this.#records.shift();
      this.#place = 0;
    }
    if (!this.#data) throw new RangeError('The list of texts ends too early.');
  }

  number(size) {
    this.#turnPage();
    const value =
      size === 1 ? this.#data.getUint8(this.#place) : this.#data.getUint16(this.#place, true);
    this.#place += size;
    return value;
  }

  longNumber() {
    return this.number(2) + this.number(2) * 0x10000;
  }

  skip(count) {
    for (let left = count; left > 0;) {
      this.#turnPage();
      const step = Math.min(left, this.#data.byteLength - this.#place);
      this.#place += step;
      left -= step;
    }
  }

  /** Letters have one or two bytes. After a page turn the file says again how many. */
  letters(length, flags) {
    let size = flags & 1 ? 2 : 1;
    let text = '';
    for (let count = 0; count < length; count++) {
      if (this.#place >= this.#data.byteLength) size = this.number(1) & 1 ? 2 : 1;
      text += String.fromCharCode(this.number(size));
    }
    return text;
  }
}

/** The text of a text box: the record begins with how many bytes a letter has. It ends where the record ends. */
export function readBoxText(record, length) {
  const reader = new Reader([record]);
  const flags = reader.number(1);
  const size = flags & 1 ? 2 : 1;
  return reader.letters(Math.min(length, Math.floor((record.byteLength - 1) / size)), flags);
}

const HAS_EXTRAS = 4;
const HAS_FONTS = 8;

/**
 * The texts that the cells share. A text in several fonts comes with the places where a font begins:
 * { text, fonts: [{ start, font }] }, the others have an empty list.
 */
export function readSharedTexts(records) {
  const reader = new Reader(records);
  reader.skip(4); // how often the texts are used
  const count = reader.longNumber();
  const texts = [];
  while (texts.length < count) {
    const length = reader.number(2);
    const flags = reader.number(1);
    const changes = flags & HAS_FONTS ? reader.number(2) : 0;
    const extras = flags & HAS_EXTRAS ? reader.longNumber() : 0;
    const text = reader.letters(length, flags);
    const fonts = [];
    while (fonts.length < changes) fonts.push({ start: reader.number(2), font: reader.number(2) });
    reader.skip(extras);
    texts.push({ text, fonts });
  }
  return texts;
}
