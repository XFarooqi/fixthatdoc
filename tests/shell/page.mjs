// The page around the tools: start page, search, keyboard, theme, licences, policy, small screens.
//   node tests/shell/page.mjs <browser> <app.html> - - [part of a check's name]
import assert from 'node:assert/strict';
import { suite } from '../lib/browser.mjs';
import { file } from '../lib/samples.mjs';
import { add, document, finished, focused, heard, open, photo, run } from './lib.mjs';

suite(check => {
  check('the start page lists every tool', async ({ page }) => {
    const count = await page.evaluate(() => DC.tools.size);
    assert.equal(count, 60);
    assert.equal(await page.locator('.tile').count(), count);
    assert.equal(await page.getByText('Still loading?').count(), 0);
    const cut = await page.evaluate(
      () =>
        [...document.querySelectorAll('.slip, .rows label, .stub button')].filter(
          part => part.getBoundingClientRect().right > innerWidth,
        ).length,
    );
    assert.equal(cut, 0, 'the slip is cut off at the right edge');
  });

  const tick = (page, problem) => page.click('.rows label:has-text("' + problem + '")');
  /** What the start page shows: the headings, the number of tools and what a screen reader says. */
  const shown = async page => ({
    titles: await page.locator('main h2').allTextContents(),
    tools: await page.locator('.tile').count(),
    said: await page.locator('main [role=status]').textContent(),
  });

  check('a tick on the slip shows the tools that fix it', async ({ page }) => {
    const all = await shown(page);
    assert.deepEqual([all.titles.length, all.tools, all.said], [9, 60, '']);
    assert.match(await page.innerText('.stub'), /^60\s+tools in one file\s*$/);

    await tick(page, 'Too big');
    assert.deepEqual(await shown(page), {
      titles: ['Too big'],
      tools: 4,
      said: '4 tools fix that',
    });
    // "Photo for online forms" fixes both. It appears once.
    await tick(page, 'Photo is not good enough');
    const both = { titles: ['Too big', 'Photo is not good enough'], tools: 9 };
    assert.deepEqual(await shown(page), { ...both, said: '9 tools fix that' });
    assert.match(await page.innerText('.stub'), /^9\s+tools fix that\s+Clear the slip\s*$/);
    const names = await page.locator('.tile b').allTextContents();
    assert.equal(new Set(names).size, 9);

    await tick(page, 'Too big');
    assert.deepEqual((await shown(page)).titles, ['Photo is not good enough']);
    await page.click('text=Clear the slip');
    assert.deepEqual(await shown(page), all);
    assert.equal(await page.locator('.rows input:checked').count(), 0);
    assert.equal(await focused(page), ''); // the first box, which has no text of its own
    assert.equal(
      await page.evaluate(() => document.activeElement.labels[0].textContent),
      'Too big',
    );
  });

  check('the slip works with the keyboard', async ({ page }) => {
    await page.getByLabel('Locked or damaged').focus();
    await page.keyboard.press('Space');
    assert.deepEqual((await shown(page)).titles, ['Locked or damaged']);
    await page.keyboard.press('Space');
    assert.equal((await shown(page)).tools, 60);
  });

  check('the ticks stay for a search and for Back, the title clears them', async ({ page }) => {
    await tick(page, 'Locked or damaged');
    await page.fill('#q', 'merge');
    assert.equal(await page.locator('.slip').isVisible(), false);
    assert.match(await page.innerText('h1:visible'), /^\d+ tools? found$/);
    await page.fill('#q', '');
    assert.deepEqual((await shown(page)).titles, ['Locked or damaged']);
    await page.click('.tile:has-text("Unlock PDF")');
    await page.waitForSelector('h1:has-text("Unlock PDF")');
    await page.goBack();
    await page.waitForSelector('h1:has-text("What is wrong")');
    assert.deepEqual((await shown(page)).titles, ['Locked or damaged']);
    assert.equal(await page.getByLabel('Locked or damaged').isChecked(), true);
    await page.click('.brand');
    assert.equal((await shown(page)).tools, 60);
    assert.equal(await page.locator('.rows input:checked').count(), 0);
  });

  check('each problem has its tools, and the logo and fonts are there', async ({ page }) => {
    const empty = await page.evaluate(() =>
      DC.problems.filter(({ tools }) => tools.length < 2).map(({ title }) => title),
    );
    assert.deepEqual(empty, []);
    assert.equal(await page.locator('.brand .mark .nut').count(), 1);
    assert.equal((await page.innerText('.brand')).trim(), 'FixThatDoc');
    const fonts = await page.evaluate(async () => {
      await document.fonts.ready;
      return [...document.fonts].map(
        ({ family, status }) => family.replaceAll('"', '') + ' ' + status,
      );
    });
    assert.deepEqual(fonts, ['Nunito loaded', 'Barlow Semi Condensed loaded']);
  });

  check('search finds the right tool first', async ({ page }) => {
    const found = query => page.evaluate(words => DC.findTools(words).map(tool => tool.id), query);
    for (const [query, id] of [
      ['merge', 'merge-pdf'],
      ['mrege', 'merge-pdf'],
      ['how to merge pdf files', 'merge-pdf'],
      ['merge pdf into one', 'merge-pdf'],
      ['دمج', 'merge-pdf'],
      ['الگ', 'split-pdf'],
      ['split pages', 'split-pdf'],
      ['word to pdf', 'word-to-pdf'],
      ['docx to pdf', 'word-to-pdf'],
      ['how to convert doc to pdf', 'word-to-pdf'],
      ['save word as pdf', 'word-to-pdf'],
      ['pdf to word', 'pdf-to-word'],
      ['pdf to docx', 'pdf-to-word'],
      ['pdf2word', 'pdf-to-word'],
      ['xlsx to pdf', 'excel-to-pdf'],
      ['pdf to xls', 'pdf-to-excel'],
      ['pdf to html', 'pdf-to-text'],
      ['jpg to pdf', 'image-to-pdf'],
      ['image to pdf', 'image-to-pdf'],
      ['png to pdf', 'image-to-pdf'],
      ['pdf to jpeg', 'pdf-to-image'],
      ['jpeg to png', 'convert-image'],
      ['watermrk pdf', 'watermark-pdf'],
      ['add password', 'protect-pdf'],
      ['add text to pdf', 'edit-pdf'],
      ['add signature', 'sign-pdf'],
      ['add page numbers', 'page-numbers'],
      ['add watermark to pdf', 'watermark-pdf'],
      ['remove password', 'unlock-pdf'],
      ['compress pdf', 'compress-pdf'],
      ['compress scanned bank statement pdf', 'compress-pdf'],
      ['ضغط الصور', 'compress-image'],
      ['pasport', 'passport-photo'],
      ['پاسپورٹ', 'passport-photo'],
      ['cnic', 'id-card-merge'],
      ['شناختی کارڈ', 'id-card-merge'],
    ])
      assert.equal((await found(query))[0], id, query);
    for (const [query, id] of [
      ['دستخط', 'sign-pdf'],
      ['توقيع', 'sign-pdf'],
      ['تصویر', 'resize-image'],
      ['صورة', 'resize-image'],
      ['پی ڈی ایف', 'merge-pdf'],
      ['heic', 'convert-image'],
      ['password', 'protect-pdf'],
    ])
      assert.ok((await found(query)).includes(id), query + ' does not find ' + id);
    assert.deepEqual(await found('qwertyuiop'), []);
  });

  check('the short descriptions are written alike', async ({ page }) => {
    const wrong = await page.evaluate(() =>
      [...DC.tools.values()].filter(({ desc }) => !desc || desc.endsWith('.')).map(({ id }) => id),
    );
    assert.deepEqual(wrong, []);
  });

  check('typing searches, Enter opens, "All tools" shows everything again', async ({ page }) => {
    await page.keyboard.press('/');
    await page.keyboard.press('Enter'); // nothing to open yet
    await page.keyboard.type('qwertyuiop');
    assert.match(await page.locator('.msg').innerText(), /No tool matches "qwertyuiop"/);
    await page.fill('#q', 'protect');
    assert.match(await page.locator('main [role=status]').textContent(), /^\d+ tools? found$/);
    await page.keyboard.press('Enter');
    await page.waitForSelector('h1:has-text("Protect PDF")');
    await page.click('.back');
    await page.waitForSelector('h1:has-text("What is wrong")');
    assert.equal(await page.inputValue('#q'), '');
    assert.equal(await page.locator('.tile').count(), 60);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'main');
  });

  check('a message goes away, also for screen readers', async ({ page }) => {
    await page.evaluate(() => DC.toast('Hello'));
    assert.equal(await heard(page), 'Hello');
    await page.waitForFunction(() => document.querySelector('#toast').textContent === '');
  });

  check('a locked file asks for its password', async ({ page }) => {
    const answer = page.evaluate(() => DC.askPassword('secret.pdf', false));
    await page.waitForSelector('dialog input');
    await page.fill('dialog input', 'pässword');
    await page.click('dialog button:has-text("Show")');
    assert.equal(await page.getAttribute('dialog input', 'type'), 'text');
    await page.press('dialog input', 'Enter');
    assert.equal(await answer, 'pässword');
    const refused = page.evaluate(() => DC.askPassword('secret.pdf', true));
    await page.waitForSelector('dialog:has-text("did not work")');
    await page.keyboard.press('Escape');
    assert.equal(await refused, null);
  });

  check(
    'light and dark follow the system and are remembered',
    async ({ page, url }) => {
      const theme = () => page.evaluate(() => document.documentElement.dataset.theme);
      assert.equal(await theme(), 'dark');
      await page.click('#theme');
      assert.equal(await theme(), 'light');
      await page.goto(url);
      await page.waitForFunction(() => window.DC?.ready);
      assert.equal(await theme(), 'light');
      // Back at the look of the system, the page follows the system again.
      await page.click('#theme');
      await page.emulateMedia({ colorScheme: 'light' });
      await page.goto(url);
      await page.waitForFunction(() => window.DC?.ready);
      assert.equal(await theme(), 'light');
    },
    { colorScheme: 'dark' },
  );

  check('licences can be read', async ({ page }) => {
    await page.click('#about');
    assert.equal(await focused(page), 'Licences and limits');
    assert.equal(await page.evaluate(() => document.querySelector('dialog').scrollTop), 0);
    const summaries = page.locator('dialog summary');
    assert.ok((await summaries.count()) >= 3);
    for (const summary of await summaries.all()) {
      await summary.click();
      const text = summary.locator('xpath=following-sibling::div');
      await page.waitForFunction(
        node => node.textContent.length > 1000,
        await text.elementHandle(),
      );
    }
  });

  check('the policy blocks the network and foreign scripts', async ({ page, problems }) => {
    const result = await page.evaluate(async () => {
      const blocked = [];
      addEventListener('securitypolicyviolation', event => blocked.push(event.violatedDirective));
      const network = await fetch('https://example.com/').then(
        () => 'reached',
        () => 'blocked',
      );
      window.ran = 0;
      const box = document.createElement('div');
      box.innerHTML = '<img src="x:" onerror="window.ran++"><svg onload="window.ran++"></svg>';
      document.body.append(box);
      const script = document.createElement('script');
      script.textContent = 'window.ran++';
      document.head.append(script);
      let evaluated = 'blocked';
      // In a timer, because the test tool itself may evaluate text.
      // eslint-disable-next-line no-new-func -- this is what must be blocked
      setTimeout(() => (evaluated = new Function('return "ran"')()));
      await new Promise(resolve => setTimeout(resolve, 300));
      return { network, ran: window.ran, evaluated, blocked };
    });
    const { blocked, ...rest } = result;
    assert.deepEqual(rest, { network: 'blocked', ran: 0, evaluated: 'blocked' });
    // Without internet a request fails as well, so it has to be the policy that stopped it.
    assert.ok(blocked.includes('connect-src'), 'blocked: ' + blocked.join(', '));
    problems.length = 0; // the browser reports what it blocked
  });

  check('the icon in the corner opens the project on GitHub', async ({ page, context }) => {
    await context.route('https://github.com/**', route => route.fulfill({ body: 'the project' }));
    const icon = page.getByRole('link', { name: 'GitHub' });
    const [opened] = await Promise.all([context.waitForEvent('page'), icon.click()]);
    await opened.waitForURL('https://github.com/XFarooqi/fixthatdoc');
    assert.equal(await opened.evaluate(() => window.opener), null);
    assert.equal(await page.locator('.tile').count(), 60); // the app stays open
  });

  // Firefox asks for the names in links as soon as it sees them, whatever the policy says.
  check('names in the links of a document are not looked up', async ({ page }) => {
    const OFF = '<meta http-equiv="x-dns-prefetch-control" content="off"';
    assert.ok((await page.evaluate(() => document.head.innerHTML)).includes(OFF));
    await page.evaluate(() => {
      const watch = new MutationObserver(changes => {
        for (const { addedNodes } of changes)
          for (const node of addedNodes) if (node.srcdoc) window.laidOut = node.srcdoc;
      });
      watch.observe(document.body, { childList: true });
    });
    await open(page, 'html-to-pdf');
    const link = '<p><a href="http://example.com/">A link</a></p>';
    await add(page, file('page.html', Buffer.from(link)));
    await run(page);
    await finished(page);
    const frame = await page.evaluate(() => window.laidOut);
    assert.ok(frame.includes(OFF) && frame.indexOf(OFF) < frame.indexOf('<a '), frame);
  });

  check('pictures that a privacy setting changes are not used', async ({ page }) => {
    const save = () =>
      page.evaluate(() => {
        const canvas = DC.el('canvas', { width: 20, height: 20 });
        canvas.getContext('2d').fillRect(0, 0, 9, 9);
        return DC.canvasBlob(canvas, 'png').then(
          blob => blob.type,
          error => error.message,
        );
      });
    await page.evaluate(() => {
      const { prototype } = CanvasRenderingContext2D;
      const read = prototype.getImageData;
      prototype.getImageData = function (...area) {
        const pixels = read.apply(this, area);
        pixels.data[9] ^= 1; // the little noise of a private window
        return pixels;
      };
      window.allow = () => (prototype.getImageData = read);
    });
    assert.match(await save(), /A privacy setting of this browser changes the pictures/);
    await page.evaluate(() => window.allow()); // works at once, without loading the page again
    assert.equal(await save(), 'image/png');
    const other = await page.evaluate(() => {
      HTMLCanvasElement.prototype.toBlob = done => done(new Blob(['x'], { type: 'image/png' }));
      return DC.canvasBlob(DC.el('canvas'), 'webp').catch(error => error.message);
    });
    assert.equal(other, 'This browser cannot write WEBP files.');
  });

  check(
    'it fits a phone',
    async ({ page }) => {
      for (const tool of ['', 'merge-pdf', 'resize-image', 'protect-pdf']) {
        if (tool) {
          await open(page, tool);
          await add(page, tool.includes('image') ? photo() : document());
        }
        const width = await page.evaluate(() => document.documentElement.scrollWidth);
        assert.ok(width <= 390, (tool || 'start page') + ' is ' + width + ' px wide');
      }
    },
    { viewport: { width: 390, height: 800 } },
  );

  check(
    'what has the keyboard focus is not hidden behind a bar',
    async ({ page }) => {
      for (const tool of ['', 'collage']) {
        if (tool) {
          await open(page, tool);
          await add(page, photo('one.png'), photo('two.png'));
        }
        await page.evaluate(() => document.querySelector('#theme').focus());
        for (const key of [...Array(45).fill('Tab'), ...Array(45).fill('Shift+Tab')]) {
          await page.keyboard.press(key);
          const hidden = await page.evaluate(async () => {
            await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve)));
            const { activeElement } = document;
            if (activeElement === document.body) return null;
            const { left, top, right, bottom } = activeElement.getBoundingClientRect();
            const isSeenAt = (x, y) => {
              const found = document.elementFromPoint(x, y);
              return (
                found &&
                (activeElement.contains(found) ||
                  found.contains(activeElement) ||
                  found.closest('label')?.contains(activeElement))
              );
            };
            const x = (left + right) / 2;
            const seen = [top + 3, (top + bottom) / 2, bottom - 3].some(y => isSeenAt(x, y));
            return seen ? null : activeElement.outerHTML.slice(0, 120);
          });
          assert.equal(hidden, null, (tool || 'start page') + ', ' + key);
        }
      }
    },
    { viewport: { width: 1000, height: 560 } },
  );

  check(
    'what is chosen can be seen with forced colours',
    async ({ page, browserName }) => {
      if (browserName !== 'chromium') return; // only Chromium can imitate them
      const box = page.locator('.rows input').first();
      assert.equal(await box.evaluate(node => getComputedStyle(node).appearance), 'auto');
      await open(page, 'compress-image');
      await add(page, photo());
      const [on, off] = await page.evaluate(() =>
        ['.seg input:checked + span', '.seg input:not(:checked) + span'].map(
          selector => getComputedStyle(document.querySelector(selector)).backgroundColor,
        ),
      );
      assert.notEqual(on, off);
    },
    { forcedColors: 'active' },
  );

  check('without JavaScript there is only the advice for that', async ({ context, url }) => {
    const plain = await context.browser().newContext({ javaScriptEnabled: false });
    const page = await plain.newPage();
    await page.goto(url);
    const text = await page.locator('main').innerText();
    await plain.close();
    assert.match(text, /This preview cannot run the tools/);
    assert.doesNotMatch(text, /Loading/);
  });
});
