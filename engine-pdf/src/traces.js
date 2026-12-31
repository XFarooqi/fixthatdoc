// The second step of a redaction: cleans copies of the removed text out of the rest of the file. The last step
// uses the same search again on the finished file, to see whether anything is left.
import {
  N,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNull,
  PDFRawStream,
  PDFStream,
  nameOf,
  streamBytes,
} from './doc.js';
import { operands, replaceParts, scan, source } from './content.js';
import { dropDeadFields } from './forms.js';
import {
  commentsOf,
  dropComments,
  kindOf,
  looksOf,
  rectOf,
  showsItsText,
  visibleTexts,
} from './comments.js';
import { leftoverFinder, singleWords } from './match.js';
import { readMeta, writeMeta } from './meta.js';
import { writePdf } from './open.js';
import { stream } from './overlay.js';
import { Copier, explicitDest, namedDests } from './copier.js';
import { cleanKinds, dropOwnEntries } from './own-names.js';
import { dropUnreached, explore } from './places.js';
import { pruneResources } from './prune.js';
import { decoded, textsOf } from './strings.js';

const REDACTED = '[redacted]';

/* ---------- finding ---------- */

/**
 * Visits all texts outside the visible drawing of the pages: see(type, texts, item). texts: every way to read one of
 * them. item: see explore(). type is text, name, note (a stream that holds text), drawing (a description inside of a
 * drawing) or photo.
 */
function readTexts(doc, see) {
  explore(doc, {
    text(value, item) {
      if (!isBinary(item)) see('text', textsOf(value), item);
    },
    name(text, item) {
      if (text.length > 4) see('name', [text], item);
    },
    stream(value, item) {
      const type = typeOfStream(value, item);
      if (type === 'note') see('note', readable(streamBytes(value) || value.getContents()), item);
      if (type === 'drawing') see('drawing', spokenIn(streamBytes(value)), item);
      if (type === 'photo') see('photo', readable(jpegNotes(value.contents).notes), item);
    },
  });
}

/** Every copy of a text there: [{ type, text, item }]. */
function findTraces(doc, find) {
  const traces = [];
  readTexts(doc, (type, texts, item) => {
    const text = texts.find(version => find(version).length > 0);
    if (text !== undefined) traces.push({ type, text, item });
  });
  return traces;
}

/** Strings that never hold words. */
function isBinary({ key, holder }) {
  if (/^(Registry|Ordering|ByteRange|Cert)$/.test(key)) return true;
  if (key === 'Contents') return !!holder.get(N('ByteRange')); // the seal of a signature
  return (
    holder instanceof PDFArray && holder.size() === 4 && nameOf(holder.lookup(0)) === 'Indexed'
  );
}

function typeOfStream({ dict }, { key, holderKey }) {
  const is = name => dict.get(N(name)) !== undefined;
  const type = nameOf(dict.lookup(N('Subtype')));
  if (type === 'Image') return /DCTDecode/.test(dict.get(N('Filter'))) ? 'photo' : null;
  if (type === 'Form' || is('PatternType')) return 'drawing';
  if (key === 'Contents' || holderKey === 'CharProcs') return 'drawing';
  if (/^(FontFile|ToUnicode|CIDSet|CIDToGIDMap|DestOutputProfile|Encoding|UseCMap)/.test(key))
    return null;
  if (is('FunctionType') || is('ShadingType') || is('HalftoneType') || is('N')) return null; // N: colour profile
  return 'note';
}

/** Bytes as text, as they are and without the tags of XML. */
function readable(bytes) {
  const plain = new TextDecoder('latin1').decode(bytes);
  return [plain, ...decoded(bytes)].flatMap(text => [text, withoutTags(text)]);
}

