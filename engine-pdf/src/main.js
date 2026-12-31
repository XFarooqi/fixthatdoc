// Runs inside a classic blob worker; the same file also runs on the page, where it provides the pdf-lib namespace.
import * as comp from './compress.js';
import { isDamaged, repair } from './open.js';
import * as sec from './security.js';
import { setQpdfWasm, qpdfRun } from './qpdf.js';
import { serve } from './serve.js';
import * as tools from './tools.js';
export * as lib from '@cantoo/pdf-lib';
export const ops = {
  init: ({ wasm }) => {
    setQpdfWasm(wasm);
    return true;
  },
  compress: (a, onProgress) => comp.compress(a.bytes, { ...a.opts, onProgress }),
  encrypt: a => sec.encrypt(a.bytes, a.opts),
  repair: a => repair(a.bytes),
  isDamaged: a => isDamaged(a.bytes, a.password),
  encryptionInfo: a => sec.encryptionInfo(a.bytes, a.password),
  qpdf: a => qpdfRun(a.bytes, a.args),
  ...tools.ops,
};

/** The memory blocks of all files inside a value. */
function buffersIn(value, found = new Set(), depth = 0) {
  if (ArrayBuffer.isView(value)) found.add(value.buffer);
  else if (value && typeof value === 'object' && depth < 4)
    for (const item of Object.values(value)) buffersIn(item, found, depth + 1);
  return found;
}

const isWorker =
  typeof document === 'undefined' && typeof self !== 'undefined' && !!self.postMessage;
if (isWorker) serve(ops, result => [...buffersIn(result)]);
