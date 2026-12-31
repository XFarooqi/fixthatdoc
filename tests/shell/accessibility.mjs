// Looks for accessibility faults with axe: on the start page, in the dialog about the licences and in
// every tool, first empty and then with a file.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { suite } from '../lib/browser.mjs';
import { file, pdf, png } from '../lib/samples.mjs';

const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const RULES = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

const PDF = file('report.pdf', pdf('First page', 'Second page'));
const PICTURE = file('photo.png', png(300, 200));
const TWO_FRAMES =
  'R0lGODlhAQABAIAAAAAAAP///yH5BAAKAAAALAAAAAABAAEAAAICRAEAIfkEAAoAAAAsAAAAAAEAAQAAAgJMAQA7';
const SAMPLES = {
  pdf: [PDF, PDF],
  image: [PICTURE, PICTURE],
  gif: [file('two-frames.gif', Buffer.from(TWO_FRAMES, 'base64'))],
  md: [file('notes.md', Buffer.from('# Notes\n\nSome text.'))],
  html: [file('page.html', Buffer.from('<h1>Page</h1><p>Some text.</p>'))],
  csv: [file('table.csv', Buffer.from('Name,Amount\nRent,1200\n'))],
};

/** What axe finds on the page, one line for each element. */
async function faults(page) {
  const { violations } = await page.evaluate(
    tags => window.axe.run(document, { runOnly: tags }),
    RULES,
  );
  return violations.flatMap(({ id, help, nodes }) =>
    nodes.map(({ html }) => id + ': ' + help + ' ' + html.slice(0, 160)),
  );
}

async function visitEverything({ page }) {
  await page.evaluate(AXE);
  const found = [];
  const look = async place =>
    found.push(...(await faults(page)).map(fault => place + ': ' + fault));

  await look('start page');
  await page.click('footer button');
  await look('about');
  await page.keyboard.press('Escape');

  const tools = await page.evaluate(() =>
    [...DC.tools.values()].map(({ id, accept, min }) => ({ id, accept: [].concat(accept), min })),
  );
  for (const { id, accept, min } of tools) {
    await page.evaluate(tool => (location.hash = '#/' + tool), id);
    await page.waitForFunction(tool => DC.currentPage()?.tool.id === tool, id);
    await look(id);
    const kind = accept.find(name => SAMPLES[name]);
    if (!kind) continue; // Word, Excel and PowerPoint files: their pages have no parts of their own
    await page.setInputFiles('main input[type=file]', SAMPLES[kind].slice(0, Math.max(1, min)));
    await page.waitForSelector('.files li').catch(async () => {
      throw new Error(id + ' refuses the sample: ' + (await page.innerText('.messages')));
    });
    await page.waitForTimeout(400); // previews and editors
    await look(id + ' with a file');
  }
  assert.deepEqual(found, []);
}

// The windows are tall, so that nothing is halfway behind the fixed header or button.
suite(check => {
  check('no accessibility faults in a wide window, light', visitEverything, {
    bypassCSP: true, // to add axe
    colorScheme: 'light',
    viewport: { width: 1200, height: 4000 },
  });
  check('no accessibility faults on a phone, dark', visitEverything, {
    bypassCSP: true,
    colorScheme: 'dark',
    viewport: { width: 390, height: 6000 },
    hasTouch: true,
  });
});
