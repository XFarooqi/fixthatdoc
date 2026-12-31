// Signatures in Sign PDF: written, typed or photographed, on one page or on several.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { samples, suite } from '../lib/browser.mjs';
import { button } from '../pdf/lib.mjs';
import {
  dataOf,
  deselect,
  draw,
  FRAME,
  isNear,
  openEditor,
  photograph,
  save,
  settle,
  showPage,
  WIDE,
} from './lib.mjs';

const [SIGNATURE, INITIALS, DATE] = [0, 1, 2]; // the cards from top to bottom
const PAPER = [595, 842];

const makerOf = (page, card) => page.locator('.ps-card').nth(card).locator('button').first();
const use = page => page.click('dialog .btn:has-text("Use this")');
const hasItems = (page, count) =>
  page.waitForFunction(
    ([selector, wanted]) => document.querySelectorAll(selector).length === wanted,
    [FRAME + ' .st-box', count],
  );

/** Writes on the pad with the mouse. Points are fractions of it. */
async function write(page, ...strokes) {
  const { x, y, width, height } = await page.locator('dialog .pe-pad').boundingBox();
  for (const stroke of strokes) {
    const [start, ...rest] = stroke.map(([across, down]) => [
      x + across * width,
      y + down * height,
    ]);
    await page.mouse.move(...start);
    await page.mouse.down();
    for (const point of rest) await page.mouse.move(...point, { steps: 6 });
    await page.mouse.up();
  }
}

const NAME = [
  [0.1, 0.7],
  [0.2, 0.2],
  [0.3, 0.8],
  [0.45, 0.3],
];
const END = [
  [0.5, 0.5],
  [0.9, 0.45],
];
const SLIP = [
  [0.5, 0.9],
  [0.9, 0.9],
];

async function writeSignature(page) {
  await makerOf(page, SIGNATURE).click();
  await write(page, NAME, END, SLIP);
  await page.click('dialog .btn:has-text("Undo last stroke")');
  await use(page);
  await hasItems(page, 1);
}

const shape = ({ w, h }) => (w * PAPER[0]) / (h * PAPER[1]);
const pagesOf = async page => (await dataOf(page)).map(item => item.page + 1);

/** Puts the chosen item on the pages that were typed. */
async function spread(page, pages) {
  await page.fill('#ps-pages', pages);
  await page.click('.pe-panel .btn:has-text("These pages")');
}

await suite(check => {
  check(
    'a signature is written, moved and resized without losing its shape',
    async ({ page }) => {
      await openEditor(page, 'sign-pdf', 'every-page.pdf');
      await writeSignature(page);
      const [written] = await dataOf(page);
      assert.equal(written.strokes.length, 2, 'the last stroke was taken back');
      assert.ok(written.thick > 0);
      const middle = [written.x + written.w / 2, written.y + written.h / 2];
      await draw(page, middle, [0.35, 0.7]);
      const [moved] = await dataOf(page);
      isNear(moved.x + moved.w / 2, 0.35, 0.01, 'middle after the move');
      const corner = [moved.x + moved.w, moved.y + moved.h];
      await draw(page, corner, [corner[0] + 0.1, corner[1] + 0.05]);
      const [resized] = await dataOf(page);
      assert.ok(resized.w > moved.w + 0.03, 'not resized');
      isNear(shape(resized), shape(written), 0.02, 'width for each part of the height');
    },
    WIDE,
  );

  check(
    'a signature goes on all pages, or on some',
    async ({ page }) => {
      await openEditor(page, 'sign-pdf', 'every-page.pdf');
      await writeSignature(page);
      await page.click('.pe-panel .btn:has-text("All 7 pages")');
      assert.deepEqual(await pagesOf(page), [1, 2, 3, 4, 5, 6, 7]);
      await spread(page, '1-3');
      assert.deepEqual(await pagesOf(page), [1, 2, 3]);
      await spread(page, '99');
      assert.match(await page.textContent('.pe-panel'), /Page 99 does not exist/);
      await page.fill('#ps-pages', '');
      await button(page, 'Undo').click();
      assert.deepEqual(await pagesOf(page), [1, 2, 3, 4, 5, 6, 7]);
    },
    WIDE,
  );

  // Drawn on a page that is not turned, for checks/screen.py
  check(
    'a written signature, typed initials, a date and a photo of a signature on one page',
    async ({ page }) => {
      await openEditor(page, 'sign-pdf', 'every-page.pdf');
      await writeSignature(page);
      await draw(page, await middleOf(page, 0), [0.3, 0.7]);

      await makerOf(page, INITIALS).click();
      await page.click('dialog label:has-text("Type")');
      await page.fill('dialog #o-name', 'S.P.');
      await page.waitForSelector('dialog .ps-show canvas');
      await use(page);
      await hasItems(page, 2);

      await makerOf(page, DATE).click();
      await hasItems(page, 3);
      await page.selectOption('.pe-panel select', { index: 2 });
      await settle(page);
      const texts = (await dataOf(page)).filter(({ type }) => type === 'text');
      assert.ok(
        texts.some(({ text, italic }) => text === 'S.P.' && italic),
        'initials',
      );
      assert.ok(
        texts.some(({ text }) => /^\d{4}-\d\d-\d\d$/.test(text)),
        'date',
      );

      await page.locator('.ps-card').nth(SIGNATURE).locator('.ghost').first().click();
      await page.click('dialog label:has-text("Picture")');
      await page.setInputFiles('dialog input[type=file]', join(samples, 'paper-signature.jpg'));
      await page.waitForSelector('dialog .ps-show img');
      await page.waitForTimeout(150);
      await use(page);
      await page.waitForSelector(FRAME + ' .st-box img');
      await deselect(page);
      await showPage(page, 1);
      await photograph(page, 'signed-1');
      await save(page, 'signed');
      assert.match(await page.textContent('main'), /not a certificate/);
    },
    WIDE,
  );

  check(
    'a file with a digital signature is signed after a warning',
    async ({ page }) => {
      await openEditor(page, 'sign-pdf', 'signed.pdf');
      const warning = page.locator('.panel .msg.warn');
      assert.match(await warning.first().textContent(), /already has a digital signature/);
    },
    WIDE,
  );
});

async function middleOf(page, index) {
  const { x, y, w, h } = (await dataOf(page))[index];
  return [x + w / 2, y + h / 2];
}
