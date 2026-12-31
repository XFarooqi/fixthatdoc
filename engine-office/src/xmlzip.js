import { unzipSync, strFromU8 } from 'fflate';
import { withoutDocumentType } from './document-type.js';

/** A file we cannot use: code 'locked' | 'damaged' | 'unsafe'. The page words it. */
export class FileError extends Error {
  constructor(code, m) {
    super(m || code);
    this.name = 'FileError';
    this.code = code;
  }
}

// What a file may become when it is unpacked. Real documents are at most about 50 times as large as their files, and a file
// that somebody made to do harm is up to 1,000 times as large.
const MOST_PARTS = 20000;
const MOST_BYTES = 1.5e9;
const LARGE = 5e7;
const HARMFUL_GROWTH = 400;

/** Refuses a harmful file before it is unpacked. Returns a filter for unzipSync. */
function guard(fileSize) {
  let parts = 0;
  let total = 0;
  return ({ name, originalSize }) => {
    parts += 1;
    total += originalSize;
    const isHarmful = total > LARGE && total / fileSize > HARMFUL_GROWTH;
    if (isHarmful || parts > MOST_PARTS || total > MOST_BYTES) throw new FileError('unsafe');
    return !name.endsWith('/');
  };
}

export function openZip(bytes) {
  let files;
  try {
    files = unzipSync(bytes, { filter: guard(bytes.length) });
  } catch (e) {
    throw e instanceof FileError ? e : new FileError('damaged', e.message);
  }
  const low = {};
  for (const k in files) low[k.replace(/^\//, '').toLowerCase()] = files[k];
  return {
    files,
    get: p => files[p] || low[p.toLowerCase()],
    text: p => {
      const b = files[p] || low[p.toLowerCase()];
      if (!b) return null;
      return b[0] === 0xff && b[1] === 0xfe
        ? new TextDecoder('utf-16le').decode(b)
        : strFromU8(b).replace(/^\uFEFF/, '');
    },
  };
}

export function parseXml(s) {
  if (!s) return null;
  const d = new DOMParser().parseFromString(withoutDocumentType(s), 'application/xml');
  if (d.getElementsByTagName('parsererror').length) throw new FileError('damaged', 'damaged XML');
  return d.documentElement;
}
export const kids = (e, n) => {
  const r = [];
  if (e)
    for (let c = e.firstElementChild; c; c = c.nextElementSibling)
      if (!n || c.localName === n) r.push(c);
  return r;
};
export const kid = (e, n) => {
  if (e)
    for (let c = e.firstElementChild; c; c = c.nextElementSibling) if (c.localName === n) return c;
  return null;
};
export const path = (e, ...ns) => {
  for (const n of ns) {
    e = kid(e, n);
    if (!e) return null;
  }
  return e;
};
export const all = (e, n) => (e ? [...e.getElementsByTagNameNS('*', n)] : []);
/** The attribute with a name such as "w:val". Some programs write another prefix than w, or none. */
export function at(element, name) {
  if (!element) return null;
  const value = element.getAttribute(name);
  const [, localName] = name.split(':');
  if (value !== null || !localName) return value;
  const other = [...element.attributes].find(
    attribute => attribute.prefix && attribute.localName === localName,
  );
  return other ? other.value : element.getAttribute(localName);
}
export function rels(zip, part) {
  const i = part.lastIndexOf('/');
  const p = part.slice(0, i + 1) + '_rels/' + part.slice(i + 1) + '.rels';
  const x = parseXml(zip.text(p));
  const r = {};
  for (const e of kids(x, 'Relationship')) {
    let t = e.getAttribute('Target') || '';
    const ext = e.getAttribute('TargetMode') === 'External';
    if (!ext) t = resolve(part.slice(0, i + 1), t);
    r[e.getAttribute('Id')] = {
      target: t,
      ext,
      type: (e.getAttribute('Type') || '').split('/').pop(),
    };
  }
  return r;
}
export function resolve(base, t) {
  if (t[0] === '/') return t.slice(1);
  const p = (base + t).split('/'),
    o = [];
  for (const s of p) {
    if (s === '..') o.pop();
    else if (s !== '.' && s !== '') o.push(s);
  }
  return o.join('/');
}
export const mimeOf = n =>
  ({
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    bmp: 'image/bmp',
    webp: 'image/webp',
    svg: 'image/svg+xml',
    tif: 'image/tiff',
    tiff: 'image/tiff',
    emf: 'image/emf',
    wmf: 'image/wmf',
  })[(n.split('.').pop() || '').toLowerCase()] || 'application/octet-stream';
