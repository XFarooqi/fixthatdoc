// The document engine as it is in the app, with its real fonts, from a document to a PDF. For tests of what only shows in the file.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runInThisContext } from 'node:vm';

const pathOf = name => fileURLToPath(new URL('../../vendor/' + name, import.meta.url));
const vendor = name => new Uint8Array(readFileSync(pathOf(name)));

function run(name) {
  runInThisContext(readFileSync(pathOf(name), 'utf8'), { filename: pathOf(name) });
}
run('pdf/engine.js');
run('office/engine.js');
const { PDFEngine, OfficeEngine } = globalThis;
export const PDFLib = PDFEngine.lib;

const PACKS = ['arial', 'calibri', 'times', 'courier', 'symbols', 'arabic', 'nastaliq'];
const fonts = new Map();
for (const pack of PACKS) {
  const file = vendor(`office/fonts-${pack}.bin`);
  const length = new DataView(file.buffer).getUint32(0, true);
  const places = JSON.parse(new TextDecoder().decode(file.subarray(4, 4 + length)));
  for (const [name, [start, size]] of Object.entries(places))
    fonts.set(name, file.subarray(4 + length + start, 4 + length + start + size));
}

const { HBFont } = await OfficeEngine.initShaper(vendor('office/harfbuzz.wasm'));
const subset = await OfficeEngine.initSubsetter(vendor('office/harfbuzz-subset.wasm'));

/** Resolves with what docToPdf gives, and `pdf`: the file, read again. */
export async function toPdf(doc, env = {}) {
  const shaper = new OfficeEngine.TextEngine(HBFont, async name => fonts.get(name), {});
  const result = await OfficeEngine.docToPdf(doc, { PDFLib, subset, ...env }, { shaper });
  return { ...result, pdf: await PDFLib.PDFDocument.load(result.bytes, { updateMetadata: false }) };
}

export const textOf = (x, more = {}) => ({ t: 'p', runs: [{ x, size: 11, ...more }] });

const PAPER = { w: 595.3, h: 841.9, mt: 72, mr: 72, mb: 72, ml: 72 };
/** A document of one section. */
export const documentOf = (blocks, { meta = {}, ...section } = {}) => ({
  meta,
  sections: [{ page: PAPER, blocks, ...section }],
});
