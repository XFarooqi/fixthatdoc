// A spreadsheet gives the same PDF and the same CSV file, whatever was converted before it. SheetJS and the text engine keep
// things between two files, and a fault there would only show to people who convert many.
//   node tests/office/order.mjs <browser> <app.html> <samples folder> <results folder> [part]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { appUrl, samples, suite } from '../lib/browser.mjs';

const FILES = ['minus.xlsx', 'ticks.xls', 'merged.ods', 'left_out.xlsx', 'areas.xls', 'dates.xlsx'];

/** Runs in the page: { name: [the texts of the PDF with their places, the CSV files] } */
async function convertAll(files) {
  const found = {};
  for (const { name, base64 } of files) {
    const bytes = Uint8Array.from(atob(base64), character => character.charCodeAt(0));
    const file = () => new File([bytes], name);
    const [{ blob }] = await DC.run('excel-to-pdf', [file()], {}, DC.makeCtx());
    const view = await DC.pdf.view(new Uint8Array(await blob.arrayBuffer()), { own: true });
    const texts = [];
    for (let number = 1; number <= view.numPages; number++) {
      const { items } = await (await view.getPage(number)).getTextContent();
      for (const { str, transform } of items)
        texts.push([str, ...transform.map(Math.round)].join());
    }
    DC.pdf.close(view);
    const sheets = await DC.run('excel-to-csv', [file()], {}, DC.makeCtx());
    found[name] = [texts, await Promise.all(sheets.map(sheet => sheet.blob.text()))];
  }
  return found;
}

const files = FILES.map(name => ({
  name,
  base64: readFileSync(join(samples, 'sheets', name)).toString('base64'),
}));

suite(check => {
  check('spreadsheets do not change each other', async ({ page, context }) => {
    const forwards = await page.evaluate(convertAll, files);
    const backwards = await page.evaluate(convertAll, [...files].reverse());
    for (const file of files) {
      const fresh = await context.newPage();
      await fresh.goto(appUrl);
      await fresh.waitForFunction(() => window.DC?.ready);
      const { [file.name]: alone } = await fresh.evaluate(convertAll, [file]);
      await fresh.close();
      assert.ok(alone[0].length && alone[1].length, `${file.name} has no text`);
      assert.deepEqual(forwards[file.name], alone, `${file.name} after the files before it`);
      assert.deepEqual(backwards[file.name], alone, `${file.name} after the files behind it`);
    }
  });
});
