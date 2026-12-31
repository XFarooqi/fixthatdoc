'use strict';
// Runs the picture engine (vendor/image/engine.js) in workers, so that the page stays usable while
// pictures are being processed. Where a browser refuses workers, the engine runs on the page.
//
// Memory decides how this works. A photo of 12 megapixels is 48 MB of pixels, the JPG codec needs four
// times that, and a phone closes a page that takes too much. So pictures are handed over instead of
// copied where possible, and workers that have grown are replaced.
const DC = window.DC;
const I = (DC.img ||= {});

// WASM parts of the engine, and the embedded libraries that hold them.
const PARTS = {
  mozjpeg_enc: 'mozjpeg-enc',
  mozjpeg_dec: 'mozjpeg-dec',
  webp_enc: 'webp-enc',
  oxipng: 'oxipng',
  heif: 'libheif',
};

const isSmallDevice = matchMedia('(pointer: coarse)').matches || navigator.deviceMemory <= 4;
const hasMuchMemory = navigator.deviceMemory >= 8; // only Chromium tells
const halfTheCores = Math.floor((navigator.hardwareConcurrency || 2) / 2);
/** How many pictures are processed at the same time at most, and how many pixels they have together. */
I.MAX_AT_ONCE = DC.clamp(halfTheCores, 1, isSmallDevice ? 2 : 4);
I.MAX_PIXELS_AT_ONCE = isSmallDevice ? 16e6 : hasMuchMemory ? 48e6 : 32e6;

const START_TIMEOUT = 20000; // milliseconds
const IDLE_TIMEOUT = 15000;
// The memory of a codec only shrinks when its worker ends. Above this the worker is replaced.
const MAX_CODEC_BYTES = 150e6;

/* ---------- the engine on the page ---------- */

let pageEngine = null;

/** The engine itself, for quick work such as reading a file header. */
I.engine = () => {
  pageEngine ||= loadEngine().catch(error => {
    pageEngine = null;
    throw error;
  });
  return pageEngine;
};

async function loadEngine() {
  await DC.script('image-engine');
  const engine = window.ImgEngine;
  for (const [part, library] of Object.entries(PARTS))
    engine.supply(part, () => DC.libBytes(library));
  engine.supply('heif_js', () => DC.script('libheif-js'));
  return engine;
}

const functionAt = (engine, path) => path.split('.').reduce((object, key) => object[key], engine);

/* ---------- one worker ---------- */

/** Safari lets a worker of a file:// page load nothing, so everything it needs is in one script. */
async function workerUrl() {
  const scripts = [await DC.libBytes('libheif-js'), '\n', await DC.libBytes('image-engine')];
  return URL.createObjectURL(new Blob(scripts, { type: 'text/javascript' }));
}

/** The memory blocks of all pictures and files inside a value. */
function buffersIn(value, found = new Set()) {
  if (value?.buffer instanceof ArrayBuffer) found.add(value.buffer);
  else if (Array.isArray(value)) value.forEach(item => buffersIn(item, found));
  else if (value && typeof value === 'object') buffersIn(Object.values(value), found);
  return [...found];
}

