'use strict';
// What a file really is, read from its content. The name only decides between kinds of plain text.
const DC = window.DC;

DC.MIME = {
  pdf: 'application/pdf',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  avif: 'image/avif',
  gif: 'image/gif',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  tiff: 'image/tiff',
  heic: 'image/heic',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xls: 'application/vnd.ms-excel',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  csv: 'text/csv',
  txt: 'text/plain',
  md: 'text/markdown',
  html: 'text/html',
  json: 'application/json',
  zip: 'application/zip',
};
DC.IMAGES = ['jpeg', 'png', 'webp', 'avif', 'gif', 'bmp', 'svg', 'ico', 'heic', 'tiff'];

const FILE_ENDING = { jpeg: 'jpg', tiff: 'tif' };
DC.ext = kind => FILE_ENDING[kind] || kind;

/** The kinds a tool accepts, with 'image' written out as every kind of picture. */
DC.expand = kinds => kinds.flatMap(kind => (kind === 'image' ? DC.IMAGES : [kind]));

/** "JPG, PNG, PDF" for messages. */
DC.kindNames = kinds =>
  [...new Set(DC.expand(kinds).map(kind => DC.ext(kind).toUpperCase()))].join(', ');

const PICKER_ENDINGS = {
  jpeg: '.jpg,.jpeg,.jfif',
  bmp: '.bmp,.dib',
  tiff: '.tif,.tiff',
  heic: '.heic,.heif',
  csv: '.csv,.tsv',
  html: '.html,.htm,.xhtml',
  md: '.md,.markdown',
  txt: '.txt,.text,.log',
};
/** The accept attribute of a file input. */
DC.acceptAttr = kinds =>
  DC.expand(kinds)
    .map(kind => (PICKER_ENDINGS[kind] || '.' + kind) + ',' + DC.MIME[kind])
    .join(',');

const HEAD_BYTES = 1100; // a PDF header may follow up to 1024 bytes of other data

/** The kind of a file: a key of DC.MIME, or a name that DC.rejectReason knows, or 'unknown'. */
DC.sniff = async file => {
  const head = await readBytes(file, 0, HEAD_BYTES);
  const ending = (/\.([^.]+)$/.exec(file.name || '') || ['', ''])[1].toLowerCase();
  if (TIFF_HEADERS.some(header => has(head, header))) return tiffKind(file, head);
  const picture = pictureKind(head);
  if (picture) return picture;
  if (has(head, 'PK\x03\x04') || has(head, 'PK\x05\x06')) return zipKind(file, latin1(head));
  if (has(head, '\xd0\xcf\x11\xe0')) return oldOfficeKind(file);
  if (await isPdf(file, head, ending)) return 'pdf';
  return textKind(file, head, ending);
};

const readBytes = async (file, start, length) =>
  new Uint8Array(await file.slice(start, start + length).arrayBuffer());
const latin1 = bytes => new TextDecoder('latin1').decode(bytes);
const has = (bytes, signature, offset = 0) =>
  [...signature].every((character, i) => bytes[offset + i] === character.charCodeAt(0));

/* ---------- pictures ---------- */

const RAW_HEADERS = ['FUJIFILMCCD-RAW', 'IIRO', 'IIRS', 'MMOR', 'IIU\0']; // Fujifilm, Olympus, Panasonic
const BMP_HEADER_SIZES = [12, 16, 40, 52, 56, 64, 108, 124]; // of the part that follows the first 14 bytes

function pictureKind(head) {
  if (has(head, '\xff\xd8\xff')) return 'jpeg';
  if (has(head, '\x89PNG')) return 'png';
  if (has(head, 'GIF8')) return 'gif';
  if (has(head, 'RIFF') && has(head, 'WEBP', 8)) return 'webp';
  if (has(head, 'ftyp', 4)) {
    const length = (head[2] << 8) | head[3] || 32;
    const brands = latin1(head.slice(8, length));
    if (/avif|avis/.test(brands)) return 'avif';
    if (/hei[cxms]|hev[cxms]|mif1|msf1/.test(brands)) return 'heic';
    if (brands.startsWith('crx')) return 'raw'; // Canon
  }
  // "BM" alone could be the beginning of a text.
  if (has(head, 'BM') && has(head, '\0\0\0', 15) && BMP_HEADER_SIZES.includes(head[14]))
    return 'bmp';
  if (has(head, '\0\0\x01\0') && (head[4] || head[5])) return 'ico';
  if (RAW_HEADERS.some(header => has(head, header))) return 'raw';
  if (has(head, '\xff\x0a') || has(head, 'JXL \r\n\x87\n', 4)) return 'jxl';
  return null;
}

const TIFF_HEADERS = ['II*\0', 'MM\0*', 'II+\0', 'MM\0+'];
const TIFF_TAG = { SUBFILE_TYPE: 254, SUB_DIRECTORIES: 330, DNG_VERSION: 50706 };
const MAX_TAGS = 1000;

