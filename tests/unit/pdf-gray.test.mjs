// Greyscale PDF: colours in instructions, pictures, gradients and comments.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FIRST_OWN_OBJECT, pdfFile, stream } from './pdf-files.mjs';
import { ops, picturesIn, unpacked } from './pdf-engine.mjs';

/** Converts a file and returns { text, bad }: the result as text, and the pages that could not be converted. */
async function gray(file) {
  const { bytes, out } = await ops.edit({ bytes: file, steps: [{ op: 'gray' }] }, () => {});
  return { bytes, text: await unpacked(bytes), bad: out[0].bad };
}

/** What becomes of some instructions. */
async function instructions(content, parts) {
  const { text, bad } = await gray(pdfFile(`/Start MP ${content} /End MP`, parts));
  assert.deepEqual(bad, []);
  return /\/Start MP([^]*?)\/End MP/.exec(text)[1].trim().replace(/\s+/g, ' ');
}

const ORANGE =
  '[/Separation /Orange /DeviceCMYK << /FunctionType 2 /Domain [0 1] /N 1 /C0 [0 0 0 0] /C1 [0 1 0 0] >>]';
const FORMULA = `${FIRST_OWN_OBJECT} 0 R`;
const TWO_INKS = {
  resources: `/ColorSpace << /Two [/DeviceN [/Gold /Blue] /DeviceRGB ${FORMULA}] >>`,
  objects: [stream('{ 0 exch }', '/FunctionType 4 /Domain [0 1 0 1] /Range [0 1 0 1 0 1]')],
};
const spaces = list => ({ resources: `/ColorSpace << ${list} >>` });

const COLOURS = [
  ['red, green and blue', '1 0 0 rg 0 1 0 rg 0 0 1 rg', '0.299 g 0.587 g 0.114 g'],
  ['lines have a colour of their own', '1 0 0 RG 0.5 G', '0.299 G 0.5 G'],
  ['each ink takes a part of the light', '1 0 0 0 k 0 1 0 0 k 0 0 1 0 k', '0.5 g 0.4 g 0.87 g'],
  ['black ink stays black', '0 0 0 1 k 0 0 0 0.4 k', '0 g 0.6 g'],
  ['a colour in the space that another operator chose', '1 0 0 rg 0 1 0 sc', '0.299 g 0.587 g'],
  ['Q brings the old space back', 'q 1 0 0 rg Q 0.5 sc', 'q 0.299 g Q 0.5 g'],
  ['a space that is chosen brings its first colour', '/DeviceCMYK cs /DeviceRGB CS', '0 g 0 G'],
  [
    'a spot colour starts with all of its ink',
    '/Spot cs 0.5 scn',
    '0.4 g 0.7 g',
    spaces(`/Spot ${ORANGE}`),
  ],
  [
    'several spot colours with a formula',
    '/Two cs 1 0 scn 0 1 scn',
    '0.413 g 0.299 g 0.114 g',
    TWO_INKS,
  ],
  [
    'a list of colours',
    '/List cs 1 sc',
    '1 g 0.298 g',
    spaces('/List [/Indexed /DeviceRGB 1 <FFFFFFFF0000>]'),
  ],
  [
    'lightness',
    '/Lab cs 100 0 0 sc 0 0 0 sc',
    '0 g 1 g 0 g',
    spaces('/Lab [/Lab << /WhitePoint [0.95 1 1.09] >>]'),
  ],
];
for (const [name, before, after, parts] of COLOURS)
  test(name, async () => assert.equal(await instructions(before, parts), after));

test('a pattern without colours of its own is drawn in a shade', async () => {
  const cell =
    '/PatternType 1 /PaintType 2 /TilingType 1 /BBox [0 0 9 9] /XStep 9 /YStep 9 /Resources << >>';
  const file = pdfFile('/Tinted cs 1 0 0 /P scn 0 0 99 99 re f', {
    resources: `/ColorSpace << /Tinted [/Pattern /DeviceRGB] >> /Pattern << /P ${FORMULA} >>`,
    objects: [stream('0 0 5 5 re f', cell)],
  });
  const { text, bad } = await gray(file);
  assert.deepEqual(bad, []);
  assert.match(text, /\/ShadedPattern cs\s+0\.299 \/P scn/);
  assert.match(text, /\/ShadedPattern \[\s*\/Pattern\s*\/DeviceGray\s*\]/);
});

