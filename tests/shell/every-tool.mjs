// Uses every tool the way a person does: opens it, chooses files, fills in what it needs, presses the
// button and saves the results. Later tools get what earlier ones made. Whether the results are right
// in every detail is checked in the folders of the tools.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { suite } from '../lib/browser.mjs';
import { file, formPdf, pdf, png } from '../lib/samples.mjs';
import { add, finished, open, run } from './lib.mjs';

const type = (label, text) => page => page.getByLabel(label, { exact: true }).first().fill(text);
const press = label => page => page.getByRole('button', { name: label, exact: true }).click();
const all =
  (...actions) =>
  async page => {
    for (const action of actions) await action(page);
  };

const TEXT = '# Travel costs\n\nThe train to Lahore was 40 minutes late.\n';
const TABLE = 'Name,Amount\nRent,1200\nPhone,45.5\n';

/**
 * What to do with each tool.
 *   files     what it gets: samples or results of the tools before
 *   prepare   what has to be done before the button is pressed
 *   gives     the names of the results
 *   says      text that has to be in the first result
 */
const PLANS = {
  'PDF files': {
    samples: {
      'report.pdf': pdf('First page', 'Second page', 'Third page'),
      'annex.pdf': pdf('Annex'),
      'form.pdf': formPdf('Full name'),
      'photo.png': png(300, 200),
    },
    tools: {
      'merge-pdf': { files: ['report.pdf', 'annex.pdf'], gives: ['report-merged.pdf'] },
      'split-pdf': {
        files: ['report.pdf'],
        prepare: type('Ranges', '1, 2-3'),
        gives: ['report-page-1.pdf', 'report-pages-2-3.pdf'],
      },
      'extract-pages': {
        files: ['report.pdf'],
        prepare: type('Pages', '1,3'),
        gives: ['report-pages-1_3.pdf'],
      },
      'remove-pages': {
        files: ['report.pdf'],
        prepare: type('Pages to remove', '2'),
        gives: ['report-pages-removed.pdf'],
      },
      'organize-pdf': { files: ['report.pdf'], gives: ['report-organised.pdf'] },
      'rotate-pdf': { files: ['report.pdf'], gives: ['report-rotated.pdf'] },
      'crop-pdf': { files: ['report.pdf'], gives: ['report-cropped.pdf'] },
      'pages-per-sheet': { files: ['report.pdf'], gives: ['report-2-per-sheet.pdf'] },
      'resize-pages': { files: ['report.pdf'], gives: ['report-a4.pdf'] },
      'edit-pdf': {
        files: ['report.pdf'],
        prepare: all(press('Rectangle'), page =>
          page.locator('.pe .st-layer').click({ position: { x: 90, y: 120 }, force: true }),
        ),
        gives: ['report-edited.pdf'],
      },
      'sign-pdf': {
        files: ['report.pdf'],
        // The date comes a moment later and moves the button for saving.
        prepare: async page => {
          await page.click('button:has-text("Date")');
          await page.getByLabel('Date looks like').waitFor();
        },
        gives: ['report-signed.pdf'],
      },
      'fill-form': {
        files: ['form.pdf'],
        prepare: type('Full name', 'Amira'),
        gives: ['form-filled.pdf'],
      },
      'watermark-pdf': { files: ['report.pdf'], gives: ['report-watermarked.pdf'] },
      'page-numbers': { files: ['report.pdf'], gives: ['report-numbered.pdf'] },
      'redact-pdf': {
        files: ['report.pdf'],
        prepare: all(type('Words to find', 'First'), press('Mark all')),
        gives: ['report-redacted.pdf'],
      },
      'protect-pdf': {
        files: ['report.pdf'],
        prepare: all(type('Password to open', 'secret'), type('Repeat the password', 'secret')),
        gives: ['report-protected.pdf'],
      },
      'unlock-pdf': {
        files: ['report-protected.pdf'],
        prepare: type('Password', 'secret'),
        gives: ['report-protected-unlocked.pdf'],
      },
      'pdf-metadata': {
        files: ['report.pdf'],
        prepare: type('Title', 'Yearly report'),
        gives: ['report-details.pdf'],
      },
      'repair-pdf': { files: ['report.pdf'], gives: ['report-repaired.pdf'] },
      'compare-pdf': {
        files: ['report.pdf', 'report-edited.pdf'],
        gives: ['report-compared.pdf', 'report-compared.txt'],
      },
      'grayscale-pdf': { files: ['report.pdf'], gives: ['report-grey.pdf'] },
      'compress-pdf': { files: ['report.pdf'], gives: ['report-compressed.pdf'] },
      'image-to-pdf': { files: ['photo.png'], gives: ['photo.pdf'] },
      'extract-images': { files: ['photo.pdf'], gives: ['photo-p1-1.png'] },
      'pdf-to-image': {
        files: ['report.pdf'],
        gives: ['report-1.jpg', 'report-2.jpg', 'report-3.jpg'],
      },
    },
  },
  pictures: {
    samples: { 'photo.png': png(300, 200), 'back.png': png(280, 190) },
    tools: {
      'resize-image': { files: ['photo.png'], gives: ['photo-resized.png'] },
      'crop-image': { files: ['photo.png'], gives: ['photo-cropped.png'] },
      'rotate-image': { files: ['photo.png'], gives: ['photo-rotated.png'] },
      'watermark-image': { files: ['photo.png'], gives: ['photo-watermarked.png'] },
      'photo-editor': {
        files: ['photo.png'],
        prepare: page => page.getByLabel('Filter').selectOption({ index: 1 }),
        gives: ['photo-edited.png'],
      },
      'blur-image': {
        files: ['photo.png'],
        prepare: press('Add a box'),
        gives: ['photo-hidden.png'],
      },
      'remove-background': { files: ['photo.png'], gives: ['photo-no-background.png'] },
      'upscale-image': { files: ['photo.png'], gives: ['photo-2x.png'] },
      'meme-maker': { files: ['photo.png'], gives: ['photo-meme.png'] },
      collage: { files: ['photo.png', 'back.png'], gives: ['collage.jpg'] },
      'compress-image': { files: ['photo.png'], gives: ['photo-compressed.png'] },
      'target-image': { files: ['photo.png'], gives: ['photo-350x450.jpg'] },
      'strip-metadata': { files: ['photo.png'], gives: ['photo-clean.png'] },
      'convert-image': { files: ['photo.png'], gives: ['photo.jpg'] },
      'gif-maker': { files: ['photo.png', 'back.png'], gives: ['animation.gif'] },
      'split-gif': { files: ['animation.gif'], gives: ['animation-1.png', 'animation-2.png'] },
      'id-card-merge': { files: ['photo.png', 'back.png'], gives: ['id-card.pdf'] },
      'passport-photo': { files: ['photo.png'], gives: ['photo-35x45mm.jpg'] },
      'photo-sheet': { files: ['photo.png'], gives: ['photo-sheet.jpg'] },
      'signature-cleaner': { files: ['photo.png'], gives: ['photo-signature.png'] },
    },
  },
  documents: {
    samples: {
      'costs.md': Buffer.from(TEXT),
      'table.csv': Buffer.from(TABLE),
      'page.html': Buffer.from('<h1>Opening hours</h1><p>Every day from 9 to 5.</p>'),
      'report.pdf': pdf('First page', 'Second page'),
      'photo.png': png(300, 200),
    },
    tools: {
      'text-to-word': { files: ['costs.md'], gives: ['costs.docx'] },
      'word-to-text': { files: ['costs.docx'], gives: ['costs.txt'], says: 'train to Lahore' },
      'word-to-pdf': { files: ['costs.docx'], gives: ['costs.pdf'] },
      'pdf-to-word': { files: ['costs.pdf'], gives: ['costs.docx'] },
      'csv-to-excel': { files: ['table.csv'], gives: ['table.xlsx'] },
      'excel-to-csv': { files: ['table.xlsx'], gives: ['table.csv'], says: 'Phone,45.5' },
      'excel-to-pdf': { files: ['table.xlsx'], gives: ['table.pdf'] },
      'pdf-to-excel': { files: ['table.pdf'], gives: ['table.xlsx'] },
      'html-to-pdf': { files: ['page.html'], gives: ['page.pdf'] },
      'pdf-to-powerpoint': { files: ['page.pdf'], gives: ['page.pptx'] },
      'powerpoint-to-pdf': { files: ['page.pptx'], gives: ['page.pdf'] },
      'pdf-to-text': { files: ['page.pdf'], gives: ['page.txt'], says: 'Every day from 9 to 5.' },
      'text-to-pdf': { files: ['costs.md'], gives: ['costs.pdf'] },
      'pdf-to-image': { files: ['costs.pdf'], gives: ['costs-1.jpg'] },
      'image-to-text': { files: ['costs-1.jpg'], gives: ['costs-1.txt'], says: 'train to Lahore' },
      'ocr-pdf': { files: ['costs-1.jpg'], gives: ['costs-1-searchable.pdf'] },
    },
  },
};

