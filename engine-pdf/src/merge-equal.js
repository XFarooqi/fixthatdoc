// Files that were put together from others often have the same font or the same picture many times. Here one of each is kept.
import { N, nameOf, PDFArray, PDFDict, PDFRawStream, PDFRef, PDFStream } from './doc.js';

const MOST_ROUNDS = 6; // equal parts can make the things that use them equal, so it is worth looking again
const SHORTEST_LIST = 9; // the widths of a font are a long list. Short ones are not worth it
/** Dictionaries that can be shared. Pages, comments, fields and layers have to stay what they are, even if they look equal. */
const SHARED_TYPES = new Set(['Font', 'FontDescriptor', 'ExtGState']);
const OWN_TYPES = new Set(['ObjStm', 'XRef', 'Metadata']);
/** Entries that tie a stream to one place in the document. */
const TIES = ['StructParent', 'StructParents', 'OC'];

const fingerprints = new WeakMap();

/** Two numbers from the bytes that are only equal by chance when the bytes differ. The bytes are compared as well. */
function fingerprint(bytes) {
  if (!fingerprints.has(bytes)) fingerprints.set(bytes, newFingerprint(bytes));
  return fingerprints.get(bytes);
}

function newFingerprint(bytes) {
  let first = 0x811c9dc5;
  let second = 0x1b873593;
  for (const byte of bytes) {
    first = Math.imul(first ^ byte, 0x01000193);
    second = Math.imul((second + byte) ^ (second >>> 13), 0x5bd1e995);
  }
  return `${first >>> 0} ${second >>> 0} ${bytes.length}`;
}

const areEqual = (a, b) => a.length === b.length && a.every((byte, i) => byte === b[i]);

/** A text that is the same for equal objects, or undefined for objects that must not be merged. */
function keyOf(object) {
  if (object instanceof PDFRawStream) {
    const { dict, contents } = object;
    if (OWN_TYPES.has(nameOf(dict.lookup(N('Type')))) || TIES.some(key => dict.get(N(key))))
      return undefined;
    return dict.toString() + fingerprint(contents);
  }
  if (object instanceof PDFDict && SHARED_TYPES.has(nameOf(object.lookup(N('Type')))))
    return object.toString();
  if (object instanceof PDFArray && object.size() >= SHORTEST_LIST) return object.toString();
  return undefined;
}

/** Which objects are copies of others: a Map from their tag to the reference of the first one. */
function copiesIn(context) {
  const firsts = new Map();
  const copies = new Map();
  for (const [ref, object] of context.enumerateIndirectObjects()) {
    const key = keyOf(object);
    if (key === undefined) continue;
    const first = firsts.get(key);
    if (!first) firsts.set(key, { ref, contents: object.contents });
    else if (!object.contents || areEqual(object.contents, first.contents))
      copies.set(ref.tag, first.ref);
  }
  return copies;
}

/** Changes all references inside of an object. `replacements` is a Map from tags to other references. */
function redirect(object, replacements) {
  const container = object instanceof PDFStream ? object.dict : object;
  const isList = container instanceof PDFArray;
  if (!isList && !(container instanceof PDFDict)) return;
  const entries = isList ? container.asArray().entries() : container.entries();
  for (const [key, value] of [...entries]) {
    if (!(value instanceof PDFRef)) redirect(value, replacements);
    else if (replacements.has(value.tag)) container.set(key, replacements.get(value.tag));
  }
}

/** Merges equal pictures, fonts and other data. Returns how many copies there were. */
export function mergeEqual({ context }) {
  let count = 0;
  for (let round = 0; round < MOST_ROUNDS; round++) {
    const copies = copiesIn(context);
    if (!copies.size) break;
    count += copies.size;
    const objects = context.enumerateIndirectObjects();
    for (const [ref, object] of objects)
      if (copies.has(ref.tag)) context.delete(ref);
      else redirect(object, copies);
  }
  return count;
}
