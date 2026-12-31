// Opens files as they come: locked, damaged, or cut off.
import { inherited, N, pageContent, PDFDict, PDFDocument, PDFStream, refusal } from './doc.js';
import { isIndexRight } from './index-check.js';
import { dropLostPages } from './lost-pages.js';
import { dropUnreadable, mendReferences } from './mend-objects.js';
import { mendPageTree } from './page-tree.js';
import { qpdfAvailable, qpdfRun } from './qpdf.js';

export class PasswordNeeded extends Error {
  constructor(isWrong) {
    super(isWrong ? 'Wrong password' : 'This PDF needs a password');
    this.name = 'PasswordNeeded';
    this.wrong = isWrong;
  }
}

const damaged = reason => Object.assign(new Error(reason), { name: 'Damaged' });

const NOT_WITH_A_PASSWORD =
  'This PDF is not locked with a password, but in another way, for example with a certificate. It can only be opened in the program it was made for. Save a copy without protection there.';

/* ---------- reading and writing ---------- */

/**
 * Reading and writing without the pauses of the library. It makes one after every 50 objects, so that a page stays
 * usable. Here it runs in a worker, where that only costs time: seconds for a large file.
 */
export const readPdf = (bytes, options) =>
  PDFDocument.load(bytes, { updateMetadata: false, parseSpeed: Infinity, ...options });

export const writePdf = (doc, options) =>
  doc.save({
    addDefaultPage: false,
    updateFieldAppearances: false,
    objectsPerTick: Infinity,
    ...options,
  });

/** The bytes of a document, packed as small as it goes without changing anything. */
export async function packPdf(doc) {
  if (!qpdfAvailable()) return writePdf(doc);
  const plain = await writePdf(doc, { useObjectStreams: false });
  try {
    return (await qpdfRun(plain, PACKED)).bytes;
  } catch {
    return writePdf(doc);
  }
}
const PACKED = ['--object-streams=generate', '@in', '@out'];

/**
 * Lets qpdf write a file in another way. It needs the list of objects at the end of the file. Where that is damaged,
 * it gets the file as the other library has read it, which can do without.
 */
export async function rewrite(bytes, args) {
  try {
    return (await qpdfRun(bytes, args)).bytes;
  } catch (error) {
    if (!isUnreadable(error)) throw error;
    const { doc } = await openPdf(bytes);
    return (await qpdfRun(await writePdf(doc, { useObjectStreams: false }), args)).bytes;
  }
}

const isUnreadable = error => error.code === 2 && !/invalid password/i.test(error.message);

/* ---------- opening ---------- */

/**
 * Opens any file. Returns { doc, bytes, wasLocked, isChanged, damage }. bytes is the input, or what was made of it when
 * it had to be unlocked or repaired. isChanged: it had to be repaired. damage is null when nothing seems to be
 * missing, or
 *   missing, total  how many of the pages are not there, 0 when that is not known
 *   empty           numbers of pages whose drawing is lost
 *   pictures        numbers of pages with a lost picture
 *   isCutOff        true when the file had to be searched for its parts, so nobody knows what it had
 * isThorough: looks for lost parts even when the file seems to be fine.
 */
export async function openPdf(input, { password, isThorough = false } = {}) {
  const wasLocked = await isLocked(input);
  const bytes = wasLocked ? await unlock(input, password) : input;
  const opened =
    (await openSound(bytes, isThorough)) || (await openRepaired(bytes)) || (await search(bytes));
  return { ...opened, wasLocked };
}

/** The normal way. null when something in the file cannot be read. */
async function openSound(bytes, isThorough) {
  try {
    const doc = await readPdf(bytes, { throwOnInvalidObject: true });
    const isRight = isIndexRight(bytes, doc.context);
    return await finishOpening(doc, isRight ? bytes : null, { isThorough });
  } catch {
    return null;
  }
}

/** qpdf can put many small faults right. */
async function openRepaired(bytes) {
  if (!qpdfAvailable()) return null;
  try {
    const { bytes: repaired } = await qpdfRun(bytes, ['@in', '@out']);
    const doc = await readPdf(repaired, { throwOnInvalidObject: true });
    return await finishOpening(doc, repaired, { isThorough: true, isChanged: true });
  } catch {
    return null;
  }
}

/** The last way: takes every object that can be read. */
async function search(bytes) {
  let doc;
  try {
    doc = await readPdf(bytes);
  } catch (error) {
    throw damaged(error.message);
  }
  const hadList =
    doc.catalog instanceof PDFDict && doc.catalog.lookup(N('Pages')) instanceof PDFDict;
  const opened = await finishOpening(doc, null, { isThorough: true, isCutOff: true });
  if (opened) return opened;
  throw hadList ? refusal('This PDF has no pages.') : damaged('no pages were found');
}