const ZIP = 'PK\x03\x04';
const FIRST_BYTES = {
  pdf: '%PDF-1.',
  png: '\x89PNG\r\n\x1a\n',
  jpg: '\xff\xd8\xff',
  gif: 'GIF89a',
  docx: ZIP,
  xlsx: ZIP,
  pptx: ZIP,
};

/** Saves a result the way the browser does it and gives its bytes. */
async function save(page, name) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.click('[aria-label="Save ' + name + '"]'),
  ]);
  assert.equal(download.suggestedFilename(), name);
  return readFileSync(await download.path());
}

/** On a phone the options are below the files, but nobody should have to look for the button. */
async function checkButtonInSight(page) {
  const { y, height } = await page.locator('.side .btn.wide').boundingBox();
  const isInSight = y >= 0 && y + height <= page.viewportSize().height;
  assert.ok(isInSight, `the button is at ${Math.round(y)} and cannot be seen`);
}

async function use(page, tool, { files, prepare, gives, says }, desk) {
  await open(page, tool);
  await add(page, ...files.map(name => file(name, desk[name])));
  await page.evaluate(() => DC.currentPage().opening);
  await page.evaluate(() => scrollTo(0, 0));
  await checkButtonInSight(page);
  await prepare?.(page);
  await run(page);
  await finished(page);
  const names = await page.locator('.res li b').allTextContents();
  if (String(names) !== String(gives)) throw new Error('gives ' + names + ' and not ' + gives);
  assert.doesNotMatch(await page.innerText('main'), /undefined|\bNaN\b|\[object |\bnull\b/);
  for (const name of names) {
    const bytes = await save(page, name);
    const start = FIRST_BYTES[name.split('.').pop()] || '';
    assert.equal(bytes.toString('latin1', 0, start.length), start, name);
    assert.ok(bytes.length > 10, name + ' is empty');
    desk[name] = bytes;
  }
  if (says) assert.ok(desk[gives[0]].toString().includes(says), says + ' is not in ' + gives[0]);
}

suite(check => {
  check('every tool has its turn', async ({ page }) => {
    const planned = new Set(Object.values(PLANS).flatMap(({ tools }) => Object.keys(tools)));
    const existing = await page.evaluate(() => [...DC.tools.keys()]);
    assert.deepEqual([...planned].sort(), existing.sort());
  });
  for (const [title, { samples, tools }] of Object.entries(PLANS)) {
    const useAll = async ({ page }) => {
      const desk = { ...samples };
      const failed = [];
      for (const [tool, plan] of Object.entries(tools))
        await use(page, tool, plan, desk).catch(async error => {
          const message = await page.locator('.messages, #status').allInnerTexts();
          failed.push(tool + ': ' + error.message.slice(0, 300) + ' ' + message);
        });
      assert.deepEqual(failed, []);
    };
    const reducedMotion = 'reduce'; // the page must not be moving when it is clicked
    check('every tool works in a wide window: ' + title, useAll, { reducedMotion });
    check('every tool works on a phone: ' + title, useAll, {
      viewport: { width: 390, height: 780 },
      hasTouch: true,
      reducedMotion,
    });
  }
});
