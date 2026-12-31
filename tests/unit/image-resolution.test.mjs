// The print resolution of a picture can differ across and down, as in a fax. Both numbers have to arrive, and to
// change places when the picture is turned.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInThisContext } from 'node:vm';

const vendor = name => fileURLToPath(new URL('../../vendor/image/' + name, import.meta.url));
runInThisContext(readFileSync(vendor('engine.js'), 'utf8'), { filename: vendor('engine.js') });
const { codecs, coef, decode, jpg, png, supply, tiff } = globalThis.ImgEngine;
for (const name of ['mozjpeg_enc', 'mozjpeg_dec', 'oxipng'])
  supply(name, async () => new Uint8Array(readFileSync(vendor(name + '.wasm'))));

const FAX = [204, 98];
const TURNED_FAX = [98, 204];
const TURNED = 6; // an EXIF orientation: the top of the picture is at the right

const picture = () => ({
  data: new Uint8ClampedArray(48 * 32 * 4).fill(255),
  width: 48,
  height: 32,
});
/** A PNG file holds dots per metre, so 204 becomes 203.99. */
const rounded = dpi => dpi.map(Math.round);

/** An EXIF block with an orientation and a resolution. */
function details(orientation, [x, y]) {
  const word = value => [value >> 8, value & 255];
  const long = value => [0, 0, ...word(value)];
  const values = 8 + 2 + 3 * 12 + 4; // where the two resolutions are
  return Uint8Array.from([
    ...Buffer.from('MM\0*\0\0\0\b'),
    ...word(3),
    ...[...word(0x112), ...word(3), ...long(1), ...word(orientation), 0, 0],
    ...[...word(0x11a), ...word(5), ...long(1), ...long(values)],
    ...[...word(0x11b), ...word(5), ...long(1), ...long(values + 8)],
    ...long(0),
    ...[...long(x), ...long(1), ...long(y), ...long(1)],
  ]);
}

/** The same file with the field for the unit of the resolution (inches is the default) as one for the orientation. */
function turnedTiff(file) {
  const unit = Buffer.from([1, 40, 0, 3, 0, 0, 0, 1, 0, 2]);
  const at = Buffer.from(file).indexOf(unit);
  assert.ok(at > 0);
  const turned = file.slice();
  turned.set([1, 18, 0, 3, 0, 0, 0, 1, 0, TURNED], at);
  return turned;
}

test('a TIFF page tells both resolutions, for the upright page', async () => {
  const page = { ...picture(), dpi: FAX };
  for (const file of [
    await codecs.tiff(picture(), { dpi: FAX }),
    await codecs.tiff([page], { dpi: 300 }),
    await codecs.tiff([await codecs.tiffPage(page)]),
  ]) {
    assert.deepEqual(tiff.listPages(file)[0].dpi, FAX);
    assert.deepEqual((await tiff.decodePage(file)).dpi, FAX);
  }
  const turned = turnedTiff(await codecs.tiff(picture(), { dpi: FAX }));
  const [{ dpi, width }] = tiff.listPages(turned);
  assert.deepEqual([dpi, width], [TURNED_FAX, 32]);
  assert.deepEqual((await decode(turned)).dpi, TURNED_FAX);
});

test('PNG files hold both resolutions, and a turned one gives them for the upright picture', async () => {
  const palette = [[255, 255, 255]];
  const index = new Uint8Array(48 * 32);
  for (const file of [
    await png.encode(picture(), { dpi: FAX }),
    await png.encode({ width: 48, height: 32 }, { palette, index, dpi: FAX }),
    await codecs.pngLossless(picture(), { dpi: FAX }),
    await codecs.png8(picture(), { dpi: FAX }),
    (await codecs.pngChoices(picture(), { dpi: FAX })).lossless,
  ])
    assert.deepEqual(rounded(png.info(file).dpi), FAX);
  const file = await png.encode(picture(), { dpi: FAX });
  const headerEnd = 33;
  const turned = Uint8Array.from([
    ...file.subarray(0, headerEnd),
    ...png.chunk('eXIf', details(TURNED, FAX)),
    ...file.subarray(headerEnd),
  ]);
  assert.deepEqual(rounded(png.info(turned).dpi), FAX);
  assert.deepEqual(rounded((await decode(turned)).dpi), TURNED_FAX);
});

test('a BMP file holds both resolutions', () => {
  const perMetre = file => [38, 42].map(at => new DataView(file.buffer).getInt32(at, true));
  assert.deepEqual(perMetre(codecs.bmp(picture(), { dpi: FAX })), [8031, 3858]);
  assert.deepEqual(perMetre(codecs.bmp(picture(), { dpi: 300 })), [11811, 11811]);
});

test('a turned JPEG file gives its resolutions for the upright picture', async () => {
  const file = jpg.rewrite(await codecs.jpeg(picture(), { dpi: FAX }), { orientation: TURNED });
  assert.deepEqual(jpg.info(file).dpi, FAX);
  assert.deepEqual((await decode(file)).dpi, TURNED_FAX);
});

test('the resolutions of a JPEG file turn together with the picture', async () => {
  const plain = await codecs.jpeg(picture(), { dpi: FAX });
  const headerEnd = 20;
  /** With its details as a camera writes them, and without the usual header if this is not wanted. */
  const withDetails = (orientation, hasHeader) => {
    const block = [...Buffer.from('Exif\0\0'), ...details(orientation, FAX)];
    return Uint8Array.from([
      ...plain.subarray(0, hasHeader ? headerEnd : 2),
      ...[0xff, 0xe1, 0, block.length + 2, ...block],
      ...plain.subarray(headerEnd),
    ]);
  };
  const dpiAfter = (file, options) => jpg.info(coef.losslessTransform(file, options).bytes).dpi;
  assert.deepEqual(dpiAfter(plain, { op: 'rot90' }), TURNED_FAX);
  assert.deepEqual(dpiAfter(plain, { op: 'rot270', keepMeta: false }), TURNED_FAX);
  assert.deepEqual(dpiAfter(plain, { op: 'rot180' }), FAX);
  for (const hasHeader of [true, false]) {
    assert.deepEqual(dpiAfter(withDetails(1, hasHeader), { op: 'rot90' }), TURNED_FAX);
    assert.deepEqual(dpiAfter(withDetails(TURNED, hasHeader), {}), TURNED_FAX);
    assert.deepEqual(dpiAfter(withDetails(TURNED, hasHeader), { op: 'rot270' }), FAX);
  }
});
