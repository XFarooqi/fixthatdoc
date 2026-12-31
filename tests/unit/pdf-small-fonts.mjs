// Font files with a few letters, put together byte by byte, so that a test knows everything that is in them. Every
// letter is one polygon. The numbers in it are recognised later by looking for their bytes.
//
// A letter is { name, char, width, points: [[x, y], ...] }. Instead of points it can have
//   accents  [code of a letter, code of an accent, x, y], two others by their codes in the standard encoding
//   parts    [[number of a letter, x, y], ...], for TrueType
//   piece    the number of a shared piece that draws it, for CFF and Type 1
//   hints    the number of a shared piece with hints for the rest of it, for Type 1

const NOTDEF = { name: '.notdef', width: 500, points: [] };
const withNotdef = letters => [NOTDEF, ...letters];

const latin = text => [...text].map(char => char.charCodeAt(0));
const bytes = (value, length) =>
  Array.from({ length }, (_, i) => Math.floor(value / 256 ** (length - 1 - i)) & 255);
const sum = numbers => numbers.reduce((total, number) => total + number, 0);

/** How far every point is from the one before. */
const steps = points =>
  points.map(([x, y], i) => [x - (points[i - 1]?.[0] ?? 0), y - (points[i - 1]?.[1] ?? 0)]);

