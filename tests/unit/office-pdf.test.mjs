import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readingOrder } from '../../engine-office/src/pdf-bidi.js';
import { lines, segments, textOf } from '../../engine-office/src/pdf-lines.js';
import { borderlessTables } from '../../engine-office/src/pdf-tables.js';

const SIZE = 10;
const widthOf = text => text.length * SIZE * 0.5;

/** The words of a text as the reader finds them on a page. `x` is its left edge, or its right edge with `right`. */
function place(text, x, y, { right = false } = {}) {
  let at = right ? x - widthOf(text) : x;
  const words = [];
  for (const [i, str] of text.split(' ').entries()) {
    const word = { str, x: at, y, w: widthOf(str), size: SIZE, f: { name: 'Arial' } };
    if (i) word.spaceAt = at - widthOf(' ');
    words.push(word);
    at += widthOf(str + ' ');
  }
  return words;
}

/** The rows of the only table in these words, each cell as text. */
function tableOf(words) {
  const page = lines(words).map(line => ({ ...line, segs: segments(line) }));
  const tables = borderlessTables(page);
  assert.equal(tables.length, 1);
  return tables[0].rows.map(cells => cells.map(cell => cell.pieces.map(textOf).join(' ')));
}

/** Words of rows, with a left or right edge for each column. An empty text leaves its cell empty. */
const sheet = (rows, columns) =>
  rows.flatMap((row, r) =>
    row.flatMap((text, c) => (text ? place(text, columns[c].x, 100 + r * 15, columns[c]) : [])),
  );

test('a statement keeps debit and credit apart, although no row has both', () => {
  const rows = [
    ['01-06-2026', 'Opening balance', '', '', '10,000.00'],
    ['02-06-2026', 'Cheque 000123', '2,500.00', '', '7,500.00'],
    ['03-06-2026', 'Cash deposit', '', '5,000.00', '12,500.00'],
    ['04-06-2026', 'Bank charges', '150.00', '', '12,350.00'],
  ];
  const right = true;
  const columns = [{ x: 50 }, { x: 130 }, { x: 330, right }, { x: 420, right }, { x: 520, right }];
  assert.deepEqual(tableOf(sheet(rows, columns)), rows);
});

test('a heading without an amount is not glued to the row above it', () => {
  const rows = [
    ['House rent allowance', '20,000.00'],
    ['Deductions', ''],
    ['Income tax', '5,500.00'],
    ['Provident fund', '2,500.00'],
  ];
  assert.deepEqual(tableOf(sheet(rows, [{ x: 60 }, { x: 400, right: true }])), rows);
});

test('a label that nearly touches the text beside it loses nothing', () => {
  const rows = [
    ['A1', 'first entry'],
    ['A2', 'second entry'],
    ['A3000', 'entry with a long label'],
    ['A4', 'last entry'],
  ];
  assert.deepEqual(tableOf(sheet(rows, [{ x: 60 }, { x: 90 }])), rows);
});

test('texts on the left and numbers on the right can share a column', () => {
  const rows = [
    ['Account', '0042-778', ''],
    ['Salary', '', '125,000'],
    ['Phone', '03001234567', ''],
    ['Tax', '', '5,500'],
    ['Grade', 'B', ''],
  ];
  const columns = [{ x: 60 }, { x: 200 }, { x: 400, right: true }];
  assert.deepEqual(
    tableOf(sheet(rows, columns)),
    rows.map(([label, text, number]) => [label, text + number]),
  );
});

const joined = pieces =>
  pieces.map(({ text, space }, i) => (space && i ? ' ' : '') + text).join('');

/** A line as text. `seen`: its words from left to right, as they stand on the page. */
const read = (seen, rtl = true) => joined(readingOrder(place(seen, 50, 100), rtl));

test('numbers in Urdu and Arabic lines keep their digits in order', () => {
  assert.equal(read('روپے ۱۲۵۰ قیمت'), 'قیمت ۱۲۵۰ روپے');
  assert.equal(read('کو 05/06/2026 مورخہ'), 'مورخہ 05/06/2026 کو');
  assert.equal(read('ريال 12,500.75 المجموع'), 'المجموع 12,500.75 ريال');
  assert.equal(read('پر +966 50 123 4567 فون'), 'فون +966 50 123 4567 پر');
  assert.equal(read('پر info@example.com میل'), 'میل info@example.com پر');
});

test('number groups without space signs between them', () => {
  const words = place('پر 4567 123 50 966+ فون', 50, 100);
  for (const word of words.slice(2, 5)) {
    delete word.spaceAt;
    word.x -= 3; // the space is narrow and nothing is drawn there
  }
  assert.equal(joined(readingOrder(words, true)), 'فون +966 50 123 4567 پر');
});

test('an Urdu word inside an English line', () => {
  assert.equal(read('paid to احمد محمد on Monday', false), 'paid to محمد احمد on Monday');
});
