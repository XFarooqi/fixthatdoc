import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  inReadingOrder,
  isRightToLeftLine,
  isRightToLeftPage,
} from '../../engine-office/src/word-order.js';

/** Words with their places. `seen`: the line as it stands on the page, from left to right. */
function wordsOf(read, seen = read) {
  const places = new Map();
  let x = 0;
  for (const text of seen.split(' ')) {
    places.set(text, x);
    x += text.length * 10 + 8;
  }
  return read
    .split(' ')
    .map(text => ({ text, x: places.get(text), y: 0, w: text.length * 10, h: 20 }));
}

const inOrder = (words, isRightToLeft) =>
  inReadingOrder(words, isRightToLeft)
    .map(word => word.text)
    .join(' ');

test('an Arabic line that was taken for an English one is put right', () => {
  const seen = 'التسليم من يوما 30 خلال ريال 8400';
  const found = wordsOf('من التسليم 30 يوما ريال خلال 8400', seen);
  assert.equal(inOrder(found, true), '8400 ريال خلال 30 يوما من التسليم');
});

test('a line in the right order stays as it is', () => {
  const urdu = 'یہ Al Noor Traders کا دفتر ہے';
  assert.equal(inOrder(wordsOf(urdu, 'ہے دفتر کا Al Noor Traders یہ'), true), urdu);
  const english = 'Invoice 2026 - 15 of March';
  assert.equal(inOrder(wordsOf(english), false), english);
  const mixed = 'Company شركة الأمل المحدودة is the buyer';
  assert.equal(inOrder(wordsOf(mixed, 'Company المحدودة الأمل شركة is the buyer'), false), mixed);
});

test('words whose boxes lie over each other keep the order in which they were found', () => {
  const words = wordsOf('الدفعة قيمة ريال', 'ريال قيمة الدفعة');
  words[1].x = words[0].x + 1; // the box of the second word is too wide
  words[1].w = words[0].w;
  assert.equal(inOrder(words, true), 'الدفعة قيمة ريال');
  // Also when the line has to be put right: the number at its left end was given first.
  const found = [{ text: '2026', x: -60, y: 0, w: 40, h: 20 }, ...words];
  assert.equal(inOrder(found, true), 'الدفعة قيمة ريال 2026');
});

test('the direction of a line depends on its words and on the page', () => {
  const urdu = { words: wordsOf('ہے دفتر کا Al Noor Traders Private Limited') };
  const english = { words: wordsOf('Payment within 30 days') };
  assert.equal(isRightToLeftLine(urdu, true), true);
  assert.equal(isRightToLeftLine(urdu, false), false);
  assert.equal(isRightToLeftLine(english, true), false);
  assert.equal(isRightToLeftPage([urdu, english]), false);
  assert.equal(isRightToLeftPage([urdu, { words: wordsOf('ہے کو ادا روپے') }]), true);
});
