import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isKnownFormat, numberText } from '../../engine-office/src/list-numbers.js';

const texts = (format, ...numbers) => numbers.map(number => numberText(number, format)).join(' ');

test('letters and Roman numbers', () => {
  assert.equal(texts('lowerLetter', 1, 26, 27, 100), 'a z aa vvvv');
  assert.equal(texts('upperRoman', 1, 4, 27, 1999), 'I IV XXVII MCMXCIX');
  assert.equal(texts('arabicAlpha', 1, 2, 27, 29), 'أ ب و أأ');
});

test('ranks and numbers in words', () => {
  assert.equal(
    texts('ordinal', 1, 2, 3, 4, 11, 12, 21, 113),
    '1st 2nd 3rd 4th 11th 12th 21st 113th',
  );
  assert.equal(
    texts('ordinalText', 1, 5, 12, 20, 21, 100),
    'First Fifth Twelfth Twentieth Twenty-first One hundredth',
  );
  assert.equal(texts('cardinalText', 1, 19, 40, 121), 'One Nineteen Forty One hundred twenty-one');
});

test('signs around and instead of numbers', () => {
  assert.equal(texts('numberInDash', 3), '- 3 -');
  assert.equal(texts('decimalZero', 7, 12), '07 12');
  assert.equal(texts('decimalEnclosedCircle', 1, 20, 21), '① ⑳ 21');
  assert.equal(texts('chicago', 1, 4, 5), '* § **');
  assert.equal(texts('none', 0, 5), ' ');
});

test('unknown formats and numbers below one become plain digits', () => {
  assert.equal(texts('thaiLetters', 5), '5');
  assert.equal(isKnownFormat('thaiLetters'), false);
  assert.equal(texts('upperRoman', 0, -1), '0 -1');
  assert.equal(numberText(5), '5');
});

test('numbers that no list has are written in digits', () => {
  for (const format of ['lowerRoman', 'upperLetter', 'arabicAbjad', 'ordinalText'])
    assert.equal(numberText(2147483647, format), '2147483647');
  assert.equal(numberText(3999, 'upperRoman'), 'MMMCMXCIX');
  assert.equal(numberText(780, 'lowerLetter'), 'z'.repeat(30));
  assert.equal(numberText(781, 'lowerLetter'), '781');
  assert.equal(numberText(2147483647, 'none'), '');
});
