'use strict';
// The PDF engines. Each runs in a worker, so that the page stays quick and a job can be stopped at any time.
const DC = window.DC;
const { UserError } = DC;
const P = (DC.pdf ||= {});

function blobWorker(...parts) {
  const url = URL.createObjectURL(new Blob(parts, { type: 'text/javascript' }));
  const w = new Worker(url);
  return new Promise((ok, no) => {
    const done = f => {
      clearTimeout(t);
      URL.revokeObjectURL(url);
      f();
    };
    const t = setTimeout(
      () =>
        done(() => {
          w.terminate();
          no(new Error('worker did not start'));
        }),
      20000,
    );
    w.addEventListener('message', () => done(() => ok(w)), { once: true });
    w.addEventListener(
      'error',
      e =>
        done(() => {
          w.terminate();
          no(new Error(e.message || 'worker refused'));
        }),
      { once: true },
    );
  });
}
P.blobWorker = blobWorker;

/** A worker that answers { id, op, args }. Stopping it is the only way to interrupt a long job, so it restarts by itself. */
function client(code, wasm, fallback) {
  let ready = null;
  let wait = new Map();
  let id = 0;
  let gen = 0;
  const stop = err => {
    const r = ready;
    const old = wait;
    gen++;
    ready = null;
    wait = new Map();
    if (r)
      r.then(
        s => s.w && s.w.terminate(),
        () => {},
      );
    for (const p of old.values()) p.no(err);
  };
  const start = () => {
    if (ready) return ready;
    const me = (ready = (async () => {
      const [js, bin] = await Promise.all([DC.libBytes(code), DC.libBytes(wasm)]);
      let w;
      try {
        w = await P.blobWorker(js);
      } catch (e) {
        if (!fallback) throw e;
        console.warn(`${code} runs on the page:`, e.message);
        const ops = await fallback();
        await ops.init({ wasm: bin });
        return { ops };
      }
      w.onmessage = ({ data: d }) => {
        const p = wait.get(d.id);
        if (!p) return;
        if ('progress' in d) return p.tell(d.progress);
        wait.delete(d.id);
        if (!d.error) return p.ok(d.result);
        p.no(Object.assign(new Error(d.error.message), d.error));
        // After such an error the program in the worker is unusable. The next job gets a new one.
        if (d.error.name === 'RuntimeError' && ready === me) stop(new Error(d.error.message));
      };
      w.onerror = e => {
        if (ready === me) stop(new Error(e.message || 'the PDF engine stopped'));
      };
      await new Promise((ok, no) => {
        wait.set(++id, { ok, no, tell() {} });
        w.postMessage({ id, op: 'init', args: { wasm: bin } });
      });
      return { w };
    })());
    me.catch(() => {
      if (ready === me) ready = null;
    });
    return me;
  };
  return async (op, args, onProgress, { signal, move = [] } = {}) => {
    const check = () => {
      if (signal && signal.aborted) throw new DC.Cancelled();
    };
    let s;
    for (;;) {
      check();
      const g = gen;
      try {
        s = await start();
      } catch (e) {
        check();
        if (g !== gen) continue;
        throw e;
      }
      if (g === gen) break;
    } // someone else's Stop may have ended the worker meanwhile
    check();
    const tell = p => {
      if (onProgress && !(signal && signal.aborted)) onProgress(p);
    };
    if (s.ops) return s.ops[op](args, tell);
    const cancel = () => stop(new DC.Cancelled());
    if (signal) signal.addEventListener('abort', cancel, { once: true });
    try {
      return await new Promise((ok, no) => {
        wait.set(++id, { ok, no, tell });
        s.w.postMessage({ id, op, args }, [...new Set(move.map(b => b.buffer))]);
      });
    } finally {
      if (signal) signal.removeEventListener('abort', cancel);
    }
  };
}

const engine = client('pdf-engine', 'qpdf-wasm', async () => {
  await DC.script('pdf-engine');
  return window.PDFEngine.ops;
});

/** engine(op, args, onProgress, { signal, move }): bytes listed in `move` are handed over, not copied. */
P.engine = async (op, args, onProgress, o) => {
  try {
    return await engine(op, args, onProgress, o);
  } catch (e) {
    if (e.name === 'FieldError') throw new UserError(`${e.message}.`);
    if (e.name === 'Refusal') throw Object.assign(new UserError(e.message), { isRefusal: true });
    if (e.name === 'Damaged') {
      console.warn(e.message);
      throw Object.assign(
        new UserError('This PDF is damaged and could not be opened. Try the Repair PDF tool.'),
        { damaged: true },
      );
    }
    throw e;
  }
};

P.pdfium = client('pdfium', 'pdfium-wasm');

/** The pdf-lib namespace, on the page. */
P.lib = async () => {
  await DC.script('pdf-engine');
  return window.PDFEngine.lib;
};

P.job = (ctx, move = []) => ({ signal: ctx.signal, move });
