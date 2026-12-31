// Compress PDF: which pictures get smaller, how much, and what stays as it is.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FIRST_OWN_OBJECT, pdfFile, stream } from './pdf-files.mjs';
import { ops, picturesIn, unpacked } from './pdf-engine.mjs';

const RECOMMENDED = { dpi: 150, quality: 75 };
const compress = (bytes, opts) => ops.compress({ bytes, opts }, () => {});

/** `count` samples for each pixel of a square, as text with one letter for each byte. */
const samples = (size, count, valueAt) =>
  Buffer.from(
    Uint8Array.from({ length: size * size * count }, (_, i) => {
      const pixel = Math.floor(i / count);
      return valueAt(pixel % size, Math.floor(pixel / size), i % count);
    }),
  ).toString('latin1');

/** Samples that change from pixel to pixel, like those of a photo. */
const photo = (size, count = 3) =>
  samples(
    size,
    count,
    (x, y, i) => 128 + 60 * Math.sin((x + 9 * i) / 7) + 50 * Math.cos((y + x) / (9 + i)),
  );

const picture = (size, data, entries = '/ColorSpace /DeviceRGB') =>
  stream(
    data,
    `/Type /XObject /Subtype /Image /Width ${size} /Height ${size} /BitsPerComponent 8 ${entries}`,
  );

/** A page on which a picture is as wide as `points`. */
const pageWith = (points, objects, more = {}) =>
  pdfFile(`q ${points} 0 0 ${points} 0 0 cm /Picture Do Q ${more.content ?? ''}`, {
    resources: `/XObject << /Picture ${FIRST_OWN_OBJECT} 0 R ${more.names ?? ''} >> ${more.resources ?? ''}`,
    page: more.page,
    objects,
  });

const sizesOf = async bytes =>
  picturesIn(await unpacked(bytes)).map(({ dict }) => Number(/\/Width (\d+)/.exec(dict)[1]));

test('a photo gets as many pixels as can be seen', async () => {
  const { bytes, after } = await compress(pageWith(72, [picture(400, photo(400))]), {
    level: RECOMMENDED,
  });
  const [{ dict }] = picturesIn(await unpacked(bytes));
  assert.match(dict, /\/Width 150 /);
  assert.match(dict, /\/Height 150 /);
  assert.match(dict, /DCTDecode/);
  assert.equal(after, bytes.length);
});

test('a small difference is not worth a loss', async () => {
  const { bytes } = await compress(pageWith(72, [picture(180, photo(180))]), {
    level: RECOMMENDED,
  });
  assert.deepEqual(await sizesOf(bytes), [180]);
});

test('scans keep more pixels than small pictures, because of their text', async () => {
  const file = pageWith(595, [picture(1600, photo(1600, 1), '/ColorSpace /DeviceGray')]);
  const { bytes } = await compress(file, { level: { dpi: 96, quality: 52 } });
  const [size] = await sizesOf(bytes);
  assert.equal(size, Math.round((595 / 72) * 128));
});

test('a picture that is also drawn in a pattern keeps its pixels', async () => {
  const cell = '/PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 9 9] /XStep 9 /YStep 9';
  const file = pageWith(
    72,
    [
      picture(400, photo(400)),
      stream(
        '/Picture Do',
        `${cell} /Resources << /XObject << /Picture ${FIRST_OWN_OBJECT} 0 R >> >>`,
      ),
    ],
    { content: '/Pattern cs /P scn 0 0 99 99 re f', resources: '/Pattern << /P 7 0 R >>' },
  );
  const { bytes } = await compress(file, { level: RECOMMENDED });
  assert.deepEqual(await sizesOf(bytes), [400]);
});

test('transparency has the size of its picture and is not packed as JPEG', async () => {
  const file = pageWith(72, [
    picture(400, photo(400), '/ColorSpace /DeviceRGB /SMask 7 0 R'),
    picture(400, photo(400, 1), '/ColorSpace /DeviceGray'),
  ]);
  const { bytes } = await compress(file, { level: RECOMMENDED });
  const pictures = picturesIn(await unpacked(bytes));
  assert.deepEqual(await sizesOf(bytes), [150, 150]);
  assert.equal(pictures.filter(({ dict }) => dict.includes('DCTDecode')).length, 1);
});

test('drawings with few colours are not packed as JPEG', async () => {
  const stripes = picture(
    400,
    samples(400, 3, x => (Math.floor(x / 20) % 2 ? 255 : 0)),
  );
  const { bytes } = await compress(pageWith(72, [stripes]), { level: RECOMMENDED });
  assert.doesNotMatch(picturesIn(await unpacked(bytes))[0].dict, /DCTDecode/);
});

test('the same picture is only kept once', async () => {
  const twice = [picture(200, photo(200)), picture(200, photo(200))];
  const file = pageWith(200, twice, { names: '/Other 7 0 R', content: '/Other Do' });
  const { bytes } = await compress(file, { level: null });
  assert.equal(picturesIn(await unpacked(bytes)).length, 1);
});

test('without a level all pictures keep their samples', async () => {
  const data = photo(100);
  const { bytes } = await compress(pageWith(9, [picture(100, data)]), { level: null });
  assert.equal(picturesIn(await unpacked(bytes))[0].data.toString('latin1'), data);
});

test('the best looking file below a size is found', async () => {
  const file = pageWith(300, [picture(900, photo(900))]);
  const limit = 60_000;
  const { bytes, reached } = await compress(file, { targetBytes: limit });
  assert.equal(reached, true);
  assert.ok(bytes.length <= limit && bytes.length > limit * 0.6, `${bytes.length} bytes`);
});

test('a size that is too small is not reached, and the file is as small as possible', async () => {
  const { reached, bytes } = await compress(pageWith(300, [picture(900, photo(900))]), {
    targetBytes: 900,
  });
  assert.equal(reached, false);
  assert.ok(bytes.length < 40_000);
});

test('a file that cannot get smaller comes back as it was', async () => {
  const { bytes: small } = await compress(pdfFile('0 0 9 9 re f'), { level: RECOMMENDED });
  const { bytes, unchanged } = await compress(small, { level: RECOMMENDED });
  assert.equal(unchanged, true);
  assert.deepEqual(bytes, small);
});

test('details about the document only go when the user wants that', async () => {
  const file = pageWith(72, [picture(100, photo(100))], {
    page: '/PieceInfo << /Program << /Private (secret) >> >>',
  });
  const [kept, removed] = await Promise.all(
    [false, true].map(async strip =>
      unpacked((await compress(file, { level: null, strip })).bytes),
    ),
  );
  assert.match(kept, /PieceInfo/);
  assert.doesNotMatch(removed, /PieceInfo/);
});

test('a document can have hundreds of pictures', async () => {
  const count = 250;
  const small = size =>
    samples(size, 1, (x, y) => (x * x * 7919 + y * y * 104729 + x * y * size) >> 5);
  const pictures = Array.from({ length: count }, (_, i) =>
    picture(100 + i, small(100 + i), '/ColorSpace /DeviceGray'),
  );
  const names = pictures.map((_, i) => `/P${i} ${FIRST_OWN_OBJECT + i} 0 R`).join(' ');
  const content = pictures.map((_, i) => `q 20 0 0 20 ${i} 0 cm /P${i} Do Q`).join(' ');
  const file = pdfFile(content, { resources: `/XObject << ${names} >>`, objects: pictures });
  const { bytes } = await compress(file, { level: { dpi: 72, quality: 38 } });
  assert.deepEqual(new Set(await sizesOf(bytes)), new Set([20]));
});
