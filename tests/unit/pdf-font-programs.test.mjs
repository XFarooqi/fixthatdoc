// New font files from some letters of another one (engine-pdf/src/font-truetype*, font-cff*, font-type1*).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CannotRebuild } from '../../engine-pdf/src/font-bytes.js';
import { Cff } from '../../engine-pdf/src/font-cff.js';
import { writeCff } from '../../engine-pdf/src/font-cff-write.js';
import { TrueType } from '../../engine-pdf/src/font-truetype.js';
import { writeTrueType } from '../../engine-pdf/src/font-truetype-write.js';
import { Type1 } from '../../engine-pdf/src/font-type1.js';
import { writeType1 } from '../../engine-pdf/src/font-type1-write.js';
import {
  FIRST_PIECE,
  boxOf,
  cff,
  hintPiece,
  openType1,
  trueType,
  type1,
} from './pdf-small-fonts.mjs';

const NEW_NAME = 'AAAAAA+Sample';
const SECRET_NUMBER = 613; // stands in the letter that is taken out, and nowhere else
const SECRET_NAME = 'Zcaron';

const A = { name: 'A', char: 'A', width: 600, points: [[10, 0], [300, 700], [590, 0]] }; // prettier-ignore
const B = { name: 'B', char: 'B', width: 640, points: [[60, 0], [60, 690], [520, 350]] }; // prettier-ignore
const SECRET = { name: SECRET_NAME, char: 'Ž', width: 777, points: [[-90, -210], [SECRET_NUMBER, 850], [700, 5]] }; // prettier-ignore
const LETTERS = [SECRET, B, A]; // in the order in which a text used them

/** Every kind of font: how a sample is made, read and written, and what a letter is called in it. */
const KINDS = {
  TrueType: {
    make: trueType,
    read: bytes => new TrueType(bytes),
    write: (font, glyphs) => writeTrueType(font, [0, ...glyphs], null),
    glyphOf: number => number,
    secret: () => [SECRET_NUMBER >> 8, SECRET_NUMBER & 255],
  },
  CFF: {
    make: cff,
    read: bytes => new Cff(bytes),
    write: (font, glyphs) =>
      writeCff(font, {
        fontName: NEW_NAME,
        letters: named([0, ...glyphs], glyph => font.nameOf(glyph)),
        isCid: false,
      }),
    glyphOf: number => number,
  },
  'Type 1': {
    make: type1,
    read: bytes => new Type1(bytes),
    write: (font, glyphs) =>
      writeType1(font, {
        fontName: NEW_NAME,
        letters: named(['.notdef', ...glyphs], glyph => glyph),
      }).bytes,
    glyphOf: (number, letters) => ['.notdef', ...letters.map(({ name }) => name)][number],
  },
};

const named = (glyphs, nameOf) =>
  glyphs.map((glyph, i) => ({ glyph, name: nameOf(glyph), codes: i ? [32 + i] : [] }));

/** The advance, whatever the kind of font calls it. */
const widthOf = (font, glyph) =>
  font.metrics ? font.metrics(glyph).advance : font.letter(glyph).width;

const contains = (bytes, part) => Buffer.from(bytes).includes(Buffer.from(part));

/** All instructions of a font file as they are, also when the file is encrypted. */
function readable(kind, bytes) {
  if (kind !== 'Type 1') return bytes;
  const { clear, letters, pieces } = openType1(bytes);
  return Buffer.concat(
    [Buffer.from(clear), ...letters.values(), ...pieces].map(part => Buffer.from(part)),
  );
}

