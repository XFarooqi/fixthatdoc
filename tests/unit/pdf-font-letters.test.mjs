// What the letters of a font mean, and which numbers they get (engine-pdf/src/glyph-names.js, font-encoding.js,
// font-numbers.js, font-cmap.js).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { load } from './pdf-modules.mjs';

const { PDFDocument } = await load('doc');
const { CannotRebuild } = await load('font-bytes');
const { readToUnicode, writeToUnicode } = await load('font-cmap');
const encodings = await load('font-encoding');
const { MAC_ROMAN, STANDARD, WIN_ANSI, nameFor, textOf } = await load('glyph-names');
const { numbersFor } = await load('font-numbers');
const { Encoding, hasPublicCodes, isPrivate, isPublicName, meaningOf } = encodings;

const { context } = await PDFDocument.create();

/* ---------- names ---------- */

test('names of glyphs mean the right characters', () => {
  const examples = {
    A: 'A',
    space: ' ',
    germandbls: 'ß',
    f_f_i: 'ffi',
    'a.alt': 'a',
    uni20AC: '€',
    u1F600: '😀',
    afii10017: 'А',
    alphatonos: 'ά',
    Zcaron: 'Ž',
    g12: null,
    uniD800: null, // half of a character
  };
  for (const [name, text] of Object.entries(examples)) assert.equal(textOf(name), text, name);
  for (const char of 'AéŽß€ά') assert.equal(textOf(nameFor(char)), char);
});

test('the codes of Windows and of the Macintosh are those that the platform knows', () => {
  const range = (first, last) => Array.from({ length: last - first + 1 }, (_, i) => first + i);
  const plain = text => text?.replace('\u00a0', ' ').replace('\u00ad', '-');
  const same = (table, code, char) =>
    assert.equal(plain(textOf(table[code] ?? '')), plain(char), code);
  // Some versions of Node read the codes from 128 to 159 wrongly, so these are written down.
  const examples = {
    128: '€',
    129: '•',
    131: 'ƒ',
    142: 'Ž',
    146: '’',
    150: '–',
    153: '™',
    159: 'Ÿ',
  };
  for (const [code, char] of Object.entries(examples)) same(WIN_ANSI, code, char);
  for (const code of [...range(32, 126), ...range(160, 255)])
    same(WIN_ANSI, code, String.fromCharCode(code));
  const mac = new TextDecoder('macintosh');
  const isOther = [127, 189, 198, 219, 240]; // Ω and ∆ exist twice, the euro and the apple came later
  for (const code of range(32, 254))
    if (!isOther.includes(code)) same(MAC_ROMAN, code, mac.decode(Uint8Array.of(code)));
  assert.equal(MAC_ROMAN[219], 'currency');
  assert.deepEqual([STANDARD[39], STANDARD[174], STANDARD[193]], ['quoteright', 'fi', 'grave']);
});

test('an encoding is read with its changes', () => {
  const { nameOf } = { nameOf: value => code => new Encoding(value).nameOf(code) };
  const dict = context.obj({
    BaseEncoding: 'WinAnsiEncoding',
    Differences: [65, 'g1', 'g2', 97, 'Zcaron'],
  });
  const name = nameOf(dict);
  assert.deepEqual([64, 65, 66, 67, 97].map(name), ['at', 'g1', 'g2', 'C', 'Zcaron']);
  assert.throws(() => new Encoding(context.obj('MacExpertEncoding')), CannotRebuild);
});

test('a name that only counts is not public', () => {
  assert.ok(isPublicName('eacute', 'é'));
  assert.ok(isPublicName('circlecopyrt', null), 'a word that is in no list');
  for (const name of ['g12', 'aab', 'G01']) assert.ok(!isPublicName(name, null), name);
  assert.ok(!isPublicName('A', 'B'), 'a wrong name');
  assert.ok(!isPublicName('a.2', 'a'), 'the second of several drawings');
  assert.ok(isPrivate('\ue001') && !isPrivate('a'));
  assert.equal(meaningOf('a1'), null);
  assert.equal(meaningOf('a1', { isDingbats: true }), '✁');
});

test('codes are public when one table explains all of them', () => {
  const letters = text => [...text].map(char => ({ code: char.charCodeAt(0), meaning: char }));
  assert.ok(hasPublicCodes(letters('The claim')));
  assert.ok(!hasPublicCodes([...letters('The claim'), { code: 35, meaning: 'Ž' }]));
  assert.ok(!hasPublicCodes([{ code: 65, meaning: null }]));
});

/* ---------- numbers ---------- */

