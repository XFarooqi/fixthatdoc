// The editor of "Redact PDF", used the way a person does: search, boxes, messages, and what is in the saved file.
//   node tests/pdf/redact-editor.mjs <browser> <app.html> <samples folder>
import assert from 'node:assert/strict';
import { suite } from '../lib/browser.mjs';
import { button, drawn, open, read, saved, shows, start } from './lib.mjs';

const NAME = 'Zubair Qamar';

async function redact(page, sample) {
  await open(page, 'redact-pdf', sample);
  await drawn(page);
}

const boxes = page => page.locator('.st-box.black').count();

async function search(page, words) {
  await page.getByLabel('Words to find').fill(words);
  await button(page, 'Mark all').click();
}

/** Redacts and reads the new file. */
async function result(page) {
  await start(page);
  const { pages, bookmarks } = await read(page, await saved(page));
  const texts = pages.map(({ text }) => text);
  return { texts, bookmarks, comments: pages.flatMap(({ comments }) => comments) };
}

/** Drags the mouse over a part of the page, given in screen pixels from its upper left corner. */
async function drag(page, [fromX, fromY], [toX, toY]) {
  const { x, y } = await page.locator('.st-layer').boundingBox();
  await page.mouse.move(x + fromX, y + fromY);
  await page.mouse.down();
  await page.mouse.move(x + toX, y + toY, { steps: 5 });
  await page.mouse.up();
}

/** Are the boxes on the page where they should be? wanted: [[left, top, right, bottom]], in screen pixels. */
async function standAt(page, wanted) {
  const seen = await places(page);
  // The page can begin between two pixels.
  const isNear = seen.flat().every((side, i) => Math.abs(side - wanted.flat()[i]) <= 1.5);
  assert.ok(seen.length === wanted.length && isNear, JSON.stringify(seen));
}

const places = page =>
  page.locator('.st-layer').evaluate(layer => {
    const { left, top } = layer.getBoundingClientRect();
    return [...layer.querySelectorAll('.st-box')].map(box => {
      const at = box.getBoundingClientRect();
      return [at.left - left, at.top - top, at.right - left, at.bottom - top];
    });
  });