function withoutTags(xml) {
  return xml
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#(\d{1,7});/g, (_, code) => letterOf(parseInt(code, 10)))
    .replace(/&#x([\da-f]{1,6});/gi, (_, code) => letterOf(parseInt(code, 16)))
    .replace(/&(amp|quot|apos|lt|gt);/g, ' ');
}

const letterOf = code => (code <= 0x10ffff ? String.fromCodePoint(code) : ' ');

/**
 * Where searched words stand outside the drawing of the pages.
 *   boxes     fields and free text that show them on a page, [{ page, rect }]
 *   comments  number of other comments that say them
 *   hidden    parts of the file that no one sees on a page, such as bookmarks
 *   sheet, places  the looks of comments, such as stamps and signatures, for PDFium to search in. See sheetOfLooks()
 */
export async function findOutside(doc, words) {
  const find = leftoverFinder({ words });
  const has = text => find(text).length > 0;
  const boxes = [];
  let comments = 0;
  doc.getPages().forEach((page, i) => {
    for (const comment of commentsOf(page)) {
      if (!visibleTexts(comment).some(has)) continue;
      const rect = rectOf(comment);
      if (!showsItsText(comment)) comments++;
      else if (rect) boxes.push({ page: i, rect });
    }
  });
  const hidden = findTraces(doc, find).filter(trace => !isVisible(trace));
  const looks = await sheetOfLooks(doc);
  return { boxes, comments, hidden: [...new Set(hidden.map(partOf))], ...looks };
}

/**
 * Where single words stand outside the drawing of the pages. keys: see singleWords(). Returns for each of them a list
 * of places, { kind, page }. page is only given for what the user can see.
 */
export function placesOfWords(doc, keys) {
  const places = new Map(keys.map(key => [key, new Map()]));
  readTexts(doc, (type, texts, item) => {
    const place = placeOf({ type, item });
    for (const { key } of texts.flatMap(singleWords))
      places.get(key)?.set(place.kind + ' ' + place.page, place);
  });
  return keys.map(key => [...places.get(key).values()]);
}

/* ---------- cleaning ---------- */

/** What the user may still see. It is not changed, the user is told where it is. */
const VISIBLE = /^(comment|field)$/;
/** Parts of a comment or field that no one sees. */
const HIDDEN_KEYS = /^(T|TU|TM|DV|NM|JS|URI)$/;

const isVisible = ({ item: { place, key } }) =>
  VISIBLE.test(place.kind) &&
  place.page !== undefined &&
  !(HIDDEN_KEYS.test(key) && !(key === 'T' && place.kind === 'comment')); // T of a comment is its author

/**
 * needles: see leftoverFinder. Returns
 *   cleaned        kinds of places where the text was found and removed
 *   attachments    names of the files that were attached. They are always removed, because nobody can check them
 *   hadProperties  whether the document had a title, an author or the like. They always go as well: under a box on a
 *                  scan there are no words that one could look for in them
 */
export function cleanTraces(doc, needles) {
  const find = leftoverFinder(needles);
  const cleaned = new Set();
  const attachments = dropAttachments(doc);
  const hadProperties = dropProperties(doc);
  dropCopies(doc);
  dropOwnEntries(doc);
  if (cleanKinds(doc, find)) cleaned.add('descriptions');
  const traces = findTraces(doc, find);
  const doomed = new Set(); // links
  let hasTarget = [...namedDests(doc).keys()].some(
    name => name.startsWith('/') && find(name).length,
  );
  let number = 0;
  for (const trace of traces) {
    if (isVisible(trace)) continue;
    const { type, text, item } = trace;
    const { place, key, replace } = item;
    if (type === 'name') continue; // cannot be changed without changing the drawings that use it
    if (/^(D|Dest)$/.test(key) || place.kind === 'link targets') hasTarget = true;
    else if (type === 'note') cleanNote(item, find);
    else if (type === 'drawing') cleanStream(item, find);
    else if (type === 'photo') cleanPhoto(item);
    else if (place.kind === 'link') doomed.add(place.comment);
    else if (/^(JS|URI|F|UF)$/.test(key)) replace(PDFHexString.fromText(''));
    else if (key === 'T' && place.kind === 'field')
      replace(PDFHexString.fromText('field-' + ++number));
    else replace(PDFHexString.fromText(wiped(text, find)));
    cleaned.add(partOf(trace));
  }
  if (hasTarget) useExplicitTargets(doc);
  if (doomed.size) dropComments(doc, doomed);
  dropDeadFields(doc, { withSignatures: true });
  pruneResources(doc);
  dropUnreached(doc);
  return { cleaned: [...cleaned], attachments, hadProperties };
}

function dropProperties(doc) {
  const { title, author, subject, keywords, other, xmp } = readMeta(doc);
  writeMeta(doc, { clear: true });
  return !!(title || author || subject || keywords || other.length || xmp);
}

/** Properties are XML and also tell which standard the file follows, so only the words go. Other notes go completely. */
function cleanNote({ value, replace, holder, key }, find) {
  const { context } = holder;
  const text = new TextDecoder().decode(streamBytes(context.lookup(value)) || new Uint8Array());
  const next = new TextEncoder().encode(wiped(text, find));
  const breaksTags = find(text).some(([start, end]) => /[<>]/.test(text.slice(start, end)));
  const isClean = !breaksTags && !readable(next).some(version => find(version).length);
  const canStay = key === 'Metadata' && isClean;
  const dict = context.obj({ Type: 'Metadata', Subtype: 'XML' });
  replace(canStay ? PDFRawStream.of(dict, next) : PDFNull);
}

function wiped(text, find) {
  let out = '';
  let at = 0;
  for (const [start, end] of find(text)) {
    out += text.slice(at, start) + REDACTED;
    at = end;
  }
  return out + text.slice(at);
}

/** Comments and fields that the user can see have a page. */
const placeOf = trace =>
  isVisible(trace)
    ? { kind: trace.item.place.kind, page: trace.item.place.page }
    : { kind: partOf(trace) };

/** In which part of the file a copy was found, for the user. */
function partOf({ type, item: { place, holder, key } }) {
  if (type === 'name') return 'names';
  if (key === 'JS') return 'scripts';
  if (holder instanceof PDFDict && nameOf(holder.lookup(N('Type'))) === 'OCG') return 'layers';
  const names = { field: 'fields', link: 'links', page: 'descriptions', comment: 'comments' };
  return names[place.kind] || place.kind;
}

/** Copies of the original page that viewers never show, but the file still holds. */
function dropCopies(doc) {
  for (const [, object] of doc.context.enumerateIndirectObjects()) {
    const dict = object instanceof PDFStream ? object.dict : object;
    if (!(dict instanceof PDFDict)) continue;
    for (const key of ['Thumb', 'PieceInfo', 'Alternates', 'LastModified', 'OPI'])
      if (dict.get(N(key))) dict.delete(N(key));
  }
}

/* ---------- attached files ---------- */

/** Comments that carry a file, a sound or a film. */
const CARRIERS = /^(FileAttachment|Sound|Movie|Screen|RichMedia|3D)$/;

export const attachmentNames = doc => dropAttachments(doc);

/** Removes all attached files and returns their names. */
function dropAttachments(doc) {
  const { context, catalog } = doc;
  const names = new Set();
  const nameIn = dict => {
    const name = [dict.lookup(N('UF')), dict.lookup(N('F'))].find(value => value?.decodeText);
    names.add(name ? name.decodeText().split(/[/\\]/).pop() : 'a file without a name');
  };
  for (const page of doc.getPages()) {
    const list = page.node.lookup(N('Annots'));
    if (!(list instanceof PDFArray)) continue;
    for (let i = list.size() - 1; i >= 0; i--) {
      const comment = list.lookup(i);
      const type = comment instanceof PDFDict ? nameOf(comment.lookup(N('Subtype'))) : '';
      if (!CARRIERS.test(type)) continue;
      const file = comment.lookup(N('FS'));
      if (!(file instanceof PDFDict)) names.add('a sound, film or 3D object');
      list.remove(i);
    }
  }
  for (const [, object] of context.enumerateIndirectObjects()) {
    const waiting = [object];
    while (waiting.length) {
      const next = waiting.pop();
      const holder = next instanceof PDFStream ? next.dict : next;
      if (holder instanceof PDFArray) waiting.push(...holder.asArray());
      if (!(holder instanceof PDFDict)) continue;
      if (holder.get(N('EF'))) {
        nameIn(holder);
        for (const key of ['EF', 'RF']) holder.delete(N(key));
      }
      if (holder.get(N('AF'))) holder.delete(N('AF'));
      waiting.push(...holder.values());
    }
  }
  catalog.delete(N('Collection')); // the list that a portfolio shows
  const lists = catalog.lookup(N('Names'));
  if (lists instanceof PDFDict) lists.delete(N('EmbeddedFiles'));
  return [...names];
}

/* ---------- link targets with names ---------- */

/** Links and bookmarks can point to a name that stands in a list. Here they get the page itself, and the list goes. */
function useExplicitTargets(doc) {
  const { context, catalog } = doc;
  const targets = namedDests(doc);
  for (const [, object] of context.enumerateIndirectObjects()) {
    const waiting = [object];
    while (waiting.length) {
      const next = waiting.pop();
      const holder = next instanceof PDFStream ? next.dict : next;
      if (holder instanceof PDFArray) waiting.push(...holder.asArray());
      if (!(holder instanceof PDFDict)) continue;
      for (const key of ['Dest', 'D']) {
        const target = holder.lookup(N(key));
        const isNamed = target instanceof PDFName || !!target?.asBytes;
        const isLink = key === 'Dest' || nameOf(holder.lookup(N('S'))) === 'GoTo';
        if (isNamed && isLink) holder.set(N(key), explicitDest(targets, target) || PDFNull);
      }
      waiting.push(...holder.values());
    }
  }
  catalog.delete(N('Dests'));
  const lists = catalog.lookup(N('Names'));
  if (lists instanceof PDFDict) lists.delete(N('Dests'));
}

/* ---------- descriptions inside drawings, notes inside photos ---------- */

function cleanStream({ value, replace, holder, key }, find) {
  const old = holder.context.lookup(value);
  const dict = old.dict.clone(holder.context);
  for (const name of ['Filter', 'DecodeParms', 'Length']) dict.delete(N(name));
  const next = PDFRawStream.of(dict, cleanDrawing(streamBytes(old), find));
  replace(next, key);
}

/**
 * A copy of drawing instructions without descriptions that hold the text, or null when none does. Real letters
 * with a second text are left alone: they can be seen, and PDFium finds them.
 */
function cleanDrawing(bytes, find) {
  const changes = [];
  const groups = [];
  const check = ({ start, end, hasLetters }, operator) => {
    const [tag, properties] = operands(bytes, start, end);
    if (!(properties instanceof Map)) return;
    let isChanged = false;
    for (const [key, value] of properties) {
      if (!(value instanceof Uint8Array) || (hasLetters && key === '/ActualText')) continue;
      const string = PDFHexString.of(source(value).slice(1, -1));
      if (!textsOf(string).some(text => find(text).length)) continue;
      properties.delete(key);
      isChanged = true;
    }
    if (isChanged)
      changes.push({ start, end, text: [source(tag), source(properties), operator].join(' ') });
  };
  const remarks = [];
  for (const [operator, args, start, end] of scan(bytes || new Uint8Array(), remarks)) {
    const group = { start, end, hasLetters: false };
    if (operator === 'BDC' || operator === 'BMC') groups.push(args.includes('<<') ? group : null);
    else if (operator === 'DP' && args.includes('<<')) check(group, 'DP');
    else if (/^(Tj|TJ|'|")$/.test(operator))
      groups.forEach(open => open && (open.hasLetters = true));
    else if (operator === 'EMC') {
      const closed = groups.pop();
      if (closed) check(closed, 'BDC');
    }
  }
  for (const { start, end } of remarks) {
    const isInside = changes.some(change => start >= change.start && start < change.end);
    const remark = bytes.subarray(start + 1, end);
    if (!isInside && readable(remark).some(text => find(text).length))
      changes.push({ start, end, text: '' });
  }
  return changes.length ? replaceParts(bytes, changes) : null;
}

/** All descriptions and comments in a drawing. */
function spokenIn(bytes) {
  const texts = [];
  cleanDrawing(bytes, text => {
    texts.push(text);
    return [];
  });
  return texts;
}

function cleanPhoto({ value, replace, holder }) {
  const old = holder.context.lookup(value);
  const { rest } = jpegNotes(old.contents);
  const dict = old.dict.clone(holder.context);
  dict.delete(N('Length'));
  replace(PDFRawStream.of(dict, rest));
}

/** Splits a JPEG file into what cameras and programs wrote into it, and the picture itself. */
function jpegNotes(bytes) {
  const notes = [];
  const rest = [];
  const isNote = marker => marker === 0xe1 || marker === 0xed || marker === 0xfe;
  let at = 2;
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return { notes: new Uint8Array(), rest: bytes };
  rest.push(bytes.subarray(0, 2));
  while (at + 4 < bytes.length && bytes[at] === 0xff && bytes[at + 1] !== 0xda) {
    const end = at + 2 + ((bytes[at + 2] << 8) | bytes[at + 3]);
    (isNote(bytes[at + 1]) ? notes : rest).push(bytes.subarray(at, end));
    at = end;
  }
  rest.push(bytes.subarray(at));
  return { notes: joined(notes), rest: joined(rest) };
}

function joined(parts) {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/* ---------- the last look ---------- */

/**
 * Reads the finished file. Returns
 *   left   [{ kind, page, text }], where the text still is outside the drawing of the pages. A comment or field
 *          is something the user can see; every other kind should have been cleaned
 *   sheet, places  see sheetOfLooks()
 */
export async function findLeftovers(doc, needles) {
  const left = findTraces(doc, leftoverFinder(needles)).map(trace => ({
    page: trace.item.place.page,
    ...placeOf(trace),
    text: trace.text,
  }));
  return { left, ...(await sheetOfLooks(doc)) };
}

/**
 * sheet: a file with the looks of comments and other drawings that are not part of a page, one on each page, so that
 * PDFium can read their letters. places: for each of these pages everything that looks like this, [{ kind, page, rect }].
 */
export async function sheetOfLooks(doc) {
  const users = usersOfLooks(doc);
  const looks = new Map();
  explore(doc, {
    stream(value, { key, place, value: ref }) {
      const isLook = users.has(value) || /^(comment|field|link)$/.test(place.kind);
      const isPattern = value.dict.get(N('PatternType')) !== undefined;
      const isMask = key === 'G';
      const isForm = nameOf(value.dict.lookup(N('Subtype'))) === 'Form';
      if (!isPattern && !(isForm && (isLook || isMask))) return;
      const bytes = streamBytes(value);
      if (bytes && [...scan(bytes)].some(([operator]) => /^(Tj|TJ|'|"|Do)$/.test(operator)))
        looks.set(value, { ref, place });
    },
  });
  if (!looks.size) return { sheet: null, places: [] };
  const sheet = await PDFDocument.create({ updateMetadata: false });
  const copier = new Copier(doc, sheet);
  const places = [];
  for (const [look, { place }] of looks) {
    const page = sheet.addPage([600, 600]);
    const dict = copier.dict(look.dict, ['Matrix']);
    dict.set(N('Type'), N('XObject'));
    dict.set(N('Subtype'), N('Form'));
    const objects = sheet.context.obj({});
    objects.set(N('L'), sheet.context.register(PDFRawStream.of(dict, look.contents)));
    const resources = sheet.context.obj({});
    resources.set(N('XObject'), objects);
    page.node.set(N('Resources'), resources);
    page.node.set(N('Contents'), stream(sheet, '/L Do'));
    places.push(users.get(look) || [{ kind: place.kind, page: place.page }]);
  }
  return { sheet: await writePdf(sheet), places };
}

/** The comments and fields on the pages by their looks. Several stamps can share one. */
function usersOfLooks(doc) {
  const users = new Map();
  doc.getPages().forEach((page, i) => {
    for (const comment of commentsOf(page)) {
      const place = { kind: kindOf(comment), page: i, rect: rectOf(comment) };
      for (const look of looksOf(comment)) users.set(look, [...(users.get(look) || []), place]);
    }
  });
  return users;
}
