// The editors of the ID card and passport photo tools, used the way a person does.
//   node tests/id/editors.mjs <browser> <app.html> "" "" [part of a name]
import assert from 'node:assert/strict';
import { suite } from '../lib/browser.mjs';
import { mapped, savedFiles } from '../lib/pictures.mjs';
import { add, open, run } from '../shell/lib.mjs';

const FRONT = 40;
const BACK = 120;
const front = mapped('front.png', FRONT);
const back = mapped('back.png', BACK);

/** The cards on a saved page, from top to bottom: the colours in their corners. */
const cardsOn = (page, buffer) =>
  page.evaluate(
    async bytes => {
      const bitmap = await createImageBitmap(new Blob([Uint8Array.from(bytes)]));
      const { width, height } = bitmap;
      const pen = DC.el('canvas', { width, height }).getContext('2d');
      pen.drawImage(bitmap, 0, 0);
      const { data } = pen.getImageData(0, 0, width, height);
      const colorAt = (x, y) => [...data.slice((y * width + x) * 4, (y * width + x) * 4 + 3)];
      const isPaper = (x, y) => colorAt(x, y).every(value => value > 245);
      const middle = Math.round(width / 2);
      const cards = [];
      for (let y = 1; y < height; y++) {
        if (isPaper(middle, y - 1) && !isPaper(middle, y)) cards.push({ top: y });
        if (!isPaper(middle, y - 1) && isPaper(middle, y)) cards.at(-1).bottom = y - 1;
      }
      const INSIDE = 6; // pixels from the edge, where the colours of the paper do not reach
      return cards.map(({ top, bottom }) => {
        const row = Math.round((top + bottom) / 2);
        let left = middle;
        let right = middle;
        while (!isPaper(left - 1, row)) left--;
        while (!isPaper(right + 1, row)) right++;
        return {
          topLeft: colorAt(left + INSIDE, top + INSIDE),
          bottomRight: colorAt(right - INSIDE, bottom - INSIDE),
        };
      });
    },
    [...buffer],
  );

/** Fails when a colour is not what the picture has at this place: red is the column, green the row. */
function isPlace(color, [column, row, blue], what) {
  const isNear = Math.abs(color[0] - column) < 8 && Math.abs(color[1] - row) < 8;
  assert.ok(isNear && Math.abs(color[2] - blue) < 8, `${what} shows ${color}`);
}

/** Drags the top left corner of a crop box by a part of the picture. */
async function dragCorner(page, index, partX, partY) {
  const picture = await page.locator('.st-frame').nth(index).boundingBox();
  const corner = page.locator('.st-h.nw').nth(index);
  await corner.scrollIntoViewIfNeeded();
  const { x, y, width, height } = await corner.boundingBox();
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(
    x + width / 2 + picture.width * partX,
    y + height / 2 + picture.height * partY,
    { steps: 4 },
  );
  await page.mouse.up();
}

/** Previews and files take this long from now on. */
const slowDown = (page, milliseconds) =>
  page.evaluate(time => {
    const wait = () => new Promise(resolve => setTimeout(resolve, time));
    const { preview } = DC.img;
    DC.img.preview = async source => {
      await wait();
      return preview(source);
    };
    const { from } = DC.Src;
    DC.Src.from = async file => {
      await wait();
      return from.call(DC.Src, file);
    };
  }, milliseconds);

async function openCards(page, ...files) {
  await open(page, 'id-card-merge');
  await add(page, ...files);
  await page.getByRole('radio', { name: 'JPG', exact: true }).check();
}

suite(check => {
  check('each card keeps its cut when front and back change places', async ({ page }) => {
    await openCards(page, front, back);
    await page.locator('.st-h.nw').nth(1).waitFor();
    await dragCorner(page, 0, 0.5, 0.4);
    await slowDown(page, 700);
    await page.getByRole('button', { name: 'Move front.png down' }).click();
    await run(page); // while the previews are loading
    const [{ name, buffer }] = await savedFiles(page);
    assert.equal(name, 'id-card.jpg');
    const [first, second, ...others] = await cardsOn(page, buffer);
    assert.deepEqual(others, []);
    isPlace(first.topLeft, [0, 0, BACK], 'the back, top left,');
    isPlace(first.bottomRight, [199, 149, BACK], 'the back, bottom right,');
    isPlace(second.topLeft, [100, 60, FRONT], 'the front, top left,');
    isPlace(second.bottomRight, [199, 149, FRONT], 'the front, bottom right,');
  });

  check('the back can be added while the front is still being read', async ({ page }) => {
    await open(page, 'id-card-merge');
    await slowDown(page, 700);
    const input = page.locator('main input[type=file]');
    await input.setInputFiles([front]);
    await input.setInputFiles([back]);
    await page.getByRole('button', { name: 'Create page' }).waitFor();
    await page.getByRole('radio', { name: 'JPG', exact: true }).check();
    await run(page); // while the back is being read
    const [{ buffer }] = await savedFiles(page);
    const cards = await cardsOn(page, buffer);
    assert.deepEqual(
      cards.map(({ topLeft }) => (topLeft[2] < (FRONT + BACK) / 2 ? 'front' : 'back')),
      ['front', 'back'],
    );
  });
});