suite(check => {
  check('a box can be dragged from every corner', async ({ page }) => {
    await redact(page, 'tight-lines.pdf');
    const [low, high] = [
      [60, 60],
      [160, 100],
    ];
    for (const [from, to] of [
      [low, high],
      [high, low],
      [
        [60, 100],
        [160, 60],
      ],
      [
        [160, 60],
        [60, 100],
      ],
    ]) {
      await drag(page, from, to);
      await standAt(page, [[60, 60, 160, 100]]);
      await button(page, 'Clear this page').click();
    }
  });

  check('a box for the next line starts right below the first one', async ({ page }) => {
    await redact(page, 'tight-lines.pdf');
    await drag(page, [60, 60], [200, 75]);
    await drag(page, [58, 79], [202, 94]);
    await drag(page, [130, 98], [205, 113]); // below the middle of the second one
    await standAt(page, [
      [60, 60, 200, 75],
      [58, 79, 202, 94],
      [130, 98, 205, 113],
    ]);
  });

  check('the chosen box can be removed when another one lies above it', async ({ page }) => {
    await redact(page, 'tight-lines.pdf');
    await drag(page, [60, 100], [200, 130]);
    await drag(page, [60, 40], [230, 97]); // over the place of the button of the first one
    await page.locator('.st-box').first().click();
    await page.getByRole('button', { name: 'Remove', exact: true }).click();
    await standAt(page, [[60, 40, 230, 97]]);
  });

  check('a word that was typed but not marked stops the run', async ({ page }) => {
    await redact(page, 'tight-lines.pdf');
    await drag(page, [60, 60], [200, 75]);
    await page.getByLabel('Words to find').fill('Speed');
    await button(page, 'Remove for good').click();
    await shows(page, 'You typed "Speed", but it is not marked yet');
  });

  check('a search marks every page and tells where else the words are', async ({ page }) => {
    await redact(page, 'turned.pdf');
    await search(page, NAME);
    await shows(page, /7 places marked/);
    await shows(page, '7 boxes on pages 1-7.');
    await shows(page, '"Zubair Qamar" is also in: bookmarks, document properties.');
    const { texts, bookmarks } = await result(page);
    assert.equal(texts.length, 7);
    for (const text of texts) assert.doesNotMatch(text, /Zubair|Qamar/);
    assert.doesNotMatch(bookmarks.join(), /Zubair|Qamar/);
  });

  check('what a search can miss is said with the first search', async ({ page }) => {
    await redact(page, 'turned.pdf');
    const advice = page.getByText('Look through the pages before you pass the file on.');
    assert.equal(await advice.isVisible(), false);
    await search(page, NAME);
    await advice.waitFor();
  });

  check('the same search again adds no second box', async ({ page }) => {
    await redact(page, 'turned.pdf');
    for (let round = 0; round < 2; round++) {
      await search(page, NAME);
      await shows(page, '7 boxes on pages 1-7.');
      assert.equal(await boxes(page), 1);
    }
  });

  check('attached files are announced before they are removed', async ({ page }) => {
    await redact(page, 'turned.pdf');
    await shows(page, 'This PDF carries 1 attached file (list.txt). It will be removed');
  });

  check('hidden text of a scan is announced before the run', async ({ page }) => {
    const asPictures = page.getByRole('checkbox', { name: 'Turn marked pages into pictures' });
    const warning = page.getByText('hidden text that anyone can copy');
    await redact(page, 'read-scans.pdf');
    await button(page, 'Add a box').click();
    await shows(page, 'Page 1 has hidden text that anyone can copy');
    await button(page, 'Repeat on every page').click();
    await shows(page, '3 boxes on pages 1-3.');
    await shows(page, 'Pages 1-2 have hidden text that anyone can copy'); // page 3 has none
    await asPictures.check();
    await warning.waitFor({ state: 'detached' });
    await asPictures.uncheck();
    await button(page, 'Turn marked pages into pictures').click();
    await warning.waitFor({ state: 'detached' });
    assert.equal(await asPictures.isChecked(), true);
    assert.equal(await asPictures.evaluate(box => box === document.activeElement), true);
    const { texts } = await result(page);
    assert.deepEqual(texts, ['', '', '']);
    assert.equal(await warning.count(), 0);
  });

  check(
    'hidden text that is left in the new file is announced above its button',
    async ({ page }) => {
      await redact(page, 'read-scans.pdf');
      await button(page, 'Add a box').click();
      await start(page);
      const note = page.locator('.results').getByText('Page 1 still has hidden text');
      await note.waitFor();
      const [above, below] = await Promise.all([
        note.boundingBox(),
        page.locator('.res .btn').first().boundingBox(),
      ]);
      assert.ok(above.y + above.height <= below.y, 'the note is not above the button');
    },
  );

  check('words that no page shows get a line of their own', async ({ page }) => {
    await redact(page, 'comments.pdf');
    await search(page, 'COMMENTSECRET');
    await shows(page, '"COMMENTSECRET" is not on a page, but in: 1 comment.');
    await shows(page, 'Will be removed from: 1 comment');
    assert.equal(await boxes(page), 0);
    const { comments, texts } = await result(page);
    assert.doesNotMatch(comments.join(), /COMMENTSECRET/);
    assert.match(texts[0], /Salary of Mr Bilal/);
  });

  check('such words stay when the user decides to keep them', async ({ page }) => {
    await redact(page, 'comments.pdf');
    await search(page, 'COMMENTSECRET');
    await button(page, 'Keep "COMMENTSECRET"').click();
    await page.getByText('Will be removed from').waitFor({ state: 'detached' });
    await search(page, 'nothing here');
    await shows(page, '1 box on page 1.');
    const { comments, texts } = await result(page);
    assert.match(comments.join(), /COMMENTSECRET/);
    assert.doesNotMatch(texts[0], /nothing here/);
  });

  check('a search does not count any more when its boxes are gone', async ({ page }) => {
    await redact(page, 'hidden.pdf');
    await search(page, NAME);
    await shows(page, '1 box on page 1.');
    await button(page, 'Clear this page').click();
    await shows(page, 'Drag over anything you want gone');
    await search(page, 'Terms of the branch');
    await shows(page, '1 box on page 1.');
    const { texts, bookmarks } = await result(page);
    assert.match(texts[0], /Zubair Qamar/);
    assert.doesNotMatch(texts[0], /Terms/);
    assert.match(bookmarks.join(), /Letter to Zubair Qamar/);
  });

  check('one box can go on every page', async ({ page }) => {
    await redact(page, 'shared.pdf');
    await button(page, 'Repeat on every page').click();
    await shows(page, 'Draw a box on this page first.');
    await button(page, 'Add a box').click();
    await button(page, 'Repeat on every page').click();
    await shows(page, '3 boxes on pages 1-3.');
  });

  check('a search without a match says what to do', async ({ page }) => {
    await redact(page, 'tight-lines.pdf');
    await search(page, 'x');
    await shows(page, 'Type at least two characters');
    await search(page, 'nobody');
    await shows(page, 'No match for "nobody". Words inside pictures and scans cannot be found');
    await page.getByLabel('Match capitals').check();
    await search(page, 'speed');
    await shows(page, 'No match for "speed"');
    await page.getByLabel('Words to find').fill('Speed');
    await page.getByLabel('Words to find').press('Enter');
    await shows(page, '1 box on page 1.');
  });
});
