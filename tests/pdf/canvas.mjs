// A browser can give something else than what was drawn on a canvas: noise when a privacy setting is on, PNG in place
// of the wanted format, or nothing at all when memory is short. The tools must notice, and refuse or find another way.
//   node tests/pdf/canvas.mjs <browser> <app.html> <samples folder>
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { appUrl, browserName, playwright, samples, suite } from '../lib/browser.mjs';
import { file, pdf } from '../lib/samples.mjs';
import { drag, drawn, open } from './lib.mjs';

const NOISE = /^A privacy setting of this browser changes the pictures that a page reads/;
const NO_MEMORY = /^Your device has no memory left for a picture of this size/;

const letter = () => file('letter.pdf', pdf('First page', 'Second page'));
/** So much larger than its pages as pictures that Compress PDF does not give the original back. */
const large = () => file('large.pdf', pdf('First page' + ' '.repeat(300000)));
const changed = () => file('changed.pdf', pdf('First page', 'Another page'));
const pictures = () => file('pictures.pdf', readFileSync(join(samples, 'pictures.pdf')));
const MIDDLE = { page: 0, x: 0.1, y: 0.05, w: 0.5, h: 0.1 };

/* Tools that turn pages into pictures: name, tool, options, files. */
const DRAWN_PAGES = [
  ['PDF to image', 'pdf-to-image', { format: 'jpeg', dpi: 150 }],
  ['Compress PDF', 'compress-pdf', { level: 'raster', dpi: 150 }, () => [large()]],
  ['Watermark PDF', 'watermark-pdf', { preset: 'custom', text: 'COPY', hard: true }],
  ['Redact PDF', 'redact-pdf', { safest: true, rects: [MIDDLE] }],
];
/* Tools that look at the pixels, or take them over: name, tool, options, files. */
const READ_PIXELS = [
  ...DRAWN_PAGES,
  ['Crop PDF', 'crop-pdf', { mode: 'auto' }],
  ['Compare PDFs', 'compare-pdf', { what: 'look' }, () => [letter(), changed()]],
  ['Greyscale PDF', 'grayscale-pdf', {}, () => [pictures()]],
  ['Extract images', 'extract-images', {}, () => [pictures()]],
];

/* ---------- browsers with a fault: these run in the page ---------- */

function giveNoise() {
  const { prototype } = CanvasRenderingContext2D;
  const read = prototype.getImageData;
  prototype.getImageData = function (...area) {
    const picture = read.apply(this, area);
    for (let i = 0; i < picture.data.length; i++) if (i % 4 < 3) picture.data[i] = (i * 7919) % 251;
    return picture;
  };
}

function writeOnlyPng() {
  const { prototype } = HTMLCanvasElement;
  const write = prototype.toBlob;
  prototype.toBlob = function (done) {
    write.call(this, done, 'image/png');
  };
}

/** Drawings on a canvas of more than a million pixels are lost. */
function runOutOfMemory() {
  const { prototype } = HTMLCanvasElement;
  const getContext = prototype.getContext;
  prototype.getContext = function (...kind) {
    const isLarge = this.width * this.height > 1e6;
    return getContext.apply(isLarge ? document.createElement('canvas') : this, kind);
  };
}

/* ---------- running ---------- */

/** Returns { refusal } or { results: [{ type, isJpeg, ink }] }. ink is the number of dark pixels on the first page. */
const runTool = (page, tool, options, files) =>
  page.evaluate(
    async ([id, values, list]) => {
      const bytesOf = text => Uint8Array.from(atob(text), letter => letter.charCodeAt(0));
      const inkOf = async bytes => {
        const document = await DC.pdf.view(bytes);
        const canvas = await DC.pdf.canvas(document, 0, { maxSide: 600 });
        DC.pdf.close(document);
        const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
        let dark = 0;
        for (let i = 0; i < data.length; i += 4)
          if (data[i] + data[i + 1] + data[i + 2] < 300) dark++;
        return dark;
      };
      const results = [];
      try {
        const inputs = list.map(({ name, text }) => new File([bytesOf(text)], name));
        for (const { blob } of await DC.run(id, inputs, values)) {
          const bytes = new Uint8Array(await blob.arrayBuffer());
          const text = new TextDecoder('latin1').decode(bytes);
          results.push({
            type: blob.type,
            isJpeg: text.includes('\xff\xd8\xff') && !text.includes('\x89PNG'),
            ink: blob.type === 'application/pdf' ? await inkOf(bytes) : null,
          });
        }
      } catch (error) {
        if (!(error instanceof DC.UserError)) throw error;
        return { refusal: error.message };
      }
      return { results };
    },
    [tool, options, files.map(({ name, buffer }) => ({ name, text: buffer.toString('base64') }))],
  );

suite(check => {
  for (const [name, tool, options, files = () => [letter()]] of READ_PIXELS) {
    check(name + ' refuses to work with noise', async ({ page }) => {
      await page.evaluate(giveNoise);
      const { refusal, results } = await runTool(page, tool, options, files());
      assert.match(refusal || JSON.stringify(results), NOISE);
    });
  }

  for (const [name, tool, options, files = () => [letter()]] of DRAWN_PAGES) {
    check(name + ' writes JPEG where the browser gives PNG', async ({ page }) => {
      await page.evaluate(writeOnlyPng);
      const { refusal, results } = await runTool(page, tool, options, files());
      assert.equal(refusal, undefined);
      for (const { isJpeg, ink } of results) {
        assert.ok(isJpeg);
        assert.ok(ink === null || ink > 100, 'the page is empty');
      }
    });

    check(name + ' says so when there is no memory for a page', async ({ page }) => {
      await page.evaluate(runOutOfMemory);
      const { refusal, results } = await runTool(page, tool, options, files());
      assert.match(refusal || JSON.stringify(results), NO_MEMORY);
    });
  }

  check('noise never covers what the user adds to a form', async ({ page }) => {
    const over = page.locator('canvas.pe-top'); // shows the fields again, above what was added
    for (const isNoisy of [true, false]) {
      await page.reload();
      await page.waitForFunction(() => window.DC?.ready);
      if (isNoisy) await page.evaluate(giveNoise);
      await open(page, 'edit-pdf', 'fields.pdf');
      await drawn(page);
      await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
      await drag(page, [0.3, 0.4], [0.6, 0.5]);
      await page.waitForTimeout(500);
      assert.equal(await over.isVisible(), !isNoisy);
    }
  });

  if (browserName === 'firefox')
    check('a Firefox that resists fingerprinting gives no wrong pictures', async () => {
      const firefoxUserPrefs = { 'privacy.resistFingerprinting': true };
      const browser = await playwright.firefox.launch({ firefoxUserPrefs });
      try {
        const page = await browser.newPage();
        await page.goto(appUrl);
        await page.waitForFunction(() => window.DC?.ready);
        for (const [name, tool, options, files = () => [letter()]] of READ_PIXELS) {
          const { refusal, results } = await runTool(page, tool, options, files());
          assert.match(refusal || name + ': ' + JSON.stringify(results), NOISE);
        }
      } finally {
        await browser.close();
      }
    });
});
