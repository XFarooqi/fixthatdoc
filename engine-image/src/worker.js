// The same bundle runs on the page and in a worker. In a worker, libheif.js stands in front of it in the
// same script. There it answers { path: 'codecs.jpeg', args: [...] } and asks the page for a WASM part
// when a job first needs it.
import * as engine from './index.js';

const PARTS = ['mozjpeg_enc', 'mozjpeg_dec', 'webp_enc', 'oxipng', 'heif'];
const LOST = 'out of memory'; // why a browser cannot unpack a message
const STAY_AWAKE = 200; // milliseconds, see answer()

/** The memory blocks of all pictures and files inside a value. */
function buffersIn(value, found = new Set()) {
  if (value?.buffer instanceof ArrayBuffer) found.add(value.buffer);
  else if (Array.isArray(value)) value.forEach(item => buffersIn(item, found));
  else if (value && typeof value === 'object') buffersIn(Object.values(value), found);
  return [...found];
}

/** Frees memory now. Safari collects garbage in a worker so late that a batch of photos would fill it. */
function release(buffers) {
  for (const buffer of buffers) if (buffer.byteLength) buffer.transfer?.(0);
}

function serve() {
  const requests = {}; // name of a part -> the promise functions that wait for it
  for (const name of PARTS)
    engine.supply(name, () => {
      self.postMessage({ need: name });
      return new Promise((resolve, reject) => {
        requests[name] = { resolve, reject };
      });
    });

  const receivePart = ({ part, bytes }) => {
    if (bytes) requests[part].resolve(bytes);
    else requests[part].reject(new Error('Could not load ' + part));
  };

  /** The page waits until it gets an answer, so there has to be one in any case. */
  const send = reply => {
    try {
      self.postMessage(reply, buffersIn(reply.result));
    } catch (error) {
      self.postMessage({ error: String(error?.message || error), codecBytes: reply.codecBytes });
    }
  };

  const answer = async ({ path, args }) => {
    const reply = {};
    // WebKit 17.0 sometimes sleeps on when a WASM part is ready, and the page would wait forever. Any timer wakes it.
    const timer = setInterval(() => {}, STAY_AWAKE);
    try {
      const run = path.split('.').reduce((object, key) => object[key], engine);
      reply.result = await run(...args);
    } catch (error) {
      reply.error = String(error?.message || error);
    }
    clearInterval(timer);
    reply.codecBytes = engine.codecs.codecBytes();
    send(reply);
    release(buffersIn(args));
  };

  self.onmessage = ({ data }) => (data.part ? receivePart(data) : answer(data));
  self.onmessageerror = () => send({ error: LOST });
  self.postMessage({ ready: true });
}

globalThis.ImgEngine = engine;
if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) serve();
