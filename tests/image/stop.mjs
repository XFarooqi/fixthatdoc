// Stop while pictures are processed in workers, several at a time.
//   node tests/image/stop.mjs <browser> <app.html> "" "" [part of a name]
import assert from 'node:assert/strict';
import { suite } from '../lib/browser.mjs';

/**
 * Runs in the page. There is a job for every place, and three more wait. Each of them takes seconds. Then job 1
 * is stopped while it runs, and after it the second one that waits. Resolves with:
 *   events       what happened, in this order, and when: [['start 1', 20], ['stop 1', 330], ['stopped 1', 331], …]
 *   wrong        the jobs whose result is another picture
 *   mostWorkers  how many workers there were at the same time
 */
async function stopTwoJobs(places) {
  const events = new Map();
  const wrong = [];
  const happened = event => events.set(event, performance.now());
  const pause = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
  const waitFor = async event => {
    for (let tries = 0; !events.has(event); tries++) {
      if (tries === 1000) throw new Error(`No "${event}" after ${[...events.keys()].join(', ')}`);
      await pause(10);
    }
  };

  // A job is known by the width of its picture.
  const WIDTH = 1000;
  const picture = number => {
    const [width, height] = [WIDTH + number, 900];
    const data = new Uint8ClampedArray(width * height * 4);
    let noise = number;
    for (let i = 0; i < data.length; i++) {
      noise = (noise * 16807) % 2147483647;
      data[i] = i % 4 === 3 ? 255 : noise % 256;
    }
    return { data, width, height };
  };
  const isSame = async (webp, { data, width, height }) => {
    const bitmap = await createImageBitmap(new Blob([webp], { type: 'image/webp' }));
    const pen = DC.el('canvas', { width, height }).getContext('2d');
    pen.drawImage(bitmap, 0, 0);
    const found = pen.getImageData(0, 0, width, height).data;
    return bitmap.width === width && data.every((value, i) => value === found[i]);
  };

  const workers = new Set();
  let mostWorkers = 0;
  window.Worker = class extends Worker {
    constructor(url) {
      super(url);
      workers.add(this);
      mostWorkers = Math.max(mostWorkers, workers.size);
    }
    postMessage(message, handOver) {
      if (message.path) happened('start ' + (message.args[0].width - WIDTH));
      super.postMessage(message, handOver);
    }
    terminate() {
      workers.delete(this);
      super.terminate();
    }
  };

  const slowly = { lossless: 1, quality: 100, method: 6, exact: 1 };
  const startJob = number => {
    const ctx = DC.makeCtx();
    const source = picture(number);
    const end = DC.img.job('codecs.webp', [source, slowly], ctx).then(
      async webp => {
        happened('done ' + number);
        if (!(await isSame(webp, source))) wrong.push(number);
      },
      error => happened((error instanceof DC.Cancelled ? 'stopped ' : error + ' ') + number),
    );
    const stop = () => {
      happened('stop ' + number);
      ctx.cancel();
    };
    return { end, stop };
  };

  DC.img.MAX_AT_ONCE = places;
  const jobs = Array.from({ length: places + 3 }, (_, index) => startJob(index + 1));
  for (let number = 1; number <= places; number++) await waitFor('start ' + number);
  await pause(300); // so that they are in the middle of their work
  jobs[0].stop();
  await waitFor('start ' + (places + 1));
  jobs[places + 1].stop();
  await Promise.all(jobs.map(({ end }) => end));
  return { events: [...events], wrong, mostWorkers };
}

const range = (from, to) => Array.from({ length: to - from + 1 }, (_, index) => from + index);

suite(check => {
  for (const places of [1, 3])
    check(`Stop ends one job and the others go on, ${places} at a time`, async ({ page }) => {
      const { events, wrong, mostWorkers } = await page.evaluate(stopTwoJobs, places);
      const [next, second, third] = range(places + 1, places + 3); // the jobs that had to wait
      const names = events.map(([name]) => name);
      const time = Object.fromEntries(events);
      const told = events.map(([name, at]) => `${name} (${Math.round(at)})`).join(', ');
      const after = name => names[names.indexOf(name) + 1];

      const firstStarts = names.slice(0, names.indexOf('stop 1')).sort();
      assert.deepEqual(
        firstStarts,
        range(1, places).map(number => 'start ' + number),
        told,
      );
      assert.equal(after('stop 1'), 'stopped 1', told);
      const waited = time['start ' + next] - time['stop 1'];
      const oneJob = time['done ' + next] - time['start ' + next];
      assert.ok(waited < oneJob / 2, 'the place of the stopped job was not free: ' + told);

      assert.equal(after('stop ' + second), 'stopped ' + second, told);
      assert.ok(!names.includes('start ' + second), told);

      const finished = names.filter(name => name.startsWith('done ')).sort();
      const others = [...range(2, places), next, third];
      assert.deepEqual(finished, others.map(number => 'done ' + number).sort(), told);
      assert.deepEqual(wrong, []);
      assert.equal(mostWorkers, places, told);
    });
});
