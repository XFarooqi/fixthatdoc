'use strict';
// A file the user added.
const DC = window.DC;

let lastId = 0;

DC.Src = class Src {
  constructor(file, kind) {
    this.file = file;
    this.name = DC.plainName(file.name || 'file');
    this.size = file.size;
    this.kind = kind;
    this.id = ++lastId;
    this.password = undefined; // set once the user has opened a locked file
    this.encoding = undefined; // set by text() when the character set had to be guessed
  }

  static async from(file) {
    return new Src(file, await DC.sniff(file));
  }

  get stem() {
    return DC.stem(this.name);
  }

  /** A fresh copy on every call, because handing bytes to a worker empties them on this side. */
  async bytes() {
    try {
      return new Uint8Array(await this.file.arrayBuffer());
    } catch {
      const isThere = await this.file
        .slice(0, 1)
        .arrayBuffer()
        .then(Boolean, () => false);
      throw new DC.UserError(
        '"' +
          this.name +
          '" ' +
          (isThere
            ? 'is too large for this device to open (' + DC.size(this.size) + ').'
            : 'can no longer be read. It may have been moved or changed. Add it again.'),
      );
    }
  }

  async text() {
    const { text, guess } = DC.readText(await this.bytes());
    this.encoding = guess;
    return text;
  }
};

DC.blob = (data, kind) =>
  new Blob([data], { type: DC.MIME[kind] || kind || 'application/octet-stream' });

// Old Windows character sets, each with the letters that make up about half of an ordinary text.
const OLD_CHARACTER_SETS = [
  { label: 'windows-1256', guess: 'Arabic (Windows)', common: /[اليمونرتبهدعکیےہ]/g },
  { label: 'windows-1251', guess: 'Cyrillic (Windows)', common: /[оеаинтсрвлкмдпу]/gi },
  { label: 'windows-1253', guess: 'Greek (Windows)', common: /[αοιετσνηυρπκμλς]/gi },
  { label: 'windows-1255', guess: 'Hebrew (Windows)', common: /[יהולארתבשמנםדכ]/g },
];
const SAMPLE_BYTES = 65536;
const WIDE_SAMPLE_BYTES = 1000;

/**
 * 'utf-16le' or 'utf-16be' when a text has two bytes for each letter. Not every program writes the mark for it at
 * the start. Without one, spaces, digits and plain letters tell: one of their two bytes is zero, always the same one.
 */
DC.wideTextLabel = bytes => {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le';
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be';
  const sample = bytes.subarray(0, WIDE_SAMPLE_BYTES);
  const zeros = [0, 0]; // in the first and in the second byte of the letters
  sample.forEach((byte, index) => (zeros[index % 2] += byte === 0));
  const enough = Math.max(1, sample.length * 0.1);
  if (!zeros[0] && zeros[1] >= enough) return 'utf-16le';
  if (!zeros[1] && zeros[0] >= enough) return 'utf-16be';
  return undefined;
};

/** The text, and which character set was guessed when the file is neither UTF-8 nor UTF-16. */
DC.readText = bytes => {
  const wide = DC.wideTextLabel(bytes);
  if (wide) return { text: new TextDecoder(wide).decode(bytes) };
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes) };
  } catch {
    const { label, guess } = guessCharacterSet(bytes.subarray(0, SAMPLE_BYTES));
    return { text: new TextDecoder(label).decode(bytes), guess };
  }
};

/**
 * Western text has single accented letters between plain ones. In the other alphabets almost every
 * letter lies above 127, so such bytes stand side by side, and the most frequent letters tell which
 * alphabet it is.
 */
function guessCharacterSet(sample) {
  let high = 0;
  let neighbours = 0;
  for (let i = 0; i < sample.length; i++) {
    if (sample[i] < 0xc0) continue;
    high++;
    if (sample[i - 1] >= 0xc0 || sample[i + 1] >= 0xc0) neighbours++;
  }
  const western = { label: 'windows-1252', guess: 'Western European (Windows)' };
  if (!high || neighbours < high * 0.7) return western;
  const score = set =>
    (new TextDecoder(set.label).decode(sample).match(set.common) || []).length / high;
  const best = OLD_CHARACTER_SETS.map(set => ({ ...set, score: score(set) })).sort(
    (a, b) => b.score - a.score,
  )[0];
  return best.score > 0.45 ? best : western;
}
