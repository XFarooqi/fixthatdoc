// The picture engine runs in workers. What the page does when one of them fails.
//   node tests/image/engine.mjs <browser> <app.html> "" "" [part of a name]
import assert from 'node:assert/strict';
import { suite } from '../lib/browser.mjs';
import { mapped } from '../lib/pictures.mjs';
import { add, open, run } from '../shell/lib.mjs';

suite(check => {
  check('a run ends with advice when an answer does not fit into the memory', async test => {
    const { page, problems } = test;
    await open(page, 'resize-image');
    await add(page, mapped('a.png', 40));
    await page.getByText('200 x 150 pixels').waitFor();
    await page.evaluate(() => {
      const { postMessage } = Worker.prototype;
      Worker.prototype.postMessage = function (message, ...more) {
        if (message.path) this.dispatchEvent(new MessageEvent('messageerror'));
        else postMessage.call(this, message, ...more);
      };
    });
    await page.getByLabel('Width').fill('100');
    await run(page);
    await page.getByText('Your device ran out of memory for this file.').waitFor();
    const logged = problems.splice(0); // the page also logs errors that are not the user's
    assert.equal(logged.length, 1);
    assert.match(logged[0], /^console: Error/);
  });
});