/** null when the document has no pages. bytes: null when the document still has to be written. */
async function finishOpening(doc, bytes, options) {
  let changes = mendReferences(doc.context);
  const { found, missing, isMended, isGuess } = mendPageTree(doc);
  if (!found) return null;
  const { empty, pictures } = lostParts(doc, options.isThorough);
  const isCutOff = !!options.isCutOff || isGuess;
  const isDamaged = missing || empty.length || pictures.length || isCutOff;
  changes += dropUnreadable(doc.context) + dropLostPages(doc);
  const isNew = isMended || changes > 0 || !bytes;
  return {
    doc,
    bytes: isNew ? await writePdf(doc, { useObjectStreams: false }) : bytes,
    isChanged: isNew || !!options.isChanged,
    damage: isDamaged ? { missing, total: found + missing, empty, pictures, isCutOff } : null,
  };
}

/** Pages whose drawing is lost, and pages with lost pictures. isThorough: also whether everything can be unpacked. */
function lostParts(doc, isThorough) {
  const empty = [];
  const pictures = [];
  doc.getPages().forEach(({ node }, i) => {
    const contents = node.get(N('Contents'));
    const isGone = contents && node.lookup(N('Contents')) === undefined;
    if (isGone || (isThorough && contents && !pageContent(node))) empty.push(i);
    const objects = inherited(node, 'Resources')?.lookup?.(N('XObject'));
    if (!isThorough || !(objects instanceof PDFDict)) return;
    if (objects.keys().some(name => !(objects.lookup(name) instanceof PDFStream))) pictures.push(i);
  });
  return { empty, pictures };
}
/* ---------- locked files ---------- */

/** Does the file say that it is locked? The word alone is not enough: it can stand in any text. */
function mentionsLock(bytes) {
  const word = [...'/Encrypt'].map(letter => letter.charCodeAt(0));
  for (let i = bytes.indexOf(word[0]); i >= 0; i = bytes.indexOf(word[0], i + 1)) {
    if (word.some((code, k) => bytes[i + k] !== code)) continue;
    const next = String.fromCharCode(...bytes.subarray(i + word.length, i + word.length + 24));
    if (/^\s*(<<|\d+\s+\d+\s+R)/.test(next)) return true;
  }
  return false;
}

export async function isLocked(bytes) {
  if (!mentionsLock(bytes)) return false;
  if (!qpdfAvailable()) return true;
  try {
    await qpdfRun(bytes, ['--is-encrypted', '@in']);
    return true;
  } catch (error) {
    return error.message !== 'qpdf exit 2'; // which means "no" when it comes without a word
  }
}

/** The file without its lock. */
export async function unlock(bytes, password = '') {
  let reason;
  if (qpdfAvailable())
    try {
      return (await qpdfRun(bytes, ['--password=' + password, '--decrypt', '@in', '@out'])).bytes;
    } catch (error) {
      if (/invalid password/i.test(error.message)) throw new PasswordNeeded(password !== '');
      if (/unsupported|security handler/i.test(error.message)) throw refusal(NOT_WITH_A_PASSWORD);
      if (error.code !== 2) throw error;
      reason = error.message;
    }
  // Without qpdf, or when the file is damaged as well.
  try {
    return await writePdf(await readPdf(bytes, { password }), { useObjectStreams: false });
  } catch (error) {
    if (/password/i.test(error.message)) throw new PasswordNeeded(password !== '');
    throw damaged(reason || error.message);
  }
}

/* ---------- repairing ---------- */

/**
 * Writes a damaged file anew. Returns { bytes, pages, wasLocked, isSound, damage }, see openPdf(). isSound: there was
 * nothing to repair.
 */
export async function repair(input, password) {
  const opened = await openPdf(input, { password, isThorough: true });
  const { doc, bytes, wasLocked, isChanged, damage } = opened;
  const pages = doc.getPageCount();
  if (qpdfAvailable())
    try {
      const { bytes: packed, warnings } = await qpdfRun(bytes, PACKED);
      const isSound = !isChanged && !warnings.length && !damage;
      return { bytes: packed, pages, wasLocked, isSound, damage };
    } catch {
      // It needs the list of objects at the end of the file, and that is damaged.
    }
  return { bytes: await packPdf(doc), pages, wasLocked, isSound: false, damage };
}

/** Is anything wrong with a file? Looks at everything in it, so it takes as long as a repair. */
export async function isDamaged(input, password) {
  try {
    return !(await repair(input, password)).isSound;
  } catch (error) {
    return error.name !== 'PasswordNeeded';
  }
}
