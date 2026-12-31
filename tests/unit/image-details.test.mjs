// "Remove photo details" of the image engine: either everything personal is gone, or the file is refused.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInThisContext } from 'node:vm';

const filename = fileURLToPath(new URL('../../vendor/image/engine.js', import.meta.url));
runInThisContext(readFileSync(filename, 'utf8'), { filename });
const { health, meta } = globalThis.ImgEngine;

/* ---------- a TIFF file, written by hand ---------- */

const TEXT = 2; // types of values
const SHORT = 3;
const LONG = 4;
const FRACTIONS = 5;
const UNKNOWN = 7;

const word = value => [value & 255, (value >> 8) & 255];
const long = value => [...word(value & 0xffff), ...word(value >>> 16)];
const text = value => [...Buffer.from(value + '\0')];

/**
 * A directory and its values, which stand behind it. fields: [number, type, count, bytes of the value]
 * start: its place in the file
 */
function directory(fields, start) {
  const entries = [];
  const values = [];
  let at = start + 2 + fields.length * 12 + 4;
  for (const [id, type, count, value] of fields) {
    const isInside = value.length <= 4;
    entries.push(...word(id), ...word(type), ...long(count));
    entries.push(...(isInside ? [...value, 0, 0, 0, 0].slice(0, 4) : long(at)));
    if (isInside) continue;
    values.push(...value);
    at += value.length;
  }
  return [...word(fields.length), ...entries, ...long(0), ...values];
}

const AUTHOR = 'Amira Example';
const TAKEN = '2026:01:02 03:04:05';
const XMP = '<x:xmpmeta><rdf:Description exif:GPSLatitude="31,32.97N"/></x:xmpmeta>';
const LATITUDE = [31, 1, 32, 1, 58, 1].flatMap(long);
const LONGITUDE = [74, 1, 20, 1, 37, 1].flatMap(long);
const PERSONAL = [AUTHOR, TAKEN, XMP].map(value => Buffer.from(value));
PERSONAL.push(Buffer.from(LATITUDE), Buffer.from(LONGITUDE));

const PIXELS = Array.from({ length: 256 }, (_, i) => 255 - (i % 50));
const PIXELS_AT = 8;

/** Everything personal stands at the end of the file, so that a cut goes through all of it. */
function photo() {
  const start = PIXELS_AT + PIXELS.length;
  const picture = [
    [256, SHORT, 1, word(16)],
    [257, SHORT, 1, word(16)],
    [258, SHORT, 1, word(8)],
    [259, SHORT, 1, word(1)],
    [262, SHORT, 1, word(1)],
    [273, LONG, 1, long(PIXELS_AT)],
    [277, SHORT, 1, word(1)],
    [278, SHORT, 1, word(16)],
    [279, LONG, 1, long(PIXELS.length)],
  ];
  const camera = [
    [0x9003, TEXT, TAKEN.length + 1, text(TAKEN)],
    [0x927c, UNKNOWN, 40, Array(40).fill(77)],
  ];
  const place = [
    [1, TEXT, 2, text('N')],
    [2, FRACTIONS, 3, LATITUDE],
    [3, TEXT, 2, text('E')],
    [4, FRACTIONS, 3, LONGITUDE],
  ];
  const main = (cameraAt, placeAt) =>
    directory(
      [
        ...picture,
        [315, TEXT, AUTHOR.length + 1, text(AUTHOR)],
        [700, UNKNOWN, XMP.length, [...Buffer.from(XMP)]],
        [34665, LONG, 1, long(cameraAt)],
        [34853, LONG, 1, long(placeAt)],
      ],
      start,
    );
  const cameraAt = start + main(0, 0).length;
  const cameraDirectory = directory(camera, cameraAt);
  const placeAt = cameraAt + cameraDirectory.length;
  return Uint8Array.from([
    ...[0x49, 0x49, 42, 0],
    ...long(start),
    ...PIXELS,
    ...main(cameraAt, placeAt),
    ...cameraDirectory,
    ...directory(place, placeAt),
  ]);
}

/** Some personal bytes that are still in a file: any 6 in a row. */
function leftIn(bytes) {
  const file = Buffer.from(bytes);
  for (const value of PERSONAL)
    for (let at = 0; at + 6 <= value.length; at++) {
      const part = value.subarray(at, at + 6);
      if (new Set(part).size > 2 && file.includes(part)) return value.toString('latin1');
    }
  return null;
}

test('the details of a TIFF file are named, and then gone', () => {
  const file = photo();
  assert.equal(health(file, 'tiff'), 'ok');
  const { Author, ...others } = meta.read(file, 'tiff');
  assert.equal(Author, AUTHOR);
  assert.deepEqual(Object.keys(others).sort(), ['Camera details', 'GPS location', 'XMP data']);
  assert.ok(leftIn(file), 'this test finds them before');
  const clean = meta.strip(file, 'tiff');
  assert.deepEqual(meta.read(clean, 'tiff'), {});
  assert.equal(leftIn(clean), null);
  assert.deepEqual([...clean.subarray(PIXELS_AT, PIXELS_AT + PIXELS.length)], PIXELS);
});

test('a TIFF file that was cut off is refused, or nothing personal is left', () => {
  const file = photo();
  let refused = 0;
  for (let length = file.length - 1; length > 0; length--) {
    let clean;
    try {
      clean = meta.strip(file.slice(0, length), 'tiff');
    } catch {
      refused++;
      continue;
    }
    assert.equal(leftIn(clean), null, `cut after ${length} bytes`);
  }
  assert.ok(refused > 200, 'only ' + refused);
});
