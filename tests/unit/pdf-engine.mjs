// The PDF engine as it is in the app, run in Node, and a way to look into what it makes.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInThisContext } from 'node:vm';

const vendored = name => fileURLToPath(new URL('../../vendor/pdf/' + name, import.meta.url));

// qpdf asks for these two when it runs in Node.
globalThis.__dirname = import.meta.dirname;
globalThis.require = createRequire(import.meta.url);
// It also leaves its own exit code behind, 3 when it has mended something. A failed test sets the code after this.
after(() => (process.exitCode = undefined));
const filename = vendored('engine.js');
runInThisContext(readFileSync(filename, 'utf8'), { filename });

export const { ops } = globalThis.PDFEngine;
await ops.init({ wasm: new Uint8Array(readFileSync(vendored('qpdf.wasm'))) });

/**
 * A PDF as text in which nothing is packed, so that a test can look for instructions and entries. Each byte is one letter.
 * With isDecoded the data of JPEG pictures are unpacked as well.
 */
export async function unpacked(bytes, { isDecoded = false } = {}) {
  const level = isDecoded ? 'all' : 'generalized';
  const args = ['--qdf', '--normalize-content=n', `--decode-level=${level}`, '@in', '@out'];
  const result = await ops.qpdf({ bytes, args });
  return Buffer.from(result.bytes).toString('latin1');
}

/** The pictures in a text from unpacked(): [{ dict, data }], the dictionary as text and the data as bytes. */
export function picturesIn(text) {
  const pattern = /<<((?:(?!endobj)[^])*?)>>\nstream\n([^]*?)\nendstream/g;
  return [...text.matchAll(pattern)]
    .map(([, dict, data]) => ({
      dict: dict.replace(/\s+/g, ' '),
      data: Buffer.from(data, 'latin1'),
    }))
    .filter(({ dict }) => dict.includes('/Subtype /Image'));
}
