// Single modules of the PDF engine in Node. Some of them use libraries that are only installed for building the engine.
// The finished engine holds the largest one, so the modules get it from there. Node itself can unpack data.
import { register } from 'node:module';
import './pdf-engine.mjs';

const { lib } = globalThis.PDFEngine;

const asUrl = code => 'data:text/javascript,' + encodeURIComponent(code);
const LIBRARIES = {
  '@cantoo/pdf-lib': asUrl(`export const { ${Object.keys(lib)} } = globalThis.PDFEngine.lib;`),
  fflate: asUrl(`import { deflateSync, inflateSync } from 'node:zlib';
    export const unzlibSync = bytes => new Uint8Array(inflateSync(bytes));
    export const zlibSync = bytes => new Uint8Array(deflateSync(bytes));
    export class Unzlib {}`),
};
register(
  asUrl(`const LIBRARIES = ${JSON.stringify(LIBRARIES)};
    export const resolve = (name, context, next) =>
      LIBRARIES[name] ? { url: LIBRARIES[name], shortCircuit: true } : next(name, context);`),
);

/** One module of engine-pdf/src. */
export const load = name => import('../../engine-pdf/src/' + name + '.js');
