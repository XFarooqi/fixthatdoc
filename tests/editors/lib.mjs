// What the browser checks of the three PDF editors have in common.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { results } from '../lib/browser.mjs';
import { drawn, open, saved, start } from '../pdf/lib.mjs';

const SHARPNESS = 2; // pixels of the screen for one of the page
export const WIDE = {
  viewport: { width: 1200, height: 850 },
  deviceScaleFactor: SHARPNESS,
  reducedMotion: 'reduce',
};
export const PHONE = { ...WIDE, viewport: { width: 390, height: 850 }, hasTouch: true };
export const FRAME = '.st-frame';
const HEADER = 60; // what covers the top of the window

/** Opens an editor with a file. window.editor is what its view() has returned, so that checks can read its data. */
export async function openEditor(page, tool, file) {
  await page.evaluate(id => {
    const entry = DC.tools.get(id);
    const { view } = entry;
    entry.view = async (...given) => (window.editor = await view.apply(entry, given));
  }, tool);
  await open(page, tool, file);
  await page.waitForFunction(() => window.editor);
  await drawn(page);
  await page.waitForTimeout(250);
}

/** The items on the pages, or the answers in a form. */
export const dataOf = page =>
  page.evaluate(async () => {
    const { items, values } = await window.editor.data();
    const withoutPictures = (key, value) => (key === 'image' ? 'picture' : value);
    return JSON.parse(JSON.stringify(items || values, withoutPictures));
  });

export const choose = (page, name) => page.click(`[data-tool=${name}]`);
export const deselect = page => page.evaluate(() => window.editor.board.select(null));

/** Waits until everything on the page is drawn. */
export async function settle(page) {
  await page.evaluate(() => window.editor.board?.settled());
  await page.waitForTimeout(60);
}

/** Where the page of the document is in the window, after it was scrolled into sight. */
export async function frameOf(page) {
  await page.evaluate(
    ([selector, header]) => {
      const frame = document.querySelector(selector);
      const { top, bottom } = frame.getBoundingClientRect();
      if (top < header || bottom > innerHeight) frame.scrollIntoView({ block: 'center' });
      // Between two pixels, Firefox draws the page up to one pixel away from where it says that it is.
      scrollTo(0, Math.round(scrollY));
    },
    [FRAME, HEADER],
  );
  return page.locator(FRAME).boundingBox();
}

/** A point of the page, given in fractions, in the window. */
export async function pointAt(page, [across, down]) {
  const { x, y, width, height } = await frameOf(page);
  return [x + across * width, y + down * height];
}

/** Draws with the mouse from the first to the last point. */
export async function draw(page, ...points) {
  const { x, y, width, height } = await frameOf(page);
  const places = points.map(([across, down]) => [x + across * width, y + down * height]);
  await page.mouse.move(...places[0]);
  await page.mouse.down();
  for (const place of places.slice(1)) await page.mouse.move(...place, { steps: 5 });
  await page.mouse.up();
}

export const click = async (page, point) => page.mouse.click(...(await pointAt(page, point)));

export async function showPage(page, number) {
  await page.fill('.pe-nav input', String(number));
  await page.press('.pe-nav input', 'Enter');
  await page.waitForFunction(wanted => window.editor.board.page === wanted - 1, number);
  await page.waitForTimeout(150);
}

/** Fails when numbers are not where they should be. */
export function isNear(got, wanted, reach, what) {
  assert.ok(Math.abs(got - wanted) <= reach, `${what}: ${got} instead of ${wanted}`);
}

/** Starts the tool and keeps the new file in the results folder, for the Python check. */
export async function save(page, name) {
  await start(page);
  const bytes = await saved(page);
  writeFileSync(join(results, name + '.pdf'), bytes);
  return bytes;
}

/**
 * Keeps a picture of the page as the editor shows it. A picture can only begin at a whole pixel, so the exact place of
 * the page in it goes into a file next to it.
 */
export async function photograph(page, name) {
  await page.mouse.move(2, 2);
  await settle(page);
  const { x, y, width, height } = await frameOf(page);
  const [left, top] = [Math.floor(x), Math.floor(y)];
  const clip = {
    x: left,
    y: top,
    width: Math.ceil(x + width) - left,
    height: Math.ceil(y + height) - top,
  };
  const path = join(results, name + '.png');
  await page.screenshot({ path, clip });
  const edges = [x - left, y - top, x - left + width, y - top + height];
  writeFileSync(path + '.json', JSON.stringify(edges.map(edge => edge * SHARPNESS)));
}