export function boxOf(points) {
  const [xs, ys] = [0, 1].map(axis => points.map(point => point[axis]));
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/* ---------- TrueType ---------- */

export function trueType(letters, { isSymbolic = false } = {}) {
  const all = withNotdef(letters);
  const drawings = all.map(trueTypeDrawing);
  const offsets = drawings.map((_, i) => sum(drawings.slice(0, i).map(({ length }) => length)));
  const box = boxOf(letters.flatMap(({ points = [] }) => points));
  return joined({
    cmap: trueTypeCodes(letters, isSymbolic),
    glyf: drawings.flat(),
    head: [
      ...[0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0x5f, 0x0f, 0x3c, 0xf5, 0, 0],
      ...bytes(1000, 2),
      ...bytes(0, 16),
      ...box.flatMap(edge => bytes(edge, 2)),
      ...[0, 0, 0, 8, 0, 2, 0, 1, 0, 0],
    ],
    hhea: [
      0,
      1,
      0,
      0,
      ...bytes(800, 2),
      ...bytes(-200, 2),
      ...bytes(0, 26),
      ...bytes(all.length, 2),
    ],
    hmtx: all.flatMap(({ width, points = [] }) => [
      ...bytes(width, 2),
      ...bytes(points.length ? boxOf(points)[0] : 0, 2),
    ]),
    loca: [...offsets, drawings.flat().length].flatMap(offset => bytes(offset, 4)),
    maxp: [0, 1, 0, 0, ...bytes(all.length, 2), ...bytes(8, 26)],
    post: trueTypeNames(letters),
  });
}

function trueTypeDrawing({ points = [], parts }) {
  if (parts)
    return [
      ...[255, 255, 0, 0, 0, 0, 0, 0, 0, 0],
      ...parts.flatMap(([number, x, y], i) => [
        ...[0, i < parts.length - 1 ? 0x23 : 0x03], // two bytes for each step, more parts follow
        ...[...bytes(number, 2), ...bytes(x, 2), ...bytes(y, 2)],
      ]),
    ];
  if (!points.length) return [];
  const data = [
    ...[
      0,
      1,
      ...boxOf(points).flatMap(edge => bytes(edge, 2)),
      ...bytes(points.length - 1, 2),
      0,
      0,
    ],
    ...points.map(() => 1),
    ...[0, 1].flatMap(axis => steps(points).flatMap(step => bytes(step[axis], 2))),
  ];
  return [...data, ...Array(-data.length & 3).fill(0)];
}

/** A table for Unicode, or one with the codes from 33 on for a font of symbols. */
function trueTypeCodes(letters, isSymbolic) {
  const codes = letters
    .map(({ char }, i) => [isSymbolic ? 0xf021 + i : char?.charCodeAt(0), i + 1])
    .filter(([code]) => code)
    .sort((a, b) => a[0] - b[0]);
  const ends = [...codes, [0xffff, 0]];
  const count = ends.length;
  const each = value => ends.flatMap(entry => bytes(value(entry), 2));
  const table = [
    ...[0, 4, ...bytes(16 + count * 8, 2), 0, 0, ...bytes(count * 2, 2), 0, 0, 0, 0, 0, 0],
    ...each(([code]) => code),
    ...[0, 0],
    ...each(([code]) => code),
    ...each(([code, glyph]) => (code === 0xffff ? 1 : glyph - code)),
    ...each(() => 0),
  ];
  return [0, 0, 0, 1, 0, 3, 0, isSymbolic ? 0 : 1, 0, 0, 0, 12, ...table];
}

function trueTypeNames(letters) {
  const count = letters.length + 1;
  return [
    ...[0, 2, 0, 0, ...bytes(0, 28), ...bytes(count, 2), 0, 0],
    ...letters.flatMap((_, i) => bytes(258 + i, 2)),
    ...letters.flatMap(({ name }) => [name.length, ...latin(name)]),
  ];
}

function joined(tables) {
  const names = Object.keys(tables).sort();
  let at = 12 + names.length * 16;
  const list = names.flatMap(name => {
    const entry = [...latin(name), 0, 0, 0, 0, ...bytes(at, 4), ...bytes(tables[name].length, 4)];
    at += (tables[name].length + 3) & ~3;
    return entry;
  });
  const data = names.flatMap(name => [...tables[name], ...Array(-tables[name].length & 3).fill(0)]);
  return Uint8Array.from([0, 1, 0, 0, 0, names.length, 0, 0, 0, 0, 0, 0, ...list, ...data]);
}

/* ---------- CFF ---------- */

const cffNumber = value => [28, ...bytes(value, 2)];
const cffPlace = value => [29, ...bytes(value, 4)];
const cffList = items => {
  if (!items.length) return [0, 0];
  const offsets = items.map((_, i) => 1 + sum(items.slice(0, i).map(({ length }) => length)));
  const end = 1 + sum(items.map(({ length }) => length));
  return [
    ...bytes(items.length, 2),
    4,
    ...[...offsets, end].flatMap(at => bytes(at, 4)),
    ...items.flat(),
  ];
};

/** A polygon as instructions. The number in front of the first ones is the width. */
const cffDrawing = (points, width = []) =>
  steps(points).flatMap((step, i) => [
    ...(i ? [] : width),
    ...step.flatMap(cffNumber),
    i ? 5 : 21, // rlineto, rmoveto
  ]);

function cffLetter({ width, points = [], accents, piece }) {
  const start = cffNumber(width);
  if (accents) {
    const [letter, accent, x, y] = accents;
    return [...start, ...[x, y, letter, accent].flatMap(cffNumber), 14];
  }
  if (piece !== undefined) return [...start, ...cffNumber(piece - 107), 10, 14];
  return [...(points.length ? cffDrawing(points, start) : start), 14];
}

const LENGTH_OF_HINTS = 14; // the pieces come after them

/** pieces: polygons that several letters can use. codes: they follow the order of the letters, from 33 on. */
export function cff(letters, { fontName = 'AAAAAB+Sample', pieces = [], isCid = false } = {}) {
  const all = withNotdef(letters);
  const names = all.slice(1).map(({ name }) => name);
  const strings = isCid ? ['Adobe', 'Identity'] : names;
  const box = boxOf(letters.flatMap(({ points = [] }) => points));
  const head = [1, 0, 4, 4, ...cffList([latin(fontName)])];
  const rest = [...cffList(strings.map(latin)), 0, 0];
  const shared = pieces.map(points => [...cffDrawing(points), 11]);
  const tables = {
    charset: [
      0,
      ...all.slice(1).flatMap(({ cid }, i) => bytes(isCid ? (cid ?? i + 1) : 391 + i, 2)),
    ],
    encoding: [0, names.length, ...names.map((_, i) => 33 + i)],
    select: [0, ...all.map(() => 0)],
    letters: cffList(all.map(cffLetter)),
    hints: [...cffNumber(0), 20, ...cffNumber(0), 21, ...cffPlace(LENGTH_OF_HINTS), 19], // widths, place of the pieces
    pieces: cffList(shared),
  };
  const place = (name, start) => {
    const before = Object.keys(tables).slice(0, Object.keys(tables).indexOf(name));
    return start + sum(before.map(key => tables[key].length));
  };
  const write = start => {
    const hints = [...cffPlace(tables.hints.length), ...cffPlace(place('hints', start)), 18];
    const inner = place('pieces', start) + tables.pieces.length;
    const top = [
      ...(isCid ? [...[391, 392, 0].flatMap(cffNumber), 12, 30] : []),
      ...[...box.flatMap(cffNumber), 5],
      ...[...cffPlace(place('charset', start)), 15],
      ...(isCid
        ? [...cffPlace(place('select', start)), 12, 37, ...cffPlace(inner), 12, 36]
        : [...cffPlace(place('encoding', start)), 16, ...hints]),
      ...[...cffPlace(place('letters', start)), 17],
    ];
    return [
      ...head,
      ...cffList([top]),
      ...rest,
      ...Object.values(tables).flat(),
      ...(isCid ? cffList([hints]) : []),
    ];
  };
  // Places have a fixed length, so the first round tells where the tables begin.
  const start =
    write(0).length -
    Object.values(tables).flat().length -
    (isCid ? cffList([Array(11).fill(0)]).length : 0);
  return Uint8Array.from(write(start));
}

/* ---------- Type 1 ---------- */

const LETTER_KEY = 4330;
const PROGRAM_KEY = 55665;

function encrypt(data, key) {
  let state = key;
  return [0, 0, 0, 0, ...data].map(byte => {
    const code = byte ^ (state >> 8);
    state = ((code + state) * 52845 + 22719) & 65535;
    return code;
  });
}

function decrypt(data, key) {
  let state = key;
  const plain = [...data].map(code => {
    const byte = code ^ (state >> 8);
    state = ((code + state) * 52845 + 22719) & 65535;
    return byte;
  });
  return plain.slice(4);
}

const type1Number = value => [255, ...bytes(value, 4)];
const type1Drawing = points => [
  ...steps(points).flatMap((step, i) => [...step.flatMap(type1Number), i ? 5 : 21]),
  9,
];
/** The first pieces are the same in every font. Piece 4 changes the hints: it calls the piece with this number. */
const USUAL_PIECES = [
  [...[3, 0].flatMap(type1Number), 12, 16, 12, 17, 12, 17, 12, 33, 11],
  [...[0, 1].flatMap(type1Number), 12, 16, 11],
  [...[0, 2].flatMap(type1Number), 12, 16, 11],
  [11],
  [...[1, 3].flatMap(type1Number), 12, 16, 12, 17, 10, 11],
];
export const FIRST_PIECE = USUAL_PIECES.length;
export const hintPiece = (edge, size) => ({ code: [...[edge, size].flatMap(type1Number), 1, 11] });

function type1Letter({ width, points = [], accents, piece, hints }) {
  const start = [...[0, width].flatMap(type1Number), 13];
  if (accents) {
    const [letter, accent, x, y] = accents;
    return [...start, ...[0, x, y, letter, accent].flatMap(type1Number), 12, 6];
  }
  const change = hints === undefined ? [] : [...[hints, 4].flatMap(type1Number), 10];
  const drawing = piece === undefined ? type1Drawing(points) : [...type1Number(piece), 10];
  return [...start, ...change, ...(points.length || piece !== undefined ? drawing : []), 14];
}

/** pieces: polygons or hintPiece(), with the numbers from FIRST_PIECE on. */
export function type1(letters, { fontName = 'AAAAAB+Sample', pieces = [] } = {}) {
  const all = withNotdef(letters);
  const shared = [
    ...USUAL_PIECES,
    ...pieces.map(piece => piece.code ?? [...type1Drawing(piece), 11]),
  ];
  const codes = letters.map(({ name }, i) => `dup ${33 + i} /${name} put\n`).join('');
  const box = boxOf(letters.flatMap(({ points = [] }) => points));
  const clear = `%!PS-AdobeFont-1.0: ${fontName}
9 dict begin
/FontName /${fontName} def
/FullName (${fontName}) def
/PaintType 0 def
/FontType 1 def
/FontMatrix [0.001 0 0 0.001 0 0] readonly def
/FontBBox {${box.join(' ')}} readonly def
/Encoding 256 array
0 1 255 {1 index exch /.notdef put} for
${codes}readonly def
currentdict end
currentfile eexec
`;
  const entry = (label, code, end) => {
    const data = encrypt(code, LETTER_KEY);
    return [...latin(`${label} ${data.length} RD `), ...data, ...latin(` ${end}\n`)];
  };
  const secret = [
    ...latin('dup /Private 9 dict dup begin\n/RD {string currentfile exch readstring pop} def\n'),
    ...latin('/ND {def} def\n/NP {put} def\n/BlueValues [-10 0 700 710] def\n/lenIV 4 def\n'),
    ...latin(`/Subrs ${shared.length} array\n`),
    ...shared.flatMap((code, number) => entry(`dup ${number}`, code, 'NP')),
    ...latin(`ND\n2 index /CharStrings ${all.length} dict dup begin\n`),
    ...all.flatMap(letter => entry('/' + letter.name, type1Letter(letter), 'ND')),
    ...latin(
      'end\nend\nput\nput\ndup /FontName get exch definefont pop\nmark currentfile closefile\n',
    ),
  ];
  const zeros = '\n' + ('0'.repeat(64) + '\n').repeat(8) + 'cleartomark\n';
  return Uint8Array.from([...latin(clear), ...encrypt(secret, PROGRAM_KEY), ...latin(zeros)]);
}

/** What stands in a Type 1 font: { clear, letters: Map of name -> instructions, pieces: [instructions] }. */
export function openType1(font) {
  const text = String.fromCharCode(...font);
  const start = text.indexOf('eexec') + 6;
  const secret = decrypt(font.subarray(start), PROGRAM_KEY);
  const plain = String.fromCharCode(...secret);
  const all = expression =>
    [...plain.matchAll(expression)].map(({ 0: found, 1: label, 2: length, index }) => {
      const from = index + found.length;
      return [label, decrypt(secret.slice(from, from + Number(length)), LETTER_KEY)];
    });
  return {
    clear: text.slice(0, start),
    letters: new Map(all(/\/([\w.]+) (\d+) RD /g)),
    pieces: all(/dup (\d+) (\d+) RD /g).map(([, code]) => code),
  };
}