/** Resolves when the script of a new worker is running. */
async function started(worker) {
  let timer;
  try {
    await new Promise((resolve, reject) => {
      worker.onmessage = resolve;
      worker.onerror = event => reject(new Error(event.message || 'worker refused'));
      timer = setTimeout(() => reject(new Error('the worker did not start')), START_TIMEOUT);
    });
  } catch (error) {
    worker.terminate();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** A worker with the engine in it. It does one job at a time. */
class EngineWorker {
  static async start() {
    const url = await workerUrl();
    try {
      const worker = new Worker(url);
      await started(worker);
      return new EngineWorker(worker);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  constructor(worker) {
    this.worker = worker;
    this.usable = true;
    this.job = null; // the promise functions of the job it is doing
    worker.onmessage = ({ data }) => (data.need ? this.sendPart(data.need) : this.finish(data));
    worker.onerror = event => {
      event.preventDefault();
      this.end(new Error(event.message || 'out of memory'));
    };
    // The browser had no memory left to unpack the answer. Chromium has no "onmessageerror" for workers.
    worker.addEventListener('messageerror', () => this.end(new Error('out of memory')));
  }

  run({ path, args, handOver }) {
    return new Promise((resolve, reject) => {
      this.job = { resolve, reject };
      this.worker.postMessage({ path, args }, handOver ? buffersIn(args) : []);
    });
  }

  async sendPart(part) {
    const bytes = await DC.libBytes(PARTS[part]).catch(error => console.warn(error));
    this.worker.postMessage({ part, bytes });
  }

  finish({ result, error, codecBytes }) {
    const { resolve, reject } = this.job;
    this.job = null;
    // After an error a codec may be left in a broken state.
    if (error || codecBytes > MAX_CODEC_BYTES) this.end();
    if (error) reject(new Error(error));
    else resolve(result);
  }

  end(error = new DC.Cancelled()) {
    this.usable = false;
    this.worker.terminate();
    this.job?.reject(error);
    this.job = null;
  }
}

/* ---------- the queue ---------- */

const waiting = []; // jobs in the order they came
const running = new Set();
let idleWorkers = [];
let idleTimer = 0;
let hadWorker = false;
let workersRefused = false;

function startWaitingJobs() {
  clearTimeout(idleTimer);
  const most = workersRefused ? 1 : I.MAX_AT_ONCE;
  while (waiting.length && running.size < most) start(waiting.shift());
  if (!running.size) idleTimer = setTimeout(endIdleWorkers, IDLE_TIMEOUT);
}

function endIdleWorkers() {
  for (const worker of idleWorkers) worker.end();
  idleWorkers = [];
}

async function start(job) {
  running.add(job);
  try {
    job.worker = await takeWorker();
    if (job.stopped) return;
    job.resolve(await (job.worker ? job.worker.run(job) : runOnPage(job)));
  } catch (error) {
    job.reject(error);
  } finally {
    running.delete(job);
    if (job.worker?.usable) idleWorkers.push(job.worker);
    startWaitingJobs();
  }
}

/** A worker for the next job, or null when it has to run on the page. */
async function takeWorker() {
  if (idleWorkers.length) return idleWorkers.pop();
  if (workersRefused) return null;
  try {
    const worker = await EngineWorker.start();
    hadWorker = true;
    return worker;
  } catch (error) {
    console.warn('The picture engine runs on the page:', error.message);
    workersRefused = !hadWorker;
    return null;
  }
}

async function runOnPage({ path, args }) {
  const engine = await I.engine();
  return functionAt(engine, path)(...args);
}

function stopJob(job) {
  job.stopped = true;
  const position = waiting.indexOf(job);
  if (position >= 0) waiting.splice(position, 1);
  else job.worker?.end();
  job.reject(new DC.Cancelled());
}

async function runJob(path, args, ctx, handOver) {
  const signal = ctx?.signal;
  if (signal?.aborted) throw new DC.Cancelled();
  const job = { path, args, handOver, worker: null, stopped: false };
  const result = new Promise((resolve, reject) => Object.assign(job, { resolve, reject }));
  const onStop = () => stopJob(job);
  signal?.addEventListener('abort', onStop, { once: true });
  waiting.push(job);
  startWaitingJobs();
  try {
    return await result;
  } finally {
    signal?.removeEventListener('abort', onStop);
  }
}

/** Runs one function of the engine: I.job('resize', [picture, 800, 600], ctx). Stop ends it at once. */
I.job = (path, args, ctx) => runJob(path, args, ctx, false);

/**
 * The same for pictures and files that nobody needs afterwards. They are handed over to the worker, which
 * saves a copy of all their pixels, and are empty on the page from then on.
 */
I.finalJob = (path, args, ctx) => runJob(path, args, ctx, true);
