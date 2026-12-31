// A minus sign that stands apart from its number must stay with it, and a dash that is no minus sign must not get to a number.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pdfFile, textOfPdf, write } from './office-pdf-files.mjs';

const TOP = 700;
const STEP = 15;
const size = 10;
const NARROW = { ' ': 0.278, ',': 0.278, '.': 0.278, '-': 0.333 };
const widthOf = text => [...text].reduce((sum, sign) => sum + (NARROW[sign] ?? 0.556), 0) * size;

/** Rows of texts. `places`: where each column begins, or as { right } where it ends. */
const rowsAt = (rows, places) =>
  rows
    .flatMap((row, i) =>
      row.map((text, column) => {
        const place = places[column];
        const x = place.right ? place.right - widthOf(text) : place;
        return text && write(text, x.toFixed(2), TOP - i * STEP, { size });
      }),
    )
    .join('');

function gridOf(xs, rowCount) {
  const top = TOP + 11;
  const bottom = top - rowCount * STEP;
  const across = Array.from({ length: rowCount + 1 }, (_, i) => top - i * STEP);
  return [
    ...across.map(y => `${xs[0]} ${y} m ${xs.at(-1)} ${y} l S\n`),
    ...xs.map(x => `${x} ${top} m ${x} ${bottom} l S\n`),
  ].join('');
}

/** As in the accounting format of Excel: the sign at the left edge of the cell and the number at the right one. */
const ACCOUNTS = [
  ['Sales', '', '5,000.00'],
  ['Returns', '-', '1,250.00'],
  ['Discount', '-', '300.00'],
  ['Net', '', '3,450.00'],
];
const PLACES = [75, 183, { right: 276 }];
const NET = 'Sales\t5,000.00\nReturns\t- 1,250.00\nDiscount\t- 300.00\nNet\t3,450.00';

const textOf = async (rows, places, lines = '') =>
  (await textOfPdf(pdfFile(rowsAt(rows, places) + lines))).text;

test('keeps the minus sign at the other edge of a cell with lines', async () => {
  assert.equal(await textOf(ACCOUNTS, PLACES, gridOf([72, 180, 280], 4)), NET);
});

test('keeps the minus sign with its number in a table without lines', async () => {
  assert.equal(await textOf(ACCOUNTS, PLACES), NET);
});

test('keeps the minus sign when every number of a column is negative', async () => {
  const rows = [['Account', '', 'Amount'], ...ACCOUNTS.slice(1, 3), ['Fees', '-', '20.00']];
  const text = await textOf(rows, PLACES);
  assert.equal(text, 'Account\tAmount\nReturns\t- 1,250.00\nDiscount\t- 300.00\nFees\t- 20.00');
});

test('keeps the minus sign at the start of a line', async () => {
  const lines = ['Sales 5,000.00', '- 1,250.00 returns', '- Rs. 300.00 discount'];
  assert.equal(
    await textOf(
      lines.map(line => [line]),
      [72],
    ),
    lines.join('\n'),
  );
});

test('still finds lists with a dash', async () => {
  const text = await textOf([['Items'], ['- Rice'], ['- Sugar']], [72]);
  assert.equal(text, 'Items\n• Rice\n• Sugar');
});

test('leaves a dash that means nothing in its own column', async () => {
  const rows = [
    ['Date', 'Debit', 'Credit'],
    ['1 June', '-', '1,250.00'],
    ['2 June', '500.00', '-'],
    ['3 June', '-', '300.00'],
  ];
  const text = await textOf(rows, [75, { right: 200 }, { right: 276 }]);
  assert.equal(text, rows.map(row => row.join('\t')).join('\n'));
});

test('leaves the dashes of a column that is empty in the row of totals', async () => {
  const rows = [
    ['Item', 'Tax', 'Amount'],
    ['Rice', '-', '500.00'],
    ['Sugar', '-', '300.00'],
    ['Total', '', '800.00'],
  ];
  const text = await textOf(rows, [75, { right: 200 }, { right: 276 }]);
  assert.equal(text, rows.map(row => row.join('\t')).join('\n'));
});

test('leaves the dash between two numbers', async () => {
  const rows = [
    ['Slab', '', '', 'Rate'],
    ['1,000', '-', '2,000', '5.00'],
    ['2,001', '-', '3,000', '7.50'],
    ['3,001', '-', '4,000', '9.00'],
  ];
  const text = await textOf(rows, [75, 140, 183, { right: 276 }]);
  assert.doesNotMatch(text, /- [234],000/);
});
