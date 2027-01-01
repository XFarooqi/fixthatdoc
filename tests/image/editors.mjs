// The editors of the picture tools, used the way a person does: several pictures, arrows, fields and boxes.
//   node tests/image/editors.mjs <browser> <app.html> "" "" [part of a name]
import assert from 'node:assert/strict';
import { suite } from '../lib/browser.mjs';
import { mapped, savedPictures } from '../lib/pictures.mjs';
import { file, png } from '../lib/samples.mjs';
import { add, open, run } from '../shell/lib.mjs';

const WIDTH = 200;
const HEIGHT = 150;

const A = mapped('a.png', 40);
const B = mapped('b.png', 120);
const C = mapped('c.png', 200);

const choose = (page, name) => page.getByRole('radio', { name, exact: true }).check();
const next = page => page.getByRole('button', { name: 'Next picture' }).click();
const notes = page => page.locator('.results .msg.warn:visible').allInnerTexts();
/** Waits until the arrows say so and the picture is there. */
async function showsPicture(page, number, of) {
  await page.getByText(`Picture ${number} of ${of}`, { exact: true }).waitFor();
  await page.locator('.st-pic').waitFor();
  await page.waitForFunction(() => !document.querySelector('.st-pic').closest('[inert]'));
}

/** Waits until the box is there, then types where it is. */
async function cut(page, { left, top, width, height }) {
  await page.locator('.st-box').waitFor();
  if (!(await page.getByLabel('Width (px)').isVisible()))
    await page.getByText('Set the frame in numbers').click();
  const numbers = { Width: width, Height: height, Left: left, Top: top };
  for (const [name, value] of Object.entries(numbers)) {
    const field = page.getByLabel(name + ' (px)');
    await field.fill(String(value));
    await field.press('Enter');
  }
}

/** From now on it takes a while until a picture or a logo is there. */
const slowDown = page =>
  page.evaluate(() => {
    for (const name of ['preview', 'logo']) {
      const open = DC.img[name];
      DC.img[name] = async source => {
        await new Promise(resolve => setTimeout(resolve, 700));
        return open(source);
      };
    }
  });

const redLogo = file(
  'logo.png',
  png(40, 40, () => [255, 0, 0]),
);
const chooseLogo = (page, logo) => page.setInputFiles('input[aria-label="Logo picture"]', logo);

/** Opens the watermark tool with one picture, for a logo that covers its middle completely. */
async function openForLogo(page) {
  await open(page, 'watermark-image');
  await add(page, A);
  await choose(page, 'Logo picture');
  await choose(page, 'Once');
  await page.getByLabel('Strength').fill('100');
  await choose(page, 'centre');
}

