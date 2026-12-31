// What the previews of Watermark and Page numbers tell before anything is saved: the marks as they will be, and which
// letters no font has.
import assert from 'node:assert/strict';
import { suite } from '../lib/browser.mjs';
import { drawn, open, start } from './lib.mjs';

/** Runs in the page: how many pixels of the preview are red, how many dark ones the middle of its foot has, and the message. */
function readPreview() {
  const canvas = document.querySelector('.stage canvas');
  const { width, height } = canvas;
  const { data } = canvas.getContext('2d').getImageData(0, 0, width, height);
  let red = 0;
  let foot = 0;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const [r, g, b] = data.subarray((y * width + x) * 4);
      if (r > 200 && r - g > 20 && r - b > 20) red++;
      if (y > height * 0.9 && Math.abs(x / width - 0.5) < 0.1 && r < 120) foot++;
    }
  const messages = [...document.querySelectorAll('.stage + div .msg')];
  return { red, foot, message: messages.map(node => node.textContent).join(' | ') };
}

/** Waits until the preview is as it should be. When it never is, the error shows what it was in the end. */
async function previewBecomes(page, what, isRight) {
  let preview;
  for (let i = 0; i < 40; i++) {
    preview = await page.evaluate(readPreview);
    if (isRight(preview)) return;
    await page.waitForTimeout(200);
  }
  assert.fail(`${what}: ${JSON.stringify(preview)}`);
}

const hasMark = ({ red, message }) => red > 500 && !message;
const hasOnly = (red, message) => preview =>
  (red ? preview.red > 500 : preview.red === 0) && message.test(preview.message);

async function openWatermark(page) {
  await open(page, 'watermark-pdf', 'twelve.pdf');
  await drawn(page);
  await previewBecomes(page, 'the usual mark', hasMark);
}

await suite(check => {
  check('a watermark without any letter that can be drawn is refused', async ({ page }) => {
    await openWatermark(page);
    await page.fill('#o-text', '机密');
    const reason = /No built-in font has these characters: 机 密.*would not show at all/;
    await previewBecomes(page, 'no mark, and the reason', hasOnly(false, reason));
    await start(page);
    await page
      .locator('.messages')
      .getByText(/would not show at all/)
      .waitFor();
    assert.equal(await page.locator('.res li').count(), 0, 'a file is offered');
  });

  check('letters that a watermark leaves out are named before saving', async ({ page }) => {
    await openWatermark(page);
    await page.fill('#o-text', 'COPY 机密');
    await previewBecomes(page, 'the rest of the mark', hasOnly(true, /left out: 机 密/));
    await page.fill('#o-text', 'COPY');
    await previewBecomes(page, 'the message goes away', hasMark);
  });

  check('a watermark of spaces asks for a text', async ({ page }) => {
    await openWatermark(page);
    await page.fill('#o-text', '\u200b  \u3000');
    const question = /^Type the watermark text first\.$/;
    await previewBecomes(page, 'no mark, and the question', hasOnly(false, question));
  });

  check('a watermark without its picture shows the plain page', async ({ page }) => {
    await openWatermark(page);
    await page.getByRole('radio', { name: 'Custom', exact: true }).check({ force: true });
    await page
      .getByRole('radio', { name: /picture/i })
      .first()
      .check({ force: true });
    await previewBecomes(page, 'the question', hasOnly(false, /Choose a picture/));
  });

  check('letters that a page number leaves out are named before saving', async ({ page }) => {
    await open(page, 'page-numbers', 'twelve.pdf');
    await drawn(page);
    await page.selectOption('#o-style', 'custom');
    await page.fill('#o-template', '机密 {n}');
    const isRight = ({ foot, message }) => foot > 3 && /left out: 机 密/.test(message);
    await previewBecomes(page, 'the number and the letters', isRight);
  });
});
