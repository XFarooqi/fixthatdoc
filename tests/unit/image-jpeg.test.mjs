// Changes to JPEG files without loss. The results are read by the JPEG decoder, which has nothing to do with the code
// that moves the blocks of the picture.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInThisContext } from 'node:vm';

const vendor = name => fileURLToPath(new URL('../../vendor/image/' + name, import.meta.url));
runInThisContext(readFileSync(vendor('engine.js'), 'utf8'), { filename: vendor('engine.js') });
const { codecs, coef, jpg, ops, supply } = globalThis.ImgEngine;
for (const name of ['mozjpeg_enc', 'mozjpeg_dec'])
  supply(name, async () => new Uint8Array(readFileSync(vendor(name + '.wasm'))));

/** The edit that turns a picture upright, for each EXIF orientation. ops.orient() does the same with pixels. */
const EDITS = {
  1: 'none',
  2: 'fliph',
  3: 'rot180',
  4: 'flipv',
  5: 'transpose',
  6: 'rot90',
  7: 'transverse',
  8: 'rot270',
};
const GREY = { color_space: 1 };
const KINDS = {
  'full colour': { quality: 92, chroma444: true, progressive: false },
  'reduced colour': { quality: 85, chroma444: false, progressive: false },
  progressive: { quality: 85, chroma444: false, progressive: true },
  grey: { quality: 85, progressive: false, ...GREY },
  'progressive grey': { quality: 85, progressive: true, ...GREY },
  'very strong compression': { quality: 1, chroma444: false, progressive: false },
};

/** Soft colours that are different at every edge and in every corner. */
function photo(width, height) {
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      data[at] = 40 + (190 * x) / width;
      data[at + 1] = 220 - (170 * y) / height;
      data[at + 2] = 128 + 100 * Math.sin(x / 7) * Math.cos(y / 11);
    }
  return { data, width, height };
}

/** The largest difference between two pictures of the same size. */
function difference(one, other) {
  assert.deepEqual([one.width, one.height], [other.width, other.height]);
  return one.data.reduce((most, value, i) => Math.max(most, Math.abs(value - other.data[i])), 0);
}
const ROUNDING = 3; // the decoder calculates rows before columns, so a turned block is rounded in another way

for (const [name, options] of Object.entries(KINDS))
  test('turning and mirroring a JPEG file keeps its picture: ' + name, async () => {
    const file = await codecs.jpeg(photo(64, 48), options);
    const before = await codecs.decodeJpeg(file);
    for (const [orientation, op] of Object.entries(EDITS))
      for (const progressive of [true, false]) {
        const result = coef.losslessTransform(file, { op, progressive });
        assert.equal(result.ok, true);
        assert.equal(jpg.info(result.bytes).progressive, progressive);
        const wanted = ops.orient(before, Number(orientation));
        const most = difference(await codecs.decodeJpeg(result.bytes), wanted);
        assert.ok(most <= ROUNDING, `${op}: ${most}`);
      }
  });

test('a JPEG file that is only packed again has exactly the same pixels', async () => {
  for (const options of Object.values(KINDS)) {
    const file = await codecs.jpeg(photo(61, 43), options);
    const { bytes } = coef.losslessTransform(file);
    assert.ok(bytes.length <= file.length + 40, `${file.length} -> ${bytes.length}`);
    assert.equal(difference(await codecs.decodeJpeg(bytes), await codecs.decodeJpeg(file)), 0);
  }
});

test('a large picture that is empty except for its last corner can be packed again', async () => {
  // Blocks without anything in them are counted, and the largest number that a file can hold is 32,767.
  const side = 1480; // 34,225 blocks
  const data = new Uint8ClampedArray(side * side * 4).fill(200);
  for (let i = 1; i <= 5; i++)
    data.fill(20, data.length - i * (side + 1) * 4, data.length - i * side * 4);
  const file = await codecs.jpeg({ data, width: side, height: side }, KINDS.grey);
  const { bytes } = coef.losslessTransform(file, { progressive: true });
  const before = await codecs.decodeJpeg(file);
  assert.equal(new Set(before.data).size > 9, true);
  assert.equal(difference(await codecs.decodeJpeg(bytes), before), 0);
});

