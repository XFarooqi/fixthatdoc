// The photo print sheet with many copies: many sheets, but only as much work as there are different ones.
//   node tests/id/photo-sheet.mjs <browser> <app.html> "" "" [part of a name]
import assert from 'node:assert/strict';
import { suite } from '../lib/browser.mjs';
import { png } from '../lib/samples.mjs';

const PHOTO = [...png(300, 300, (x, y) => [x % 256, y % 256, (x * y) % 256])];
const TWO_PER_SHEET = { preset: '50.8x50.8', sheet: '4x6' };

/** Runs in the page. Returns the size and a check sum of every result, and how many pictures were compressed. */
async function makeSheets({ options, bytes }) {
  const { postMessage } = Worker.prototype;
  let compressed = 0;
  Worker.prototype.postMessage = function (message, ...more) {
    if (message.path === 'codecs.jpeg') compressed++;
    return postMessage.call(this, message, ...more);
  };
  const file = new File([Uint8Array.from(bytes)], 'face.png');
  const results = [];
  for (const { name, note, blob } of await DC.run('photo-sheet', [file], options)) {
    let sum = 0;
    for (const byte of new Uint8Array(await blob.arrayBuffer())) sum = (sum * 31 + byte) >>> 0;
    results.push({ name, note, size: blob.size, sum });
  }
  return { results, compressed };
}
const sheets = (page, options) =>
  page.evaluate(makeSheets, { options: { ...TWO_PER_SHEET, ...options }, bytes: PHOTO });

suite(check => {
  check('full sheets are compressed once, however many there are', async ({ page }) => {
    const { results, compressed } = await sheets(page, { copies: 201 });
    assert.equal(results.length, 101);
    assert.equal(compressed, 2); // a full sheet and the last one
    const full = results.slice(0, 100);
    assert.equal(new Set(full.map(({ sum }) => sum)).size, 1);
    assert.equal(new Set(results.map(({ name }) => name)).size, 101);
    assert.match(full[0].note, /^2 photos on 4 x 6 inch paper$/);
    const last = results[100];
    assert.notEqual(last.sum, full[0].sum);
    assert.match(last.note, /^1 photo on 4 x 6 inch paper$/);
  });

  check('a PDF holds the photo once, however many pages there are', async ({ page }) => {
    const [one] = (await sheets(page, { copies: 2, format: 'pdf' })).results;
    const [many] = (await sheets(page, { copies: 200, format: 'pdf' })).results;
    assert.match(many.note, /^200 photos, 100 pages on 4 x 6 inch paper$/);
    const perPage = (many.size - one.size) / 99;
    assert.ok(perPage < 1500, 'every further page takes ' + Math.round(perPage) + ' bytes');
  });
});
