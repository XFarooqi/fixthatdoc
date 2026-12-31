// Which ways to write a word count as the same when the user searches for it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { finder, traceFinder } from '../../engine-pdf/src/match.js';

const found = (query, text, options) =>
  finder(query, options)(text).map(([start, end]) => text.slice(start, end));

test('capitals and accents do not matter', () => {
  for (const [query, words] of [
    ['strasse', ['STRASSE', 'Straße', 'STRAẞE']],
    ['ıssız', ['ISSIZ', 'Issiz', 'İSSİZ']],
    ['Ζορβάκης', ['ΖΟΡΒΑΚΗΣ', 'ζορβακησ']],
    ['Muller', ['Müller', 'Mu\u0308ller', 'MÜLLER']],
    ['Müller', ['Muller']],
    ['Sorensen', ['Sørensen']],
  ])
    for (const word of words) assert.deepEqual(found(query, `an ${word}, too`), [word]);
});

test('with capitals and accents only what was typed is found', () => {
  const exact = { matchCase: true };
  assert.deepEqual(found('Muller', 'Müller Mu\u0308ller MULLER Muller', exact), ['Muller']);
  assert.deepEqual(found('Müller', 'Müller Mu\u0308ller Muller', exact), [
    'Müller',
    'Mu\u0308ller',
  ]);
  assert.deepEqual(found('Cafe', 'Café Cafe', exact), ['Cafe']);
});

test('all kinds of apostrophes are the same', () => {
  for (const sign of "'´`′ʼ‘’") assert.equal(found("O'Neil", `Mr O${sign}Neil`).length, 1, sign);
});

test('addresses and codes go on in the next line without a hyphen', () => {
  for (const [query, text] of [
    ['sana@bank.example', 'sana@ba\nnk.example'],
    ['sana@bank.example', 'sana@bank.\nexample'],
    ['47.11/8302.55', '47.11/83\n02.55'],
    ['AB/4711-X', 'AB/47\n11-X'],
  ])
    assert.deepEqual(found(query, `see ${text} there`), [text]);
});

test('short numbers in cells below each other are not one number', () => {
  assert.deepEqual(found('12', '1\n2'), []);
  assert.deepEqual(found('B12', 'B1\n2'), []);
  assert.deepEqual(found('Raza', 'Ra\nza'), []);
});

test('two words of a removed text are found with other accents, too', () => {
  const find = traceFinder(['Letter to Jörg Müller']);
  assert.equal(find('JORG MULLER signed').length, 1);
  assert.equal(find('To somebody').length, 0);
});
