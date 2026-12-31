// The text that tools draw on PDF pages, for example a watermark: its measures, its line breaks, and the letters that no
// built-in font has. How the letters look is checked with the PDF tools.
//   node tests/office/text.mjs <browser> <app.html> <samples folder> <results folder> [part]
import assert from 'node:assert/strict';
import { suite } from '../lib/browser.mjs';

const ARABIC = 'عقد تقديم خدمات رقم 2026 مع Microsoft 365';
const LONG =
  'يشمل النطاق إعداد نظام Microsoft 365 لعدد 120 مستخدما. Microsoft Teams هو جزء من الاتفاق، ويجب تدريب الموظفين خلال 30 يوما من التوقيع.';
const MARKS = /[\u200e\u200f]/g;

/** Runs in the page: window.startText() gives a new PDF file with one page, and the text engine for it. */
function addStart() {
  window.startText = async () => {
    const { PDFDocument } = await DC.pdf.lib();
    const doc = await PDFDocument.create();
    const text = await DC.text.engine(doc);
    return { doc, text, paper: doc.addPage([595, 842]) };
  };
}

/** Runs use(words) in the page, where startText() can be called. */
async function inPage(page, use, words) {
  await page.evaluate(addStart);
  return page.evaluate(use, words);
}

suite(check => {
  check('a width grows with the size, and bold letters are wider', async ({ page }) => {
    const [small, large, bold, nothing] = await inPage(
      page,
      async words => {
        const { text } = await window.startText();
        return [
          text.measure(words, { size: 10 }).width,
          text.measure(words, { size: 20 }).width,
          text.measure(words, { size: 20, bold: true }).width,
          text.measure('', { size: 10 }).width,
        ];
      },
      ARABIC,
    );
    assert.ok(small > 50, `the width is ${small}`);
    assert.ok(Math.abs(large - 2 * small) < 0.01, `${large} is not twice ${small}`);
    assert.ok(bold > large, `bold: ${bold}, normal: ${large}`);
    assert.equal(nothing, 0);
  });

  check('lines are broken so that they fit, and no word is lost', async ({ page }) => {
    const { lines, widths } = await inPage(
      page,
      async words => {
        const { text } = await window.startText();
        const broken = text.wrap(words, 200, { size: 12 });
        return {
          lines: broken,
          widths: broken.map(line => text.measure(line, { size: 12 }).width),
        };
      },
      LONG,
    );
    assert.ok(lines.length > 2, `${lines.length} lines`);
    assert.ok(Math.max(...widths) <= 200.5, `the widths are ${widths}`);
    assert.equal(lines.join(' ').replace(MARKS, '').replace(/\s+/g, ' '), LONG);
  });

  check('a word that is too long is broken, and empty lines stay', async ({ page }) => {
    const [word, lines] = await inPage(page, async () => {
      const { text } = await window.startText();
      return [text.wrap('x'.repeat(90), 100, { size: 12 }), text.wrap('a\n\nb', 100, { size: 12 })];
    });
    assert.ok(word.length > 1);
    assert.equal(word.join(''), 'x'.repeat(90));
    assert.deepEqual(lines, ['a', '', 'b']);
  });

  check('letters that no built-in font has are named', async ({ page }) => {
    const missing = await inPage(page, async () => {
      const { text, paper } = await window.startText();
      text.draw(paper, 'After ژ ڑ ٹ', { x: 50, y: 700, size: 12 });
      const before = [...text.missing];
      text.measure('a漢b', { size: 10 });
      return { before, after: [...text.missing] };
    });
    assert.deepEqual(missing, { before: [], after: ['漢'] });
  });

  check('text can still be drawn after the fonts were written', async ({ page }) => {
    const pages = await inPage(page, async () => {
      const { text, paper, doc } = await window.startText();
      text.draw(paper, 'first', { x: 50, y: 700, size: 12 });
      await text.finish();
      text.draw(paper, 'second', { x: 50, y: 600, size: 12 });
      await text.finish();
      const view = await DC.pdf.view(await doc.save(), { own: true });
      const { items } = await (await view.getPage(1)).getTextContent();
      DC.pdf.close(view);
      return items.map(item => item.str).filter(Boolean);
    });
    assert.deepEqual(pages, ['first', 'second']);
  });
});
