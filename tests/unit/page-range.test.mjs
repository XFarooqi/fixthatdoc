import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadCore } from './core.mjs';

const DC = loadCore();
const pages = (text, count = 10, options) => DC.parsePages(text, count, options).map(i => i + 1);

test('empty and "all" mean every page', () => {
  assert.deepEqual(pages('', 3), [1, 2, 3]);
  assert.deepEqual(pages(' ALL ', 3), [1, 2, 3]);
  assert.deepEqual(pages(null, 2), [1, 2]);
});

test('ranges, lists and words', () => {
  assert.deepEqual(pages('1-3, 5'), [1, 2, 3, 5]);
  assert.deepEqual(pages('1 - 3 5;7'), [1, 2, 3, 5, 7]);
  assert.deepEqual(pages('9-'), [9, 10]);
  assert.deepEqual(pages('-2'), [1, 2]);
  assert.deepEqual(pages('8–last'), [8, 9, 10]);
  assert.deepEqual(pages('odd', 5), [1, 3, 5]);
  assert.deepEqual(pages('even', 5), [2, 4]);
});

test('the order that was written is kept', () => {
  assert.deepEqual(pages('5, 1, 3-1, 5'), [5, 1, 3, 2, 1, 5]);
});

test('mistakes are reported, never skipped', () => {
  for (const [text, message] of [
    ['12', /Page 12 does not exist. This file has 10 pages./],
    ['3-11', /Page 11 does not exist/],
    ['0', /"0" is not a page number/],
    ['-', /not a page number/],
    ['1.5', /not a page number/],
    ['two', /"two" is not a page number/],
  ])
    assert.throws(() => pages(text), { name: 'UserError', message });
  assert.throws(() => pages(' ', 10, { allowEmpty: false }), /Enter which pages/);
});

test('a choice that matches no page is a mistake too', () => {
  assert.throws(() => pages('even', 1), /No pages match "even". This file has 1 page/);
  assert.throws(() => pages(',', 5), /No pages match/);
});

test('digits, commas and dashes of other keyboards work, other ways to write numbers do not', () => {
  assert.deepEqual(pages('۱،۳', 5), [1, 3]);
  assert.deepEqual(pages('٢−٤', 5), [2, 3, 4]);
  assert.deepEqual(pages('2‒3', 5), [2, 3]);
  for (const text of ['1e1', '0x5', '1.0', '+2'])
    assert.throws(() => pages(text, 20), /page number/);
});
