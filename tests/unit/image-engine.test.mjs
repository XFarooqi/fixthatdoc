// The image engine as it is in the app, run in Node. Its WASM parts are tested in browsers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInNewContext, runInThisContext } from 'node:vm';
import { inflateSync } from 'node:zlib';

const filename = fileURLToPath(new URL('../../vendor/image/engine.js', import.meta.url));
const script = readFileSync(filename, 'utf8');
runInThisContext(script, { filename });
const engine = globalThis.ImgEngine;

const { CompressionStream, Uint8ClampedArray } = globalThis;
afterEach(() => {
  Object.assign(globalThis, { CompressionStream, Uint8ClampedArray });
});

/** Takes the place of the browser's CompressionStream. change gets the packed bytes and returns what comes out. */
function replaceCompressionStream(change) {
  globalThis.CompressionStream = class {
    constructor(format) {
      const { readable, writable } = new CompressionStream(format);
      const chunks = [];
      const changed = new TransformStream({
        transform(chunk) {
          chunks.push(chunk);
        },
        flush(controller) {
          controller.enqueue(new Uint8Array(change(Buffer.concat(chunks))));
        },
      });
      this.readable = readable.pipeThrough(changed);
      this.writable = writable;
    }
  };
}

/** A picture whose bytes do not repeat, so that packed data is long. */
function picture(width, height) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i++) data[i] = i % 4 === 3 ? 255 : (i * i) >> 3;
  return { data, width, height };
}

test('a picture is whole even if the browser loses the end of the packed data', async () => {
  replaceCompressionStream(packed => packed.subarray(0, -10));
  const { strip } = await engine.codecs.tiffPage(picture(300, 200));
  assert.equal(inflateSync(strip).length, 300 * 200 * 3);
});

test('data that the browser packed right is used as it is', async () => {
  let packedByBrowser;
  replaceCompressionStream(packed => (packedByBrowser = packed));
  const { strip } = await engine.codecs.tiffPage(picture(300, 200));
  assert.deepEqual(Buffer.from(strip), packedByBrowser);
});

/** Cuts fractions off instead of rounding, as Safari 16.4 and 17.0 do in code that runs often. */
class CuttingArray {
  constructor(...args) {
    return new Proxy(new Uint8ClampedArray(...args), {
      get(array, key) {
        const value = array[key];
        return typeof value === 'function' ? value.bind(array) : value;
      },
      set(array, key, value) {
        array[key] = Math.trunc(value);
        return true;
      },
    });
  }
}

const WHITE = [255, 255, 255, 255];
const paper = () => ({ data: new Uint8ClampedArray(60 * 40 * 4).fill(255), width: 60, height: 40 });
const edits = {
  resize: () => engine.resize(paper(), 37, 23),
  'resize with a border': () => engine.ops.frame(paper(), 50, 50, { mode: 'pad' }),
  'turn by a few degrees': () => engine.ops.rotateFree(paper(), 7, WHITE),
};
for (const [name, edit] of Object.entries(edits))
  test('white paper stays white and opaque: ' + name, () => {
    globalThis.Uint8ClampedArray = CuttingArray;
    const { data } = edit();
    assert.deepEqual([...new Set(data)], [255]);
  });

/** Runs the engine the way a worker does. What it answers goes to postMessage. Returns its global object. */
function startWorker(postMessage, timers = { setInterval, clearInterval }) {
  class WorkerGlobalScope {}
  const self = Object.assign(new WorkerGlobalScope(), { postMessage });
  const globals = { self, WorkerGlobalScope, TextDecoder, TextEncoder, ...timers };
  runInNewContext(script, globals, { filename });
  return self;
}

test('a worker also answers when its result cannot be sent', async () => {
  const sent = [];
  const worker = startWorker(message => {
    if (message.result) throw new Error('Data cannot be cloned, out of memory.');
    sent.push(message);
  });
  await worker.onmessage({ data: { path: 'health', args: [new Uint8Array(40), 'jpeg'] } });
  assert.equal(sent.at(-1).error, 'Data cannot be cloned, out of memory.');
});

test('a worker also answers when a picture did not arrive', () => {
  const sent = [];
  const worker = startWorker(message => sent.push(message));
  worker.onmessageerror?.();
  assert.equal(sent.at(-1).error, 'out of memory');
});

test('a timer keeps a worker awake while it works, and only then', async () => {
  const running = new Set();
  let answered = false;
  const worker = startWorker(
    message => {
      if (!message.ready) answered = true;
    },
    {
      setInterval: () => {
        const timer = {};
        running.add(timer);
        return timer;
      },
      clearInterval: timer => running.delete(timer),
    },
  );
  assert.equal(running.size, 0);
  const done = worker.onmessage({ data: { path: 'health', args: [new Uint8Array(40), 'jpeg'] } });
  assert.equal(running.size, 1);
  assert.equal(answered, false);
  await done;
  assert.equal(answered, true);
  assert.equal(running.size, 0);
});
