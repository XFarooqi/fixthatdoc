// A scan with a text layer: its picture shows the same words as the text, so the two must not lie on each other.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { documentOf, FIRST_OWN_OBJECT, pdfFile, write } from './office-pdf-files.mjs';

const PICTURE =
  '<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8 ' +
  '/Length 4 >>\nstream\nabcd\nendstream';
const INVISIBLE = '3 Tr\n';
const text = ['Invoice', 'Rice 1,250.00', 'Total 1,250.00']
  .map((line, i) => write(line, 72, 700 - i * 20))
  .join('');
/** Pictures over the page from top to bottom, and the text on them. */
const scan = (mode, count = 1) => {
  const height = 842 / count;
  const pictures = Array.from(
    { length: count },
    (_, i) => `q 595 0 0 ${height} 0 ${i * height} cm /Im1 Do Q\n`,
  );
  return pdfFile(pictures.join('') + mode + text, {
    resources: `/XObject << /Im1 ${FIRST_OWN_OBJECT} 0 R >>`,
    objects: [PICTURE],
  });
};
/** Node has no canvas, so the pictures themselves are not read here. */
const read = data => documentOf(data, { float: true, images: false });

test('knows a scan by its invisible text', async () => {
  const model = await read(scan(INVISIBLE));
  assert.equal(model.pages[0].isReadScan, true);
  assert.deepEqual(model.warnings, [{ c: 'scantext', n: 1, names: ['1'] }]);
});

test('knows a scan that consists of strips', async () => {
  assert.equal((await read(scan(INVISIBLE, 3))).pages[0].isReadScan, true);
});

test('leaves a picture behind visible text where it is', async () => {
  const model = await read(scan(''));
  assert.equal(model.pages[0].isReadScan, false);
  assert.deepEqual(model.warnings, []);
});
