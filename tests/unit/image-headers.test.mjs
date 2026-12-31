// Wrong numbers in the first part of a picture file: reading it has to come to an end at once.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInThisContext } from 'node:vm';

const filename = fileURLToPath(new URL('../../vendor/image/engine.js', import.meta.url));
runInThisContext(readFileSync(filename, 'utf8'), { filename });
const { health, icc, png } = globalThis.ImgEngine;

const word = value => [(value >> 8) & 255, value & 255];
const long = value => [...word(value >>> 16), ...word(value & 0xffff)];
const text = value => [...Buffer.from(value)];

/** Runs work() and stops it after two seconds. The time limit of a test cannot end a loop that never waits. */
function withinTwoSeconds(work) {
  globalThis.workWithLimit = work;
  return runInThisContext('workWithLimit()', { timeout: 2000 });
}

/* ---------- colour profiles ---------- */

const WIDE_COLOURS = {
  rXYZ: [0.61, 0.31, 0.02],
  gXYZ: [0.21, 0.63, 0.06],
  bXYZ: [0.15, 0.06, 0.74],
};
const colour = numbers => [
  ...text('XYZ '),
  ...long(0),
  ...numbers.flatMap(number => long(Math.round(number * 65536))),
];
const curve = (count, values) => [
  ...text('curv'),
  ...long(0),
  ...long(count),
  ...values.flatMap(word),
];

/** A profile with colours that sRGB does not have. claimed: how many parts it says it has */
function profile(brightness, claimed) {
  const parts = Object.entries(WIDE_COLOURS).map(([name, numbers]) => [name, colour(numbers)]);
  for (const name of ['rTRC', 'gTRC', 'bTRC']) parts.push([name, brightness]);
  const header = Array(128).fill(0);
  header.splice(16, 4, ...text('RGB '));
  header.splice(36, 4, ...text('acsp'));
  const list = [];
  const data = [];
  for (const [name, bytes] of parts) {
    const at = header.length + 4 + parts.length * 12 + data.length;
    list.push(...text(name), ...long(at), ...long(bytes.length));
    data.push(...bytes);
  }
  return Uint8Array.from([...header, ...long(claimed ?? parts.length), ...list, ...data]);
}

const STRAIGHT = curve(4, [0, 21845, 43690, 65535]);
const orange = () => Uint8ClampedArray.of(230, 140, 40, 255);

test('a colour profile that claims to have billions of parts is read at once', () => {
  const expected = orange();
  assert.equal(icc.convertToSrgb(expected, profile(STRAIGHT)).converted, true);
  assert.notDeepEqual(expected, orange());
  const pixels = orange();
  withinTwoSeconds(() => icc.convertToSrgb(pixels, profile(STRAIGHT, 0xffffffff)));
  assert.deepEqual(pixels, expected);
});

test('a colour profile whose curve is cut off is not used', () => {
  const pixels = orange();
  const result = icc.convertToSrgb(pixels, profile(curve(4000, [0, 21845, 43690, 65535])));
  assert.deepEqual(result, { converted: false, unsupported: true });
  assert.deepEqual(pixels, orange());
});

/* ---------- PNG ---------- */

const WIDTH_AT = 16; // in a PNG file
const small = () =>
  png.encode({ data: new Uint8ClampedArray(8 * 8 * 4).fill(200), width: 8, height: 8 });

test('a PNG file with a damaged width is refused, not opened as a huge picture', async () => {
  const file = await small();
  assert.equal(health(file, 'png'), 'ok');
  file.set(long(5_000_000), WIDTH_AT);
  assert.equal(health(file, 'png'), 'empty');
  await assert.rejects(png.decode(file), /Damaged PNG header/);
});

/** An animated PNG file: the still picture and a second one of the same size, at the given place */
async function animation(x, y) {
  const [header, ...others] = png.chunks(await small());
  const packed = others.find(({ type }) => type === 'IDAT').data;
  const frame = (number, left, top) =>
    png.chunk('fcTL', [
      ...[number, 8, 8, left, top].flatMap(long),
      ...[...word(1), ...word(10), 0, 0],
    ]);
  return Uint8Array.from([
    ...png.SIGNATURE,
    ...header.raw,
    ...png.chunk('acTL', [...long(2), ...long(0)]),
    ...frame(0, 0, 0),
    ...png.chunk('IDAT', packed),
    ...frame(1, x, y),
    ...png.chunk('fdAT', [...long(2), ...packed]),
    ...png.chunk('IEND', []),
  ]);
}

test('an animated PNG file with a picture outside of its own area is refused', async () => {
  assert.equal(png.splitAnimation(await animation(0, 0)).frames.length, 2);
  const file = await animation(0, 60_000);
  assert.throws(() => png.splitAnimation(file), /Damaged animation/);
});