suite(check => {
  check('every picture keeps its own cut when the list of files changes', async ({ page }) => {
    await open(page, 'crop-image');
    await add(page, A, B);
    await cut(page, { left: 10, top: 20, width: 50, height: 40 });
    await next(page);
    await showsPicture(page, 2, 2);
    await cut(page, { left: 60, top: 70, width: 30, height: 25 });
    await add(page, C);
    await showsPicture(page, 2, 3);
    await page.evaluate(() => DC.currentPage().move(0, 2));
    await run(page);
    const [b, a, ...others] = await savedPictures(page);
    assert.deepEqual(b, { name: 'b-cropped.png', width: 30, height: 25, colors: [[60, 70, 120]] });
    assert.deepEqual(a, { name: 'a-cropped.png', width: 50, height: 40, colors: [[10, 20, 40]] });
    assert.deepEqual(others, []);
    await page.getByRole('button', { name: 'Remove b.png' }).click();
    await showsPicture(page, 1, 2); // "c", which is cut now, because its box is on the screen
    await run(page);
    await page.getByText('c-cropped.png').waitFor();
    assert.deepEqual((await savedPictures(page))[1], a);
  });

  check('a picture that nobody looked at is not cut', async ({ page }) => {
    await open(page, 'crop-image');
    await add(page, A, B);
    await cut(page, { left: 10, top: 20, width: 50, height: 40 });
    await run(page);
    const found = await savedPictures(page);
    assert.deepEqual(
      found.map(({ name }) => name),
      ['a-cropped.png'],
    );
    assert.match((await notes(page)).join(), /"b\.png" is not in the result/);
  });

  check(
    'with a fixed shape all pictures are cut, also the ones not looked at',
    async ({ page }) => {
      await open(page, 'crop-image');
      await add(page, A, B);
      await page.getByLabel('Shape').selectOption('Square 1:1');
      await run(page);
      const sizes = (await savedPictures(page)).map(({ width, height }) => width + ' x ' + height);
      assert.deepEqual(sizes, ['150 x 150', '150 x 150']);
    },
  );

  check('a border goes around the whole picture', async ({ page }) => {
    await open(page, 'target-image');
    await add(page, A);
    await page.getByLabel('Width in pixels').fill('200');
    await page.getByLabel('Height in pixels').fill('200');
    await choose(page, 'Add a border');
    await choose(page, 'PNG');
    await run(page);
    const corners = [
      [0, 25],
      [199, 174],
    ];
    const [{ colors }] = await savedPictures(page, corners);
    assert.deepEqual(colors, [
      [0, 0, 40],
      [199, 149, 40],
    ]);
  });

  check('hidden areas stay with their picture', async ({ page }) => {
    await open(page, 'blur-image');
    await add(page, A, B);
    await page.locator('.st-pic').waitFor();
    await next(page);
    await showsPicture(page, 2, 2);
    await page.getByRole('button', { name: 'Add a box' }).click();
    await page.getByText('1 area hidden').waitFor();
    await add(page, C);
    await page.getByRole('button', { name: 'Remove a.png' }).click();
    await page.getByText('1 area hidden').waitFor();
    await showsPicture(page, 1, 2);
    await run(page);
    const found = await savedPictures(page, [
      [100, 70],
      [10, 10],
    ]);
    assert.equal(found.length, 1);
    assert.equal(found[0].name, 'b-hidden.png');
    assert.deepEqual(found[0].colors, [
      [0, 0, 0],
      [10, 10, 120],
    ]);
  });

  check('the logo and its place stay when a picture is added', async ({ page }) => {
    const logo = file(
      'logo.png',
      png(40, 40, () => [255, 0, 0]),
    );
    await open(page, 'watermark-image');
    await add(page, A);
    await choose(page, 'Logo picture');
    await choose(page, 'Once');
    await page.getByLabel('Strength').fill('100');
    await page.setInputFiles('input[aria-label="Logo picture"]', logo);
    const box = page.locator('.st-box');
    await box.waitFor();
    await box.focus();
    for (let i = 0; i < 10; i++) await page.keyboard.press('ArrowUp');
    const where = await box.getAttribute('style');
    await add(page, B);
    await box.waitFor();
    assert.equal(await box.getAttribute('style'), where);
    await next(page);
    await showsPicture(page, 2, 2);
    assert.equal(await box.getAttribute('style'), where);
    const percent = name => Number(new RegExp(name + ': ([\\d.]+)%').exec(where)[1]) / 100;
    const middle = [
      Math.round((percent('left') + percent('width') / 2) * WIDTH),
      Math.round((percent('top') + percent('height') / 2) * HEIGHT),
    ];
    await run(page);
    const found = await savedPictures(page, [middle]);
    assert.deepEqual(
      found.map(({ colors }) => colors),
      [[[255, 0, 0]], [[255, 0, 0]]],
    );
  });

  check('the mark is where the preview shows it, on every picture', async ({ page }) => {
    await open(page, 'watermark-image');
    await add(page, A, B);
    await choose(page, 'Once');
    const box = page.locator('.st-box');
    await box.waitFor();
    await next(page);
    await showsPicture(page, 2, 2);
    await box.focus();
    for (let i = 0; i < 10; i++) await page.keyboard.press('ArrowUp');
    const where = await box.getAttribute('style');
    await page.getByRole('button', { name: 'Previous picture' }).click();
    await showsPicture(page, 1, 2);
    assert.equal(await box.getAttribute('style'), where);
  });

  check(
    'an option that changes while the next picture loads does not stop it',
    async ({ page }) => {
      await open(page, 'blur-image');
      await add(page, A, B);
      await page.locator('.st-pic').waitFor();
      await page.evaluate(() => {
        const { preview } = DC.img;
        DC.img.preview = async source => {
          await new Promise(resolve => setTimeout(resolve, 600));
          return preview(source);
        };
      });
      await next(page);
      await page.locator('#o-color').fill('#00ff00');
      await page.waitForTimeout(1500);
      await page.getByRole('button', { name: 'Add a box' }).click();
      await run(page);
      const [{ name, colors }] = await savedPictures(page, [[100, 70]]);
      assert.equal(name, 'b-hidden.png');
      assert.deepEqual(colors, [[0, 255, 0]]);
      const shown = await page.evaluate(() => {
        const canvas = document.querySelector('.st-pic');
        return canvas.getContext('2d').getImageData(1, 1, 1, 1).data[2];
      });
      assert.ok(Math.abs(shown - 120) < 4, 'the preview shows another picture: blue is ' + shown);
    },
  );

  check('a tool can start before its first preview is ready', async ({ page }) => {
    await page.evaluate(() => {
      DC.img.preview = () => new Promise(() => {});
    });
    await open(page, 'resize-image');
    await add(page, A);
    await page.getByLabel('Width').fill('100');
    await run(page);
    const [{ width, height }] = await savedPictures(page);
    assert.deepEqual([width, height], [100, 75]);
  });

  // What the user has started has to be in the result, also when Start comes while it is still running.

  check('Start waits for the next picture, so its cut is in the result', async ({ page }) => {
    await open(page, 'crop-image');
    await add(page, A, B);
    await cut(page, { left: 10, top: 20, width: 50, height: 40 });
    await slowDown(page);
    await next(page);
    await run(page);
    const names = (await savedPictures(page)).map(({ name }) => name);
    assert.deepEqual(names, ['a-cropped.png', 'b-cropped.png']);
  });

  check('a number typed while the next picture loads is for that picture', async ({ page }) => {
    await open(page, 'crop-image');
    await add(page, A, B);
    await cut(page, { left: 10, top: 20, width: 50, height: 40 });
    await slowDown(page);
    await next(page);
    const width = page.getByLabel('Width (px)');
    await width.fill('90');
    await width.press('Enter');
    await run(page);
    const [a, b] = await savedPictures(page);
    assert.deepEqual([a.width, a.height, a.colors], [50, 40, [[10, 20, 40]]]);
    assert.deepEqual([b.width, b.height, b.colors[0][2]], [90, 135, 120]);
  });

  check('a box added while the next picture loads is on that picture', async ({ page }) => {
    await open(page, 'blur-image');
    await add(page, A, B);
    await page.locator('.st-pic').waitFor();
    await slowDown(page);
    await next(page);
    await page.getByRole('button', { name: 'Add a box' }).click();
    await run(page);
    const found = await savedPictures(page, [[100, 70]]);
    assert.deepEqual(
      found.map(({ name, colors }) => [name, ...colors]),
      [['b-hidden.png', [0, 0, 0]]],
    );
  });

  check('Start waits for a logo that is still being opened', async ({ page }) => {
    await openForLogo(page);
    await slowDown(page);
    await chooseLogo(page, redLogo);
    await run(page);
    const [{ colors }] = await savedPictures(page, [[WIDTH / 2, HEIGHT / 2]]);
    assert.deepEqual(colors, [[255, 0, 0]]);
  });

  check('a logo is not lost when a picture is added while it is opened', async ({ page }) => {
    await openForLogo(page);
    await slowDown(page);
    await chooseLogo(page, redLogo);
    await add(page, B);
    await run(page);
    const found = await savedPictures(page, [[WIDTH / 2, HEIGHT / 2]]);
    assert.deepEqual(
      found.map(({ colors }) => colors[0]),
      [
        [255, 0, 0],
        [255, 0, 0],
      ],
    );
  });

  check('a logo that cannot be opened stops the run', async ({ page }) => {
    await openForLogo(page);
    await chooseLogo(page, redLogo);
    await page.locator('.st-box').waitFor();
    await slowDown(page);
    await chooseLogo(page, file('broken.png', redLogo.buffer.subarray(0, 40)));
    await run(page);
    await page.locator('.messages').getByText('"broken.png" could not be read').waitFor();
    assert.equal(await page.locator('.res li').count(), 0);
  });

  check('pages are shown once there is a paper size', async ({ page }) => {
    await open(page, 'image-to-pdf');
    await add(page, A, B);
    const pages = page.locator('.pages .pg');
    await page.locator('#o-size').waitFor();
    assert.equal(await pages.count(), 0);
    await page.selectOption('#o-size', 'a4');
    await pages.nth(1).getByText('297 x 210 mm').waitFor();
    await page.selectOption('#o-size', 'original');
    await pages.first().waitFor({ state: 'hidden' });
  });

  check('a photo for a form says that it fits the limit', async ({ page }) => {
    await open(page, 'target-image');
    await add(page, A);
    assert.equal(await page.getByLabel('Width (px)').isVisible(), false);
    await run(page);
    await page.locator('.res').getByText('350 x 450 pixels, fits the limit of 100 KB').waitFor();
    assert.equal(await page.locator('.msg.ok').count(), 0);
  });

  check('the sizes of a single file are shown once, of several for each', async ({ page }) => {
    await open(page, 'compress-image');
    await add(page, A);
    await run(page);
    await page.locator('.msg.ok').getByText('% smaller').waitFor();
    assert.doesNotMatch(await page.locator('.res').innerText(), /% smaller/);
    await add(page, B);
    await run(page);
    await page.locator('.res li').nth(1).waitFor();
    assert.match(await page.locator('.res li').nth(1).innerText(), /% smaller/);
  });

  check('resizing says when the size stays, and when it grows', async ({ page }) => {
    await open(page, 'resize-image');
    await add(page, A);
    await page.getByLabel('Width in pixels').fill(String(WIDTH));
    await page.getByText(`Stays ${WIDTH} x ${HEIGHT} pixels`).waitFor();
    await page.getByLabel('Width in pixels').fill(String(2 * WIDTH));
    await page.getByText('Enlarging adds no detail.').waitFor();
    await run(page);
    await page.locator('.facts').getByText('adds pixels, not detail').waitFor();
    assert.deepEqual(await notes(page), []);
  });

  check('details: dates as people write them, a name only with several files', async ({ page }) => {
    const photo = await page.evaluate(async () => {
      const data = new Uint8ClampedArray(64 * 48 * 4).fill(255);
      const jpeg = await DC.img.job('codecs.jpeg', [{ data, width: 64, height: 48 }, {}]);
      const word = value => [value & 255, value >> 8];
      const long = value => [...word(value & 0xffff), ...word(value >>> 16)];
      const date = [...new TextEncoder().encode('2026:08:14 17:22:10\0')];
      const exif = [
        ...[0x49, 0x49, ...word(42), ...long(8)],
        ...[...word(1), ...word(0x8769), ...word(4), ...long(1), ...long(26), ...long(0)],
        ...[...word(1), ...word(0x9003), ...word(2), ...long(date.length), ...long(44), ...long(0)],
        ...date,
      ];
      const engine = await DC.img.engine();
      const size = { width: 64, height: 48, dpi: 72 };
      return [...engine.jpg.withExif(jpeg, Uint8Array.from(exif), size)];
    });
    await open(page, 'strip-metadata');
    await add(page, file('photo.jpg', Buffer.from(photo)));
    await page.locator('.im-table').getByText('14 August 2026, 17:22', { exact: true }).waitFor();
    const names = page.getByRole('heading', { name: 'photo.jpg' });
    assert.equal(await names.count(), 0);
    await add(page, A);
    await names.waitFor();
  });

  check('converting asks only what the files need', async ({ page }) => {
    const photo = await page.evaluate(async () => {
      const data = new Uint8ClampedArray(64 * 48 * 4).fill(255);
      return [...(await DC.img.job('codecs.jpeg', [{ data, width: 64, height: 48 }, {}]))];
    });
    await open(page, 'convert-image');
    await add(page, file('photo.jpg', Buffer.from(photo)));
    const background = page.getByText('Colour behind transparent areas');
    const width = page.getByLabel('Width in pixels, for SVG files');
    await page.getByLabel('Convert to').waitFor();
    assert.deepEqual([await background.isVisible(), await width.isVisible()], [false, false]);
    await add(page, A);
    await background.waitFor();
    assert.equal(await width.isVisible(), false);
    const drawing = '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"></svg>';
    await add(page, file('a.svg', Buffer.from(drawing)));
    await width.waitFor();
  });

  check('an animation takes seconds, and asks about movement only if there is any', async test => {
    const { page } = test;
    await open(page, 'gif-maker');
    await add(page, A, B);
    await page.getByText('2 frames, 1.0 seconds').waitFor();
    await page.getByLabel('Seconds per picture').fill('0.25');
    await page.getByText('2 frames, 0.5 seconds').waitFor();
    const speed = page.getByLabel('Change the speed of moving pictures too');
    assert.equal(await speed.isVisible(), false);
    await run(page);
    await page.locator('.res').getByText('2 frames, 0.5 seconds').waitFor();
    const [{ name, buffer }] = await page.evaluate(async () => {
      const { files } = DC.currentPage();
      const [{ name: title, blob }] = await DC.run('gif-maker', files, {}, DC.makeCtx());
      return [{ name: title, buffer: [...new Uint8Array(await blob.arrayBuffer())] }];
    });
    await add(page, file(name, Buffer.from(buffer)));
    await speed.waitFor();
  });

  check('the caption follows the size that a form asks for', async ({ page }) => {
    await open(page, 'target-image');
    await add(page, A);
    await page.locator('.st-box').waitFor();
    await page.getByLabel('Width in pixels').fill('120');
    await page.getByText('The box becomes 120 x 450 pixels.').waitFor();
    await page.getByRole('radio', { name: 'Add a border' }).check();
    await page.getByLabel('Height in pixels').fill('90');
    await page.getByText('The box becomes 120 x 90 pixels.').waitFor();
  });
});
