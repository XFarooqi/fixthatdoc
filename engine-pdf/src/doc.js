// Thin helpers over the pdf-lib object model (works with @cantoo/pdf-lib and the original).
import {
  PDFDocument,
  PDFName,
  PDFDict,
  PDFArray,
  PDFRef,
  PDFRawStream,
  PDFStream,
  PDFNumber,
  PDFString,
  PDFHexString,
  PDFNull,
  PDFBool,
  PDFInvalidObject,
  PDFCatalog,
  PDFPageLeaf,
  PDFPageTree,
  decodePDFRawStream,
} from '@cantoo/pdf-lib';
import { Unzlib, unzlibSync } from 'fflate';
export {
  PDFDocument,
  PDFName,
  PDFDict,
  PDFArray,
  PDFRef,
  PDFRawStream,
  PDFStream,
  PDFNumber,
  PDFString,
  PDFHexString,
  PDFNull,
  PDFBool,
  PDFInvalidObject,
  PDFCatalog,
  PDFPageLeaf,
  PDFPageTree,
};
export const N = s => PDFName.of(s);
export const nameOf = v => (v instanceof PDFName ? v.decodeText() : null);
/** An error whose text is a sentence for the user. */
export const refusal = sentence => Object.assign(new Error(sentence), { name: 'Refusal' });

export const numbers = a => {
  const r = [];
  if (a instanceof PDFArray)
    for (let i = 0; i < a.size(); i++) {
      const v = a.lookup(i);
      r.push(v instanceof PDFNumber ? v.asNumber() : NaN);
    }
  return r;
};

const DEEPEST = 64; // lists above a page. A list can by mistake stand above itself

/** An entry of a page, or of the lists above it, as it is written there: often a reference. */
export function inheritedEntry(leaf, key) {
  let node = leaf;
  for (let depth = 0; node instanceof PDFDict && depth < DEEPEST; depth++) {
    const value = node.lookup(N(key));
    if (value !== undefined && value !== PDFNull) return node.get(N(key));
    node = node.lookup(N('Parent'));
  }
  return undefined;
}

export const inherited = (leaf, key) => leaf.context.lookup(inheritedEntry(leaf, key));

/** Decoded bytes of a non-image stream, or null when it cannot be decoded (crypt filters, broken data). */
export function streamBytes(s) {
  if (!(s instanceof PDFStream)) return null;
  if (!(s instanceof PDFRawStream)) return s.getUnencodedContents ? s.getUnencodedContents() : null;
  if (!s.contents.length) return new Uint8Array(0); // empty is fine, although no filter can unpack it
  const p = s.dict.lookup(N('DecodeParms')),
    pred = d => (d instanceof PDFDict ? (d.lookup(N('Predictor'))?.asNumber?.() ?? 1) : 1);
  if (p instanceof PDFArray ? p.asArray().some((_, i) => pred(p.lookup(i)) > 1) : pred(p) > 1)
    return unpredict(s, p);
  try {
    return decodePDFRawStream(s).decode();
  } catch {
    return null;
  }
}
/** pdf-lib does not undo PNG predictors. Some writers use them on content streams, so do it here (single Flate filter). */
function unpredict(s, p) {
  const f = s.dict.lookup(N('Filter')),
    name = f instanceof PDFArray ? f.size() === 1 && nameOf(f.lookup(0)) : nameOf(f);
  if (p instanceof PDFArray) p = p.size() === 1 ? p.lookup(0) : null;
  if (name !== 'FlateDecode' || !(p instanceof PDFDict)) return null;
  const g = (k, d) => p.lookup(N(k))?.asNumber?.() ?? d,
    bpp = Math.max(1, (g('Colors', 1) * g('BitsPerComponent', 8)) >> 3),
    row = Math.ceil((g('Columns', 1) * g('Colors', 1) * g('BitsPerComponent', 8)) / 8);
  if (g('Predictor', 1) < 10) return null;
  let z;
  try {
    z = unzlibSync(s.contents);
  } catch {
    return null;
  }
  const rows = Math.ceil(z.length / (row + 1)),
    out = new Uint8Array(rows * row);
  for (let y = 0; y < rows; y++) {
    const t = z[y * (row + 1)],
      i = y * (row + 1) + 1,
      o = y * row;
    for (let x = 0; x < row; x++) {
      const a = x >= bpp ? out[o + x - bpp] : 0,
        b = y ? out[o + x - row] : 0,
        c = x >= bpp && y ? out[o + x - row - bpp] : 0;
      let q = 0;
      if (t === 1) q = a;
      else if (t === 2) q = b;
      else if (t === 3) q = (a + b) >> 1;
      else if (t === 4) {
        const e = a + b - c,
          pa = Math.abs(e - a),
          pb = Math.abs(e - b),
          pc = Math.abs(e - c);
        q = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[o + x] = (z[i + x] || 0) + q;
    }
  }
  return out;
}

/**
 * All drawing instructions of a page in one piece, or null when a part of them cannot be read. isTolerant: of a
 * damaged part take what comes before the damage.
 */
export function pageContent(leaf, { isTolerant = false } = {}) {
  const contents = leaf.lookup(N('Contents'));
  const list =
    contents instanceof PDFArray
      ? contents.asArray().map((_, i) => contents.lookup(i))
      : [contents];
  const parts = [];
  for (const part of list) {
    if (!(part instanceof PDFStream)) continue; // viewers skip it, too
    const bytes = streamBytes(part) || (isTolerant && bytesBeforeDamage(part));
    if (!bytes) return null;
    parts.push(bytes, LINE_FEED);
  }
  return joined(parts);
}

const LINE_FEED = Uint8Array.of(10);

function joined(parts) {
  const all = new Uint8Array(parts.reduce((sum, { length }) => sum + length, 0));
  let position = 0;
  for (const part of parts) {
    all.set(part, position);
    position += part.length;
  }
  return all;
}

/** What can be unpacked of a damaged stream, or null when it is packed in another way than Flate. */
function bytesBeforeDamage(damagedStream) {
  const { dict, contents } = damagedStream;
  const filter = dict.lookup(N('Filter'));
  const name = nameOf(
    filter instanceof PDFArray && filter.size() === 1 ? filter.lookup(0) : filter,
  );
  if (name !== 'FlateDecode' || dict.lookup(N('DecodeParms'))) return null;
  const parts = [];
  const unpacker = new Unzlib(part => parts.push(part));
  try {
    for (let i = 0; i < contents.length; i += SMALL_STEP)
      unpacker.push(contents.subarray(i, i + SMALL_STEP), i + SMALL_STEP >= contents.length);
  } catch {
    // Here is the damage. What came out before it is in the list.
  }
  return joined(parts);
}

const SMALL_STEP = 64; // bytes. What was unpacked in the step with the damage is lost