for (const [kind, { make, read, write, glyphOf }] of Object.entries(KINDS)) {
  const letter = number => glyphOf(number, LETTERS);

  test(`${kind}: the letters are read with their widths and boxes`, () => {
    const font = read(make(LETTERS));
    LETTERS.forEach(({ width, points }, i) => {
      assert.equal(widthOf(font, letter(i + 1)), width);
      assert.deepEqual(font.box(letter(i + 1)), boxOf(points));
    });
  });

  test(`${kind}: the new font has the letters that stay, with the same look`, () => {
    const old = read(make(LETTERS));
    const now = read(write(old, [letter(3), letter(2)]));
    assert.equal(now.glyphs().length, 3, 'number of letters');
    const [first, second] = kind === 'Type 1' ? ['A', 'B'] : [1, 2];
    assert.equal(now.shape(first), old.shape(letter(3)));
    assert.equal(now.shape(second), old.shape(letter(2)));
  });

  test(`${kind}: nothing of the removed letter is left`, () => {
    const secret = [SECRET_NUMBER >> 8, SECRET_NUMBER & 255];
    const file = make(LETTERS);
    const isIn = bytes => contains(readable(kind, bytes), secret);
    const isNamed = bytes => contains(readable(kind, bytes), Buffer.from(SECRET_NAME));
    // The steps between points are what a file holds, and the first corner is at -90.
    const step = SECRET_NUMBER + 90;
    const hasStep = bytes => contains(readable(kind, bytes), [step >> 8, step & 255]);
    assert.ok(hasStep(file) && isNamed(file), 'the sample has the letter');
    const now = write(read(file), [letter(3), letter(2)]);
    assert.ok(!hasStep(now) && !isIn(now), 'the outline');
    assert.ok(!isNamed(now), 'the name');
    assert.ok(
      !contains(readable(kind, now), Buffer.from('AAAAAB+Sample')),
      'the old name of the font',
    );
  });

  test(`${kind}: the box of the font does not tell how large the removed letter was`, () => {
    const now = read(write(read(make(LETTERS)), [letter(3), letter(2)]));
    assert.deepEqual([...now.ownBox], boxOf([...A.points, ...B.points]));
  });

  test(`${kind}: the order of the letters is the one that was asked for, not that of the old file`, () => {
    const one = write(read(make(LETTERS)), [letter(3), letter(2)]);
    const other = [A, SECRET, B];
    const two = write(read(make(other)), [glyphOf(1, other), glyphOf(3, other)]);
    assert.deepEqual(one, two);
  });

  test(`${kind}: a damaged file is refused or read, and never ends in another error`, () => {
    const file = make(LETTERS);
    const tryIt = bytes => {
      try {
        const font = read(bytes);
        for (const glyph of font.glyphs().slice(0, 9)) font.shape(glyph);
        return !!write(font, [letter(3)]);
      } catch (error) {
        if (!(error instanceof CannotRebuild)) throw error;
        return false;
      }
    };
    assert.ok(tryIt(file));
    for (let end = 0; end < file.length; end += 7) tryIt(file.slice(0, end));
    for (let at = 0; at < file.length; at++)
      for (const value of [0, 127, 255]) {
        const bad = file.slice();
        bad[at] = value;
        tryIt(bad);
      }
  });
}

/* ---------- letters that need others ---------- */

const [CODE_OF_A, CODE_OF_B, GRAVE] = [65, 66, 193]; // in the standard encoding
const ACCENT = { name: 'grave', char: '`', width: 300, points: [[20, 720], [90, 910], [130, 720]] }; // prettier-ignore

test('TrueType: a letter that is put together from others brings them along', () => {
  const together = { name: 'Agrave', char: 'À', width: 600, parts: [[3, 0, 0], [4, 150, 40]] }; // prettier-ignore
  const old = new TrueType(trueType([together, SECRET, A, ACCENT]));
  const now = new TrueType(writeTrueType(old, [0, 1], null));
  assert.equal(now.count, 4, 'the letter, its two parts and the sign for missing letters');
  assert.equal(now.shape(1), old.shape(1));
});

for (const kind of ['CFF', 'Type 1'])
  test(`${kind}: an accented letter brings its two parts along`, () => {
    const { make, read, write } = KINDS[kind];
    const together = {
      name: 'Agrave',
      char: 'À',
      width: 600,
      accents: [CODE_OF_A, GRAVE, 150, 40],
    };
    const old = read(make([together, SECRET, A, ACCENT]));
    const glyph = kind === 'CFF' ? 1 : 'Agrave';
    const now = read(write(old, [glyph]));
    assert.equal(now.glyphs().length, 4);
    assert.equal(now.shape(glyph), old.shape(glyph));
    assert.deepEqual(now.box(glyph), [10, 0, 590, 950], 'the accent is moved');
  });

