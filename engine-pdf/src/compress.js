// Makes a PDF file smaller. Text, fonts and drawings stay exactly as they are: only pictures lose something, as much as the
// chosen level allows.
import { zlibSync } from 'fflate';
import { N, nameOf, PDFDict, PDFRawStream, PDFStream, streamBytes } from './doc.js';
import { mergeEqual } from './merge-equal.js';
import { openPdf, writePdf } from './open.js';
import { picturePlaces } from './picture-places.js';
import { filtersOf } from './picture-samples.js';
import { replacePicture, shrinkablePicture, smallerVersion } from './picture-shrink.js';
import { pruneResources } from './prune.js';
import { newQpdf, qpdfAvailable } from './qpdf.js';

/** From the best looking to the smallest. */
const LEVELS = [
  { dpi: 300, quality: 90 },
  { dpi: 225, quality: 85 },
  { dpi: 175, quality: 80 },
  { dpi: 150, quality: 75 },
  { dpi: 130, quality: 68 },
  { dpi: 110, quality: 60 },
  { dpi: 96, quality: 52 },
  { dpi: 84, quality: 45 },
  { dpi: 72, quality: 38 },
];
const ABOVE_ALL_LEVELS = { dpi: 450, quality: 95 };

/** Details about the document and data that other programs keep in it for themselves. */
function removeDetails({ context }) {
  const { trailerInfo } = context;
  if (trailerInfo.Info) context.delete(trailerInfo.Info);
  delete trailerInfo.Info;
  for (const [, object] of context.enumerateIndirectObjects()) {
    const dict = object instanceof PDFStream ? object.dict : object;
    if (!(dict instanceof PDFDict)) continue;
    for (const key of ['Metadata', 'PieceInfo', 'LastModified']) dict.delete(N(key));
  }
}

const LOSSLESS_FILTERS = new Set([
  'ASCII85Decode',
  'ASCIIHexDecode',
  'FlateDecode',
  'LZWDecode',
  'RunLengthDecode',
]);
const PACKED_ELSEWHERE = new Set(['XRef', 'ObjStm', 'Metadata']);
const SMALLEST_STREAM = 80; // bytes

/**
 * Packs text, fonts and drawings again. Many programs do that badly or not at all. Of the pictures only those that are not
 * packed at all: the search for a file size needs to know how much room each picture really takes.
 */
function packStreams({ context }) {
  for (const [ref, object] of context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFRawStream) || object.contents.length < SMALLEST_STREAM) continue;
    const { dict, contents } = object;
    const kinds = ['Type', 'Subtype'].map(key => nameOf(dict.lookup(N(key))));
    if (kinds.some(kind => PACKED_ELSEWHERE.has(kind))) continue;
    const filters = filtersOf(dict);
    if (kinds.includes('Image') && filters.length) continue;
    if (!filters.every(filter => LOSSLESS_FILTERS.has(filter))) continue;
    const bytes = streamBytes(object);
    const packed = bytes && zlibSync(bytes, { level: 9 });
    if (!packed || packed.length >= contents.length) continue;
    const copy = dict.clone(context);
    copy.delete(N('DecodeParms'));
    copy.delete(N('Length'));
    copy.set(N('Filter'), N('FlateDecode'));
    context.assign(ref, PDFRawStream.of(copy, packed));
  }
}

/** What the user should know about a document before it is changed: 'signed', 'xfa', 'pdfa'. */
export function facts(document) {
  const { context, catalog } = document;
  const found = [];
  const objects = context.enumerateIndirectObjects();
  if (objects.some(([, object]) => object instanceof PDFDict && object.get(N('ByteRange'))))
    found.push('signed');
  const form = catalog.lookup(N('AcroForm'));
  if (form instanceof PDFDict && form.get(N('XFA'))) found.push('xfa');
  const details = catalog.lookup(N('Metadata'));
  const text =
    details instanceof PDFStream && new TextDecoder().decode(streamBytes(details) ?? undefined);
  if (text && text.includes('pdfaid')) found.push('pdfa');
  return found;
}

