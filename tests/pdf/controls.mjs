// Presses every button, switch and menu entry of every PDF tool, in a window as narrow as a phone, and reports
// whatever throws or makes the page too wide. The main button is left to tests/shell/every-tool.mjs.
import assert from 'node:assert/strict';
import { suite } from '../lib/browser.mjs';
import { open } from './lib.mjs';

const PHONE = { viewport: { width: 390, height: 844 } };
const MOST = 150; // controls of one tool
const TOOLS = {
  'compare-pdf': ['twelve.pdf', 'twelve-new.pdf'],
  'compress-pdf': ['twelve.pdf'],
  'crop-pdf': ['twelve.pdf'],
  'extract-images': ['twelve.pdf'],
  'extract-pages': ['twelve.pdf'],
  'grayscale-pdf': ['twelve.pdf'],
  'merge-pdf': ['twelve.pdf', 'annex.pdf'],
  'organize-pdf': ['twelve.pdf'],
  'page-numbers': ['twelve.pdf'],
  'pages-per-sheet': ['twelve.pdf'],
  'pdf-metadata': ['extras.pdf'],
  'pdf-to-image': ['twelve.pdf'],
  'protect-pdf': ['twelve.pdf'],
  'redact-pdf': ['twelve.pdf'],
  'remove-pages': ['twelve.pdf'],
  'repair-pdf': ['twelve.pdf'],
  'resize-pages': ['twelve.pdf'],
  'rotate-pdf': ['twelve.pdf'],
  'split-pdf': ['twelve.pdf'],
  'unlock-pdf': ['lock-aes-256.pdf'],
  'watermark-pdf': ['twelve.pdf'],
};
const NOTHING_TO_PRESS = ['extract-images', 'grayscale-pdf', 'repair-pdf'];

/**
 * Runs in the page. Uses the first control that is not in the list of names yet, and returns its name, or null when all
 * had their turn. One control can bring others, so the page is searched again every time.
 */
function useNextControl(used) {
  const isLeftOut = /^(Change file|Add files|Remove all|Remove .*\.pdf|Choose)/;
  const isShown = node => node && node.getClientRects().length > 0;
  const nameOf = node =>
    (node.ariaLabel || node.textContent || node.labels?.[0]?.textContent || node.id).trim();
  const kinds = ['summary', 'button', 'input[type=radio]', 'input[type=checkbox]', 'select'];
  for (const node of document.querySelectorAll(kinds.map(kind => 'main ' + kind).join())) {
    const name = nameOf(node);
    if (node.disabled || node.matches('.wide, .res *') || isLeftOut.test(name)) continue;
    if (!isShown(node) && !isShown(node.labels?.[0])) continue;
    const isMenu = node.tagName === 'SELECT';
    for (const value of isMenu ? [...node.options].map(option => option.value) : ['']) {
      const entry = `${node.type} "${isMenu ? node.id : name.slice(0, 60)}" ${value}`;
      if (used.includes(entry)) continue;
      if (isMenu) {
        node.value = value;
        for (const type of ['input', 'change'])
          node.dispatchEvent(new Event(type, { bubbles: true }));
      } else node.click();
      return entry;
    }
  }
  return null;
}

async function useAllControls(page, problems) {
  const used = [];
  while (used.length < MOST) {
    const entry = await page.evaluate(useNextControl, used);
    if (!entry) return used;
    used.push(entry);
    await page.waitForTimeout(80);
    assert.deepEqual(problems, [], 'after ' + entry);
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    assert.ok(width <= PHONE.viewport.width, `the page is ${width} pixels wide after ${entry}`);
  }
  throw new Error(`more than ${MOST} controls: ${used.slice(-3)}`);
}

await suite(check => {
  for (const [tool, files] of Object.entries(TOOLS))
    check(
      tool + ' takes every control',
      async ({ page, problems }) => {
        await open(page, tool, ...files);
        await page.locator('.side .btn.wide').waitFor();
        // Previews bring controls of their own, and on a slow computer they take a while.
        await page.evaluate(() => DC.currentPage().opening);
        await page.waitForTimeout(100);
        const used = await useAllControls(page, problems);
        assert.ok(used.length || NOTHING_TO_PRESS.includes(tool), 'no controls');
      },
      PHONE,
    );
  check('the list has every PDF tool that is not an editor', async ({ page }) => {
    const wanted = await page.evaluate(() =>
      [...DC.tools.values()].filter(({ cat }) => cat === 'pdf').map(({ id }) => id),
    );
    const editors = ['edit-pdf', 'fill-form', 'sign-pdf', 'image-to-pdf'];
    const missing = wanted.filter(id => !TOOLS[id] && !editors.includes(id));
    assert.deepEqual(missing, []);
  });
});