test('an accented letter without its accent is refused', () => {
  const together = { name: 'Agrave', char: 'À', width: 600, accents: [CODE_OF_B, GRAVE, 150, 40] };
  for (const kind of ['CFF', 'Type 1']) {
    const { make, read, write } = KINDS[kind];
    const old = read(make([together, B]));
    assert.throws(() => write(old, [kind === 'CFF' ? 1 : 'Agrave']), CannotRebuild);
  }
});

/* ---------- pieces that several letters share ---------- */

const PIECES = [SECRET.points, A.points, B.points];

test('CFF: a letter that is drawn by a shared piece keeps its look, and the pieces are gone', () => {
  const letters = [SECRET, B, A].map((letter, i) => ({ ...letter, piece: [0, 2, 1][i] }));
  const old = new Cff(cff(letters, { pieces: PIECES }));
  const bytes = writeCff(old, {
    fontName: NEW_NAME,
    letters: [{ glyph: 0, name: '.notdef', codes: [] }, { glyph: 3, name: 'A', codes: [33] }], // prettier-ignore
  });
  const now = new Cff(bytes);
  assert.equal(now.shape(1), old.shape(3));
  assert.deepEqual(now.box(1), boxOf(A.points));
  assert.equal(now.fonts[0].pieces?.count ?? 0, 0, 'number of pieces');
});

test('Type 1: only the pieces that the letters need are there, also those that only change hints', () => {
  const letters = [
    { ...SECRET, piece: FIRST_PIECE, hints: FIRST_PIECE + 3 },
    { ...B, piece: FIRST_PIECE + 2, hints: FIRST_PIECE + 4 },
    { ...A, piece: FIRST_PIECE + 1 },
  ];
  const pieces = [...PIECES, hintPiece(431, 20), hintPiece(120, 30)];
  const old = new Type1(type1(letters, { pieces }));
  const write = glyphs => KINDS['Type 1'].write(old, glyphs);
  const now = openType1(write(['A', 'B']));
  // Four that every font has, one for A, and for B its drawing, its hints and the piece that calls them.
  assert.equal(now.pieces.length, 8);
  const [secretEdge, usedEdge] = [431, 120].map(edge => [255, 0, 0, edge >> 8, edge & 255]);
  assert.ok(now.pieces.some(piece => contains(piece, usedEdge)));
  assert.ok(!now.pieces.some(piece => contains(piece, secretEdge)), 'hints of the removed letter');
  assert.equal(new Type1(write(['A', 'B'])).shape('B'), old.shape('B'));
  assert.equal(openType1(write(['A'])).pieces.length, 5);
});

/* ---------- rules of the formats ---------- */

test('TrueType: tables are in order, aligned, and the checksum of the file is right', () => {
  const bytes = writeTrueType(new TrueType(trueType(LETTERS)), [0, 3, 2], {
    isSymbolic: false,
    codes: [[65, 1], [66, 2]], // prettier-ignore
  });
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const tags = Array.from({ length: view.getUint16(4) }, (_, i) =>
    String.fromCharCode(...bytes.subarray(12 + i * 16, 16 + i * 16)),
  );
  assert.deepEqual(tags, [...tags].sort());
  tags.forEach((_, i) => assert.equal(view.getUint32(20 + i * 16) % 4, 0));
  let total = 0;
  for (let at = 0; at < bytes.length; at += 4) total = (total + view.getUint32(at)) >>> 0;
  assert.equal(total, 0xb1b0afba);
  const [charmap] = new TrueType(bytes).charmaps();
  assert.deepEqual([65, 66, 0x17d].map(charmap.glyphOf), [1, 2, 0]);
});

test('CFF: letters with numbers are counted without gaps', () => {
  const letters = [{ ...SECRET, cid: 5 }, { ...B, cid: 40 }, { ...A, cid: 900 }]; // prettier-ignore
  const old = new Cff(cff(letters, { isCid: true }));
  assert.deepEqual(
    [5, 40, 900].map(cid => old.glyphOfCid(cid)),
    [1, 2, 3],
  );
  const now = new Cff(
    writeCff(old, {
      fontName: NEW_NAME,
      letters: [{ glyph: 0 }, { glyph: 3 }, { glyph: 2 }],
      isCid: true,
    }),
  );
  assert.deepEqual(now.ids, [0, 1, 2]);
  assert.equal(now.shape(1), old.shape(3));
});
