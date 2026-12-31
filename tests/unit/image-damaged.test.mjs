// Damaged picture files: reading them has to come to an end, and what is missing has to be reported.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInThisContext } from 'node:vm';

const vendor = name => fileURLToPath(new URL('../../vendor/image/' + name, import.meta.url));
const filename = vendor('engine.js');
runInThisContext(readFileSync(filename, 'utf8'), { filename });
const { codecs, gif, supply, tiff, webp } = globalThis.ImgEngine;
for (const name of ['mozjpeg_enc', 'mozjpeg_dec'])
  supply(name, async () => new Uint8Array(readFileSync(vendor(name + '.wasm'))));

/* ---------- small files, written by hand ---------- */

const word = value => [value & 255, value >> 8];
const long = value => [...word(value & 0xffff), ...word(value >>> 16)];

/** Bits as text, '1010…', to bytes. */
const packed = (bits, fillWith = '0') =>
  Uint8Array.from(bits.replaceAll(' ', '').match(/.{1,8}/g), byte =>
    parseInt(byte.padEnd(8, fillWith), 2),
  );

/** A black and white TIFF file with one strip. 0 is white. more: fields that are added or replaced */
function scan(strip, { width, height, compression, more = [] }) {
  const usual = [
    [256, 3, width],
    [257, 3, height],
    [258, 3, 1],
    [259, 3, compression],
    [262, 3, 0],
    [273, 4, 8],
    [277, 3, 1],
    [278, 3, height],
    [279, 4, strip.length],
  ];
  const isReplaced = ([id]) => more.some(([other]) => other === id);
  const fields = [...usual.filter(field => !isReplaced(field)), ...more].sort(([a], [b]) => a - b);
  const entries = fields.map(([id, type, value, count = 1]) => [
    ...word(id),
    ...word(type),
    ...long(count),
    ...long(value),
  ]);
  const start = 8 + strip.length;
  const header = [0x49, 0x49, ...word(42), ...long(start)];
  return Uint8Array.from([
    ...header,
    ...strip,
    ...word(fields.length),
    ...entries.flat(),
    ...long(0),
  ]);
}

/** The rows of a page as text, # is black. */
const rows = ({ data, width, height }) =>
  Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (_, x) => (data[(y * width + x) * 4] ? '.' : '#')).join(''),
  );

/** A GIF file of 4 x 2 pixels in black and white with one frame. */
const animation = (data, { width = 4, height = 2, minimum = 2, frames = 1 } = {}) =>
  Uint8Array.from([
    ...Buffer.from('GIF89a'),
    ...[...word(4), ...word(2), 0x80, 0, 0],
    ...[255, 255, 255, 0, 0, 0],
    ...Array.from({ length: frames }, () => [
      ...[0x2c, 0, 0, 0, 0, ...word(width), ...word(height), 0],
      ...[minimum, data.length, ...data, 0],
    ]).flat(),
    0x3b,
  ]);

/** LZW codes to bytes. GIF fills bytes from the lowest bit. */
function lzw(...codes) {
  const bits = codes.map(([value, size]) =>
    [...value.toString(2).padStart(size, '0')].reverse().join(''),
  );
  return Uint8Array.from(bits.join('').match(/.{1,8}/g), byte =>
    parseInt([...byte].reverse().join(''), 2),
  );
}

/* ---------- fax data in TIFF files ---------- */

// 8 pixels: 3 white, 2 black, 3 white
const WHITE_3 = '1000';
const BLACK_2 = '11';
const ROW = WHITE_3 + BLACK_2 + WHITE_3;
const SAME = '1'; // the colour changes where it changes in the row above
const ROW_END = '000000000001';

test('every kind of fax data gives the same picture', async () => {
  const size = { width: 8, height: 2 };
  const rowByRow = [ROW, ROW].map(row => row.padEnd(16, '0')).join('');
  const marked = [ROW, ROW].map(row => ROW_END + row).join('');
  const twoWay = ROW_END + '1' + ROW + ROW_END + '0' + SAME.repeat(3);
  const horizontal = '001' + WHITE_3 + BLACK_2;
  const files = {
    2: scan(packed(rowByRow), { ...size, compression: 2 }),
    3: scan(packed(marked), { ...size, compression: 3 }),
    '3 with two directions': scan(packed(twoWay), { ...size, compression: 3, more: [[292, 4, 1]] }),
    4: scan(packed(horizontal + SAME + SAME.repeat(3)), { ...size, compression: 4 }),
  };
  for (const [name, file] of Object.entries(files)) {
    const page = await tiff.decodePage(file);
    assert.deepEqual(rows(page), ['...##...', '...##...'], name);
    assert.equal(page.isDamaged, false, name);
  }
});

test('a damaged row of a fax is missing, the rows after it are there', async () => {
  const file = scan(packed(ROW_END + ROW + ROW_END + '0000000011' + ROW_END + ROW), {
    width: 8,
    height: 3,
    compression: 3,
  });
  const page = await tiff.decodePage(file);
  assert.deepEqual(rows(page), ['...##...', '........', '...##...']);
  assert.equal(page.isDamaged, true);
});

test('a scan that ends in the middle is reported', async () => {
  const file = scan(packed('001' + WHITE_3 + BLACK_2 + SAME), {
    width: 8,
    height: 200,
    compression: 4,
  });
  assert.equal((await tiff.decodePage(file)).isDamaged, true);
});

test('a scan without a readable row is refused', async () => {
  const noise = new Uint8Array(5000).fill(1);
  for (const compression of [2, 4])
    await assert.rejects(tiff.decodePage(scan(noise, { width: 2480, height: 3508, compression })));
});

