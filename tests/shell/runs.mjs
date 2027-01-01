// Running a tool: what is locked, Stop, errors, results, saving, and what is asked before closing.
//   node tests/shell/runs.mjs <browser> <app.html> - - [part of a check's name]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { crc32 } from 'node:zlib';
import { suite } from '../lib/browser.mjs';
import { zipEntries } from '../lib/zip.mjs';
import {
  add,
  asksBeforeClosing,
  declareFake,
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

const results = page => page.locator('.res b').allTextContents();
const locked = page => page.locator('[inert]').count();
const stop = page => page.click('.prog button:has-text("Stop")');
const stopped = page => page.waitForSelector('.msg.warn:has-text("Stopped")');

suite(check => {
  check('nothing can be changed during a run, and Stop works', async ({ page }) => {
    await declareFake(page, { slow: 'run' });
    await open(page, 'fake');
    await add(page, photo('a.png'), photo('b.png'));
    await run(page);
    await page.waitForSelector('.prog:has-text("Half of it")');
    assert.equal(await focused(page), 'Stop');
    assert.equal(await locked(page), 2, 'the files and the options');
    assert.equal(await page.isDisabled('.side .btn.wide'), true);
    await drop(page, [photo('late.png')]);
    assert.match(await heard(page), /Wait until this is finished/);
    await stop(page);
    await release(page, 'run');
    await stopped(page);
    assert.deepEqual(await names(page), ['a.png', 'b.png']);
    assert.equal(await locked(page), 0);
    assert.equal(await focused(page), 'Fake tool', 'the keyboard is back at the start button');
    await run(page);
    await release(page, 'run');
    await finished(page);
    assert.equal(await focused(page), 'Your 2 files are ready');
  });

  check('warnings stand out, and what is only good to know stands below', async ({ page }) => {
    await declareFake(page);
    await page.evaluate(() => {
      const tool = DC.tools.get('fake');
      const { run: runFake } = tool;
      tool.run = (files, options, ctx) => {
        ctx.note('A page is missing.');
        ctx.note('The place was removed.', 'fact');
        ctx.note('Said twice.', 'fact');
        ctx.note('Said twice.');
        return runFake(files, options, ctx);
      };
    });
    await open(page, 'fake');
    await add(page, photo('a.png'));
    await run(page);
    await finished(page);
    assert.equal(await focused(page), 'Your file is ready');
    const shown = selector => page.locator('.results ' + selector).allInnerTexts();
    assert.deepEqual(await shown('.msg.warn li'), ['A page is missing.', 'Said twice.']);
    assert.deepEqual(await shown('.facts'), ['The place was removed.']);
    assert.deepEqual(await shown('.msg.ok'), []);
  });

  check('four other tools are offered for a result, and the rest on request', async ({ page }) => {
    await declareFake(page);
    await open(page, 'fake');
    await add(page, photo('a.png'));
    await run(page);
    await finished(page);
    const offered = () => page.locator('.next .btn').count();
    assert.equal(await offered(), 4);
    await page.click('.next button:has-text("More tools")');
    assert.ok((await offered()) > 4);
    assert.equal(await focused(page), await page.locator('.next .btn').nth(4).innerText());
  });

  check('options that few people need are folded up until one is changed', async ({ page }) => {
    await declareFake(page, {
      options: [
        { id: 'size', type: 'number', label: 'Size', def: 5 },
        { id: 'edge', type: 'number', label: 'Edge', def: 1, more: true },
        { id: 'joined', type: 'check', label: 'Join them', def: false },
      ],
    });
    await page.evaluate(() => {
      const joined = DC.tools.get('fake').options.at(-1);
      joined.show = (options, files) => files.length > 1;
    });
    await open(page, 'fake');
    await add(page, photo('a.png'));
    const isVisible = label => page.getByLabel(label).isVisible();
    assert.deepEqual([await isVisible('Edge'), await isVisible('Join them')], [false, false]);
    await page.click('.rare summary');
    await page.getByLabel('Edge').fill('2');
    await add(page, photo('b.png')); // draws the form again
    assert.deepEqual([await isVisible('Edge'), await isVisible('Join them')], [true, true]);
  });

  check('a real tool can be stopped and started again', async ({ page }) => {
    await open(page, 'compress-image');
    await add(page, ...Array.from({ length: 4 }, (_, i) => photo('p' + i + '.png', 400, 300)));
    await run(page);
    await stop(page);
    await stopped(page);
    await run(page);
    await finished(page);
    assert.equal(await page.locator('.res li').count(), 4);
  });

  check('a run waits for the editor that is still loading', async ({ page }) => {
    await declareFake(page, { slow: 'view' });
    await open(page, 'fake');
    await add(page, photo('a.png'));
    await release(page, 'view');
    await page.click('text=Change something');
    await add(page, photo('b.png')); // starts the editor again
    await run(page);
    await page.waitForSelector('.prog button');
    assert.equal(await page.evaluate(() => window.calls.run), 0);
    await release(page, 'view');
    await finished(page);
    assert.deepEqual(await results(page), ['0-changed.png', '1-changed.png']);
    await add(page, photo('c.png'));
    await run(page);
    await stop(page); // also ends the waiting
    await stopped(page);
  });

  check(
    'files that are still being read when Start is pressed belong to the run',
    async ({ page }) => {
      await declareFake(page, { slow: 'run' });
      await open(page, 'fake');
      await add(page, photo('a.png'));
      await page.evaluate(() => {
        const from = DC.Src.from.bind(DC.Src);
        DC.Src.from = async source => {
          await new Promise(resolve => (window.release.file = resolve));
          return from(source);
        };
      });
      await page.setInputFiles('main input[type=file]', [photo('b.png')]);
      await run(page);
      await page.waitForSelector('.prog button');
      await release(page, 'file');
      await page.waitForSelector('.files b:has-text("b.png")');
      assert.equal(await locked(page), 2, 'drawn again, the page is still locked');
      assert.equal(await page.isDisabled('.side .btn.wide'), true);
      assert.equal(await page.isVisible('.prog button'), true);
      await release(page, 'run');
      await finished(page);
      assert.equal((await results(page)).length, 2);
    },
  );

  check('results stay until there are new ones', async ({ page }) => {
    await declareFake(page, { slow: 'run' });
    await open(page, 'fake');
    await add(page, photo());
    await run(page);
    await release(page, 'run');
    await finished(page);
    await run(page);
    await stop(page);
    await release(page, 'run');
    await stopped(page);
    assert.equal(await page.locator('.res li').count(), 1);
    await page.fill('.side input[type=number]', '20');
    await run(page);
    await page.waitForSelector('.msg.bad:has-text("must be between 1 and 9")');
    assert.equal(await page.locator('.res li').count(), 1);
    assert.equal(await asksBeforeClosing(page), true);
  });

  check('errors say what happened', async ({ page, problems }) => {
    const after = async error => {
      await page.evaluate(() => DC.tools.delete('fake'));
      await page.evaluate(() => (location.hash = '#/'));
      await declareFake(page, { throws: error });
      await open(page, 'fake');
      await add(page, photo());
      await run(page);
      await page.waitForSelector('.msg.bad');
      assert.equal(await focused(page), 'Fake tool');
      return message(page);
    };
    assert.match(
      await after('memory access out of bounds'),
      /may be damaged.*reason: memory access/,
    );
    assert.match(await after('Array buffer allocation failed'), /ran out of memory/);
    assert.match(await after('Out of memory'), /ran out of memory/);
    problems.length = 0; // unexpected errors are also written to the console
  });

  check('what is no number is not taken for an empty field', async ({ page }) => {
    await declareFake(page);
    await open(page, 'fake');
    await add(page, photo());
    await page.fill('.side input[type=number]', '');
    await page.locator('.side input[type=number]').pressSequentially('1e');
    await run(page);
    await page.waitForSelector('.msg.bad:has-text("Enter a number for \\"Size\\"")');
  });

  check('a change after a run marks the results as old and keeps them', async ({ page }) => {
    await open(page, 'resize-image');
    await add(page, photo());
    await run(page);
    await finished(page);
    const old = page.getByText('These results were made before that');
    assert.equal(await old.isVisible(), false);
    await page.locator('.side input[type=number]').first().fill('55');
    assert.equal(await old.isVisible(), true);
    assert.equal(await page.locator('.res li').count(), 1);
    await run(page);
    await old.waitFor({ state: 'hidden' });
  });

  check('a long name keeps its ending', async ({ page }) => {
    await open(page, 'resize-image');
    await add(page, photo('ش'.repeat(230) + '.png'));
    await run(page);
    await finished(page);
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('.res .btn')]);
    const name = download.suggestedFilename();
    assert.ok(name.endsWith('.png') && Buffer.byteLength(name) <= 200, name);
  });

  check('all results as a ZIP file', async ({ page }) => {
    await open(page, 'resize-image');
    await add(page, photo('a.png'), photo('b.png'));
    await run(page);
    await finished(page);
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.click('text=Save all 2 files as ZIP'),
    ]);
    assert.equal(download.suggestedFilename(), 'resize-image-results.zip');
    assert.deepEqual(
      zipEntries(readFileSync(await download.path())).map(({ name, crc, data }) => [
        name,
        crc === crc32(data),
      ]),
      [
        ['a-resized.png', true],
        ['b-resized.png', true],
      ],
    );
  });

  check('results that need several ZIP files get a button for each', async ({ page }) => {
    await declareFake(page);
    await page.evaluate(() => {
      const { zip } = DC;
      DC.zipGroups = list => (list.length > 2 ? [list.slice(0, 2), list.slice(2)] : [list]);
      DC.zip = zip;
    });
    await open(page, 'fake');
    await add(page, photo('a.png'), photo('b.png'), photo('c.png'));
    await run(page);
    await finished(page);
    const [first] = await Promise.all([
      page.waitForEvent('download'),
      page.click('text=Save ZIP 1 (2 files)'),
    ]);
    assert.equal(first.suggestedFilename(), 'fake-results-1.zip');
    assert.equal(await asksBeforeClosing(page), true);
    await Promise.all([page.waitForEvent('download'), page.click('text=Save ZIP 2 (1 file)')]);
    assert.equal(await asksBeforeClosing(page), false);
  });

  check('saving old results does not count for new ones', async ({ page }) => {
    await declareFake(page);
    await page.evaluate(() => {
      const { zip } = DC;
      DC.zip = async list => {
        await new Promise(resolve => (window.release.zip = resolve));
        return zip(list);
      };
    });
    await open(page, 'fake');
    await add(page, photo('a.png'), photo('b.png'));
    await run(page);
    await finished(page);
    await page.click('text=Save all 2 files as ZIP');
    await add(page, photo('c.png'));
    await run(page);
    await page.waitForSelector('.res li:nth-child(3)');
    await Promise.all([page.waitForEvent('download'), release(page, 'zip')]);
    assert.equal(await asksBeforeClosing(page), true);
  });

  check('one workbook for all files is offered once there are several', async ({ page }) => {
    const table = name => ({ name, mimeType: 'text/csv', buffer: Buffer.from('a,b\n1,2\n') });
    await open(page, 'csv-to-excel');
    await add(page, table('a.csv'));
    const choice = page.getByLabel('Put all files into one workbook');
    await page.getByLabel('Recognise numbers and dates').waitFor();
    assert.equal(await choice.isVisible(), false);
    await add(page, table('b.csv'));
    await choice.check();
    await run(page);
    await page.locator('.res').getByText('workbook.xlsx').waitFor();
  });

  check('how much smaller a file became', async ({ page }) => {
    const summary = (before, after, note) =>
      page.evaluate(
        async ([from, to, text]) => {
          const file = await DC.Src.from(new File(['%PDF-1.4' + ' '.repeat(from - 8)], 'a.pdf'));
          const shown = new DC.Results({ tool: DC.tools.get('compress-pdf') });
          const said = { notes: text ? [text] : [], facts: new Set() };
          const blob = from === to ? file.file : new Blob(['x'.repeat(to)]);
          await shown.show([{ name: 'b.pdf', blob }], said, [file]);
          return shown.root.querySelector('.msg.ok')?.textContent;
        },
        [before, after, note],
      );
    assert.equal(await summary(20480, 10240), '20.0 KB to 10.0 KB, 50% smaller');
    assert.match(await summary(20480, 20470), /^Less than 1% smaller/);
    assert.equal(await summary(10240, 20480), '10.0 KB to 20.0 KB');
    assert.match(await summary(10240, 10240), /^Already as small as it can go/);
    assert.equal(await summary(10240, 10240, 'The reason.'), undefined, 'said twice');
  });

  check(
    'results are shown as small pictures, so large ones do not fill the memory',
    async ({ page }) => {
      await open(page, 'resize-image');
      await add(page, photo('one.png'), photo('two.png'));
      await run(page);
      await finished(page);
      await page.waitForFunction(() => document.querySelectorAll('.res canvas').length === 2);
      const sizes = await page
        .locator('.res canvas')
        .evaluateAll(canvases => canvases.map(({ width, height }) => Math.max(width, height)));
      assert.ok(
        sizes.every(size => size <= 200),
        String(sizes),
      );
      assert.equal(await page.locator('.res img').count(), 0);
    },
  );

  check(
    'options behind the button are announced until they are in sight',
    async ({ page }) => {
      const announced = expected =>
        page.waitForFunction(wanted => !!document.querySelector('.go.more') === wanted, expected);
      await open(page, 'collage');
      await add(page, photo('one.png'), photo('two.png'));
      await announced(true);
      await page.locator('.end').scrollIntoViewIfNeeded();
      await announced(false);
      await page.setViewportSize({ width: 1200, height: 3000 });
      await announced(false);
    },
    { viewport: { width: 1200, height: 700 } },
  );

  check('closing the window is only questioned while results are unsaved', async ({ page }) => {
    const asks = () => asksBeforeClosing(page);
    const save = name =>
      Promise.all([page.waitForEvent('download'), page.click('[aria-label="Save ' + name + '"]')]);
    await open(page, 'resize-image');
    await add(page, photo('one.png'), photo('two.png'));
    assert.equal(await asks(), false);
    await run(page);
    await finished(page);
    assert.equal(await asks(), true);
    await save('one-resized.png');
    assert.equal(await asks(), true, 'the second result is not saved yet');
    await save('two-resized.png');
    assert.equal(await asks(), false);
  });
});
