// Checks that the PDF editors keep everything when their page is left and opened again with Back.
//   node tests/pdf/back.mjs <browser> <app.html>
import assert from 'node:assert/strict';
import { suite } from '../lib/browser.mjs';
import { file, pdf } from '../lib/samples.mjs';
import { button, drag, drawn, open, read, saved, start } from './lib.mjs';

const LINES = Array.from({ length: 24 }, (_, i) => 'This is page number ' + (i + 1));
const document = () => file('report.pdf', pdf(...LINES));

/** One page with a text field and a tick box. */
function form() {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [5 0 R 6 0 R] /DA (/Helv 12 Tf 0 g) /DR << /Font << /Helv 3 0 R >> >> >> >>',
    '<< /Type /Pages /Count 1 /Kids [4 0 R] >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Annots [5 0 R 6 0 R] >>',
    '<< /Type /Annot /Subtype /Widget /FT /Tx /T (name) /TU (Name) /F 4 /P 4 0 R /Rect [60 700 300 724] >>',
    '<< /Type /Annot /Subtype /Widget /FT /Btn /T (agree) /TU (Agree) /F 4 /P 4 0 R /Rect [60 660 76 676] >>',
  ];
  const body = objects.map((object, i) => i + 1 + ' 0 obj\n' + object + '\nendobj\n').join('');
  // Without a table of objects on purpose: the app has to find them itself.
  return file(
    'form.pdf',
    Buffer.from('%PDF-1.7\n' + body + 'trailer\n<< /Size 7 /Root 1 0 R >>\n%%EOF\n', 'latin1'),
  );
}

/* What a person does in each editor, what must be there after coming back, and what must be in the result. */
const EDITORS = {
  'edit-pdf': {
    sample: document,
    ready: drawn,
    async change(page) {
      await button(page, 'Text').click();
      await drag(page, [0.2, 0.3], [0.7, 0.36]);
      await page.locator('.pe-panel textarea').fill('Added by hand');
      await button(page, 'Next page').click();
      await page.waitForFunction(
        () => document.querySelector('[aria-label="Page number"]').value === '2',
      );
      await button(page, 'Rectangle').click();
      await drag(page, [0.3, 0.4], [0.6, 0.5]);
    },
    async kept(page) {
      assert.equal(await page.getByLabel('Page number').inputValue(), '2');
      assert.equal(await page.locator('.st-box').count(), 1);
      await button(page, 'Previous page').click();
      await page.waitForSelector('.st-box.t-text canvas');
    },
    check: pages => assert.match(pages[0].text, /This is page number 1.*Added by hand/),
  },
  'sign-pdf': {
    sample: document,
    ready: drawn,
    async change(page) {
      await page.locator('.ps-card, .ps-marks button').first().waitFor();
      await page.getByRole('button', { name: /date/i }).first().click();
      await page.waitForSelector('.st-box canvas');
    },
    async kept(page) {
      await page.waitForSelector('.st-box canvas');
      assert.equal(await page.locator('.st-box').count(), 1);
    },
    check: pages => assert.match(pages[0].text, /This is page number 1.*\d{4}/),
  },
  'fill-form': {
    sample: form,
    ready: drawn,
    async change(page) {
      await page.locator('.pf-in[data-field=name]').fill('Sana Malik');
      await page.locator('.pf-in[data-field=agree]').check();
    },
    async kept(page) {
      assert.equal(await page.locator('.pf-in[data-field=name]').inputValue(), 'Sana Malik');
      assert.equal(await page.locator('.pf-in[data-field=agree]').isChecked(), true);
    },
    check: pages => assert.deepEqual(pages[0].fields, ['Sana Malik', 'Yes']),
  },
  'redact-pdf': {
    sample: document,
    ready: drawn,
    async change(page) {
      await page.getByLabel('Words to find').fill('number 3');
      await button(page, 'Mark all').click();
      await page.waitForFunction(
        () => document.querySelector('[aria-label="Page number"]').value === '3',
      );
      await page.waitForSelector('.st-box.black');
    },
    async kept(page) {
      assert.equal(await page.getByLabel('Page number').inputValue(), '3');
      assert.equal(await page.locator('.st-box.black').count(), 1);
    },
    check(pages) {
      assert.match(pages[1].text, /number 2$/);
      assert.match(pages[2].text, /^This is page\s*$/);
    },
  },
  'organize-pdf': {
    sample: document,
    ready: page => page.waitForSelector('.pg .pic canvas'),
    async change(page) {
      await page.locator('.pg').nth(1).getByRole('button', { name: 'Delete' }).click();
      await page.locator('.pg').nth(0).getByRole('button', { name: 'Turn right' }).click();
    },
    async kept(page) {
      assert.equal(await page.locator('.pg').count(), LINES.length - 1);
      await page.waitForFunction(() => {
        const inSight = [...document.querySelectorAll('.pg')].filter(card => {
          const { top, bottom } = card.getBoundingClientRect();
          return bottom > 0 && top < innerHeight;
        });
        return inSight.length && inSight.every(card => card.querySelector('canvas')?.width > 0);
      });
    },
    check(pages) {
      assert.equal(pages.length, LINES.length - 1);
      assert.equal(pages[0].rotate, 90);
      assert.match(pages[1].text, /number 3$/);
    },
  },
};

/** Goes to the start page, uses another tool for a while and comes back. */
async function leaveAndReturn(page, pause) {
  await page.click('.back');
  await page.waitForSelector('h1:has-text("What is wrong")');
  await page.keyboard.press('Delete');
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(pause);
  await page.goBack();
  await page.waitForSelector('.files li');
}

async function result(page) {
  await start(page);
  const { pages } = await read(page, await saved(page));
  return pages;
}

suite(check => {
  for (const [tool, editor] of Object.entries(EDITORS)) {
    check(tool + ' keeps its changes', async ({ page }) => {
      await open(page, tool, editor.sample());
      await editor.ready(page);
      await editor.change(page);
      await leaveAndReturn(page, 700);
      await editor.kept(page);
      editor.check(await result(page));
    });

    check(tool + ' is left while it loads', async ({ page }) => {
      await open(page, tool, editor.sample());
      await page.waitForSelector('.files li');
      await leaveAndReturn(page, 0);
      await editor.ready(page);
      await editor.change(page);
      editor.check(await result(page));
    });

    check(tool + ' finishes loading while it is away', async ({ page }) => {
      await open(page, tool, editor.sample());
      await page.waitForSelector('.files li');
      await leaveAndReturn(page, 2500);
      await editor.ready(page);
      await editor.change(page);
      await leaveAndReturn(page, 0);
      await editor.kept(page);
      editor.check(await result(page));
    });
  }
});