test('of a file that was cut off, everything that is there is kept, and the rest is plain grey', async () => {
  for (const name of ['full colour', 'reduced colour', 'grey']) {
    const file = await codecs.jpeg(photo(64, 160), KINDS[name]);
    const cut = file.subarray(0, Math.round(file.length * 0.7));
    const { bytes } = coef.losslessTransform(cut);
    const { data } = await codecs.decodeJpeg(bytes);
    const firstRows = 64 * 64 * 4; // 40% of the picture
    const whole = await codecs.decodeJpeg(file);
    assert.deepEqual(data.subarray(0, firstRows), whole.data.subarray(0, firstRows));
    const lastRows = data.subarray(-64 * 16 * 4);
    assert.deepEqual([...new Set(lastRows)], [128, 255], name); // 255 is the alpha channel
  }
});

test('an edge that cannot be kept without loss is reported, or cut off when that is wanted', async () => {
  const file = await codecs.jpeg(photo(61, 43), KINDS['reduced colour']);
  const { bytes: _, ...refused } = coef.losslessTransform(file, { op: 'fliph' });
  assert.deepEqual(refused, { ok: false, reason: 'edge', trimmed: { w: 13, h: 0 } });
  const { ok, width, height } = coef.losslessTransform(file, { op: 'fliph', trim: true });
  assert.deepEqual({ ok, width, height }, { ok: true, width: 48, height: 43 });
  assert.equal(coef.losslessTransform(file, { op: 'transpose' }).ok, true); // moves no far edge
});

/** A part of a picture. */
function part({ data, width }, { x, y, w, h }) {
  const rows = Array.from({ length: h }, (_, row) => {
    const start = ((y + row) * width + x) * 4;
    return [...data.subarray(start, start + w * 4)];
  });
  return { data: rows.flat(), width: w, height: h };
}

test('a crop without loss has the asked size and shows the picture at the nearest place', async () => {
  for (const options of [KINDS['full colour'], KINDS.grey]) {
    const file = await codecs.jpeg(photo(120, 90), options);
    const wanted = { x: 21, y: 37, w: 45, h: 31 };
    const crop = coef.snapCrop(jpg.info(file), wanted);
    assert.deepEqual(crop, { x: 24, y: 40, w: 45, h: 31 });
    const { bytes } = coef.losslessTransform(file, { crop });
    const expected = part(await codecs.decodeJpeg(file), crop);
    assert.equal(difference(await codecs.decodeJpeg(bytes), expected), 0);
  }
});

test('a crop of a picture that is stored turned shows what the user sees', async () => {
  for (const [orientation, op] of Object.entries(EDITS)) {
    const plain = await codecs.jpeg(photo(128, 96), KINDS['full colour']);
    const file = jpg.rewrite(plain, { orientation: Number(orientation) });
    const seen = ops.orient(await codecs.decodeJpeg(plain), Number(orientation));
    const crop = coef.snapCrop(jpg.info(file), { x: 18, y: 9, w: 50, h: 33 });
    assert.ok(Math.abs(crop.w - 50) <= 4 && Math.abs(crop.h - 33) <= 4, op);
    const { bytes, width, height } = coef.losslessTransform(file, { crop });
    assert.deepEqual([width, height], [crop.w, crop.h]);
    const most = difference(await codecs.decodeJpeg(bytes), part(seen, crop));
    assert.ok(most <= ROUNDING, `${op}: ${most}`);
  }
});

test('a crop with a fixed shape keeps it, or there is no such crop', async () => {
  const file = await codecs.jpeg(photo(200, 160), KINDS['full colour']);
  for (const orientation of Object.keys(EDITS).map(Number)) {
    const facts = jpg.info(jpg.rewrite(file, { orientation }));
    const crop = coef.snapCrop(facts, { x: 11, y: 7, w: 90, h: 60 }, 1.5);
    const needsWholeBlocks = [3, 7].includes(orientation); // in both directions, and 88 x 56 has another shape
    if (needsWholeBlocks) assert.equal(crop, null);
    else assert.ok(Math.abs(crop.w - 1.5 * crop.h) < 1.5, `${orientation}: ${crop.w} x ${crop.h}`);
  }
});
