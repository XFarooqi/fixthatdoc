// What happens when a person is faster than the app: Start, Next or Back pressed while something else is still
// being done. Nothing that was asked for may be missing in the result, or land on another page.
//   node tests/pdf/timing.mjs <browser> <app.html>
import assert from 'node:assert/strict';
import { suite } from '../lib/browser.mjs';
import { file, pdf, png } from '../lib/samples.mjs';
import {
  button,
  chooseAtOnce,
  colorAt,
  drag,
  drawn,
  open,
  pressAtOnce,
  read,
  saved,
  shows,
  start,
} from './lib.mjs';

const RED = [220, 20, 20];
const DATE = /\d{4}/;
const DATE_BUTTON = 'Date: put it on this page';
const letter = () => file('letter.pdf', pdf('First page', 'Second page', 'Third page'));
const redPicture = file(
  'red.png',
  png(300, 200, () => RED),
);
const noPicture = file('broken.png', Buffer.from('this is no picture at all'));

async function edit(page, tool) {
  await open(page, tool, letter());
  await drawn(page);
}

async function texts(page) {
  const { pages } = await read(page, await saved(page));
  return pages.map(({ text }) => text);
}

/** The run must have stopped with this message and without a result. */
async function refused(page, message) {
  await page.locator('.side .btn.wide:enabled').waitFor(); // the run is over
  await shows(page, message);
  assert.equal(await page.locator('.res li').count(), 0);
}

const pageShown = page => page.getByLabel('Page number').inputValue();

/** Presses Start as soon as the mouse is let go. */
const startAfterDrag = page =>
  page.evaluate(() =>
    addEventListener('pointerup', () => document.querySelector('.side .btn.wide').click(), {
      once: true,
    }),
  );