test('a form without resources uses those of the page', async () => {
  const { text, bad } = await gray(
    pdfFile('/Form Do', {
      resources: `/ColorSpace << /Spot ${ORANGE} >> /XObject << /Form ${FORMULA} >>`,
      objects: [
        stream('/Spot cs 1 scn 0 0 9 9 re f', '/Type /XObject /Subtype /Form /BBox [0 0 9 9]'),
      ],
    }),
  );
  assert.deepEqual(bad, []);
  assert.match(text, /0\.4 g\s+0 0 9 9 re f/);
});

test('what no page uses does not matter', async () => {
  const file = pdfFile('1 0 0 rg 0 0 9 9 re f', {
    resources: `/XObject << /Unused ${FORMULA} >>`,
    objects: [stream('x', '/Type /XObject /Subtype /Image /Width 1 /Height 1 /Filter /JPXDecode')],
  });
  assert.deepEqual((await gray(file)).bad, []);
});

/* ---------- pictures ---------- */

const PICTURE = '/Type /XObject /Subtype /Image';

/** The picture that a page with one picture has afterwards. `entries` belong to the picture, `data` are its samples. */
async function grayPicture(entries, data) {
  const file = pdfFile('q 99 0 0 99 0 0 cm /Picture Do Q', {
    resources: `/XObject << /Picture ${FORMULA} >>`,
    objects: [stream(String.fromCharCode(...data), `${PICTURE} ${entries}`)],
  });
  const { text, bad } = await gray(file);
  assert.deepEqual(bad, []);
  return picturesIn(text);
}

test('of a picture with a list of colours only the list changes', async () => {
  const [{ dict, data }] = await grayPicture(
    '/Width 9 /Height 1 /BitsPerComponent 1 /ColorSpace [/Indexed /DeviceRGB 1 <FF00000000FF>]',
    [0b10110010, 0b10000000],
  );
  assert.match(dict, /\/ColorSpace \[ \/Indexed \/DeviceGray 1 <4c1d> \]/i);
  assert.deepEqual([...data], [0b10110010, 0b10000000]);
});

test('so it is with one spot colour', async () => {
  const [{ dict, data }] = await grayPicture(
    `/Width 4 /Height 1 /BitsPerComponent 2 /ColorSpace ${ORANGE} /Decode [1 0]`,
    [0b00011011],
  );
  assert.match(dict, /\/Indexed \/DeviceGray 3 <6699ccff>/i);
  assert.doesNotMatch(dict, /Decode/);
  assert.deepEqual([...data], [0b00011011]);
});

test('red, green and blue become one sample for each pixel', async () => {
  const [{ dict, data }] = await grayPicture(
    '/Width 4 /Height 1 /BitsPerComponent 8 /ColorSpace /DeviceRGB',
    [255, 0, 0, 0, 255, 0, 0, 0, 255, 200, 200, 200],
  );
  assert.match(dict, /\/ColorSpace \/DeviceGray/);
  assert.deepEqual([...data], [76, 150, 29, 200]);
});

test('samples can stand for other values than usual', async () => {
  const [{ dict, data }] = await grayPicture(
    '/Width 2 /Height 1 /BitsPerComponent 8 /ColorSpace /DeviceCMYK /Decode [1 0 1 0 1 0 1 0]',
    [255, 255, 255, 0, 0, 255, 255, 255],
  );
  assert.doesNotMatch(dict, /Decode/);
  assert.deepEqual([...data], [0, 128]);
});

test('a transparent colour becomes a mask', async () => {
  const pictures = await grayPicture(
    '/Width 3 /Height 1 /BitsPerComponent 8 /ColorSpace /DeviceRGB /Mask [250 255 0 5 0 5]',
    [255, 0, 0, 9, 9, 9, 251, 5, 5],
  );
  const mask = pictures.find(({ dict }) => dict.includes('/ImageMask true'));
  assert.equal(pictures.length, 2);
  assert.deepEqual([...mask.data], [0b10100000]);
});

test('the colour that edges are mixed with becomes grey, too', async () => {
  const file = pdfFile('/Picture Do', {
    resources: `/XObject << /Picture ${FORMULA} >>`,
    objects: [
      stream(
        '\xff\0\0',
        `${PICTURE} /Width 1 /Height 1 /BitsPerComponent 8 /ColorSpace /DeviceRGB /SMask 7 0 R`,
      ),
      stream(
        '\x80',
        `${PICTURE} /Width 1 /Height 1 /BitsPerComponent 8 /ColorSpace /DeviceGray /Matte [1 0 0]`,
      ),
    ],
  });
  assert.match((await gray(file)).text, /\/Matte \[\s*0?\.299\d*\s*\]/);
});

