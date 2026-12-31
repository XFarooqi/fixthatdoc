import assert from 'node:assert/strict';
import { test } from 'node:test';
import { graphemes, graphemesByPattern } from '../../engine-office/src/graphemes.js';

const CASES = {
  'plain letters and digits': ['a', 'b', '1', '-', ' '],
  'accents written as marks': ['e\u0301', 'n\u0303', 'o', '\u0644\u064E\u0651', '\u06C1\u0654'],
  'letters outside the basic plane': ['\u{1D4B3}', '\u{20BB7}', 'x'],
  'emoji with a colour of the skin': ['\u{1F44D}\u{1F3FD}', '!'],
  'a family and a rainbow flag, held together by joiners': [
    '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}',
    '\u{1F3F3}\uFE0F\u200D\u{1F308}',
  ],
  'flags of two letters': ['\u{1F1F5}\u{1F1F0}', '\u{1F1F8}\u{1F1E6}'],
  'the flag of Scotland': ['\u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}', '.'],
  'Persian with a zero-width non-joiner': ['\u0645', '\u06CC\u200C', '\u0631'],
  'Thai with vowel signs': ['\u0E19\u0E49\u0E33', '\u0E17\u0E35\u0E48'],
  'Korean from single sounds': ['\u1112\u1161\u11AB', '\u1100\u1173\u11AF'],
  'line breaks of Windows': ['a', '\r\n', 'b'],
};

for (const [name, characters] of Object.entries(CASES))
  test('splits ' + name, () => {
    const text = characters.join('');
    assert.deepEqual(graphemesByPattern(text), characters);
    assert.deepEqual(graphemes(text), characters);
  });

test('an empty text has no characters', () => {
  assert.deepEqual(graphemesByPattern(''), []);
});
