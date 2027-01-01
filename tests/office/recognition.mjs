// Text recognition on the page, as a user works with it: a run can be stopped and started again, two runs in a row give the
// same text, and a language file of one's own works.
//   node tests/office/recognition.mjs <browser> <app.html> <samples folder> <results folder> [part]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { samples, suite } from '../lib/browser.mjs';
import { savedFiles } from '../lib/pictures.mjs';

const LONGEST = 40000; // milliseconds for one page of text
const LONGEST_STOP = 3000;
const ENGLISH = new URL('../../vendor/office/ocr-eng.bin', import.meta.url);

const start = page => page.click('.side .btn.wide');
const finished = page => page.waitForSelector('.res li', { timeout: LONGEST });

/** Opens a tool with files out of the samples. */
async function open(page, tool, ...names) {
  await page.evaluate(id => (location.hash = '#/' + id), tool);
  await page.waitForFunction(id => DC.currentPage()?.tool.id === id, tool);
  const files = names.map(name => join(samples, 'scans', name));
  await page.setInputFiles('main input[type=file]', files);
  await page.waitForSelector(`.files li:has-text("${basename(names.at(-1))}")`);
}

/** The text of the first result. */
async function savedText(page) {
  const [{ buffer }] = await savedFiles(page);
  return buffer.toString('utf8');
}

suite(check => {
  check('a run stops at once and can be started again', async ({ page }) => {
    await open(page, 'image-to-text', 'level.jpg', 'photo.jpg', 'pale.jpg');
    await start(page);
    const stop = page.getByRole('button', { name: 'Stop' });
    await stop.waitFor();
    await page.waitForTimeout(800); // so that it is in the middle of a page
    const before = performance.now();
    await stop.click();
    await page.getByText('Stopped. Your files are unchanged.').waitFor();
    const time = performance.now() - before;
    assert.ok(time < LONGEST_STOP, `it took ${Math.round(time)} ms to stop`);
    assert.equal(await page.locator('.res li').count(), 0);
    await start(page);
    await finished(page);
    assert.equal(await page.locator('.res li').count(), 3);
  });

  check('two runs in a row give the same text', async ({ page }) => {
    await open(page, 'image-to-text', 'level.jpg');
    await start(page);
    await finished(page);
    const first = await savedText(page);
    assert.match(first, /Service agreement/);
    for (const format of ['Word', 'TXT']) await page.getByRole('radio', { name: format }).check();
    await start(page);
    await finished(page);
    assert.equal(await savedText(page), first);
  });

  check('a language file of the user is used', async ({ page }) => {
    await open(page, 'image-to-text', 'level.jpg');
    await page.getByLabel('Language of the text').selectOption('own');
    await start(page);
    await page.getByText('Choose a language file (.traineddata) first.').waitFor();
    const file = { mimeType: '', name: 'mine.traineddata' };
    const input = page.locator('input[aria-label="Choose a language file"]');
    await input.setInputFiles({ ...file, buffer: Buffer.from('nonsense'.repeat(99)) });
    await start(page);
    await page.getByText('is not a language file that works here').waitFor({ timeout: LONGEST });
    await input.setInputFiles({ ...file, buffer: readFileSync(ENGLISH) });
    await start(page);
    await finished(page);
    assert.match(await savedText(page), /Service agreement/);
  });
});
