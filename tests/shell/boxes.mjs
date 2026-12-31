// Boxes on a picture (src/ui/stage.js), with the mouse and with the keyboard.
//   node tests/shell/boxes.mjs <browser> <app.html> - - [part of a check's name]
import assert from 'node:assert/strict';
import { suite } from '../lib/browser.mjs';
import { add, asksBeforeClosing, finished, open, photo, run } from './lib.mjs';

/** Shows a picture with the boxes of `items` and keeps what the stage reports in window.seen. */
const showStage = (page, items, options = {}) =>
  page.evaluate(
    ([list, more]) => {
      window.seen = { changes: 0, commits: 0 };
      document.querySelector('main').replaceChildren(DC.el('div', { id: 'host' }));
      const host = document.getElementById('host');
      host.style.width = '400px';
      window.stage = new DC.Stage(host, {
        label: (item, i) => 'Box ' + (i + 1),
        onchange: () => window.seen.changes++,
        oncommit: () => window.seen.commits++,
        ...more,
      });
      window.stage.setPicture(document.createElement('canvas'), 400, 300);
      window.stage.setItems(list);
    },
    [items, options],
  );
const TWO = [
  { x: 0.1, y: 0.1, w: 0.2, h: 0.2 },
  { x: 0.5, y: 0.5, w: 0.2, h: 0.2 },
];
const chosen = page => page.evaluate(() => window.stage.items.indexOf(window.stage.sel));
const seen = page => page.evaluate(() => window.seen);
const focusedBox = page =>
  page.evaluate(() => (document.activeElement.getAttribute('aria-label') || '').split('.')[0]);
const middle = async locator => {
  const { x, y, width, height } = await locator.boundingBox();
  return [x + width / 2, y + height / 2];
};

suite(check => {
  check('boxes are chosen, moved, resized and removed with the keyboard', async ({ page }) => {
    await showStage(page, TWO);
    await page.locator('.st-box').nth(0).focus();
    await page.keyboard.press('Enter');
    assert.equal(await chosen(page), 0);
    assert.equal(await focusedBox(page), 'Box 1');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Shift+ArrowDown');
    const box = await page.evaluate(() => {
      const { x, y, w, h } = window.stage.items[0];
      return [x, y, w, h].map(value => Math.round(value * 100));
    });
    assert.deepEqual(box, [11, 10, 20, 21]);
    await page.keyboard.press('Delete');
    assert.equal(await page.locator('.st-box').count(), 1);
    assert.equal(await focusedBox(page), 'Box 1', 'the next box has the focus');
    await page.keyboard.press('Space');
    assert.equal(await chosen(page), 0);
    await page.keyboard.press('Tab');
    assert.equal(await focusedBox(page), 'Remove');
    await page.keyboard.press('ArrowRight'); // moves a box only when the box itself has the focus
    assert.equal(await page.evaluate(() => window.stage.items[0].x), 0.5);
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('.st-box').count(), 0);
  });

  check('a click changes nothing, a drag does', async ({ page }) => {
    await showStage(page, TWO.slice(0, 1), { max: 1 });
    const [x, y] = await middle(page.locator('.st-box'));
    await page.mouse.click(x, y);
    assert.deepEqual(await seen(page), { changes: 0, commits: 0 });
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 40, y + 30, { steps: 4 });
    await page.mouse.up();
    const { changes, commits } = await seen(page);
    assert.ok(changes > 0);
    assert.equal(commits, 1);
  });

  check('a new box is drawn, a tiny one is not kept', async ({ page }) => {
    await showStage(page, []);
    const { x, y } = await page.locator('.st-layer').boundingBox();
    const draw = async (from, to) => {
      await page.mouse.move(x + from, y + from);
      await page.mouse.down();
      await page.mouse.move(x + to, y + to, { steps: 3 });
      await page.mouse.up();
    };
    await draw(100, 103);
    assert.equal(await page.locator('.st-box').count(), 0);
    await draw(100, 180);
    assert.equal(await page.locator('.st-box').count(), 1);
    const { x: left, w } = await page.evaluate(() => window.stage.items[0]);
    const { width } = await page.locator('.st-layer').boundingBox();
    assert.ok(Math.abs(left - 100 / width) < 0.01 && Math.abs(w - 80 / width) < 0.01);
  });

  check('a box stays under the pointer when the page scrolls', async ({ page }) => {
    await showStage(page, TWO.slice(0, 1));
    await page.evaluate(() => (document.querySelector('main').style.paddingBottom = '3000px'));
    const box = page.locator('.st-box');
    const [x, y] = await middle(box);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.evaluate(() => scrollBy(0, 60));
    await page.mouse.move(x + 1, y);
    await page.mouse.up();
    const [nowX, nowY] = await middle(box);
    assert.ok(Math.abs(nowX - x - 1) < 2 && Math.abs(nowY - y) < 2, [nowX - x, nowY - y].join());
  });

  check('changes in an editor are not lost by closing the window', async ({ page }) => {
    await open(page, 'crop-image');
    await add(page, photo());
    const box = page.locator('.st-box');
    await box.waitFor();
    await box.click();
    assert.equal(await asksBeforeClosing(page), false, 'nothing was changed yet');
    await page.keyboard.press('ArrowRight');
    assert.equal(await asksBeforeClosing(page), true);
    await run(page);
    await finished(page);
    await Promise.all([page.waitForEvent('download'), page.click('.res .btn')]);
    assert.equal(await asksBeforeClosing(page), false, 'the change is in the saved result');
  });
});