/**
 * Raw photos of most cameras are TIFF files too, but the first picture in them is only a small
 * preview. Converting that one would lose the photo without a word.
 */
async function tiffKind(file, head) {
  if (has(head, 'CR', 8)) return 'raw'; // Canon
  const littleEndian = has(head, 'II');
  const isBigTiff = head[littleEndian ? 2 : 3] !== 42; // no camera writes those
  if (isBigTiff || head.length < 8) return 'tiff';
  const start = new DataView(head.buffer).getUint32(4, littleEndian);
  const directory = new DataView((await readBytes(file, start, 2 + 12 * MAX_TAGS)).buffer);
  const tags = new Map();
  const count = directory.byteLength < 2 ? 0 : directory.getUint16(0, littleEndian);
  for (let at = 2; tags.size < count && at + 12 <= directory.byteLength; at += 12)
    tags.set(directory.getUint16(at, littleEndian), at + 8);
  const subfileType = tags.get(TIFF_TAG.SUBFILE_TYPE);
  const isPreview = subfileType && directory.getUint32(subfileType, littleEndian) === 1;
  const isRaw = tags.has(TIFF_TAG.DNG_VERSION) || (isPreview && tags.has(TIFF_TAG.SUB_DIRECTORIES));
  return isRaw ? 'raw' : 'tiff';
}

/* ---------- PDF and plain text ---------- */

const TEXT_KINDS = {
  csv: 'csv',
  tsv: 'csv',
  md: 'md',
  markdown: 'md',
  html: 'html',
  htm: 'html',
  xhtml: 'html',
  json: 'json',
  txt: 'txt',
  text: 'txt',
  log: 'txt',
};

/** Some programs put other data before a PDF. A text about PDF also has "%PDF-" in it, but no end. */
async function isPdf(file, head, ending) {
  const start = latin1(head).search(/%PDF-\d/);
  if (start <= 0) return start === 0;
  if (ending === 'pdf') return true;
  if (TEXT_KINDS[ending]) return false;
  const tail = latin1(await readBytes(file, Math.max(0, file.size - 2048), 2048));
  return tail.includes('startxref');
}

