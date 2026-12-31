// Rewrites the drawing instructions of a file for fonts whose letters have new numbers.
import { N, PDFRawStream, PDFStream } from './doc.js';
import { replaceParts } from './content.js';
import { latinBytes } from './font-bytes.js';

/**
 * use: see FontUse. plans: Map of fonts that get new numbers, each with encode(bytes). gone: fonts that nothing
 * shows any more; instructions that still choose one are taken out.
 * Returns a Map: page or stream -> its new instructions.
 */
export function newTexts({ units }, plans, gone) {
  const changed = new Map();
  for (const [holder, { bytes: old, shows, choices }] of units) {
    const parts = [];
    for (const { font, texts } of shows.values())
      for (const { from, to, bytes, isHex } of plans.has(font) ? texts : []) {
        const next = plans.get(font).encode(bytes);
        if (!isSame(next, bytes)) parts.push({ start: from, end: to, text: written(next, isHex) });
      }
    for (const { start, end, font, isNeeded } of choices.values())
      if (gone.has(font) && !isNeeded) parts.push({ start, end, text: '' });
    if (parts.length) changed.set(holder, replaceParts(old, parts));
  }
  return changed;
}

/**
 * Puts new instructions in their places. A page gets a stream of its own, because pages can share parts. refs: Map
 * from every object of the file to its reference.
 */
export function replaceTexts({ context }, changed, refs) {
  for (const [holder, bytes] of changed) {
    if (!(holder instanceof PDFStream)) {
      holder.set(N('Contents'), context.register(PDFRawStream.of(context.obj({}), bytes)));
      continue;
    }
    const dict = holder.dict.clone(context);
    for (const key of ['Filter', 'DecodeParms', 'Length', 'DL']) dict.delete(N(key));
    context.assign(refs.get(holder), PDFRawStream.of(dict, bytes));
  }
}

const isSame = (a, b) => a.length === b.length && a.every((byte, i) => byte === b[i]);

const ESCAPED = { 13: '\\r', 40: '\\(', 41: '\\)', 92: '\\\\' }; // a bare 13 would be read as a line feed

/** The bytes as they stand between instructions. */
function written(bytes, isHex) {
  if (isHex)
    return latinBytes(
      '<' + Array.from(bytes, byte => HEX[byte >> 4] + HEX[byte & 15]).join('') + '>',
    );
  const text = Array.from(bytes, byte => ESCAPED[byte] ?? String.fromCharCode(byte)).join('');
  return latinBytes('(' + text + ')');
}

const HEX = '0123456789abcdef';
