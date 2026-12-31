// PNG files of every kind, made here and not by the app, so that its reader is not checked with its own writer.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInThisContext } from 'node:vm';
import { crc32, deflateSync, inflateSync } from 'node:zlib';

const filename = fileURLToPath(new URL('../../vendor/image/engine.js', import.meta.url));
runInThisContext(readFileSync(filename, 'utf8'), { filename });
const { codecs, png, supply } = globalThis.ImgEngine;

/* ---------- a small PNG writer ---------- */

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const GREY = 0;
const RGB = 2;
const PALETTE = 3;
const GREY_ALPHA = 4;
const RGB_ALPHA = 6;
const CHANNELS = { [GREY]: 1, [RGB]: 3, [PALETTE]: 1, [GREY_ALPHA]: 2, [RGB_ALPHA]: 4 };
const KINDS = [
  ...[1, 2, 4, 8, 16].map(bits => ({ colorType: GREY, bits })),
  ...[1, 2, 4, 8].map(bits => ({ colorType: PALETTE, bits })),
  ...[RGB, GREY_ALPHA, RGB_ALPHA].flatMap(colorType => [8, 16].map(bits => ({ colorType, bits }))),
];
// First column and row, then the steps to the next ones.
const ONE_PASS = [[0, 0, 1, 1]];
const INTERLACED = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
];

const long = value => {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(value);
  return bytes;
};
function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), Buffer.from(data)]);
  return Buffer.concat([long(data.length), body, long(crc32(body))]);
}

/** What each filter expects at a place, as the PNG specification says. */
function expected(filter, left, above, corner) {
  const estimate = left + above - corner;
  const nearest = [left, above, corner].sort(
    (a, b) => Math.abs(estimate - a) - Math.abs(estimate - b),
  )[0];
  return [0, left, above, Math.floor((left + above) / 2), nearest][filter];
}

/** Samples as bytes, the first one in the highest bits. */
function packed(samples, bits) {
  const digits = samples.map(value => value.toString(2).padStart(bits, '0')).join('');
  return Buffer.from((digits.match(/.{1,8}/g) || []).map(byte => parseInt(byte.padEnd(8, '0'), 2)));
}

/** The picture data of one pass. Its rows use all five filters in turn. */
function passData([left, top, across, down], { width, height, bits, colorType, sample }) {
  const channels = CHANNELS[colorType];
  const step = Math.max(1, (channels * bits) / 8);
  const rows = [];
  let above = null;
  for (let y = top, number = 0; y < height; y += down, number++) {
    const samples = [];
    for (let x = left; x < width; x += across)
      for (let channel = 0; channel < channels; channel++) samples.push(sample(x, y, channel));
    if (!samples.length) break;
    const row = packed(samples, bits);
    const filter = number % 5;
    const at = (bytes, i) => (i < 0 || !bytes ? 0 : bytes[i]);
    const stored = row.map(
      (value, i) =>
        value -
        expected(filter, at(row, i - step), at(above, i), i < step ? 0 : at(above, i - step)),
    );
    rows.push(Buffer.from([filter]), stored);
    above = row;
  }
  return Buffer.concat(rows);
}

function pngFile(picture, { isInterlaced = false, colors = [], data } = {}) {
  const { width, height, bits, colorType } = picture;
  const passes = isInterlaced ? INTERLACED : ONE_PASS;
  const rows = data || Buffer.concat(passes.map(pass => passData(pass, picture)));
  const header = [...long(width), ...long(height), bits, colorType, 0, 0, isInterlaced ? 1 : 0];
  return new Uint8Array(
    Buffer.concat([
      SIGNATURE,
      chunk('IHDR', header),
      ...colors,
      chunk('IDAT', deflateSync(rows)),
      chunk('IEND', []),
    ]),
  );
}

/* ---------- pictures and what they have to look like ---------- */

/** A picture whose samples are spread over all values, always the same. */
function pictureOf({ colorType, bits }, width, height) {
  const sample = (x, y, channel) => ((x * 7919 + y * 104729 + channel * 1299709) >> 3) % 2 ** bits;
  return { width, height, bits, colorType, sample };
}

const paletteColor = value => [(value * 37) % 256, (value * 91) % 256, 255 - value];
const paletteAlpha = value => (value * 53) % 256;

function pixelsOf({ width, height, bits, colorType, sample }) {
  const highest = 2 ** bits - 1;
  const pixels = [];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const raw = Array.from({ length: CHANNELS[colorType] }, (_, channel) =>
        sample(x, y, channel),
      );
      const [a, b, c, d] = raw.map(value => Math.round((value * 255) / highest));
      if (colorType === GREY) pixels.push(a, a, a, 255);
      if (colorType === RGB) pixels.push(a, b, c, 255);
      if (colorType === GREY_ALPHA) pixels.push(a, a, a, b);
      if (colorType === RGB_ALPHA) pixels.push(a, b, c, d);
      if (colorType === PALETTE) pixels.push(...paletteColor(raw[0]), paletteAlpha(raw[0]));
    }
  return pixels;
}

function colorsOf({ bits, colorType }) {
  if (colorType !== PALETTE) return [];
  const values = Array.from({ length: 2 ** bits }, (_, value) => value);
  return [chunk('PLTE', values.flatMap(paletteColor)), chunk('tRNS', values.map(paletteAlpha))];
}

for (const kind of KINDS)
  test(`PNG files of colour type ${kind.colorType} and depth ${kind.bits} are read`, async () => {
    for (const [width, height] of [
      [1, 1],
      [3, 5],
      [21, 34],
    ])
      for (const isInterlaced of [false, true]) {
        const picture = pictureOf(kind, width, height);
        const file = pngFile(picture, { isInterlaced, colors: colorsOf(picture) });
        const { data } = await png.decode(file);
        assert.deepEqual([...data], pixelsOf(picture), `${width} x ${height}, ${isInterlaced}`);
      }
  });

