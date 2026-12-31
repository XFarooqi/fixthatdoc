// Which pixels of a picture go when marked boxes lie over it (engine-pdf/src/hidden-pixels.js).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clearHidden } from '../../engine-pdf/src/hidden-pixels.js';

const outline = ([left, bottom, right, top]) => [
  [left, bottom],
  [right, bottom],
  [right, top],
  [left, top],
];

/** A mark over a picture whose pixels are one unit wide and high. reach: how far a pixel may stick out. */
const over = (width, height, [left, bottom, right, top], reach = 0) => {
  const part = box => outline(box.map((value, i) => value / (i % 2 ? height : width)));
  return {
    mark: part([left, bottom, right, top]),
    reach: part([left - reach, bottom - reach, right + reach, top + reach]),
  };
};

/** The rows of a small picture after some marks, from top to bottom. A hidden pixel is a dot. */
function rowsAfter(width, height, places) {
  const samples = {
    width,
    height,
    comps: 1,
    bits: 8,
    data: new Uint8Array(width * height).fill(1),
  };
  const hasCleared = clearHidden(samples, places);
  assert.equal(hasCleared, samples.data.includes(0), 'what is told about it');
  return Array.from({ length: height }, (_, y) =>
    Array.from(samples.data.subarray(y * width, (y + 1) * width), value =>
      value ? '#' : '.',
    ).join(''),
  );
}

test('all pixels under a mark go', () => {
  assert.deepEqual(rowsAfter(5, 3, [over(5, 3, [1, 1, 4, 3])]), ['#...#', '#...#', '#####']);
});

test('a pixel that sticks out of a mark stays', () => {
  assert.deepEqual(rowsAfter(5, 3, [over(5, 3, [0.6, 0.6, 4.4, 3])]), ['#...#', '#...#', '#####']);
});

test('a pixel that sticks out only a little goes', () => {
  assert.deepEqual(rowsAfter(5, 3, [over(5, 3, [0.6, 0.6, 4.4, 3], 0.7)]), [
    '.....',
    '.....',
    '.....',
  ]);
});

test('a pixel beside a mark stays, although it is near enough', () => {
  assert.deepEqual(rowsAfter(5, 3, [over(5, 3, [1, 1, 4, 3], 1.5)]), ['#...#', '#...#', '#####']);
});

test('a pixel goes that two marks beside each other hide together', () => {
  const marks = [over(5, 3, [1, 0, 2.5, 3]), over(5, 3, [2.5, 0, 4, 3])];
  assert.deepEqual(rowsAfter(5, 3, marks), ['#...#', '#...#', '#...#']);
});

test('a pixel goes that two marks above each other hide together', () => {
  const marks = [over(5, 3, [1, 0, 4, 1.5]), over(5, 3, [2, 1.5, 5, 3])];
  assert.deepEqual(rowsAfter(5, 3, marks), ['##...', '##..#', '#...#']);
});

test('nothing changes when one pixel is larger than the mark', () => {
  assert.deepEqual(rowsAfter(1, 1, [over(1, 1, [0.2, 0.2, 0.8, 0.8])]), ['#']);
});

test('nothing changes when no mark lies over the picture', () => {
  assert.deepEqual(rowsAfter(3, 2, [over(3, 2, [4, 0, 6, 2])]), ['###', '###']);
});

test('a turned mark hides the pixels that lie completely in it', () => {
  const diamond = [
    [0.5, 0],
    [1, 0.5],
    [0.5, 1],
    [0, 0.5],
  ];
  const rows = rowsAfter(6, 6, [{ mark: diamond, reach: diamond }]);
  assert.deepEqual(rows, ['######', '##..##', '#....#', '#....#', '##..##', '######']);
});

test('only the bits of the hidden pixels are changed', () => {
  for (const [comps, bits] of [
    [1, 1],
    [1, 2],
    [1, 4],
    [3, 8],
    [1, 16],
  ]) {
    const [width, height] = [13, 2];
    const row = Math.ceil((width * comps * bits) / 8);
    const data = new Uint8Array(row * height).fill(255);
    clearHidden({ width, height, comps, bits, data }, [over(width, height, [3, 1, 10, 2])]);
    const bitsOf = y =>
      Array.from(data.subarray(y * row, (y + 1) * row), byte =>
        byte.toString(2).padStart(8, '0'),
      ).join('');
    const pixel = comps * bits;
    const whole = row * 8;
    const wanted = '1'.repeat(3 * pixel) + '0'.repeat(7 * pixel) + '1'.repeat(whole - 10 * pixel);
    assert.equal(bitsOf(0), wanted, `${comps} x ${bits} bits`);
    assert.equal(bitsOf(1), '1'.repeat(whole), `${comps} x ${bits} bits, the row below`);
  }
});
