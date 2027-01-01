// Fill form: the fields on the page and those in the list are the same answers, and what the page shows is saved.
import assert from 'node:assert/strict';
import { suite } from '../lib/browser.mjs';
import { open, start } from '../pdf/lib.mjs';
import { dataOf, openEditor, photograph, save, WIDE } from './lib.mjs';

const UNKNOWN = '\ue123'; // a character that no font has

const onPage = name => `.pf-in[data-field="${name}"]`;
const inList = (page, label) => page.locator('.pf-list').getByLabel(label, { exact: true });

/** Waits until all answers are drawn on the page. */
async function isDrawn(page) {
  await page.waitForTimeout(100);
  await page.waitForFunction(() => !document.querySelector('.pf-in.wait'));
}

/** The fields cover the page, which shows the same answers. The file has only those of the page. */
async function photographPage(page, name) {
  await isDrawn(page);
  await page.evaluate(() => {
    document.activeElement.blur();
    for (const field of document.querySelectorAll('.pf-in')) field.style.visibility = 'hidden';
  });
  await photograph(page, name);
}

await suite(check => {
  check(
    'the page and the list have the same answers, and the file shows them',
    async ({ page }) => {
      await openEditor(page, 'fill-form', 'form.pdf');
      await page.fill(onPage('person.name'), 'Sample Person');
      assert.equal(await inList(page, 'Your full name').inputValue(), 'Sample Person');
      await inList(page, 'postcode').fill('54000');
      assert.equal(await page.inputValue(onPage('postcode')), '54000');
      await inList(page, 'remarks').fill(
        'First line\nand a second one that is long enough to wrap in the box on the page, twice if needed',
      );
      await inList(page, 'account').fill('12345678');
      await inList(page, 'total').fill('99.50');
      await page.check(onPage('news'));
      assert.ok(await inList(page, 'news').isChecked(), 'the box in the list');
      await inList(page, 'green').check();
      await page.locator(onPage('member')).nth(1).check();
      assert.ok(await inList(page, 'No').isChecked(), 'the second box with the same name');
      await inList(page, 'city').selectOption({ label: 'Karachi' });
      await inList(page, 'title').fill('Dr');
      await inList(page, 'days').selectOption(['Tue', 'Wed']);
      const { member, colour, city, days } = await dataOf(page);
      assert.deepEqual([member, colour, city, days], ['No', 'green', 'KHI', ['Tue', 'Wed']]);
      await photographPage(page, 'form-1');

      await inList(page, 'side').focus(); // brings its page
      await page
        .locator('.pe .pdf-bar')
        .getByText(/Page 2/)
        .waitFor();
      await inList(page, 'side').fill('Sideways');
      await inList(page, 'upright').fill('Upright');
      await photographPage(page, 'form-2');

      await page.click('[aria-label="Next page"]');
      await page.fill(onPage('offset'), 'Offset page');
      await photographPage(page, 'form-3');
      await save(page, 'form');

      await page.click('.pe .btn:has-text("Undo all my entries")');
      assert.deepEqual(await dataOf(page), {});
    },
    WIDE,
  );

  check(
    'limits of a field hold while typing',
    async ({ page }) => {
      await openEditor(page, 'fill-form', 'form.pdf');
      await page.fill(onPage('postcode'), '54000');
      await page.click(onPage('postcode'));
      await page.keyboard.press('End');
      await page.keyboard.type('99');
      assert.equal(await page.inputValue(onPage('postcode')), '54000');
      assert.ok(await page.isDisabled(onPage('office')), 'a field that is read only, on the page');
      assert.ok(await inList(page, 'office').isDisabled(), 'and in the list');
    },
    WIDE,
  );

  check(
    'a field says how full it is once little space is left',
    async ({ page }) => {
      await openEditor(page, 'fill-form', 'form.pdf');
      const list = page.locator('.pf-list');
      assert.doesNotMatch(await list.innerText(), /characters/);
      await inList(page, 'account').fill('1234567890');
      await list.getByText('10 of 12 characters').waitFor();
      await page.fill(onPage('account'), '123');
      await list.getByText(/of 12 characters/).waitFor({ state: 'detached' });
    },
    WIDE,
  );

  check(
    'a letter that no font has is reported with its field and refused on saving',
    async ({ page }) => {
      await openEditor(page, 'fill-form', 'form.pdf');
      const warning = page.locator('.pe .msg.warn');
      await page.fill(onPage('person.name'), 'odd ' + UNKNOWN);
      await warning.getByText(/Your full name.*no built-in font/).waitFor();
      assert.equal(await page.locator('.pf-in.wait').count(), 1, 'fields that wait');
      await page.fill(onPage('person.name'), '');
      await isDrawn(page);
      await warning.waitFor({ state: 'hidden' });

      await inList(page, 'side').fill('odd ' + UNKNOWN);
      await warning.waitFor();
      const isLandscape = await page.evaluate(() => {
        const { width, height } = document.querySelector('.st-frame .st-pic');
        return width > height;
      });
      assert.ok(isLandscape, 'page 2 is not shown, because its answer cannot be drawn');
      await start(page);
      await page
        .locator('.msg.bad')
        .getByText(/no built-in font/)
        .waitFor();
    },
    WIDE,
  );

  for (const [what, file, message] of [
    ['a file without fields', 'plain.pdf', /no form fields/],
    ['a form that only Adobe can read', 'only-xfa.pdf', /Adobe XFA/],
  ])
    check(`${what} gets a clear message`, async ({ page }) => {
      await open(page, 'fill-form', file);
      await page.locator('.msg.bad').getByText(message).waitFor();
    });
});
