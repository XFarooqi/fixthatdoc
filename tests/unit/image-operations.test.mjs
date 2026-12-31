// Small parts of the picture engine that were wrong once, or that the tools rely on.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInThisContext } from 'node:vm';

const vendor = fileURLToPath(new URL('../../vendor/image/engine.js', import.meta.url));
runInThisContext(readFileSync(vendor, 'utf8'), { filename: vendor });
const { codecs, dec, gif, ops } = globalThis.ImgEngine;

/** A picture whose pixels have the colour that colorAt(x, y) gives. */
function picture(width, height, colorAt) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) data.set([...colorAt(x, y), 255], (y * width + x) * 4);
  return { data, width, height };
}
const pixel = ({ data, width }, x, y) => [...data.subarray((y * width + x) * 4).subarray(0, 4)];

test('the header of a GIF tells its size and whether it moves', () => {
  const frame = shade => picture(5, 3, () => [shade, shade, shade]);
  const facts = { format: 'gif', width: 5, height: 3 };
  assert.deepEqual(gif.info(codecs.gif([frame(0)])), { ...facts, animated: false });
  const moving = codecs.gif([frame(0), frame(255), frame(90)]);
  assert.deepEqual(gif.info(moving), { ...facts, animated: true });
  assert.throws(() => gif.info(new Uint8Array(20)), /Not a GIF/);
});

test('an SVG file is read in its own encoding', () => {
  const drawing = encoding => `<?xml version="1.0" encoding="${encoding}"?><svg>Grüße</svg>`;
  const latin = Buffer.from(drawing('ISO-8859-1'), 'latin1');
  assert.equal(dec.svgText(latin), drawing('ISO-8859-1'));
  const wide = drawing('UTF-16');
  assert.equal(dec.svgText(Buffer.from('\ufeff' + wide, 'utf16le')), wide);
  assert.equal(dec.svgText(Buffer.from('\ufeff' + wide, 'utf16le').swap16()), wide);
  assert.equal(dec.svgText(Buffer.from('<svg>Grüße</svg>')), '<svg>Grüße</svg>');
  assert.equal(dec.svgText(Buffer.from(drawing('no-such-name'))), drawing('no-such-name'));
  assert.equal(dec.sniff(new Uint8Array(Buffer.from('\ufeff' + wide, 'utf16le'))), 'svg');
});

test('a very flat picture still fills a high frame', () => {
  const flat = picture(1000, 1, () => [200, 30, 30]);
  const framed = ops.frame(flat, 100, 300, { mode: 'cover' });
  assert.deepEqual([framed.width, framed.height], [100, 300]);
  assert.deepEqual(pixel(framed, 50, 299), [200, 30, 30, 255]);
});

test('every ink keeps its own colour, and the paper is gone', () => {
  const RED = [200, 40, 40];
  const BLUE = [30, 40, 160];
  const isInk = (x, y) => y >= 30 && y < 34 && x % 40 > 5;
  const signature = picture(160, 64, (x, y) =>
    isInk(x, y) ? (x < 80 ? RED : BLUE) : [235, 235, 230],
  );
  const cleaned = ops.inkToAlpha(signature);
  assert.equal(pixel(cleaned, 20, 10)[3], 0);
  const [red, , blueInRed, alpha] = pixel(cleaned, 20, 32);
  assert.ok(red > 150 && blueInRed < 80 && alpha > 200);
  const [redInBlue, , blue] = pixel(cleaned, 140, 32);
  assert.ok(blue > 120 && redInBlue < 70);
  const black = ops.inkToAlpha(signature, { color: [0, 0, 0] });
  assert.deepEqual(pixel(black, 20, 32).slice(0, 3), [0, 0, 0]);
});

test('a signature with one ink gets one colour, whatever the noise of the photo is', () => {
  const noise = (x, y) => ((x * 7 + y * 13) % 11) - 5;
  const signature = picture(160, 64, (x, y) =>
    (y >= 30 && y < 34 ? [30, 40, 120] : [235, 235, 230]).map(value => value + noise(x, y)),
  );
  const { data } = ops.inkToAlpha(signature);
  const colors = new Set();
  for (let i = 0; i < data.length; i += 4) colors.add(data.subarray(i, i + 3).join());
  assert.equal(colors.size, 1);
});
