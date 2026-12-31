// Items on a page are moved, resized, copied, undone and typed anew, with the mouse and with the keyboard.
import assert from 'node:assert/strict';
import { suite } from '../lib/browser.mjs';
import { button, start } from '../pdf/lib.mjs';
import {
  choose,
  click,
  dataOf,
  deselect,
  draw,
  FRAME,
  frameOf,
  isNear,
  openEditor,
  settle,
  WIDE,
} from './lib.mjs';

const UNKNOWN = '\ue123'; // a character that no font has
const TINT = '#dbebfc'; // the band in letter.pdf
const LINES = { name: 0.1145, amount: 0.151, band: 0.246 }; // where the lines of letter.pdf are

const first = async page => (await dataOf(page))[0];

/** Edit PDF with a rectangle from 20 % to 40 % across and from 50 % to 60 % down. */
async function withRectangle(page) {
  await openEditor(page, 'edit-pdf', 'letter.pdf');
  await choose(page, 'rect');
  await draw(page, [0.2, 0.5], [0.4, 0.6]);
}

/** Puts a cover on a line, by a click or by a drag, and returns what the editor has read there. */
async function retype(page, words, ...points) {
  await choose(page, 'cover');
  await (points.length > 1 ? draw(page, ...points) : click(page, points[0]));
  await page.waitForFunction(
    wanted => document.querySelector('.pe-panel textarea')?.value.includes(wanted),
    words,
  );
  return page.inputValue('.pe-panel textarea');
}

