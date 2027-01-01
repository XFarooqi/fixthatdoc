// The controls of the PDF tools that need a hand: page lists, page tiles, crop boxes. The saved files must be what the
// page showed. Whether every tool can be used at all is checked in tests/shell/every-tool.mjs.
import assert from 'node:assert/strict';
import { suite } from '../lib/browser.mjs';
import { button, drag, drawn, open, read, saved, start } from './lib.mjs';

const MM = 72 / 25.4;
const PAPER = [595, 842];

/** Opens files, does something with them, starts the tool and reads the first result. */
async function use(page, tool, files, act) {
  await open(page, tool, ...files);
  await act(page);
  await start(page);
  return read(page, await saved(page));
}

const numbers = ({ pages }) =>
  pages.map(({ text }) => Number(/Page (\d+) heading/.exec(text)?.[1]));

/** Fails when an edge of a box is not where it should be, in points. A pixel of the preview is about 1.5 points. */
function isBox(got, wanted, reach = 2) {
  const isNear = got.every((value, index) => Math.abs(value - wanted[index]) < reach);
  assert.ok(isNear, `${got.map(Math.round)} instead of ${wanted.map(Math.round)}`);
}

await suite(check => {
  check('merge takes the pages that were typed next to a file', async ({ page }) => {
    const result = await use(page, 'merge-pdf', ['twelve.pdf', 'annex.pdf', 'photo.jpg'], () =>
      page.getByLabel('Pages of twelve.pdf').fill('1-3'),
    );
    assert.equal(result.pages.length, 3 + 3 + 1);
    assert.deepEqual(numbers(result).slice(0, 3), [1, 2, 3]);
  });

  check('merge lists every file once, with its pages in the same row', async ({ page }) => {
    await open(page, 'merge-pdf', 'twelve.pdf', 'annex.pdf');
    const row = page.locator('.files li').first();
    await row.getByText('12 pages').waitFor();
    assert.ok(await row.getByLabel('Pages of twelve.pdf').isVisible());
    assert.equal(await page.locator('main li', { hasText: 'twelve.pdf' }).count(), 1);
  });

  check('only pages that were moved say where they came from', async ({ page }) => {
    await open(page, 'organize-pdf', 'annex.pdf');
    const captions = () => page.locator('.pg .cap small').allInnerTexts();
    await page.locator('.pg').nth(2).waitFor();
    assert.deepEqual(await captions(), []);
    await page.getByRole('button', { name: 'Move left', exact: true }).nth(1).click();
    assert.deepEqual(await captions(), ['was page 2', 'was page 1']);
  });

  check('the page list says how many pages go', async ({ page }) => {
    await open(page, 'remove-pages', 'annex.pdf');
    await page.locator('.pg').nth(1).click();
    await page.getByText('1 of 3 pages will be removed').waitFor();
    assert.match(await page.locator('.pg.out').getAttribute('aria-label'), /will be removed/);
  });

  for (const [what, style, wanted] of [
    ['how many pages have a number', 'of', /3 pages numbered/],
    ['the first and the last Bates number', 'bates', /000001 to 000003/],
  ])
    check(`the result says ${what}`, async ({ page }) => {
      await open(page, 'page-numbers', 'annex.pdf');
      await drawn(page);
      await page.selectOption('#o-style', style);
      await start(page);
      assert.match(await page.locator('.results .res').first().innerText(), wanted);
    });

  check('the buttons for odd and even pages', async ({ page }) => {
    const odd = await use(page, 'extract-pages', ['twelve.pdf'], () => button(page, 'Odd').click());
    assert.deepEqual(numbers(odd), [1, 3, 5, 7, 9, 11]);
    const rest = await use(page, 'remove-pages', ['twelve.pdf'], () =>
      button(page, 'Even').click(),
    );
    assert.deepEqual(numbers(rest), [1, 3, 5, 7, 9, 11]);
  });

  check('pages are turned, doubled, moved and added in Organise', async ({ page }) => {
    const result = await use(page, 'organize-pdf', ['twelve.pdf'], async () => {
      await button(page, 'Turn right').click();
      await button(page, 'Duplicate').click();
      await page.getByRole('button', { name: 'Move left', exact: true }).nth(2).click();
      await button(page, 'Add blank page').click();
    });
    assert.deepEqual(numbers(result), [1, 2, 1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, NaN]);
    assert.equal(result.pages.at(-1).text.trim(), '');
    assert.deepEqual(
      result.pages.slice(0, 4).map(({ rotate }) => rotate),
      [90, 0, 90, 0],
    );
  });

  check('a crop frame is pulled with the mouse', async ({ page }) => {
    const { pages } = await use(page, 'crop-pdf', ['framed.pdf'], async () => {
      await drawn(page);
      await drag(page, [0.06, 0.06], [0.2, 0.2]);
      await drag(page, [0.94, 0.94], [0.7, 0.6]);
      await drag(page, [0.45, 0.4], [0.55, 0.5]);
    });
    const [width, height] = PAPER;
    const reach = 5; // each of the three moves ends at a whole pixel
    isBox(pages[0].box, [0.3 * width, 0.3 * height, 0.8 * width, 0.7 * height], reach);
  });

  // The rectangles of framed.pdf, with 5 mm of space around them
  for (const [number, [left, bottom, right, top]] of [
    [1, [100, 300, 300, 700]],
    [2, [150, 100, 450, 350]],
  ])
    check(`"Fit to content" uses the page that is shown, page ${number}`, async ({ page }) => {
      const { pages } = await use(page, 'crop-pdf', ['framed.pdf'], async () => {
        await drawn(page);
        await page.getByLabel('Page number').fill(String(number));
        await page.getByLabel('Page number').press('Enter');
        await page.waitForTimeout(500);
        await button(page, 'Fit to content').click();
      });
      const space = 5 * MM;
      isBox(pages[number - 1].box, [left - space, bottom - space, right + space, top + space]);
    });
});
