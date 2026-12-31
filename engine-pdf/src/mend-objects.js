// Small faults inside the objects of a file. The programs that read it after this one take them in different ways: one
// stops when a reference has another generation than its object, one when a reference has a number beyond 32 bits or
// when a name has a zero byte in it. Here they are put right once, so that all programs see the same file.
import { PDFArray, PDFDict, PDFInvalidObject, PDFNull, PDFRef, PDFStream } from './doc.js';

const ZERO_BYTE = '#00'; // as it is written in a name

/** Lets references with a wrong generation lead to their object. Returns how many it has changed. */
export function mendReferences(context) {
  const objects = context.enumerateIndirectObjects();
  const known = new Set(objects.map(([ref]) => ref));
  const byNumber = new Map(objects.map(([ref]) => [ref.objectNumber, ref]));
  return replaceEntries(context, value =>
    value instanceof PDFRef && !known.has(value)
      ? byNumber.get(value.objectNumber) || value
      : value,
  );
}

/**
 * Takes out everything that cannot be read: references that lead nowhere, objects and names that are broken. Returns
 * how many there were. Look for lost parts before this, afterwards there is no trace of them.
 */
export function dropUnreadable(context) {
  const known = new Set();
  let broken = 0;
  for (const [ref, object] of context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFInvalidObject)) {
      known.add(ref);
      continue;
    }
    context.delete(ref);
    broken++;
  }
  const isLost = value => value instanceof PDFRef && !known.has(value);
  return broken + replaceEntries(context, value => (isLost(value) ? PDFNull : value), isUsable);
}

const isUsable = key => typeof key === 'number' || !key.asString().includes(ZERO_BYTE);

/** Puts replace(value) in the place of every value that is different, in all objects. Returns how many were. */
function replaceEntries(context, replace, isGoodKey = () => true) {
  let changes = 0;
  const waiting = [];
  const replaceIn = (entries, set) => {
    for (const [key, value] of entries) {
      const better = isGoodKey(key) ? replace(value) : PDFNull;
      if (better === value) waiting.push(value);
      else {
        set(key, better);
        changes++;
      }
    }
  };
  const visit = value => {
    if (value instanceof PDFArray)
      replaceIn(value.asArray().entries(), (i, better) => value.set(i, better));
    const dict = value instanceof PDFStream ? value.dict : value;
    if (dict instanceof PDFDict)
      replaceIn(dict.entries(), (key, better) => {
        if (better === PDFNull) dict.delete(key);
        else dict.set(key, better);
      });
  };
  for (const [, object] of context.enumerateIndirectObjects()) {
    waiting.push(object);
    while (waiting.length) visit(waiting.pop());
  }
  const { trailerInfo } = context;
  for (const [key, value] of Object.entries(trailerInfo)) {
    const better = replace(value);
    if (better === value) continue;
    trailerInfo[key] = better === PDFNull ? undefined : better;
    changes++;
  }
  return changes;
}
