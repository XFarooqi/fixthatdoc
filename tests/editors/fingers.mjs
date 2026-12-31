// The editors on a phone, with fingers.
import assert from 'node:assert/strict';
import { browserName, suite } from '../lib/browser.mjs';
import { choose, dataOf, FRAME, isNear, openEditor, PHONE, pointAt } from './lib.mjs';

const STEPS = [0.25, 0.5, 0.75, 1];

/**
 * Moves a finger between two points of the window. Chromium gets real touches. Playwright has none for the other
 * browsers, so there the page gets the events that a finger would cause.
 */
async function slide({ page, context }, from, to) {
  const between = STEPS.map(part => from.map((start, axis) => start + (to[axis] - start) * part));
  if (browserName !== 'chromium') {
    await page.evaluate(sendPointerEvents, [from, ...between]);
    return;
  }
  const session = await context.newCDPSession(page);
  const send = (type, ...points) =>
    session.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: points.map(([x, y]) => ({ x, y, id: 1 })),
    });
  await send('touchStart', from);
  for (const point of between) {
    await page.waitForTimeout(60); // Chromium drops a tap that follows a fast swipe
    await send('touchMove', point);
  }
  await send('touchEnd');
}

/** Runs in the page. */
function sendPointerEvents(points) {
  const node = document.elementFromPoint(...points[0]);
  const send = (type, [clientX, clientY]) =>
    node.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        pointerId: 7,
        pointerType: 'touch',
        isPrimary: true,
        clientX,
        clientY,
        buttons: type === 'pointerup' ? 0 : 1,
      }),
    );
  send('pointerdown', points[0]);
  for (const point of points.slice(1)) send('pointermove', point);
  send('pointerup', points.at(-1));
}

/** The same with points of the document, as fractions of its page. */
const slideOnPage = async (test, from, to) =>
  slide(test, await pointAt(test.page, from), await pointAt(test.page, to));

async function fitsThePhone(page) {
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(width <= PHONE.viewport.width, `the page is ${width} pixels wide`);
}

await suite(check => {
  check(
    'a finger draws, moves and resizes',
    async test => {
      const { page } = test;
      await openEditor(page, 'edit-pdf', 'letter.pdf');
      await fitsThePhone(page);
      await page.tap('[data-tool=rect]');
      await slideOnPage(test, [0.2, 0.5], [0.6, 0.62]);
      let [item] = await dataOf(page);
      isNear(item.x, 0.2, 0.01, 'left edge');
      isNear(item.w, 0.4, 0.015, 'width');
      assert.doesNotMatch(await page.getAttribute('.st-box.on', 'aria-label'), /undefined/);
      await slideOnPage(test, [0.4, 0.56], [0.45, 0.7]);
      [item] = await dataOf(page);
      isNear(item.x, 0.25, 0.015, 'left edge after the move');
      await slideOnPage(test, [0.65, 0.76], [0.8, 0.85]);
      [item] = await dataOf(page);
      isNear(item.w, 0.55, 0.03, 'width after a corner was pulled');
      const scrolls = await page.evaluate(() => {
        const { scrollHeight, clientHeight, scrollWidth, clientWidth } =
          document.querySelector('.stage');
        return scrollHeight > clientHeight + 1 || scrollWidth > clientWidth + 1;
      });
      assert.ok(!scrolls, 'an item makes the preview scroll');
      await page.tap('[data-tool=pen]');
      await slideOnPage(test, [0.2, 0.2], [0.7, 0.3]);
      assert.equal((await dataOf(page)).length, 2, 'the pen drew nothing');
    },
    PHONE,
  );

  // Only real touches scroll, see slide().
  if (browserName === 'chromium')
    check(
      'the window scrolls with a finger on empty paper',
      async test => {
        const { page } = test;
        await openEditor(page, 'edit-pdf', 'letter.pdf');
        await choose(page, 'select');
        const [x, y] = await pointAt(page, [0.5, 0.6]);
        const before = await page.evaluate(() => scrollY);
        await slide(test, [x, y], [x, y - 160]);
        await page.waitForTimeout(200);
        const after = await page.evaluate(() => scrollY);
        assert.ok(after > before + 40, `scrolled from ${before} to ${after}`);
      },
      PHONE,
    );

  check(
    'a signature is written with a finger',
    async test => {
      const { page } = test;
      await openEditor(page, 'sign-pdf', 'every-page.pdf');
      await fitsThePhone(page);
      await page.tap('.ps-card button');
      const { x, y } = await page.locator('dialog .pe-pad').boundingBox();
      await slide(test, [x + 30, y + 120], [x + 200, y + 60]);
      await slide(test, [x + 60, y + 40], [x + 90, y + 140]);
      const dialog = await page.locator('dialog').boundingBox();
      assert.ok(dialog.x >= 0 && dialog.x + dialog.width <= PHONE.viewport.width, 'too wide');
      await page.tap('dialog .btn:has-text("Use this")');
      await page.waitForSelector(FRAME + ' .st-box');
      assert.equal((await dataOf(page))[0].strokes.length, 2);
    },
    PHONE,
  );

  check(
    'a box of a form is ticked with a finger',
    async ({ page }) => {
      await openEditor(page, 'fill-form', 'form.pdf');
      await fitsThePhone(page);
      await page.tap('.pf-in[data-field=news]');
      assert.equal((await dataOf(page)).news, true);
    },
    PHONE,
  );
});
