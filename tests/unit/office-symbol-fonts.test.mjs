import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isSymbolFont, readSigns } from '../../engine-office/src/symbol-fonts.js';

const shown = (text, font) => readSigns(text, font).text;

test('text in the font Symbol becomes Greek letters and signs of arithmetic', () => {
  assert.equal(shown('abm', 'Symbol'), 'αβμ');
  assert.equal(shown('\uf0b1\uf0b3\uf0a3\uf0b4\uf0b0\uf057\uf0b9', 'Symbol'), '±≥≤×°Ω≠');
  assert.equal(shown('12.5 %', 'Symbol'), '12.5 %');
});

test('ticks, crosses and boxes keep their meaning', () => {
  assert.equal(shown('\uf0fc\uf0fb\uf0fe\uf0fd\uf0a8\uf06f', 'Wingdings'), '✓✗☑☒□□');
  assert.equal(shown('üûx', 'Wingdings'), '✓✗☒');
  assert.equal(shown('PORQ£', 'Wingdings 2'), '✓✗☑☒□');
});

test('numbers in circles, arrows and signs of the office', () => {
  assert.equal(shown('\uf081\uf08a\uf08c', 'Wingdings'), '①⑩❶');
  assert.equal(shown('\uf0df\uf0e0\uf0e1\uf0e2\uf0d8', 'Wingdings'), '←→↑↓➢');
  assert.equal(shown('(*J', 'Wingdings'), '☎✉☺');
  assert.equal(shown('ar', 'Webdings'), '✔✕');
});

test('other names for the same font are known, and normal fonts are left alone', () => {
  for (const font of ['SymbolMT', 'ABCDEF+Wingdings-Regular', 'Wingdings2', 'wingdings 3'])
    assert.ok(isSymbolFont(font), font);
  for (const font of ['Calibri', 'Segoe UI Symbol', undefined])
    assert.ok(!isSymbolFont(font), font);
  assert.equal(shown('für 5 Stück', 'Calibri'), 'für 5 Stück');
  assert.equal(shown('عقد ✓', 'Wingdings'), 'عقد ✓');
});

test('a private code without a font name is read as in Word lists', () => {
  assert.equal(shown('\uf0b7\uf0a7\uf0fc', undefined), '•▪✓');
});

test('ticks in Zapf Dingbats and Marlett', () => {
  assert.equal(shown('38', 'Zapf Dingbats'), '✓✘');
  assert.equal(shown('\uf034', 'ITC Zapf Dingbats'), '\u2714');
  assert.equal(shown('a r', 'Marlett'), '✓ ✕');
  assert.deepEqual(readSigns('z', 'Marlett'), { text: '▯', unknown: 1 });
});

test('icon fonts have other signs for the same codes, so nothing is guessed there', () => {
  assert.deepEqual(readSigns('\uf0e0 office@example.com', 'FontAwesome'), {
    text: '▯ office@example.com',
    unknown: 1,
  });
  assert.equal(shown('\uf0e0', 'Calibri'), '→');
});

test('signs that nobody can name are marked and counted', () => {
  assert.deepEqual(readSigns('A\uf0ff\uf07f', 'Wingdings'), { text: '✌▯▯', unknown: 2 });
});