/** A font whose letters are counted in the order in which the text uses them. */
const counted = (text, { size = 1, first = 33, spaced = [] } = {}) => ({
  font: { size, canRenumber: () => true, isSpace: code => code === 32 },
  letters: [...new Set(text)].map((char, i) => ({
    code: first + i,
    meaning: char,
    width: 500,
    shape: 'shape of ' + char,
    isSpaced: spaced.includes(char),
  })),
});
const numbersOf = ({ font, letters }) => numbersFor(font, letters, true);
const inOrder = ({ letters }) => letters.map(({ meaning, to }) => [to, meaning]);

test('new numbers follow the alphabet and have no gaps', () => {
  const result = numbersOf(counted('zebra'));
  assert.ok(result.isRenumbered);
  assert.deepEqual(inOrder(result), [[33, 'a'], [34, 'b'], [35, 'e'], [36, 'r'], [37, 'z']]); // prettier-ignore
  assert.equal(result.codes.get(33), 37, 'the first letter of the text');
});

test('two texts with the same letters get the same numbers', () => {
  const [one, two] = ['night thing', 'thin gthnig'].map(text => numbersOf(counted(text)));
  assert.deepEqual(inOrder(one), inOrder(two));
});

test('only the space gets the code that programs make wider', () => {
  const withSpace = inOrder(numbersOf(counted('to be', { first: 33 })));
  assert.deepEqual(withSpace[0], [32, ' ']);
  const without = inOrder(numbersOf(counted('tobe', { first: 32 })));
  assert.ok(without.every(([code]) => code !== 32));
});

test('a letter with the code 32 that a text makes wider keeps it', () => {
  const sample = counted('to be', { first: 32, spaced: ['t'] });
  assert.deepEqual(inOrder(numbersOf(sample))[0], [32, 't']);
  assert.throws(
    () => numbersOf(counted('to', { first: 32, size: 2, spaced: ['t'] })),
    CannotRebuild,
  );
});

test('a font with two bytes for each letter is counted from 1', () => {
  const numbers = inOrder(numbersOf(counted('zoo', { size: 2, first: 1 })));
  assert.deepEqual(numbers, [[1, 'o'], [2, 'z']]); // prettier-ignore
});

test('letters without a meaning get numbers that no program shows', () => {
  for (const size of [1, 2]) {
    const sample = counted('abcdefghijklmno', { size, first: 40 });
    for (const letter of sample.letters) if ('ace'.includes(letter.meaning)) letter.meaning = null;
    const { letters } = numbersOf(sample);
    const unknown = letters.filter(({ meaning }) => meaning === null).map(({ to }) => to);
    assert.deepEqual(unknown, [1, 2, 3], `${size} bytes`);
    const numbers = letters.map(({ to }) => to);
    assert.equal(new Set(numbers).size, numbers.length, 'every number once');
  }
});

test('letters without a meaning are no tabs and no ends of lines, and none is lost', () => {
  const sample = counted(String.fromCharCode(...Array.from({ length: 120 }, (_, i) => 256 + i)));
  sample.letters.forEach((letter, i) => i < 40 && (letter.meaning = null));
  const { letters } = numbersOf(sample);
  assert.equal(new Set(letters.map(({ to }) => to)).size, 120);
  assert.ok(letters.every(({ to }) => to < 9 || to > 13));
});

test('more letters than one byte can count are refused', () => {
  const text = String.fromCharCode(...Array.from({ length: 257 }, (_, i) => 0x4e00 + i));
  assert.throws(() => numbersOf(counted(text)), CannotRebuild);
  assert.equal(new Set(inOrder(numbersOf(counted(text.slice(2)))).map(([code]) => code)).size, 255);
});

test('codes that everybody knows stay as they are', () => {
  const letters = [...'The'].map(char => ({
    code: char.charCodeAt(0),
    meaning: char,
    width: 500,
    shape: char,
  }));
  const { isRenumbered, codes } = numbersOf({ font: counted('').font, letters });
  assert.ok(!isRenumbered);
  assert.equal(codes.get(84), 84);
});

/* ---------- the table for searching ---------- */

test('a table of texts is the same after it was written and read', () => {
  const texts = new Map([[1, 'a'], [2, 'ffi'], [3, '😀'], [300, 'Ж']]); // prettier-ignore
  const read = readToUnicode(writeToUnicode(texts, 2));
  for (const [code, text] of texts) assert.equal(read(code), text);
  assert.equal(read(4) ?? null, null);
});

test('a table of texts is read with its ranges, and refused when it needs another one', () => {
  const bytes = text => new TextEncoder().encode(text);
  const read = readToUnicode(
    bytes('1 beginbfrange <21> <23> <0061> <30> <31> [<0078> <00790079>] endbfrange'),
  );
  assert.deepEqual([0x21, 0x23, 0x30, 0x31].map(read), ['a', 'c', 'x', 'yy']);
  assert.throws(
    () => readToUnicode(bytes('/Other usecmap 1 beginbfchar <21> <0061> endbfchar')),
    CannotRebuild,
  );
});
