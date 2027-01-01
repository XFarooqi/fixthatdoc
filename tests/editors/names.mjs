// What screen readers and voice control get from the editors: headings in order, and buttons whose
// name holds the words that are written on them (WCAG 2.5.3).
import { join } from 'node:path';
import { samples, suite } from '../lib/browser.mjs';

const EDITORS = [
  ['edit-pdf', 'plain.pdf'],
  ['sign-pdf', 'plain.pdf'],
  ['fill-form', 'form.pdf'],
];

/** Runs in the page. Returns what is wrong as sentences. */
function problemsOnPage() {
  const problems = [];
  const shown = node => node.getClientRects().length > 0;
  let previous = 1;
  for (const heading of [...document.querySelectorAll('main :is(h1, h2, h3, h4)')].filter(shown)) {
    const level = Number(heading.tagName[1]);
    if (level > previous + 1) problems.push(heading.tagName + ' "' + heading.textContent + '"');
    previous = level;
  }
  const plain = text => text.toLowerCase().replace(/\s+/g, ' ').trim();
  for (const button of document.querySelectorAll('main button[aria-label]')) {
    const visible = plain(button.textContent);
    const name = plain(button.getAttribute('aria-label'));
    if (shown(button) && !/^[×+]?$/.test(visible) && !name.includes(visible))
      problems.push('"' + visible + '" is called "' + name + '"');
  }
  return problems;
}

await suite(check => {
  for (const [tool, file] of EDITORS)
    check(
      tool + ' has headings in order and buttons that are called what they show',
      async test => {
        const { page } = test;
        await page.evaluate(id => (location.hash = '#/' + id), tool);
        await page.setInputFiles('main input[type=file]', join(samples, file));
        await page.locator('.pe-panel, .pf-list').first().waitFor();
        await page.locator('.st-pic').first().waitFor();
        const problems = await page.evaluate(problemsOnPage);
        if (problems.length) throw new Error(problems.join('; '));
      },
    );
});
