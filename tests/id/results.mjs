// Results of the ID and passport tools that were wrong once, and the editors that promised something else.
//   node tests/id/results.mjs <browser> <app.html> "" "" [part of a name]
import assert from 'node:assert/strict';
import { suite } from '../lib/browser.mjs';
import { faxPage } from '../lib/fax.mjs';
import { only, runTool } from '../lib/run-tool.mjs';
import { file, png } from '../lib/samples.mjs';
import { add, open } from '../shell/lib.mjs';

/** A red card in printing colours (CMYK), 32 x 20 pixels. No engine in a worker reads it, only the browser. */
const cmykCard = file(
  'cmyk.jpg',
  Buffer.from(
    '/9j/7gAOQWRvYmUAZAAAAAAA/9sAQwANCQoLCggNCwoLDg4NDxMgFRMSEhMnHB4XIC4pMTAuKS0sMzpKPjM2RjcsLUBXQUZM' +
      'TlJTUjI+WmFaUGBKUVJP/8AAFAgAFAAgBEMRAE0RAFkRAEsRAP/EABYAAQEBAAAAAAAAAAAAAAAAAAAGB//EABQQAQAAAAAA' +
      'AAAAAAAAAAAAAAD/2gAOBEMATQBZAEsAAD8A05JJJbAAAAAAAAAAAAAAA//Z',
    'base64',
  ),
);

/** A drawing on nothing: everything outside of the shapes is transparent. */
const drawing = (name, width, height, shapes) =>
  file(
    name,
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${shapes}</svg>`,
    ),
  );

const isRed = ([red, green, blue]) => red > 150 && green < 110 && blue < 110;
const isDark = color => Math.max(...color) < 90;

suite(check => {
  for (const mark of [false, true])
    check(`a card in printing colours, ${mark ? 'with' : 'without'} a watermark`, async test => {
      const options = { mark, text: 'COPY', format: 'jpeg' };
      const acrossThePage = Array.from({ length: 60 }, (_, index) => [1240, index * 58]);
      const cards = [cmykCard, cmykCard];
      const page = only(await runTool(test.page, 'id-card-merge', cards, options, acrossThePage));
      assert.ok(page.colors.filter(isRed).length > 5, `the card is not red: ${page.colors}`);
    });

  check('two small cards are warned about once, and one size is said once', async ({ page }) => {
    const small = ['front.png', 'back.png'].map(name => file(name, png(300, 190)));
    const { notes, results } = await runTool(page, 'id-card-merge', small, {});
    assert.equal(notes.length, 1, notes.join(' | '));
    assert.match(notes[0], /^Both pictures are small .* Choose "Real size" or larger photos\.$/);
    assert.match(results[0].note, /^1 page, cards at [\d.]+ x [\d.]+ mm$/);
    const real = await runTool(page, 'id-card-merge', small, { card: 'real' });
    assert.match(real.notes[0], /^Both .* Use larger photos\.$/);
  });

  check('the passport photo says before whether it has enough pixels', async ({ page }) => {
    await open(page, 'passport-photo');
    await add(page, file('small.png', png(300, 400)));
    await page.getByText('has too few pixels for that and will look soft').waitFor();
    await page.setInputFiles('main input[type=file]', file('large.png', png(700, 900)));
    await page.getByText('Your photo has enough pixels for that.').waitFor();
  });

  check('dark hair stays dark when the background is made white', async ({ page }) => {
    const portrait = drawing(
      'cut-out.svg',
      700,
      900,
      '<rect x="100" y="600" width="500" height="300" fill="#12121a"/>' +
        '<circle cx="350" cy="350" r="200" fill="#d8a888"/>' +
        '<path d="M150 350a200 200 0 0 1 400 0z" fill="#0a0806"/>',
    );
    const [HAIR, COAT, CORNER] = [
      [206, 120],
      [206, 460],
      [4, 4],
    ];
    const options = { white: true };
    const places = [HAIR, COAT, CORNER];
    const photo = only(await runTool(page, 'passport-photo', [portrait], options, places));
    const [hair, coat, corner] = photo.colors;
    assert.ok(isDark(hair), `the hair is ${hair}`);
    assert.ok(isDark(coat), `the coat is ${coat}`);
    assert.ok(Math.min(...corner) > 250, `the background is ${corner}`);
  });

  check('"Lock the shape" keeps the shape of the preset chosen last', async ({ page }) => {
    await open(page, 'passport-photo');
    await add(page, drawing('a.svg', 700, 900, '<rect width="700" height="900" fill="#c96"/>'));
    await page.locator('.st-box').waitFor();
    const preset = page.locator('#o-preset');
    await preset.selectOption('custom');
    await page.getByLabel('Lock the shape').check();
    await preset.selectOption('50.8x50.8');
    await preset.selectOption('custom');
    await page.locator('#o-w').fill('60');
    assert.equal(await page.locator('#o-h').inputValue(), '60');
  });

  check('the signature preview shows as much ink as the result has', async ({ page }) => {
    const pen =
      '<path d="M40 100C120 10 200 190 360 60" stroke="#123" stroke-width="8" fill="none"/>';
    await open(page, 'signature-cleaner');
    await add(page, drawing('signature.svg', 400, 200, pen));
    await page.locator('.stage canvas').waitFor();
    const inkIn = shown =>
      page.evaluate(async isPreview => {
        let picture = document.querySelector('.stage canvas');
        if (!isPreview) {
          const { files } = DC.currentPage();
          const [{ blob }] = await DC.run(
            'signature-cleaner',
            files,
            { trim: false },
            DC.makeCtx(),
          );
          picture = await createImageBitmap(blob);
        }
        const { width, height } = picture;
        const copy = DC.el('canvas', { width, height }).getContext('2d');
        copy.drawImage(picture, 0, 0);
        const { data } = copy.getImageData(0, 0, width, height);
        let inked = 0;
        for (let i = 3; i < data.length; i += 4) if (data[i] > 40) inked++;
        return (inked / (width * height)) * 100;
      }, shown);
    const result = await inkIn(false);
    assert.ok(result > 1 && result < 10, `${result}% of the result is ink`);
    let preview = 0;
    for (let tries = 0; tries < 50 && !preview; tries++) {
      preview = await inkIn(true);
      await page.waitForTimeout(100);
    }
    assert.ok(Math.abs(preview - result) < 1, `${preview}% instead of ${result}%`);
  });

  check('a fax gets the page that it had on paper', async ({ page }) => {
    const { text } = only(await runTool(page, 'image-to-pdf', [faxPage()], {}));
    const [, box] = /\/MediaBox\s*\[([^\]]+)\]/.exec(text);
    const [, , width, height] = box.trim().split(/\s+/);
    const inMillimetres = points => Math.round((points / 72) * 254) / 10;
    assert.deepEqual([inMillimetres(width), inMillimetres(height)], [107.6, 148.3]);
  });

  check('a fax keeps its shape on the page for ID cards', async ({ page }) => {
    const cards = [faxPage(), faxPage()];
    const { note } = only(await runTool(page, 'id-card-merge', cards, { card: 'real' }));
    const [, width, height] = /cards at ([\d.]+) x ([\d.]+) mm/.exec(note).map(Number);
    assert.ok(Math.abs(width / height - 107.6 / 148.3) < 0.01, note);
  });
});
