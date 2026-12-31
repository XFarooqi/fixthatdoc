import assert from 'node:assert/strict';
import { test } from 'node:test';
import { documentOf, pdfFile, textOfPdf, write } from './office-pdf-files.mjs';

const HEAD = ['Date', 'Particulars', 'Debit', 'Credit', 'Balance'];
const ROWS = Array.from({ length: 24 }, (_, i) => {
  const [debit, credit] = i % 3 ? [`${1000 + i * 37}.50`, ''] : ['', `${5000 + i * 91}.25`];
  const day = String(i + 1).padStart(2, '0');
  return [`${day}/06/2026`, `Cheque deposit ${4001 + i}`, debit, credit, `${90000 + i * 777}.75`];
});
const COLUMNS = [140, 210, 330, 390, 450];
const STATEMENT = [HEAD, ...ROWS].map(row => row.join('\t')).join('\n');

const [WIDTH, HEIGHT] = [595, 842];
/** A letter of the font F3 is half as wide as the font is high. The width of a word in it is known here for that reason. */
const EVEN_FONT = {
  fonts: '/F3 6 0 R',
  objects: [
    '<< /Type /Font /Subtype /TrueType /BaseFont /Even /Encoding /WinAnsiEncoding /FirstChar 32 /LastChar 126' +
      ` /Widths [${Array(95).fill(500).join(' ')}] >>`,
  ],
};
const SIZE = 9;

/** The statement turned around the middle of the page. `level`: the words are at their turned places, but stand level. */
function statement(degrees, { level = false, page } = {}) {
  const angle = (degrees * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const [a, b] = level ? [1, 0] : [cos, sin];
  let content = 'BT 3 Tr\n';
  const add = (word, left, y) => {
    const half = (word.length * SIZE) / 4;
    const [fromMiddle, up] = [left + half - WIDTH / 2, y - HEIGHT / 2];
    const x = WIDTH / 2 + fromMiddle * cos - up * sin - half * a;
    const matrix = [a, b, -b, a, x, HEIGHT / 2 + fromMiddle * sin + up * cos - half * b];
    content += `/F3 ${SIZE} Tf ${matrix.map(value => value.toFixed(4)).join(' ')} Tm (${word}) Tj ( ) Tj\n`;
  };
  [HEAD, ...ROWS].forEach((row, r) =>
    row.forEach((cell, c) => {
      let x = COLUMNS[c];
      for (const word of cell.split(' ').filter(Boolean)) {
        add(word, x, 560 - r * 11);
        x += ((word.length + 1) * SIZE) / 2;
      }
    }),
  );
  return pdfFile(content + 'ET', { ...EVEN_FONT, page });
}

test('a page is read upright, however its text is turned', async () => {
  for (const degrees of [0, 90, 180, 270])
    for (const rotate of [0, 90, 180, 270]) {
      const pdf = statement(degrees, { page: `/Rotate ${rotate}` });
      assert.deepEqual(
        await textOfPdf(pdf),
        { text: STATEMENT, warnings: [] },
        `${degrees} ${rotate}`,
      );
    }
});

test('a page with sideways text becomes a page in landscape', async () => {
  const { sections } = await documentOf(statement(90));
  assert.deepEqual([sections[0].page.w, sections[0].page.h], [HEIGHT, WIDTH]);
});

test('the amounts of a crooked scan stay in their rows', async () => {
  for (const degrees of [0.5, 1, 3, -0.7, -2, 91.5])
    assert.deepEqual(
      await textOfPdf(statement(degrees)),
      { text: STATEMENT, warnings: [] },
      `${degrees}`,
    );
});

test('the same when the words themselves are level, as OCR programs write them', async () => {
  for (const degrees of [0.5, 1, 3, -0.7, -2])
    assert.deepEqual(
      await textOfPdf(statement(degrees, { level: true })),
      { text: STATEMENT, warnings: [] },
      `${degrees}`,
    );
});

test('sideways text beside upright text is reported', async () => {
  const margin = 'BT /F1 8 Tf 0 1 -1 0 30 300 Tm (Form 12 B) Tj ET\n';
  const page = write('Invoice 1001 of 5 June 2026', 72, 700) + margin;
  const { sections, warnings } = await documentOf(pdfFile(page));
  assert.equal(sections[0].blocks.length, 1);
  assert.deepEqual(warnings, [{ c: 'rotated', n: 7, names: ['1'] }]);
});
