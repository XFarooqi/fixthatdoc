import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withoutCopies } from '../../engine-office/src/pdf-copies.js';
import { pdfFile, textOfPdf, write } from './office-pdf-files.mjs';

const read = async content => (await textOfPdf(pdfFile(content))).text;

test('text drawn twice for a bold look is read once', async () => {
  const twice = (text, x, y) => write(text, x, y) + write(text, x + 0.4, y);
  assert.equal(
    await read(twice('12,750.50', 400, 700) + twice('35202-1234567-1', 72, 700)),
    '35202-1234567-1\t12,750.50',
  );
});

test('a shadow is not read, whether it is drawn before the line, the word or the letter', async () => {
  const line =
    'BT /F1 12 Tf 0.7 g 73.5 698.5 Td (Total 12,750.50) Tj 0 g -1.5 1.5 Td (Total 12,750.50) Tj ET';
  assert.equal(await read(line), 'Total 12,750.50');
  const letters = [...'10005'].map((letter, i) => {
    const x = 72 + i * 6.7;
    return write(letter, x + 1, 699) + write(letter, x, 700);
  });
  assert.equal(await read(letters.join('')), '10005');
});

const SIZE = 10;
const WIDTHS = { l: 0.22, i: 0.22, 1: 0.56, 0: 0.56, '.': 0.28 };
let operator = 0;

/** The glyphs of a text as the reader finds them. `apart`: every letter has an operator of its own. `down`: sideways text. */
function glyphs(text, x, y, { size = SIZE, squeeze = 1, width, apart = false, down = false } = {}) {
  operator++;
  return [...text].map(u => {
    if (apart) operator++;
    const step = (WIDTHS[u] ?? 0.56) * size * squeeze;
    const glyph = { u, x, y, w: width ?? step, size, n: operator, sp: u === ' ', rot: down };
    if (down) y += step;
    else x += step;
    return glyph;
  });
}

const textOf = list => list.map(glyph => glyph.u).join('');
const kept = list => textOf(withoutCopies(list));

test('double letters are no copies', () => {
  const down = true;
  const apart = true;
  for (const options of [{}, { apart }, { apart, squeeze: 0.8 }, { apart, down }, { width: 0 }])
    for (const text of ['illicit bill', '1,000,000.00', '....', '11111'])
      assert.equal(kept(glyphs(text, 50, 100, options)), text);
  // some fonts say that every letter is as wide as the font is high
  assert.equal(kept(glyphs('100011 ll', 50, 100, { apart: true, width: SIZE })), '100011 ll');
});

test('the same amount in the next row or cell is no copy', () => {
  const amounts = [0, 1, 2].flatMap(row => [
    ...glyphs('500.00', 50, 100 + row * 9),
    ...glyphs('500.00', 90, 100 + row * 9),
  ]);
  assert.equal(kept(amounts), '500.00'.repeat(6));
});

test('narrow letters at the start and the end of a copy go too', () => {
  const [shadow, text] = [glyphs('ill 100 ill', 52, 102), glyphs('ill 100 ill', 50, 100)];
  const rest = withoutCopies([...shadow, ...text]).filter(glyph => !glyph.sp);
  assert.deepEqual(
    rest,
    text.filter(glyph => !glyph.sp),
  );
});

test('a copy can have a slightly different size, but a footnote mark is no copy', () => {
  assert.equal(
    kept([...glyphs('100', 50, 100), ...glyphs('100', 49.9, 100, { size: 10.2 })]),
    '100',
  );
  assert.equal(kept([...glyphs('1', 50, 100), ...glyphs('1', 51, 99, { size: 5 })]), '11');
});

test('a page full of copies does not take long', () => {
  const lines = Array.from({ length: 400 }, (_, row) =>
    glyphs('100 200 300 400 500 '.repeat(6), 20, row * 2),
  );
  const start = performance.now();
  withoutCopies([...lines, ...lines].flat());
  assert.ok(performance.now() - start < 3000);
});