const UNREADABLE = /[\0-\x08\x0e-\x1a\x1c-\x1f]/;
const PROLOG_BYTES = 65536; // drawing programs put long comments and definitions before <svg>
// The XML declaration, a comment or the document type
const PROLOG_PART = /\s*(?:<\?[^>]*>|<!-{2}[\s\S]*?-->|<!doctype[^>[]*(?:\[[\s\S]*?\]\s*)?>)/iy;
const ELEMENT = /\s*<([\w:.-]+)/y;

/** The name of the first element. One expression for all of it could take forever on a hostile file. */
function firstElement(text) {
  let start = 0;
  PROLOG_PART.lastIndex = 0;
  while (PROLOG_PART.test(text)) start = PROLOG_PART.lastIndex;
  ELEMENT.lastIndex = start;
  return ELEMENT.exec(text)?.[1].toLowerCase() || '';
}

async function textKind(file, head, ending) {
  const isMarked = has(head, '\xff\xfe') || has(head, '\xfe\xff');
  const isWide = isMarked || (TEXT_KINDS[ending] && DC.wideTextLabel(head));
  if (!isWide && head.includes(0)) return 'unknown';
  const { text } = DC.readText(await readBytes(file, 0, PROLOG_BYTES));
  if (text.startsWith('{\\rtf')) return 'rtf';
  const named = TEXT_KINDS[ending];
  if (named && named !== 'txt') return named;
  const element = firstElement(text);
  if (element === 'html' || /^\s*<!doctype html/i.test(text)) return 'html';
  if (!named && /^(\w+:)?svg$/.test(element)) return 'svg';
  // Subtitles, settings, source code and similar files are plain text under another ending.
  const isText = named || isWide || file.type.startsWith('text/') || !UNREADABLE.test(latin1(head));
  return isText ? 'txt' : 'unknown';
}

/* ---------- ZIP: new Office files and others ---------- */

async function zipKind(file, head) {
  const names = await zipEntryNames(file);
  const inside = path => names.some(name => name.toLowerCase().startsWith(path));
  if (inside('[content_types].xml')) {
    if (inside('word/')) return 'docx';
    if (inside('xl/')) return inside('xl/workbook.bin') ? 'xlsb' : 'xlsx';
    if (inside('ppt/')) return 'pptx';
  }
  if (names.some(name => /\.iwa$|^Index\.zip$/.test(name))) return 'iwork';
  const openDocument = /mimetype.{0,64}?application\/vnd\.oasis\.opendocument\.([a-z]+)/s.exec(
    head,
  );
  if (!openDocument) return 'zip';
  return openDocument[1] === 'spreadsheet' ? 'ods' : 'odf';
}

const END_OF_DIRECTORY = 0x06054b50;
const DIRECTORY_ENTRY = 0x02014b50;
const MAX_DIRECTORY_BYTES = 32 * 1048576; // a damaged file can claim any size

/** Entry names from the directory at the end of a ZIP file, so the order of the entries does not matter. */
async function zipEntryNames(file) {
  const tailLength = Math.min(file.size, 65557); // the end record plus the longest possible comment
  const tail = new DataView((await readBytes(file, file.size - tailLength, tailLength)).buffer);
  for (let at = tail.byteLength - 22; at >= 0; at--) {
    if (tail.getUint32(at, true) !== END_OF_DIRECTORY) continue;
    const size = Math.min(tail.getUint32(at + 12, true), MAX_DIRECTORY_BYTES);
    const start = tail.getUint32(at + 16, true);
    return directoryNames(new DataView((await readBytes(file, start, size)).buffer));
  }
  return [];
}

function directoryNames(directory) {
  const names = [];
  let at = 0;
  while (at + 46 <= directory.byteLength && directory.getUint32(at, true) === DIRECTORY_ENTRY) {
    const length = Math.min(directory.getUint16(at + 28, true), directory.byteLength - at - 46);
    const name = new Uint8Array(directory.buffer, at + 46, length);
    names.push(new TextDecoder().decode(name));
    at += 46 + length + directory.getUint16(at + 30, true) + directory.getUint16(at + 32, true);
  }
  return names;
}

/* ---------- old Office files ---------- */

async function oldOfficeKind(file) {
  const names = new Set(await topLevelStreams(file).catch(() => []));
  if (names.has('EncryptedPackage')) return 'locked';
  if (names.has('Workbook') || names.has('Book')) return 'xls';
  if (names.has('WordDocument')) return 'doc';
  if (names.has('PowerPoint Document')) return 'ppt';
  return 'ole';
}

const LAST_SECTOR = 0xfffffffa; // this number and all above it mark the end of a chain
const ENTRY_BYTES = 128;

/**
 * Names of the top-level streams in an old Office file (the "compound file" format of .doc, .xls and
 * .ppt). Embedded objects have the same stream names in folders further down. Those must not count,
 * so the directory tree is followed from its root instead of listing every entry.
 */
async function topLevelStreams(file) {
  const read = async (start, length) =>
    new DataView(await file.slice(start, start + length).arrayBuffer());
  const header = await read(0, 512);
  const sectorSize = 1 << header.getUint16(30, true);
  if (sectorSize !== 512 && sectorSize !== 4096) return [];
  const readSector = number => read((number + 1) * sectorSize, sectorSize);
  const sectorCount = file.size / sectorSize + 2; // no chain can be longer, so damaged files end too
  const table = await allocationTable(header, readSector, sectorSize, sectorCount);
  const entries = await directoryEntries(header, readSector, sectorSize, sectorCount, table);
  return siblingNames(entries);
}

/** The numbers of the sectors that hold the allocation table. */
async function allocationTable(header, readSector, sectorSize, sectorCount) {
  const table = [];
  for (let i = 0; i < 109; i++) table.push(header.getUint32(76 + i * 4, true));
  let next = header.getUint32(68, true);
  const perSector = sectorSize / 4;
  // Each of these sectors stands for so many others that a chain is short. A longer one is a circle.
  const longest = sectorCount / ((perSector - 1) * perSector) + 1;
  for (let steps = 0; next < LAST_SECTOR && steps < longest; steps++) {
    const sector = await readSector(next);
    for (let at = 0; at < sectorSize - 4; at += 4) table.push(sector.getUint32(at, true));
    next = sector.getUint32(sectorSize - 4, true);
  }
  return table;
}

async function directoryEntries(header, readSector, sectorSize, sectorCount, table) {
  const entries = [];
  const tableSectors = new Map();
  const perSector = sectorSize / 4;
  let next = header.getUint32(48, true);
  for (let steps = 0; next < LAST_SECTOR && steps < Math.min(sectorCount, 4096); steps++) {
    const sector = await readSector(next);
    for (let at = 0; at + ENTRY_BYTES <= sector.byteLength; at += ENTRY_BYTES)
      entries.push(new DataView(sector.buffer, at, ENTRY_BYTES));
    const part = Math.floor(next / perSector);
    if (!(table[part] < LAST_SECTOR)) break;
    if (!tableSectors.has(part)) tableSectors.set(part, await readSector(table[part]));
    next = tableSectors.get(part).getUint32((next % perSector) * 4, true);
  }
  return entries;
}

/** The names directly below the root entry. Siblings form a binary tree. */
function siblingNames(entries) {
  const names = [];
  const seen = new Set();
  const waiting = entries.length ? [entries[0].getUint32(76, true)] : [];
  while (waiting.length) {
    const number = waiting.pop();
    const entry = entries[number];
    if (!entry || seen.has(number)) continue;
    seen.add(number);
    const length = DC.clamp(entry.getUint16(64, true) - 2, 0, 62);
    const name = new Uint8Array(entry.buffer, entry.byteOffset, length);
    names.push(new TextDecoder('utf-16le').decode(name));
    waiting.push(entry.getUint32(68, true), entry.getUint32(72, true));
  }
  return names;
}