suite(check => {
  check('Edit PDF waits for a picture that is still being opened', async ({ page }) => {
    await edit(page, 'edit-pdf');
    await chooseAtOnce(page, 'Picture to add', redPicture);
    assert.deepEqual(await colorAt(page, await saved(page), 0.5, 0.5), RED);
  });

  check('Edit PDF does not go on without a picture it cannot open', async ({ page }) => {
    await edit(page, 'edit-pdf');
    await button(page, 'Rectangle').click();
    await drag(page, [0.3, 0.4], [0.6, 0.5]);
    await chooseAtOnce(page, 'Picture to add', noPicture);
    await refused(page, '"broken.png" could not be read.');
  });

  check('Edit PDF waits for the text that is to be retyped', async ({ page }) => {
    await edit(page, 'edit-pdf');
    await button(page, 'Retype').click();
    await startAfterDrag(page);
    await drag(page, [0.08, 0.07], [0.45, 0.1]);
    const [first] = await texts(page);
    assert.equal(first.match(/First page/g).length, 2); // the old text below its cover, and the new one
  });

  check('Sign PDF waits for a date that is being placed', async ({ page }) => {
    await edit(page, 'sign-pdf');
    await pressAtOnce(page, DATE_BUTTON);
    assert.match((await texts(page))[0], DATE);
  });

  check('a date lands on the page that is being opened', async ({ page }) => {
    await edit(page, 'sign-pdf');
    await pressAtOnce(page, 'Next page', DATE_BUTTON);
    const [first, second] = await texts(page);
    assert.doesNotMatch(first, DATE);
    assert.match(second, DATE);
  });

  check('every press of Next page counts', async ({ page }) => {
    await edit(page, 'sign-pdf');
    await pressAtOnce(page, 'Next page', 'Next page', DATE_BUTTON);
    const [first, second, third] = await texts(page);
    assert.equal(await pageShown(page), '3');
    assert.doesNotMatch(first + second, DATE);
    assert.match(third, DATE);
  });

  check('pages that were typed but not confirmed get the date too', async ({ page }) => {
    await edit(page, 'sign-pdf');
    await page.getByRole('button', { name: DATE_BUTTON }).first().click();
    const field = page.getByLabel('Also put it on pages');
    await field.fill('2-9');
    await start(page);
    await refused(page, 'Also put it on pages: Page 9 does not exist. This file has 3 pages.');
    await field.fill('2-3');
    await start(page);
    for (const text of await texts(page)) assert.match(text, DATE);
  });

  check('Redact PDF waits for a search that is still running', async ({ page }) => {
    await edit(page, 'redact-pdf');
    await page.getByLabel('Words to find').fill('Second');
    await pressAtOnce(page, 'Mark all');
    assert.match((await texts(page))[1], /^\s*page$/);
  });

  check('Redact PDF does not go on when that search finds nothing', async ({ page }) => {
    await edit(page, 'redact-pdf');
    await button(page, 'Add a box').click();
    await page.getByLabel('Words to find').fill('nobody');
    await pressAtOnce(page, 'Mark all');
    await refused(page, 'No match for "nobody"');
    await start(page); // now the user knows
    assert.equal((await texts(page)).length, 3);
  });

  check('Redact PDF does not forget a word that was only typed', async ({ page }) => {
    await edit(page, 'redact-pdf');
    await page.getByLabel('Words to find').fill('First');
    await button(page, 'Mark all').click();
    await shows(page, '1 box on page 1.');
    await page.getByLabel('Words to find').fill('Third');
    await start(page);
    await refused(page, 'You typed "Third", but it is not marked yet');
    await button(page, 'Mark all').click();
    await shows(page, '2 boxes on pages 1, 3.');
    await start(page);
    const [first, second, third] = await texts(page);
    assert.doesNotMatch(first + third, /First|Third/);
    assert.match(second, /Second page/);
  });

  check('Watermark PDF waits for a picture that is still being opened', async ({ page }) => {
    await open(page, 'watermark-pdf', letter());
    await page.getByLabel('Custom', { exact: true }).check();
    await page.getByLabel('Picture', { exact: true }).check();
    await button(page, 'Choose picture').waitFor();
    await chooseAtOnce(page, 'Watermark picture', redPicture);
    const [red, green] = await colorAt(page, await saved(page), 0.5, 0.5);
    assert.ok(red > green + 10, 'no red in the middle of the page');
  });

  check('Start works while an editor is still loading', async ({ page }) => {
    for (const [tool, files, pages] of [
      ['organize-pdf', [letter()], 3],
      ['crop-pdf', [letter()], 3],
      ['merge-pdf', [letter(), letter()], 6],
    ]) {
      await open(page, tool, ...files);
      await start(page);
      assert.equal((await texts(page)).length, pages, tool);
      await page.evaluate(() => (location.hash = ''));
    }
  });

  check('a locked file asks for nothing after its page was left', async ({ page }) => {
    const locked = await page.evaluate(
      async bytes => {
        const [result] = await DC.run(
          'protect-pdf',
          [new File([Uint8Array.from(bytes)], 'letter.pdf')],
          { password: 'jasmine 7', again: 'jasmine 7' },
        );
        return [...new Uint8Array(await result.blob.arrayBuffer())];
      },
      [...letter().buffer],
    );
    for (const tool of ['edit-pdf', 'redact-pdf', 'organize-pdf']) {
      await open(page, tool, file('locked.pdf', Buffer.from(locked)));
      await page.evaluate(() => (location.hash = ''));
      await page.waitForTimeout(1500);
      assert.equal(await page.locator('dialog[open]').count(), 0, tool);
    }
  });

  check('setting up the crop frame is no unsaved work', async ({ page }) => {
    const asksBeforeClosing = () =>
      page.evaluate(() => {
        const event = new Event('beforeunload', { cancelable: true });
        dispatchEvent(event);
        return event.defaultPrevented;
      });
    await edit(page, 'crop-pdf');
    await button(page, 'Next page').click();
    assert.equal(await asksBeforeClosing(), false);
    await button(page, 'Whole page').click();
    assert.equal(await asksBeforeClosing(), true);
  });
});
