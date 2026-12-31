// Moving between tools: Back and Forward, unsaved work, leaving during a run.
//   node tests/shell/history.mjs <browser> <app.html> - - [part of a check's name]
import assert from 'node:assert/strict';
import { suite } from '../lib/browser.mjs';
import {
  add,
  asksBeforeClosing,
  declareFake,
  finished,
  heard,
  home,
  names,
  open,
  photo,
  release,
  run,
} from './lib.mjs';

const TITLE = 'h1:has-text("What is wrong")';
const FAKE = 'h1:has-text("Fake tool")';

suite(check => {
  check('Back brings a tool back with its files and results', async ({ page }) => {
    await open(page, 'resize-image');
    await add(page, photo('holiday.png'));
    await run(page);
    await finished(page);
    const result = await page.locator('.res b').innerText();
    await page.click('.results .btn:has-text("Crop image")');
    await page.waitForSelector('h1:has-text("Crop image")');
    await page.waitForSelector('.files li');
    assert.deepEqual(await names(page), [result]);
    await page.goBack();
    await page.waitForSelector('h1:has-text("Resize image")');
    assert.deepEqual(await names(page), ['holiday.png']);
    assert.equal(await page.locator('.res li').count(), 1);
    await page.goForward();
    await page.waitForSelector('h1:has-text("Crop image")');
    assert.deepEqual(await names(page), [result]);
    // Opened from the start page, a tool is empty.
    await home(page);
    await page.click('.tile:has-text("Resize image")');
    await page.waitForSelector('.drop');
    assert.equal(await page.locator('.files li').count(), 0);
  });

  const VISITED = ['resize-image', 'crop-image', 'compress-image', 'rotate-image', 'collage'];

  check('old pages are closed, so memory does not grow', async ({ page }) => {
    await page.evaluate(() => {
      window.closedPages = 0;
      const close = DC.ToolPage.prototype.close;
      DC.ToolPage.prototype.close = function () {
        window.closedPages++;
        close.call(this);
      };
    });
    for (const tool of VISITED) {
      await open(page, tool);
      await add(page, photo());
    }
    assert.equal(await page.evaluate(() => window.closedPages), 1);
  });

  check('unsaved results are never closed and stay in reach', async ({ page }) => {
    await declareFake(page);
    await open(page, 'fake');
    await add(page, photo('important.png'));
    await run(page);
    await finished(page);
    for (const tool of VISITED) {
      await open(page, tool);
      await add(page, photo());
    }
    assert.equal(await asksBeforeClosing(page), true);
    await home(page);
    const waiting = page.locator('main .res li');
    assert.equal(await waiting.count(), 1);
    assert.match(await waiting.innerText(), /Fake tool\s+"important.png"/);
    await page.click('[aria-label="Open Fake tool"]');
    await page.waitForSelector(FAKE); // the start page has a list of results, too
    await finished(page);
    assert.deepEqual(await names(page), ['important.png']);
    // The old place in the history shows the same page, not an empty one.
    await page.goBack();
    await page.waitForSelector(TITLE);
    await page.evaluate(count => history.go(-count), VISITED.length + 1);
    await page.waitForSelector(FAKE);
    await finished(page);
    await home(page);
    await page.click('[aria-label="Discard Fake tool"]');
    await page.click('dialog button:has-text("Keep")');
    assert.equal(await waiting.count(), 1);
    await page.click('[aria-label="Discard Fake tool"]');
    await page.click('dialog button:has-text("Discard")');
    await waiting.waitFor({ state: 'detached' });
    assert.equal(await asksBeforeClosing(page), false);
  });

  check('typed text counts as unsaved until it is in a result', async ({ page }) => {
    const text = page.locator('main textarea');
    await open(page, 'text-to-pdf');
    assert.equal(await asksBeforeClosing(page), false);
    await text.fill('Two hours of work');
    assert.equal(await asksBeforeClosing(page), true);
    await home(page);
    assert.match(await page.innerText('main .res li'), /Text to PDF/);
    await page.click('[aria-label="Open Text to PDF"]');
    await text.waitFor();
    assert.equal(await text.inputValue(), 'Two hours of work');
    await text.fill('  ');
    assert.equal(await asksBeforeClosing(page), false);
    await text.fill('Two hours of work');
    await run(page);
    await finished(page);
    assert.equal(await page.evaluate(() => DC.currentPage().typed), false);
    await text.fill('Three hours of work');
    assert.equal(await page.evaluate(() => DC.currentPage().typed), true);
  });

  check('every page is found where it was left', async ({ page }) => {
    const position = () => page.evaluate(() => Math.round(scrollY));
    await page.evaluate(() => scrollTo(0, 700));
    await page.evaluate(() => document.querySelector('.tile[href="#/collage"]').click());
    await page.waitForSelector('h1:has-text("Collage")');
    assert.equal(await position(), 0, 'a new page starts at its top');
    await page.setViewportSize({ width: 1200, height: 300 });
    await page.evaluate(() => scrollTo(0, 120));
    await page.goBack();
    await page.waitForSelector(TITLE);
    assert.equal(await position(), 700);
    await page.goForward();
    await page.waitForSelector('h1:has-text("Collage")');
    assert.equal(await position(), 120);
  });

  check('leaving a tool ends what it was about to do', async ({ page }) => {
    await declareFake(page, { slow: 'run', asks: true });
    await open(page, 'fake');
    await add(page, photo());
    await run(page);
    await page.waitForSelector('.prog button');
    await home(page);
    await release(page, 'run');
    await page.waitForTimeout(200);
    assert.equal(await page.locator('dialog').count(), 0, 'it asks for a password on another page');
    await page.goBack();
    await page.waitForSelector('.msg.warn:has-text("Stopped")');
    assert.equal(await page.locator('[inert]').count(), 0);
  });

  check('a question of a page that was left is not asked', async ({ page }) => {
    await declareFake(page);
    await open(page, 'fake');
    const answer = await page.evaluate(async () => {
      const left = DC.currentPage();
      location.hash = '#/';
      while (DC.currentPage()) await new Promise(resolve => setTimeout(resolve, 10));
      return left.askPassword('secret.pdf', false);
    });
    assert.equal(answer, null);
    assert.equal(await page.locator('dialog').count(), 0);
  });

  check('a letter in the search does not end a run', async ({ page }) => {
    await declareFake(page, { slow: 'run' });
    await open(page, 'fake');
    await add(page, photo());
    await run(page);
    await page.waitForSelector('.prog button');
    await page.locator('#q').pressSequentially('m');
    assert.match(await heard(page), /Wait until this is finished/);
    assert.equal(await page.inputValue('#q'), '');
    await release(page, 'run');
    await finished(page);
  });

  check('going back closes an open question', async ({ page }) => {
    await open(page, 'merge-pdf');
    await page.evaluate(() => void DC.askPassword('secret.pdf', false));
    await page.waitForSelector('dialog');
    await page.goBack();
    await page.waitForSelector(TITLE);
    await page.waitForSelector('dialog', { state: 'detached' });
  });
});
