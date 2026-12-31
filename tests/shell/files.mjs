// Adding files: choosing, dropping, pasting, order, and what is said about files that do not fit.
//   node tests/shell/files.mjs <browser> <app.html> - - [part of a check's name]
import assert from 'node:assert/strict';
import { suite } from '../lib/browser.mjs';
import { file } from '../lib/samples.mjs';
import {
  add,
  declareFake,
  document,
  drop,
  finished,
  focused,
  heard,
  message,
  names,
  open,
  photo,
  release,
  run,
} from './lib.mjs';

const SONG = Buffer.from([1, 0, 2, 0]);

suite(check => {
  check('files are checked before they are added', async ({ page }) => {
    await open(page, 'merge-pdf');
    await add(page, document(), file('empty.pdf', Buffer.alloc(0)), file('song.mp3', SONG));
    assert.deepEqual(await names(page), ['report.pdf']);
    assert.match(
      await message(page),
      /"empty.pdf" is empty[^]*"song.mp3" is not a file this tool can read/,
    );
  });

  check('of many files that do not fit, only the first are named', async ({ page }) => {
    await open(page, 'merge-pdf');
    const songs = Array.from({ length: 14 }, (_, i) => file('song' + i + '.mp3', SONG));
    await add(page, ...songs, document());
    const lines = (await message(page)).split('\n').filter(line => line.trim());
    assert.equal(lines.length, 11);
    assert.equal(lines.at(-1), '4 more files could not be added.');
  });

  check('a tool for one file says which file it took', async ({ page }) => {
    await open(page, 'split-pdf');
    await drop(page, [document('a.pdf'), document('b.pdf')]);
    await page.waitForSelector('.files li');
    assert.deepEqual(await names(page), ['a.pdf']);
    assert.match(await message(page), /one file at a time, so only "a.pdf" was added/);
  });

  check('a file too many changes nothing', async ({ page }) => {
    await declareFake(page, { max: 2 });
    await open(page, 'fake');
    await add(page, photo('a.png'), photo('b.png'));
    await run(page);
    await finished(page);
    const views = () => page.evaluate(() => window.calls.view);
    const before = await views();
    await drop(page, [photo('c.png')]);
    await page.waitForSelector('.msg:has-text("takes up to 2 files")');
    assert.deepEqual(await names(page), ['a.png', 'b.png']);
    assert.equal(await views(), before, 'the editor was started again');
    assert.equal(await page.getByText('You changed something').isVisible(), false);
  });

  check('a new file does not replace unsaved changes without asking', async ({ page }) => {
    await declareFake(page, { max: 1 });
    await open(page, 'fake');
    await add(page, photo('old.png'));
    await page.click('text=Change something');
    await drop(page, [photo('new.png')]);
    await page.click('dialog button:has-text("Keep the old one")');
    assert.deepEqual(await names(page), ['old.png']);
    await drop(page, [photo('new.png')]);
    await page.click('dialog button:has-text("Replace")');
    await page.waitForSelector('.files b:has-text("new.png")');
    await drop(page, [photo('newer.png')]); // nothing was changed since, so there is nothing to ask
    await page.waitForSelector('.files b:has-text("newer.png")');
  });

  check('order, removing and the keyboard focus', async ({ page }) => {
    await open(page, 'merge-pdf');
    await add(page, document('p10.pdf'), document('p2.pdf'), document('p1.pdf'));
    await page.click('text=Sort by name');
    assert.deepEqual(await names(page), ['p1.pdf', 'p2.pdf', 'p10.pdf']);
    await page.click('[aria-label="Move p1.pdf down"]');
    assert.deepEqual(await names(page), ['p2.pdf', 'p1.pdf', 'p10.pdf']);
    assert.equal(await focused(page), 'Move p1.pdf down');
    await page.keyboard.press('Enter');
    assert.deepEqual(await names(page), ['p2.pdf', 'p10.pdf', 'p1.pdf']);
    assert.equal(await focused(page), 'Move p1.pdf up'); // there is no way further down
    await page.click('[aria-label="Remove p2.pdf"]');
    assert.equal(await focused(page), 'Remove p10.pdf');
    await page.click('text=Remove all');
    assert.equal(await focused(page), 'Choose files');
  });

  check('dragging changes the order', async ({ page }) => {
    await open(page, 'merge-pdf');
    await add(page, document('a.pdf'), document('b.pdf'), document('c.pdf'));
    await page.locator('.files li').nth(0).dragTo(page.locator('.files li').nth(2));
    assert.deepEqual(await names(page), ['b.pdf', 'c.pdf', 'a.pdf']);
  });

  check('files dropped on the start page find their tools', async ({ page }) => {
    await drop(page, [document()]);
    await page.waitForSelector('dialog');
    await drop(page, [photo('one.png'), photo('two.png')]);
    await page.waitForSelector('dialog:has-text("these 2 files")');
    assert.equal(await page.locator('dialog').count(), 1);
    await page.click('dialog .btn:has-text("Collage")');
    await page.waitForSelector('.files li');
    assert.deepEqual(await names(page), ['one.png', 'two.png']);
    assert.equal(await page.locator('dialog').count(), 0);
  });

  /** From now on, looking at the first file that is added takes until window.release.file() is called. */
  const slowFirstFile = page =>
    page.evaluate(() => {
      const from = DC.Src.from.bind(DC.Src);
      window.release = {};
      DC.Src.from = async source => {
        DC.Src.from = from;
        await new Promise(resolve => (window.release.file = resolve));
        return from(source);
      };
    });

  check('of two drops on the start page the newer one counts', async ({ page }) => {
    await slowFirstFile(page);
    await drop(page, [document('slow.pdf')]);
    await drop(page, [photo('new.png')]);
    await page.waitForSelector('dialog:has-text("new.png")');
    await release(page, 'file');
    await page.waitForTimeout(200);
    assert.equal(await page.locator('dialog').count(), 1);
    assert.match(await page.locator('dialog h2').innerText(), /new\.png/);
  });

  check('a tool that is opened while dropped files are read gets them', async ({ page }) => {
    await slowFirstFile(page);
    await drop(page, [document('slow.pdf')]);
    await open(page, 'merge-pdf');
    await release(page, 'file');
    await page.waitForSelector('.files b:has-text("slow.pdf")');
    assert.equal(await page.locator('dialog').count(), 0);
  });

  check('what cannot be opened is explained', async ({ page }) => {
    const say = async files => {
      const before = await heard(page);
      await drop(page, files);
      await page.waitForFunction(
        old => ![old, ''].includes(document.querySelector('#toast').textContent),
        before,
      );
      return heard(page);
    };
    assert.match(await say([file('song.mp3', SONG)]), /No tool here can open "song.mp3"/);
    assert.match(await say([file('old.rtf', Buffer.from('{\\rtf1 x}'))]), /save it as DOCX/);
    assert.match(
      await say([photo('photo.png'), file('empty.pdf', Buffer.alloc(0))]),
      /"empty.pdf" is empty/,
    );
    assert.match(
      await say([photo('photo.png'), file('table.csv', Buffer.from('a,b'))]),
      /No single tool here takes these/,
    );
    await page.evaluate(() => {
      File.prototype.slice = () => ({ arrayBuffer: () => Promise.reject(new Error('unreadable')) });
    });
    assert.match(await say([document()]), /Folders cannot be dropped here/);
  });

  check('a text can be pasted where the files would be', async ({ page }) => {
    const text = { id: 'text', type: 'textarea', label: 'Or paste text here', paste: true };
    await declareFake(page, { min: 0, options: [text] });
    await open(page, 'fake');
    const field = page.locator('.panel:not(.side) textarea');
    await field.fill('from-the-field');
    await run(page);
    await page.waitForSelector('.res b:has-text("from-the-field.png")');
    await add(page, photo('a.png'));
    assert.equal(await field.count(), 0, 'with a file there is nothing to paste');
    await page.click('.files [data-do=remove]');
    assert.equal(await field.inputValue(), 'from-the-field');
    assert.equal(await page.locator('.go.more').count(), 0, 'there are no more options');
  });

  check('pasting text into a field stays text', async ({ page }) => {
    const paste = (selector, withText) =>
      page.evaluate(
        ([target, text]) => {
          const data = new DataTransfer();
          data.items.add(
            new File([Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10)], 'image.png'),
          );
          if (text) data.setData('text/plain', 'A1\tB1');
          const event = new Event('paste', { cancelable: true, bubbles: true });
          Object.defineProperty(event, 'clipboardData', { value: data });
          document.querySelector(target).dispatchEvent(event);
          return event.defaultPrevented;
        },
        [selector, withText],
      );
    await open(page, 'watermark-image');
    await add(page, photo());
    const field = '.form input[type=text], .form textarea';
    assert.equal(await paste(field, true), false);
    assert.equal(await paste('body', false), true);
  });

  check('old character sets are read as in the real browsers', async ({ page }) => {
    const text = await page.evaluate(() =>
      DC.readText(Uint8Array.of(0x35, 0x20, 0x80, 0x93, 0x61, 0x94)),
    );
    assert.deepEqual(text, { text: '5 €“a”', guess: 'Western European (Windows)' });
  });
});
