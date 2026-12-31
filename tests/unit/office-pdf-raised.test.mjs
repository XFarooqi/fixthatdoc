// Raised and lowered text belongs to the word that it touches. A small number elsewhere in the line is an ordinary number.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pdfFile, textOfPdf, write } from './office-pdf-files.mjs';

const textOf = async content => (await textOfPdf(pdfFile(content))).text;
/** "Rs. 500" and a mark right behind it, `rise` points higher. */
const amount = (size, markSize, rise) =>
  write('Rs. 500', 72, 700, { size }) +
  write('1', 72 + 3.504 * size, 700 + rise, { size: markSize });

test('finds the mark of a footnote as Word, LibreOffice and Chrome write it', async () => {
  assert.equal(await textOf(amount(11, 7, 3.5)), 'Rs. 500¹');
  assert.equal(await textOf(amount(11, 6.4, 3.6)), 'Rs. 500¹');
  assert.equal(await textOf(amount(12, 10, 4.75)), 'Rs. 500¹');
});

test('keeps a raised digit of the same size apart from the number', async () => {
  assert.equal(await textOf(amount(11, 11, 3)), 'Rs. 500¹');
});

test('leaves small amounts beside large words as they are', async () => {
  const rows = ['5,000.00', '2,500.00', '1,358.00'].map(
    (text, i) =>
      write('Rent', 72, 700 - i * 24, { size: 14 }) + write(text, 200, 701.5 - i * 24, { size: 9 }),
  );
  assert.equal(await textOf(rows.join('')), 'Rent\t5,000.00\nRent\t2,500.00\nRent\t1,358.00');
  assert.equal(
    await textOf(write('TOTAL', 72, 700, { size: 18 }) + write('250.00', 140, 702.4, { size: 11 })),
    'TOTAL 250.00',
  );
});