await suite(check => {
  check(
    'an item is drawn, moved, resized, undone and redone',
    async ({ page }) => {
      await withRectangle(page);
      const drawn = await first(page);
      isNear(drawn.x, 0.2, 0.004, 'left edge');
      isNear(drawn.y + drawn.h, 0.6, 0.004, 'lower edge');
      await draw(page, [0.3, 0.55], [0.5, 0.65]);
      isNear((await first(page)).x, 0.4, 0.006, 'left edge after the move');
      isNear((await first(page)).w, 0.2, 0.006, 'width after the move');
      await draw(page, [0.6, 0.7], [0.7, 0.8]);
      isNear((await first(page)).w, 0.3, 0.008, 'width after a corner was pulled');
      await page.keyboard.press('Control+z');
      isNear((await first(page)).w, 0.2, 0.006, 'width after one step back');
      await page.keyboard.press('Control+z');
      isNear((await first(page)).x, 0.2, 0.006, 'left edge after two steps back');
      await page.keyboard.press('Control+y');
      isNear((await first(page)).x, 0.4, 0.006, 'left edge after a step forward');
      await button(page, 'Redo').click();
      isNear((await first(page)).w, 0.3, 0.008, 'width after the last step forward');
    },
    WIDE,
  );

  check(
    'the keyboard moves, resizes, copies and removes an item',
    async ({ page }) => {
      await withRectangle(page);
      await page.locator('.st-box').focus();
      await page.keyboard.press('ArrowRight');
      isNear((await first(page)).x, 0.21, 0.006, 'left edge');
      await page.keyboard.press('Shift+ArrowDown');
      isNear((await first(page)).h, 0.11, 0.012, 'height');
      await page.keyboard.press('Control+d');
      assert.equal((await dataOf(page)).length, 2, 'no copy');
      await page.locator('.st-box.on').focus();
      await page.keyboard.press('Delete');
      assert.equal((await dataOf(page)).length, 1, 'not removed');
      await page.keyboard.press('Control+z');
      assert.equal((await dataOf(page)).length, 2, 'not brought back');
      for (let step = 0; step < 12; step++) await page.keyboard.press('Control+z');
      assert.deepEqual(await dataOf(page), []);
      assert.ok(await button(page, 'Undo').isDisabled(), 'there is nothing left to undo');
    },
    WIDE,
  );

  check(
    'an item goes behind the others',
    async ({ page }) => {
      await withRectangle(page);
      await page.locator('.st-box').focus();
      await page.keyboard.press('Control+d');
      const [below, above] = await dataOf(page);
      assert.ok(above.x > below.x, 'the copy is not a little to the right');
      await button(page, 'Send to back').click();
      assert.equal((await first(page)).x, above.x);
    },
    WIDE,
  );

  check(
    'a tool works without a mouse',
    async ({ page }) => {
      await openEditor(page, 'edit-pdf', 'letter.pdf');
      await page.locator('[data-tool=rect]').focus();
      await page.keyboard.press('Enter');
      assert.equal((await dataOf(page)).length, 1);
      assert.ok(await page.evaluate(() => document.activeElement.matches('.st-box')), 'no focus');
      await page.keyboard.press('Tab');
      await choose(page, 'pen');
      await page.keyboard.press('Escape');
      assert.equal(await page.getAttribute('[data-tool=select]', 'aria-pressed'), 'true');
    },
    WIDE,
  );

  check(
    'a line that is typed anew keeps its size, weight and colours',
    async ({ page }) => {
      await openEditor(page, 'edit-pdf', 'letter.pdf');
      assert.equal(await retype(page, 'Name', [0.2, LINES.name]), 'Name: Sample Person');
      await retype(page, '1,250', [0.2, LINES.amount]);
      await retype(page, 'tinted', [0.2, LINES.band]);
      const paragraph = await retype(page, 'paragraph', [0.1, 0.33], [0.5, 0.4]);
      assert.equal(paragraph.split('\n').length, 3, paragraph);
      const [name, amount, band] = await dataOf(page);
      isNear(name.size, 14, 0.1, 'size of the letters');
      assert.equal(name.fill, '#ffffff');
      assert.equal(amount.bold, true);
      assert.equal(band.fill, TINT);
      assert.match(band.color, /^#[0-4]/);
      assert.notEqual(band.color, '#000000');
    },
    WIDE,
  );

  check(
    'a letter that no font has is reported while typing and refused on saving',
    async ({ page }) => {
      await openEditor(page, 'edit-pdf', 'letter.pdf');
      await choose(page, 'text');
      await click(page, [0.3, 0.8]);
      await page.keyboard.type('bad ' + UNKNOWN);
      await settle(page);
      assert.match(await page.getAttribute('.st-box.on', 'aria-label'), /^Text: bad/);
      assert.match(await page.textContent('.pe-panel'), /No built-in font/);
      await start(page);
      await page
        .locator('.msg.bad')
        .getByText(/No built-in font/)
        .waitFor();
    },
    WIDE,
  );

  check(
    'items are drawn in the right place while the page is enlarged',
    async ({ page }) => {
      await openEditor(page, 'edit-pdf', 'letter.pdf');
      const { width } = await frameOf(page);
      await button(page, 'Zoom in').click();
      await button(page, 'Zoom in').click();
      const isTooWide = () => document.documentElement.scrollWidth > innerWidth;
      assert.ok(!(await page.evaluate(isTooWide)), 'the window scrolls to the side');
      await choose(page, 'rect');
      await page.evaluate(
        selector => document.querySelector(selector).scrollIntoView({ block: 'start' }),
        FRAME,
      );
      await page.mouse.wheel(0, -120);
      await page.waitForTimeout(150);
      const frame = await page.locator(FRAME).boundingBox();
      isNear(frame.width / width, 2, 0.02, 'enlarged');
      const [left, top] = [frame.x + 0.1 * frame.width, Math.max(frame.y + 20, 200)];
      await page.mouse.move(left, top);
      await page.mouse.down();
      await page.mouse.move(left + 200, top + 150, { steps: 4 });
      await page.mouse.up();
      const item = await first(page);
      isNear(item.x, 0.1, 0.004, 'left edge');
      isNear(item.y, (top - frame.y) / frame.height, 0.004, 'upper edge');
      isNear(item.w, 200 / frame.width, 0.004, 'width');
      await button(page, 'Zoom out').click();
      await button(page, 'Zoom out').click();
      isNear((await frameOf(page)).width, width, 1, 'width of the page afterwards');
      assert.deepEqual(await first(page), item);
    },
    WIDE,
  );

  check(
    'a colour is picked from the page, and that can be undone',
    async ({ page }) => {
      await openEditor(page, 'edit-pdf', 'letter.pdf');
      await choose(page, 'cover');
      await draw(page, [0.5, 0.6], [0.8, 0.65]);
      await page.click('.btn:has-text("Pick from the page")');
      await click(page, [0.7, LINES.band]);
      assert.equal((await first(page)).fill, TINT);
      await button(page, 'Undo').click();
      assert.notEqual((await first(page))?.fill, TINT);
      await deselect(page);
    },
    WIDE,
  );
});
