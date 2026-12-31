// Which pictures "Extract images" finds in a file.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ops } from './pdf-engine.mjs';

const { PDFDocument, PDFName } = globalThis.PDFEngine.lib;

/** A grey picture that stands between the drawing instructions. */
const inline = (level, size = 40) =>
  Buffer.concat([
    Buffer.from(`q ${size} 0 0 ${size} 0 0 cm BI /W ${size} /H ${size} /BPC 8 /CS /G ID `),
    Buffer.alloc(size * size, level),
    Buffer.from('\nEI Q\n'),
  ]);

/** A file with these page contents. `letterhead` can be drawn on every page as /F. */
async function fileOf(contents, letterhead) {
  const document = await PDFDocument.create();
  const { context } = document;
  const entries = { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 100, 100] };
  const form = letterhead && context.register(context.stream(letterhead, entries));
  for (const content of contents) {
    const { node } = document.addPage([100, 100]);
    node.set(PDFName.of('Resources'), context.obj(form ? { XObject: { F: form } } : {}));
    node.set(PDFName.of('Contents'), context.register(context.stream(content)));
  }
  return document.save();
}

/** The pages of the pictures that are found, and how many were too small. */
async function found(bytes, options) {
  const { list, small } = await ops.pictures({ bytes, ...options });
  return { pages: list.map(({ page }) => page), small };
}

test('a picture between the instructions of a page is found', async () => {
  const bytes = await fileOf([inline(10), Buffer.from('0 0 10 10 re f'), inline(200)]);
  assert.deepEqual(await found(bytes), { pages: [0, 2], small: 0 });
});

test('a picture in a letterhead comes out once, not once for every page', async () => {
  const page = Buffer.from('/F Do');
  const bytes = await fileOf([page, page, page], inline(90));
  assert.deepEqual(await found(bytes), { pages: [0], small: 0 });
});

test('small pictures between the instructions are counted as left out', async () => {
  const bytes = await fileOf([inline(10, 8)]);
  assert.deepEqual(await found(bytes), { pages: [], small: 1 });
  assert.deepEqual(await found(bytes, { min: 1 }), { pages: [0], small: 0 });
});

test('a page that ends in the middle of a picture does not stop the others', async () => {
  const whole = inline(10);
  const lengths = Array.from({ length: whole.length }, (_, i) => i).filter(
    i => i < 90 || i % 97 === 0,
  );
  for (const length of lengths) {
    const bytes = await fileOf([whole.subarray(0, length), inline(200)]);
    const { pages } = await found(bytes);
    assert.ok(pages.includes(1), 'cut after ' + length + ' bytes: ' + pages);
  }
});
