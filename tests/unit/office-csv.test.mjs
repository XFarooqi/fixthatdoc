import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseCsv, rowsToCsv } from '../../engine-office/src/csv.js';
import { jsonToRows, rowsToRecords } from '../../engine-office/src/json-rows.js';

const rowsOf = (text, separator) => parseCsv(text, separator).rows;

test('fields in quotation marks can hold separators, quotation marks and line breaks', () => {
  const text = 'Name,Address\r\n"Khan, Ali","House ""7""\r\nLahore"\r\n';
  assert.deepEqual(rowsOf(text), [
    ['Name', 'Address'],
    ['Khan, Ali', 'House "7"\nLahore'],
  ]);
});

test('leading zeros, spaces and empty fields stay', () => {
  assert.deepEqual(rowsOf('0012, 03001234567,,\n,,,x'), [
    ['0012', ' 03001234567', '', ''],
    ['', '', '', 'x'],
  ]);
});

test('quotation marks inside a field are part of the text', () => {
  assert.deepEqual(rowsOf('Pipe 6" long,5\nPipe 8",6'), [
    ['Pipe 6" long', '5'],
    ['Pipe 8"', '6'],
  ]);
});

test('a quotation mark that is never closed does not swallow the other rows', () => {
  const { rows, badQuotes } = parseCsv('Name,City\n"Ali,Lahore\nSana,Karachi\n');
  assert.equal(badQuotes, true);
  assert.deepEqual(rows, [
    ['Name', 'City'],
    ['"Ali', 'Lahore'],
    ['Sana', 'Karachi'],
  ]);
});

test('the separator is found', () => {
  const separatorOf = text => parseCsv(text).separator;
  assert.equal(separatorOf('a,b\n1,2\n'), ',');
  assert.equal(separatorOf('a\tb\n1,5\t2,5\n'), '\t');
  assert.equal(separatorOf('Name|City\nAli|Lahore, Punjab\n'), '|');
  assert.equal(separatorOf('Bolt;1,5;2,5;3,5\nNut;4,5;5,5;6,5\n'), ';');
  assert.equal(separatorOf('Name,Note\nAli,"a;b;c"\nSana,"d;e;f"\n'), ',');
  assert.equal(separatorOf('only one column\nand no separator\n'), ',');
});

test('the first line can name the separator, as Excel does', () => {
  assert.deepEqual(rowsOf('sep=;\r\na;b,c\r\n'), [['a', 'b,c']]);
});

test('all kinds of line ends are understood, and empty lines at the end are left out', () => {
  for (const lineEnd of ['\n', '\r\n', '\r'])
    assert.deepEqual(rowsOf(['a,b', '1,2', '', ''].join(lineEnd)), [
      ['a', 'b'],
      ['1', '2'],
    ]);
});

test('what is written can be read again', () => {
  const rows = [
    ['a;b', 'c,d', 'say "yes"', ' space ', 'two\nlines', ''],
    ['0012', '-5', 'اردو', '=1+1', '\t', 'x'],
  ];
  for (const separator of [',', ';', '\t'])
    assert.deepEqual(parseCsv(rowsToCsv(rows, separator), separator).rows, rows);
});

test('long numbers in JSON keep all their digits', () => {
  const [{ rows }] = jsonToRows(
    '[{"card": 4123456789012345678, "text": "is 4123456789012345678"}]',
  );
  assert.deepEqual(rows, [
    ['card', 'text'],
    ['4123456789012345678', 'is 4123456789012345678'],
  ]);
});

test('records with different fields get all columns', () => {
  const [{ rows }] = jsonToRows('[{"a": 1, "in": {"b": 2}}, {"c": [1, 2], "a": null}]');
  assert.deepEqual(rows, [
    ['a', 'in.b', 'c'],
    [1, 2, ''],
    ['', '', '[1,2]'],
  ]);
});

test('an object of lists becomes one sheet for each list', () => {
  const sheets = jsonToRows('{"Staff": [{"name": "Ali"}], "Bills": [{"no": 1}, {"no": 2}]}');
  assert.deepEqual(sheets, [
    { name: 'Staff', rows: [['name'], ['Ali']] },
    { name: 'Bills', rows: [['no'], [1], [2]] },
  ]);
});

test('JSON with one value on each line is understood, and broken JSON is refused', () => {
  const [{ rows }] = jsonToRows('{"a": 1}\n{"a": 2}\n');
  assert.deepEqual(rows, [['a'], [1], [2]]);
  assert.throws(() => jsonToRows('{"a": 1,}'), { code: 'json' });
});

test('records are named by the first full row, and no value is lost', () => {
  const rows = [['Salaries'], [], ['Name', 'Pay', 'Pay', ''], ['Ali', 5, 6, 7]];
  assert.deepEqual(rowsToRecords(rows), {
    list: [{ Name: 'Ali', Pay: 5, Pay_2: 6, column_4: 7 }],
    header: 2,
    skipped: 1,
  });
});