test('the colour that stands for clear pixels in a PNG file makes them clear', async () => {
  for (const kind of KINDS.filter(({ colorType }) => colorType === GREY || colorType === RGB)) {
    const picture = pictureOf(kind, 21, 34);
    const channels = Array.from({ length: CHANNELS[kind.colorType] }, (_, channel) => channel);
    const clear = channels.map(channel => picture.sample(4, 5, channel));
    const colors = [
      chunk(
        'tRNS',
        clear.flatMap(value => [value >> 8, value & 255]),
      ),
    ];
    const { data } = await png.decode(pngFile(picture, { colors }));
    const wanted = pixelsOf(picture);
    for (let y = 0; y < 34; y++)
      for (let x = 0; x < 21; x++)
        if (channels.every(channel => picture.sample(x, y, channel) === clear[channel]))
          wanted[(y * 21 + x) * 4 + 3] = 0;
    assert.equal(data[(5 * 21 + 4) * 4 + 3], 0);
    assert.deepEqual([...data], wanted);
  }
});

test('a PNG file with too little picture data is refused, so that the user is told', async () => {
  const picture = pictureOf({ colorType: RGB, bits: 8 }, 21, 34);
  const rows = passData(ONE_PASS[0], picture);
  await assert.rejects(png.decode(pngFile(picture, { data: rows.subarray(0, -1) })), /Damaged PNG/);
});

test('a PNG file with a kind of colours that does not exist is refused', async () => {
  for (const [colorType, bits] of [
    [1, 8],
    [RGB, 4],
    [PALETTE, 16],
  ]) {
    const picture = { ...pictureOf({ colorType: GREY, bits: 8 }, 5, 5) };
    const file = pngFile({ ...picture, colorType, bits }, { data: Buffer.alloc(500) });
    await assert.rejects(png.decode(file), /Damaged PNG header/);
  }
});

/* ---------- the writer of the app ---------- */

const COLOR_TYPE_AT = 25; // in the file
const colorTypeOf = file => file[COLOR_TYPE_AT];

test('a picture that was written as PNG comes back exactly, in the smallest colour type', async () => {
  for (const colorType of [GREY, RGB, GREY_ALPHA, RGB_ALPHA]) {
    const picture = pictureOf({ colorType, bits: 8 }, 53, 41);
    const data = Uint8ClampedArray.from(pixelsOf(picture));
    const file = await png.encode({ data, width: 53, height: 41 });
    assert.equal(colorTypeOf(file), colorType);
    assert.deepEqual((await png.decode(file)).data, data);
  }
});

/** The filter with the smallest differences for a row, by the rule that the PNG specification recommends. */
function bestFilter(row, above, step) {
  const at = (bytes, i) => (i < 0 ? 0 : bytes[i]);
  const sums = [0, 1, 2, 3, 4].map(filter =>
    row.reduce((sum, value, i) => {
      const corner = i < step ? 0 : above[i - step];
      const difference = (value - expected(filter, at(row, i - step), above[i], corner)) & 255;
      return sum + Math.min(difference, 256 - difference);
    }, 0),
  );
  return sums.indexOf(Math.min(...sums));
}

test('each row of a PNG file gets the filter that suits it best', async () => {
  const width = 60;
  const height = 100;
  const noise = (x, y) => ((x * 7919 + y * 104729 + x * y * 31) >> 3) % 256;
  const wave = (x, y) => Math.round(40 * Math.sin(x / 9) * Math.cos(y / 9));
  const values = [
    (x, y) => (noise(x, y) % 7 ? 0 : 9), // dots on black
    (x, y) => (x * 5 + noise(y, 1)) % 256, // a slope to the right in each row
    x => noise(x, 3), // the same in every row
    (x, y, channel) => 100 + channel + wave(x, y) + (noise(x, y) % 9), // soft like a photo
    (x, y, channel) => noise(x * 3 + channel, y) >> 1, // nothing in common
  ];
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  const rows = Array.from({ length: height }, (_, y) => {
    const value = values[Math.floor(y / 20)];
    return Array.from({ length: width * 3 }, (_, i) => value(Math.floor(i / 3), y, i % 3));
  });
  rows.flat().forEach((value, i) => {
    data[Math.floor(i / 3) * 4 + (i % 3)] = value;
  });
  const file = await png.encode({ data, width, height });
  const packedRows = png.chunks(file).find(({ type }) => type === 'IDAT').data;
  const stored = inflateSync(packedRows);
  const used = rows.map((_, y) => stored[y * (1 + width * 3)]);
  const black = Array(width * 3).fill(0);
  assert.deepEqual(
    used,
    rows.map((row, y) => bestFilter(row, rows[y - 1] || black, 3)),
  );
  assert.equal(new Set(used).size, 5);
});

test('only small PNG files are packed a second time, unless the caller asks for it', async () => {
  supply('oxipng', () => Promise.reject(new Error('OxiPNG was started')));
  const noise = side => {
    const data = new Uint8ClampedArray(side * side * 4);
    let value = 1;
    for (let i = 0; i < data.length; i++) {
      value = (value * 16807) % 2147483647;
      data[i] = i % 4 === 3 ? 255 : value % 256;
    }
    return { data, width: side, height: side };
  };
  const large = noise(1400);
  const file = await codecs.pngLossless(large);
  assert.ok(file.length > 5e6);
  assert.deepEqual((await png.decode(file)).data, large.data);
  await assert.rejects(codecs.pngLossless(large, { level: 2 }), /OxiPNG was started/);
  await assert.rejects(codecs.pngLossless(noise(100)), /OxiPNG was started/);
});
