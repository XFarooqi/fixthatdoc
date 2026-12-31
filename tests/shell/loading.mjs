// What the page shows while the browser is still reading it. The file is 15 MB, most of it libraries.
//   node tests/shell/loading.mjs <browser> <app.html> - - [part of a check's name]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { appUrl, suite } from '../lib/browser.mjs';
import { document, finished, message, open, run } from './lib.mjs';

const app = readFileSync(new URL(appUrl));
const LIBRARIES = app.indexOf('<script type="application/octet-stream"');
const APP = app.lastIndexOf('<script>', LIBRARIES);

/** Sends the page up to a place in the file, and the rest, or nothing more, when the check says so. */
async function slowly(page, end, look) {
  let answer;
  const server = createServer((_, response) => {
    answer = response;
    response.writeHead(200, { 'content-type': 'text/html' });
    response.write(app.subarray(0, end));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = 'http://127.0.0.1:' + server.address().port + '/';
  try {
    await page.goto(address, { waitUntil: 'commit' });
    await look({ sendRest: () => answer.end(app.subarray(end)), cutOff: () => answer.end() });
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

/** The page itself is the only thing that is fetched here. */
const onlyThePage = problems => {
  const other = problems.filter(problem => !/^request: http:\/\/127\.0\.0\.1:\d+\/$/.test(problem));
  problems.length = 0;
  assert.deepEqual(other, []);
};

const compress = async page => {
  await open(page, 'compress-pdf');
  await page.setInputFiles('main input[type=file]', [document()]);
  await run(page);
};

suite(check => {
  check('a reload shows nothing that moves or goes away again', async ({ page }) => {
    await page.addInitScript(() => {
      window.drawn = [];
      const isSeen = element => {
        const box = element?.getBoundingClientRect();
        return (
          !!box?.height &&
          box.top < innerHeight &&
          getComputedStyle(element).visibility === 'visible'
        );
      };
      const look = () => {
        const search = window.document.querySelector('.search')?.getBoundingClientRect();
        if (search)
          window.drawn.push(
            JSON.stringify({
              search: [search.left, search.width],
              loading: isSeen(window.document.querySelector('.loading p')),
              footer: isSeen(window.document.querySelector('.foot')),
            }),
          );
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    for (let time = 0; time < 3; time++) {
      await page.reload();
      await page.waitForFunction(() => window.DC?.ready && window.drawn.length > 5);
      const drawn = await page.evaluate(() => [...new Set(window.drawn)].map(JSON.parse));
      assert.equal(drawn.length, 1, JSON.stringify(drawn));
      assert.deepEqual([drawn[0].loading, drawn[0].footer], [false, false]);
    }
  });

  check(
    'a tool started before the libraries are there waits for them',
    async ({ page, problems }) => {
      await slowly(page, LIBRARIES + 2_000_000, async ({ sendRest }) => {
        await page.waitForFunction(() => window.DC?.ready);
        assert.equal(await page.evaluate(() => window.document.readyState), 'loading');
        assert.equal(await page.locator('.tile').count(), 60);
        await compress(page);
        await page.waitForSelector('.prog button');
        assert.equal(await page.locator('.res li').count(), 0);
        sendRest();
        await finished(page);
      });
      onlyThePage(problems);
    },
  );

  check('a file that was not downloaded completely says so', async ({ page, problems }) => {
    await slowly(page, LIBRARIES + 2_000_000, async ({ cutOff }) => {
      cutOff();
      await page.waitForFunction(() => window.DC?.ready);
      await compress(page);
      await page.waitForSelector('.messages :text("not complete")');
      assert.match(
        await message(page),
        /This copy of FixThatDoc is not complete\. Download it again\./,
      );
    });
    onlyThePage(problems);
  });

  check(
    'a slow start says "Loading" after a second, without the footer',
    async ({ page, problems }) => {
      await slowly(page, APP, async ({ sendRest }) => {
        const word = page.getByText('Loading…');
        await word.waitFor({ state: 'attached' });
        const search = await page.locator('.search').boundingBox();
        assert.equal(await word.isVisible(), false);
        await word.waitFor();
        assert.equal(await page.getByText('Still loading?').isVisible(), false);
        const footer = await page.locator('.foot').boundingBox();
        assert.ok(footer.y >= page.viewportSize().height, 'the footer is on the screen');
        sendRest();
        await page.waitForFunction(() => window.DC?.ready);
        assert.deepEqual(await page.locator('.search').boundingBox(), search);
      });
      onlyThePage(problems);
    },
  );
});
