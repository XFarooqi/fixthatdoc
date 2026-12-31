// Writes a new Type 1 font program from some letters of another one. The text of the program is always the same;
// only the hints, the shared pieces that are still needed and the letters are filled in.
import { boxesOfText, newBox } from './font-box.js';
import { CannotRebuild, latin, latinBytes } from './font-bytes.js';
import { encryptedLetter, encryptedProgram } from './font-type1.js';

/** The pieces 0 to 3 are the same in every font, see chapter 8 of the format. */
const COMMON = [
  [142, 139, 12, 16, 12, 17, 12, 17, 12, 33, 11], // 3 0 callothersubr pop pop setcurrentpoint return
  [139, 140, 12, 16, 11], // 0 1 callothersubr return
  [139, 141, 12, 16, 11], // 0 2 callothersubr return
  [11], // return
];
const NOTHING = [139, 139, 13, 14]; // 0 0 hsbw endchar: a letter without ink
const ZEROS = ('0'.repeat(64) + '\n').repeat(8) + 'cleartomark\n'; // the format ends with them

/**
 * letters: [{ glyph, name, codes }] in their new order. The first one is drawn for missing letters. glyph is the
 * old name, or null for a letter without ink. Returns { bytes, lengths }, the lengths of the three parts.
 */
export function writeType1(font, { fontName, letters }) {
  const list = withParts(font, letters);
  const pieces = new Pieces(font);
  const drawings = list.map(({ glyph }) => (glyph === null ? NOTHING : pieces.renumber(glyph)));
  const boxes = list.map(({ glyph }) => glyph !== null && font.box(glyph)).filter(Boolean);
  const box = newBox(font.ownBox, boxesOfText(font), boxes);
  const parts = [
    latinBytes(clearPart(font, fontName, list, box)),
    encryptedProgram(latinBytes(secretPart(font, list, drawings, pieces.all()))),
    latinBytes('\n' + ZEROS),
  ];
  const bytes = new Uint8Array(parts.reduce((sum, { length }) => sum + length, 0));
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  return { bytes, lengths: parts.map(({ length }) => length) };
}

/** Letters such as "é" are put together from others. These stand at the end when no page shows them. */
function withParts(font, letters) {
  const list = [...letters];
  for (const { glyph } of list) {
    if (glyph === null) continue;
    for (const part of font.partsOf(glyph)) {
      const known = list.find(({ name }) => name === part);
      if (known && known.glyph !== part) throw new CannotRebuild();
      if (!known) list.push({ glyph: part, name: part, codes: [] });
    }
  }
  return list;
}

/** The shared pieces that are still used, with new numbers in the order in which the letters need them. */
class Pieces {
  #numbers = new Map(); // old -> new
  #waiting = [];
  #done = [...COMMON];

  constructor(font) {
    this.font = font;
  }

  #numberOf(piece) {
    if (!this.#numbers.has(piece)) {
      const isCommon =
        piece < COMMON.length && latin(this.font.pieces.get(piece)) === latin(COMMON[piece]);
      this.#numbers.set(piece, isCommon ? piece : COMMON.length + this.#waiting.length);
      if (!isCommon) this.#waiting.push(piece);
    }
    return this.#numbers.get(piece);
  }

  /** The instructions of a letter with the new numbers. All calls are known from following it. */
  renumber(glyph) {
    const { calls } = this.font.letter(glyph);
    for (const { piece } of calls) this.#numberOf(piece);
    this.calls ??= new Map(); // owner -> Map of place -> call
    for (const call of calls) {
      if (!this.calls.has(call.owner)) this.calls.set(call.owner, new Map());
      this.calls.get(call.owner).set(call.from, call);
    }
    return this.#changed(this.font.charstrings.get(glyph), glyph);
  }

  #changed(code, owner) {
    const out = [];
    let at = 0;
    const own = [...(this.calls.get(owner)?.values() ?? [])].sort((a, b) => a.from - b.from);
    for (const { from, to, piece } of own) {
      out.push(...code.subarray(at, from), ...numberBytes(this.#numberOf(piece)));
      at = to;
    }
    return [...out, ...code.subarray(at)];
  }

  /** All pieces. The common ones are always there, because some programs count on them. */
  all() {
    for (const piece of this.#waiting)
      this.#done.push(this.#changed(this.font.pieces.get(piece), piece));
    return this.#done;
  }
}

function numberBytes(value) {
  if (value <= 107) return [value + 139];
  if (value <= 1131) return [247 + ((value - 108) >> 8), (value - 108) & 255];
  return [255, 0, 0, value >> 8, value & 255];
}

/* ---------- the text ---------- */

function clearPart(font, fontName, list, box) {
  const codes = list
    .flatMap(({ name, codes: own }) => own.map(code => ({ code, name })))
    .sort((a, b) => a.code - b.code)
    .map(({ code, name }) => `dup ${code} /${name} put\n`);
  return `%!PS-AdobeFont-1.0: ${fontName}
9 dict begin
/FontType 1 def
/FontName /${fontName} def
/PaintType ${font.paintType} def
/StrokeWidth ${font.strokeWidth} def
/FontMatrix [${font.matrix.join(' ')}] readonly def
/FontBBox {${box.join(' ')}} readonly def
/Encoding 256 array
0 1 255 {1 index exch /.notdef put} for
${codes.join('')}readonly def
currentdict end
currentfile eexec
`;
}

function secretPart(font, list, drawings, pieces) {
  const data = (label, code, end) => {
    const bytes = encryptedLetter(code);
    return `${label} ${bytes.length} RD ${latin(bytes)} ${end}\n`;
  };
  const hints = [...font.hints].map(([name, value]) => `${name} ${value} def\n`);
  const shared = pieces.map((code, number) => data(`dup ${number}`, code, 'NP'));
  const letters = list.map(({ name }, i) => data('/' + name, drawings[i], 'ND'));
  return `dup /Private ${hints.length + 8} dict dup begin
/RD {string currentfile exch readstring pop} executeonly def
/ND {noaccess def} executeonly def
/NP {noaccess put} executeonly def
/MinFeature {16 16} def
/password 5839 def
${hints.join('')}/Subrs ${shared.length} array
${shared.join('')}ND
2 index /CharStrings ${letters.length} dict dup begin
${letters.join('')}end
end
readonly put
noaccess put
dup /FontName get exch definefont pop
mark currentfile closefile
`;
}
