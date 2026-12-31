// What an editor shows must be what it saves. These checks work with the mouse and the keyboard, keep a picture of
// each page and the saved file, and checks/screen.py compares the two.
import assert from 'node:assert/strict';
import { suite } from '../lib/browser.mjs';
import {
  choose,
  click,
  dataOf,
  deselect,
  draw,
  openEditor,
  photograph,
  save,
  settle,
  showPage,
  WIDE,
} from './lib.mjs';

const KINDS_OF_PAGES = 6;

async function drawEveryKind(page) {
  await choose(page, 'rect');
  await draw(page, [0.1, 0.06], [0.32, 0.16]);
  await choose(page, 'ellipse');
  await draw(page, [0.6, 0.06], [0.85, 0.16]);
  await choose(page, 'arrow');
  await draw(page, [0.1, 0.3], [0.35, 0.2]);
  await choose(page, 'line');
  await draw(page, [0.4, 0.2], [0.55, 0.32]);
  await choose(page, 'pen');
  await draw(page, [0.6, 0.3], [0.68, 0.2], [0.76, 0.32], [0.9, 0.22]);
  await choose(page, 'text');
  await click(page, [0.45, 0.74]);
  await page.keyboard.type('Typed words that wrap onto a second line of the box');
  await settle(page);
  await choose(page, 'cover');
  await draw(page, [0.08, 0.84], [0.4, 0.9]);
  await page.keyboard.type('Covered');
  await page.click('.pe-panel h2');
  await deselect(page);
}

const main = page => page.locator('main').innerText();

await suite(check => {
  check(
    'every kind of item, on every kind of page',
    async ({ page }) => {
      await openEditor(page, 'edit-pdf', 'every-page.pdf');
      for (let number = 1; number <= KINDS_OF_PAGES; number++) {
        if (number > 1) await showPage(page, number);
        await drawEveryKind(page);
        await photograph(page, `items-${number}`);
      }
      assert.equal((await dataOf(page)).length, 7 * KINDS_OF_PAGES);
      await save(page, 'items');
      assert.match(await main(page), /not removed/);
    },
    WIDE,
  );

  check(
    'lines that are typed anew',
    async ({ page }) => {
      await openEditor(page, 'edit-pdf', 'letter.pdf');
      for (const [height, words] of [
        [0.1145, 'Name: Sample Person'],
        [0.151, 'Amount due: 99.00'],
        [0.246, 'Another reference'],
      ]) {
        await choose(page, 'cover');
        await click(page, [0.2, height]);
        await page.waitForFunction(() => document.querySelector('.pe-panel textarea')?.value);
        await page.fill('.pe-panel textarea', words);
      }
      await deselect(page);
      await photograph(page, 'lines-1');
      await save(page, 'lines');
    },
    WIDE,
  );

  check(
    'fields and comments that stay above a box',
    async ({ page }) => {
      await openEditor(page, 'edit-pdf', 'on-top.pdf');
      for (const number of [1, 2]) {
        if (number > 1) await showPage(page, number);
        await choose(page, 'rect');
        await draw(page, [0.15, 0.1], [0.75, 0.8]);
        await page.evaluate(() => window.editor.board.set({ fill: '#ffe08a' }));
        await deselect(page);
        await page.waitForFunction(() => document.querySelector('.pe-top')?.hidden === false);
        await photograph(page, `above-${number}`);
      }
      await save(page, 'above');
      assert.match(await main(page), /on top/);
    },
    WIDE,
  );

  check(
    'black text in the dark theme',
    async ({ page }) => {
      await openEditor(page, 'edit-pdf', 'letter.pdf');
      await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'));
      await choose(page, 'text');
      await click(page, [0.2, 0.7]);
      await page.keyboard.type('Black text in the dark theme');
      await deselect(page);
      await photograph(page, 'dark-1');
      await save(page, 'dark');
    },
    WIDE,
  );
});