/* ---------- other data in TIFF files ---------- */

const PLAIN = 1;
const LZW = 5;
const PACKBITS = 32773;

test('LZW data that ends in the middle gives the rows before', async () => {
  // Two rows of black (255) and then nothing: clear, 255, and the code for two times 255
  const strip = packed('100000000 011111111');
  const page = await tiff.decodePage(scan(strip, { width: 8, height: 40, compression: LZW }));
  assert.deepEqual(rows(page).slice(0, 2), ['########', '........']);
  assert.equal(page.isDamaged, true);
});

test('LZW data as it was written before 1992 is read', async () => {
  const strip = lzw([256, 9], [0xf0, 9], [0x0f, 9], [257, 9]);
  const page = await tiff.decodePage(scan(strip, { width: 8, height: 2, compression: LZW }));
  assert.deepEqual(rows(page), ['####....', '....####']);
  assert.equal(page.isDamaged, false);
});

test('a strip with more rows than the page has left is read', async () => {
  const strip = Uint8Array.of(257 - 6, 0xf0); // six times the same byte
  const page = await tiff.decodePage(scan(strip, { width: 8, height: 2, compression: PACKBITS }));
  assert.deepEqual(rows(page), ['####....', '####....']);
  assert.equal(page.isDamaged, false);
});

test('damage to a field that does not matter for the picture does no harm', async () => {
  const more = [[305, 2, 0, 0x1fffffff]]; // the name of the program, longer than the file
  const page = await tiff.decodePage(
    scan(Uint8Array.of(0xf0), { width: 8, height: 1, compression: PLAIN, more }),
  );
  assert.deepEqual(rows(page), ['####....']);
});

test('a page with an impossible size is refused at once', async () => {
  const tiles = size => [
    [322, 4, size],
    [323, 4, size],
    [324, 4, 8],
    [325, 4, 1],
  ];
  const start = performance.now();
  for (const more of [
    [[257, 4, 2_400_000_000]],
    [[277, 3, 65281]],
    tiles(0),
    tiles(0x7fffffff),
    [
      [278, 3, 1],
      [257, 4, 1_000_000],
    ],
  ])
    await assert.rejects(
      tiff.decodePage(scan(Uint8Array.of(1), { width: 8, height: 8, compression: PLAIN, more })),
    );
  assert.ok(performance.now() - start < 1000);
});

test('a list of pages that leads back into itself has every page once', () => {
  const file = scan(Uint8Array.of(0xf0), { width: 8, height: 1, compression: PLAIN });
  file.set(long(new DataView(file.buffer).getUint32(4, true)), file.length - 4);
  assert.equal(tiff.listPages(file).length, 1);
  assert.equal(tiff.health(file), 'cut'); // the link may have led to more pages
});

/* ---------- other pictures ---------- */

test('a WebP part that claims to be longer than 2 GB ends the file', () => {
  const file = Uint8Array.from([
    ...Buffer.from('RIFF\0\0\0\0WEBPVP8X'),
    ...[...long(10), 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    ...[...Buffer.from('ICCP'), ...long(0xffffffff - 7), 1, 2, 3],
  ]);
  assert.equal(webp.chunks(file).length, 2);
});

test('damaged JPEG files do no harm to the next good one', async () => {
  const gray = { data: new Uint8ClampedArray(64 * 64 * 4).fill(200), width: 64, height: 64 };
  const good = await codecs.jpeg(gray);
  const bad = good.slice();
  bad.fill(0xff, 20, 90); // the tables
  const messages = new Set();
  for (let i = 0; i < 150; i++)
    await codecs.decodeJpeg(bad).catch(error => messages.add(error.message));
  assert.equal(messages.size, 1, [...messages].join());
  assert.equal((await codecs.decodeJpeg(good)).width, 64);
});

/* ---------- animations ---------- */

const CLEAR = [4, 3];
const END = [5, 3];
const WHITE = [0, 3];
const BLACK = [1, 3];

test('an animation is read', () => {
  // The code 6 stands for the first two pixels, 7 for the second and the third.
  const { frames, isDamaged } = gif.decodeFrames(
    animation(lzw(CLEAR, WHITE, BLACK, [6, 3], [6, 4], WHITE.with(1, 4), BLACK.with(1, 4))),
  );
  assert.deepEqual(rows(frames[0]), ['.#.#', '.#.#']);
  assert.equal(isDamaged, false);
});

test('an animation with a code that does not exist yet ends there', () => {
  const start = performance.now();
  const { frames, isDamaged } = gif.decodeFrames(
    animation(lzw(CLEAR, WHITE, [7, 3], [7, 4], [6, 4], [7, 4], [6, 4], [7, 4])),
  );
  assert.equal(isDamaged, true);
  assert.equal(frames[0].data[3], 255); // the first pixel was there
  assert.equal(frames[0].data[7], 0);
  assert.ok(performance.now() - start < 1000);
});

test('an animation with a size or a bit depth that cannot be is reported', () => {
  const data = lzw(CLEAR, WHITE, END);
  for (const damage of [{ width: 65000, height: 65000 }, { minimum: 200 }, { minimum: 0 }])
    assert.equal(gif.decodeFrames(animation(data, damage)).isDamaged, true, JSON.stringify(damage));
});

test('an animation without any colours is black, not an error', () => {
  const file = animation(lzw(CLEAR, WHITE, WHITE, END));
  file[10] = 0; // no palette
  const bare = Uint8Array.from([...file.subarray(0, 13), ...file.subarray(19)]);
  assert.equal(gif.decodeFrames(bare).frames.length, 1);
});
