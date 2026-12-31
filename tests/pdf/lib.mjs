// What the browser checks of the PDF tools have in common.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { samples } from '../lib/browser.mjs';

const START = '.side .btn.wide';
const PAGE = '.stage .st-frame';

/** Opens a tool with files: names from the samples folder, or what tests/lib/samples.mjs has made. */
export async function open(page, tool, ...files) {
  await page.evaluate(id => (location.hash = '#/' + id), tool);
  await page.waitForFunction(id => DC.currentPage()?.tool.id === id, tool);
  const paths = files.map(file => (typeof file === 'string' ? join(samples, file) : file));
  await page.setInputFiles('main input[type=file]', paths);
}

/** Waits until an editor shows a page of the document. */
export const drawn = page =>
  page.waitForFunction(selector => {
    const canvas = document.querySelector(selector + ' canvas');
    return canvas && canvas.width > 0 && canvas.isConnected;
  }, PAGE);

export const button = (page, name) => page.getByRole('button', { name, exact: true }).first();
export const shows = (page, text) => page.getByText(text).first().waitFor();

/** Moves the pressed mouse from one point of the page shown to another. Points are fractions of the page. */
export async function drag(page, [x0, y0], [x1, y1]) {
  const area = page.locator(PAGE).first();
  await area.scrollIntoViewIfNeeded();
  const box = await area.boundingBox();
  await page.mouse.move(box.x + box.width * x0, box.y + box.height * y0);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * x1, box.y + box.height * y1, { steps: 6 });
  await page.mouse.up();
}

export const start = page => page.click(START);

/** Presses buttons with this in their name and then Start, without giving the page any time in between. */
export const pressAtOnce = (page, ...names) =>
  page.evaluate(
    ([selector, wanted]) => {
      const nameOf = node => node.getAttribute('aria-label') || node.textContent.trim();
      const buttons = [...document.querySelectorAll('main button')];
      for (const name of wanted) buttons.find(node => nameOf(node).includes(name)).click();
      document.querySelector(selector).click();
    },
    [START, names],
  );

/** Chooses a file in an editor and presses Start, again without any time in between. */
export const chooseAtOnce = (page, field, { name, buffer }) =>
  page.evaluate(
    ([selector, label, fileName, bytes]) => {
      const input = document.querySelector('input[type=file][aria-label="' + label + '"]');
      const data = new DataTransfer();
      data.items.add(new File([Uint8Array.from(bytes)], fileName));
      input.files = data.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      document.querySelector(selector).click();
    },
    [START, field, name, [...buffer]],
  );

/** Waits for the first result and returns its bytes. */
export async function saved(page) {
  await page.waitForSelector('.res li');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('.res .btn')]);
  return readFileSync(await download.path());
}

/** What a PDF file holds, read with pdf.js: { pages: [{ text, fields, comments, rotate, box }], bookmarks }. */
export const read = (page, bytes) =>
  page.evaluate(
    async list => {
      const pdf = await DC.pdf.view(Uint8Array.from(list));
      const pages = [];
      for (let number = 1; number <= pdf.numPages; number++) {
        const sheet = await pdf.getPage(number);
        const { items } = await sheet.getTextContent();
        const notes = await sheet.getAnnotations();
        pages.push({
          text: items.map(({ str }) => str).join(' '),
          fields: notes.map(({ fieldValue }) => fieldValue),
          comments: notes.map(({ contentsObj }) => contentsObj?.str),
          rotate: sheet.rotate,
          box: sheet.view,
        });
      }
      const bookmarks = ((await pdf.getOutline()) || []).map(({ title }) => title);
      DC.pdf.close(pdf);
      return { pages, bookmarks };
    },
    [...bytes],
  );

/** The colour [red, green, blue] of a point of the first page. x and y are fractions of the page. */
export const colorAt = (page, bytes, x, y) =>
  page.evaluate(
    async ([list, left, top]) => {
      const pdf = await DC.pdf.view(Uint8Array.from(list));
      const canvas = await DC.pdf.canvas(pdf, 0, { maxSide: 400 });
      DC.pdf.close(pdf);
      const [column, row] = [left * canvas.width, top * canvas.height].map(Math.floor);
      return [...canvas.getContext('2d').getImageData(column, row, 1, 1).data].slice(0, 3);
    },
    [[...bytes], x, y],
  );