test('a picture between the instructions stays there', async () => {
  const content = await instructions('BI /W 2 /H 1 /BPC 8 /CS /RGB /F /AHx ID FF00000000FF> EI');
  assert.match(content, /^BI .*\/ColorSpace \/DeviceGray.* ID [0-9a-f]+> EI$/);
  assert.equal(
    await instructions('BI /W 2 /H 1 /IM true ID \x40 EI'),
    'BI /W 2 /H 1 /IM true ID \x40 EI',
  );
});

test('the grey JPEG is the brightness channel of the old one', async () => {
  const size = 64;
  const pixels = Uint8Array.from({ length: size * size * 3 }, (_, i) => {
    const [x, y] = [Math.floor(i / 3) % size, Math.floor(i / 3 / size)];
    return 128 + 60 * Math.sin((x + 7 * (i % 3)) / 5) + 50 * Math.cos(y / (4 + (i % 3)));
  });
  const entries = `${PICTURE} /Width ${size} /Height ${size} /BitsPerComponent 8 /ColorSpace /DeviceRGB`;
  const file = pdfFile('q 9 0 0 9 0 0 cm /Picture Do Q 0 0 9 9 re f', {
    resources: `/XObject << /Picture ${FORMULA} >>`,
    objects: [stream(Buffer.from(pixels).toString('latin1'), entries)],
  });
  const level = { dpi: 9999, quality: 80 }; // the compressor makes a JPEG of it
  const { bytes: withJpeg } = await ops.compress({ bytes: file, opts: { level } }, () => {});
  const [colour] = picturesIn(await unpacked(withJpeg, { isDecoded: true }));
  const { bytes, text } = await gray(withJpeg);
  assert.match(picturesIn(text)[0].dict, /DCTDecode/);
  const [shades] = picturesIn(await unpacked(bytes, { isDecoded: true }));
  assert.equal(shades.data.length, size * size);
  for (const [i, shade] of shades.data.entries()) {
    const [red, green, blue] = colour.data.subarray(3 * i);
    assert.ok(Math.abs(shade - (0.299 * red + 0.587 * green + 0.114 * blue)) < 2.5);
  }
});

/* ---------- gradients and comments ---------- */

const GRADIENT = '/ShadingType 2 /ColorSpace /DeviceRGB /Coords [0 0 99 0]';

test('a gradient goes from one shade to the other', async () => {
  const change = '<< /FunctionType 2 /Domain [0 1] /N 1 /C0 [1 0 0] /C1 [0 0 1] >>';
  const { text } = await gray(
    pdfFile('/Fade sh', {
      resources: `/Shading << /Fade << ${GRADIENT} /Function ${change} >> >>`,
    }),
  );
  assert.match(text, /\/ColorSpace \/DeviceGray/);
  const table = /\/FunctionType 0[^]*?stream\n([^]*?)\nendstream/.exec(text)[1];
  assert.deepEqual([table.length, table.charCodeAt(0), table.charCodeAt(255)], [256, 76, 29]);
});

test('a page with something unknown is named', async () => {
  const mesh =
    '/ShadingType 4 /ColorSpace /DeviceRGB /BitsPerCoordinate 8 /BitsPerComponent 8 /BitsPerFlag 8';
  const file = pdfFile('/Mesh sh', {
    resources: `/Shading << /Mesh ${FORMULA} >>`,
    objects: [stream('x', `${mesh} /Decode [0 9 0 9 0 1 0 1 0 1]`)],
  });
  assert.deepEqual((await gray(file)).bad, [[0, 'gradient']]);
});

test('comments and form fields lose their colours', async () => {
  const look = stream('1 0 0 rg 0 0 9 9 re f', '/Type /XObject /Subtype /Form /BBox [0 0 9 9]');
  const field = `<< /Type /Annot /Subtype /Widget /FT /Tx /T (a) /Rect [0 0 9 9] /DA (/Helv 9 Tf 0 0 1 rg)
    /MK << /BC [1 0 0] /BG [1 1 0] >> /C [0 1 0] /AP << /N 6 0 R >> >>`;
  const { text } = await gray(pdfFile('', { page: '/Annots [7 0 R]', objects: [look, field] }));
  assert.match(text, /0\.299 g\s+0 0 9 9 re f/);
  assert.match(text, /\/DA \(\/Helv 9 Tf\s+0\.114 g\)/);
  assert.match(text, /\/BC \[\s*0?\.299\d*\s*\]/);
  assert.match(text, /\/BG \[\s*0?\.886\d*\s*\]/);
  assert.match(text, /\/C \[\s*0?\.587\d*\s*\]/);
});
