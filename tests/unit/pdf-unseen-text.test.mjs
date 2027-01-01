// Which pages have text that nobody can see, such as the text layer of a scan (engine-pdf/src/pdfium-worker.js).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInThisContext } from 'node:vm';
import { FIRST_OWN_OBJECT, pdfFile, stream } from './pdf-files.mjs';

const vendored = name => fileURLToPath(new URL('../../vendor/pdf/' + name, import.meta.url));

/** Starts the worker as it is in the app. Returns what asks it. */
async function startPdfium() {
  const answers = new Map();
  globalThis.self = {
    postMessage({ id, progress, result, error }) {
      if (progress !== undefined) return;
      const { done, fail } = answers.get(id) || {};
      if (error) fail(Object.assign(new Error(error.message), { name: error.name }));
      else done?.(result);
    },
  };
  runInThisContext(readFileSync(vendored('pdfium.js'), 'utf8'), { filename: 'pdfium.js' });
  const ask = (op, args) =>
    new Promise((done, fail) => {
      const id = answers.size + 1;
      answers.set(id, { done, fail });
      self.onmessage({ data: { id, op, args } });
    });
  await ask('init', { wasm: new Uint8Array(readFileSync(vendored('pdfium.wasm'))) });
  return ask;
}
const ask = await startPdfium();

const PICTURE = 'q 595 0 0 842 0 0 cm /Im Do Q\n';
const write = (mode, [x, y] = [72, 700]) =>
  `BT ${mode} Tr /F1 12 Tf ${x} ${y} Td (Account 9988776655) Tj ET\n`;
const VISIBLE = write(0);
const INVISIBLE = write(3);
const AS_CLIP = write(7);

const gray = stream(
  '\xe6',
  '/Type /XObject /Subtype /Image /Width 1 /Height 1 /BitsPerComponent 8 /ColorSpace /DeviceGray',
);
const form = content =>
  stream(
    content,
    '/Type /XObject /Subtype /Form /BBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> ' +
      `/XObject << /Im ${FIRST_OWN_OBJECT} 0 R >> >>`,
  );

async function hasUnseenText(content, { inForm = '', page } = {}) {
  const [picture, drawing] = [FIRST_OWN_OBJECT, FIRST_OWN_OBJECT + 1];
  const bytes = pdfFile(content, {
    resources: `/XObject << /Im ${picture} 0 R /Fm ${drawing} 0 R >> /ExtGState << /Clear << /ca 0 >> >>`,
    objects: [gray, form(inForm)],
    page,
  });
  return (await ask('unseen', { bytes, pages: [0] })).length === 1;
}

test('finds invisible text over a picture', async () => {
  assert.equal(await hasUnseenText(PICTURE + INVISIBLE), true);
});

test('finds text behind a picture', async () => {
  assert.equal(await hasUnseenText(VISIBLE + PICTURE), true);
});

test('finds text behind a picture in any colour', async () => {
  for (const gray of [0, 0.5, 1])
    assert.equal(await hasUnseenText(`${gray} g ${VISIBLE}${PICTURE}`), true, `gray ${gray}`);
});

test('finds transparent text over a picture', async () => {
  assert.equal(await hasUnseenText(`${PICTURE}/Clear gs ${VISIBLE}`), true);
});

test('finds text under a black bar and white text on a page without a picture', async () => {
  assert.equal(await hasUnseenText(VISIBLE + '60 690 200 30 re f\n'), true);
  assert.equal(await hasUnseenText('1 g ' + VISIBLE), true);
});

test('finds both kinds inside of a form', async () => {
  assert.equal(await hasUnseenText(PICTURE + '/Fm Do\n', { inForm: INVISIBLE }), true);
  assert.equal(await hasUnseenText('/Fm Do\n', { inForm: VISIBLE + PICTURE }), true);
});

test('finds it on a page that also has visible text', async () => {
  const stamp = write(0, [72, 100]);
  assert.equal(await hasUnseenText(PICTURE + INVISIBLE + stamp), true);
  assert.equal(await hasUnseenText(VISIBLE + PICTURE + stamp), true);
});

test('finds it on a turned page', async () => {
  const page = '/Rotate 90';
  assert.equal(await hasUnseenText(VISIBLE + PICTURE, { page }), true);
  assert.equal(await hasUnseenText(PICTURE + VISIBLE, { page }), false);
});

test('leaves out text that can be seen', async () => {
  assert.equal(await hasUnseenText(VISIBLE), false);
  assert.equal(await hasUnseenText(PICTURE + VISIBLE), false);
  assert.equal(await hasUnseenText(PICTURE + '/Fm Do\n', { inForm: VISIBLE }), false);
});

test('leaves out single signs under a line or a shape', async () => {
  const sign = words => `BT /F1 12 Tf 72 700 Td (${words}) Tj ET\n`;
  const line = '60 690 200 30 re f\n';
  for (const words of ['-', '____', '-- .. --', 'x'])
    assert.equal(await hasUnseenText(PICTURE + sign(words) + line), false, words);
});

test('leaves out a page without text', async () => {
  assert.equal(await hasUnseenText(PICTURE), false);
  assert.equal(await hasUnseenText(''), false);
});

test('leaves out text that cuts a picture to its shape', async () => {
  assert.equal(await hasUnseenText(`q ${AS_CLIP}${PICTURE}Q\n`), false);
});

test('leaves out text beside the part of the page that is shown', async () => {
  const page = '/CropBox [0 0 595 400]';
  assert.equal(await hasUnseenText(PICTURE + INVISIBLE, { page }), false);
  assert.equal(await hasUnseenText(VISIBLE + PICTURE, { page }), false);
});

test('looks only at the pages that it is asked for', async () => {
  const bytes = pdfFile(INVISIBLE);
  assert.deepEqual(await ask('unseen', { bytes, pages: [] }), []);
});