/** The finished file. qpdf packs its structure best and leaves out what is no longer used. */
async function write(document, qpdf) {
  if (!qpdf) return writePdf(document);
  qpdf.write('/f.pdf', await writePdf(document, { useObjectStreams: false }));
  const options = ['--object-streams=generate', '--compress-streams=y', '--decode-level=none'];
  qpdf.run([...options, '/f.pdf', '/o.pdf']);
  const bytes = qpdf.read('/o.pdf');
  qpdf.rm('/f.pdf');
  qpdf.rm('/o.pdf');
  return bytes;
}

/** Finds smaller versions of all pictures. */
class PictureShrinker {
  constructor(document, qpdf) {
    this.context = document.context;
    this.qpdf = qpdf;
    this.pictures = picturePlaces(document)
      .map(place => shrinkablePicture(this.context, place))
      .filter(Boolean);
  }

  /** The versions for a level: a Map from pictures to what takes their place. */
  versionsFor(level, tell = () => {}) {
    const versions = new Map();
    for (const [i, picture] of this.pictures.entries()) {
      tell((i + 1) / this.pictures.length);
      if (picture.isDamaged) continue;
      try {
        const version = smallerVersion(this.context, this.qpdf, picture, level);
        if (version) versions.set(picture, version);
      } catch (error) {
        picture.isDamaged = true; // it stays as it is
        console.warn(error.message);
      }
    }
    return versions;
  }

  /**
   * The best looking versions with which a file of `size` bytes gets below `limit`. When that is not possible, the smallest ones.
   * First the level is searched, then a point between it and the next better one, so that the limit is really used.
   */
  versionsBelow(limit, size, tell) {
    let tries = 0;
    const attempt = level => {
      const versions = this.versionsFor({ ...level, isExact: true });
      tell(Math.min(0.95, ++tries / 7));
      let result = size;
      for (const { saved } of versions.values()) result -= saved;
      return { level, versions, size: result };
    };
    let best = null;
    let [first, last] = [0, LEVELS.length - 1];
    let better = ABOVE_ALL_LEVELS;
    while (first <= last) {
      const middle = (first + last) >> 1;
      const result = attempt(LEVELS[middle]);
      if (result.size <= limit) {
        best = result;
        better = LEVELS[middle - 1] ?? ABOVE_ALL_LEVELS;
        last = middle - 1;
      } else first = middle + 1;
    }
    if (!best) return attempt(LEVELS.at(-1)).versions;
    for (let i = 0; i < 3 && best.size < limit * 0.93; i++) {
      const half = key => Math.round((best.level[key] + better[key]) / 2);
      const result = attempt({ dpi: half('dpi'), quality: half('quality') });
      if (result.size <= limit) best = result;
      else better = result.level;
    }
    return best.versions;
  }

  replace(versions) {
    for (const [picture, version] of versions) replacePicture(this.context, picture, version);
  }
}

/**
 * Returns { bytes, after, unchanged, reached, warnings }. `level` is { dpi, quality } for the pictures, or null to leave them
 * alone. With targetBytes the best level is searched with which the file gets below that size; `reached` tells whether it did.
 * The result is never larger than the file was.
 */
export async function compress(input, options = {}) {
  const { level = null, targetBytes = 0, strip = false, password, onProgress = () => {} } = options;
  const { doc: document } = await openPdf(input, { password });
  const warnings = facts(document);
  for (const { node } of document.getPages()) node.delete(N('Thumb')); // small pictures of the pages for the overview
  if (strip) removeDetails(document);
  pruneResources(document);
  mergeEqual(document);
  packStreams(document);

  const qpdf = qpdfAvailable() ? await newQpdf() : null;
  let versions = new Map();
  if (!qpdf) warnings.push('no-wasm');
  else if (targetBytes) {
    const size = (await write(document, qpdf)).length;
    const shrinker = new PictureShrinker(document, qpdf);
    if (size > targetBytes) versions = shrinker.versionsBelow(targetBytes, size, onProgress);
    shrinker.replace(versions);
  } else if (level) {
    const shrinker = new PictureShrinker(document, qpdf);
    versions = shrinker.versionsFor(level, onProgress);
    shrinker.replace(versions);
  }
  if (versions.size) mergeEqual(document);

  const result = await write(document, qpdf);
  const unchanged = result.length >= input.length;
  const bytes = unchanged ? input : result;
  const reached = targetBytes ? bytes.length <= targetBytes : null;
  return { bytes, after: bytes.length, unchanged, reached, warnings };
}
