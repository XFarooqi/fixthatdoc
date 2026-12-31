// JPEG container work: everything here is LOSSLESS (compressed image data is never touched).
import * as EXIF from './exif.js';
import { concat, ascii, be16, pbe16, te, u8 } from './bytes.js';

/** A file consists of segments. Each starts with the byte 255 and one of these. */
export const MARKER = {
  BASELINE: 0xc0, // the header of the picture, for each way of coding
  EXTENDED: 0xc1,
  PROGRESSIVE: 0xc2,
  CODES: 0xc4, // Huffman codes
  START: 0xd8,
  END: 0xd9,
  SCAN: 0xda, // a part of the picture data, or all of it
  FACTORS: 0xdb, // quantisation
  RESTART_INTERVAL: 0xdd,
  JFIF: 0xe0, // also an old kind of preview
  EXIF: 0xe1, // also XMP
  PROFILE: 0xe2, // colour profile, also a list of appended pictures
  IPTC: 0xed,
  ADOBE: 0xee,
  COMMENT: 0xfe,
};
const EXIF_WORD = 'Exif\0\0';
const PROFILE_WORD = 'ICC_PROFILE\0';

/** Restart marks stand inside of the picture data, so that a damaged part does not spoil the rest. */
export const isRestart = marker => marker >= 0xd0 && marker <= 0xd7;

const starts = ({ data }, word) => ascii(data, 0, word.length) === word;
const isJfif = segment => segment.marker === MARKER.JFIF && starts(segment, 'JFIF\0');
const isExif = segment => segment.marker === MARKER.EXIF && starts(segment, EXIF_WORD);
export const isProfile = segment =>
  segment.marker === MARKER.PROFILE && starts(segment, PROFILE_WORD);
const isAdobe = segment => segment.marker === MARKER.ADOBE && starts(segment, 'Adobe');
/** A list of more pictures behind this one: the brightness map of an HDR photo, or the second one of a 3D photo. */
const isPictureList = segment => segment.marker === MARKER.PROFILE && starts(segment, 'MPF\0');

/**
 * The segments before the picture data as { marker, start, end, data }. data has no marker and no length.
 * scanStart: where the first scan starts
 */
export function segments(input) {
  const bytes = u8(input);
  if (bytes[0] !== 0xff || bytes[1] !== MARKER.START) throw new Error('Not a JPEG');
  const segs = [];
  let at = 2;
  while (at < bytes.length) {
    if (bytes[at] !== 0xff) throw new Error('Damaged JPEG header');
    while (bytes[at + 1] === 0xff) at++; // a marker may have any number of these in front
    const marker = bytes[at + 1];
    if (marker === MARKER.SCAN || marker === MARKER.END) break;
    if (isRestart(marker) || marker === 1) {
      at += 2; // these have no data
      continue;
    }
    const end = at + 2 + be16(bytes, at + 2);
    segs.push({ marker, start: at, end, data: bytes.subarray(at + 4, end) });
    at = end;
  }
  return { segs, scanStart: at };
}

/** A segment as it stands in a file. */
export const segment = (marker, data) => concat([0xff, marker], pbe16(data.length + 2), data);

/** Where the next marker is, from a place in the picture data on. The end of the file when there is none. */
export function nextMarker(bytes, from) {
  // Inside of the data, 255 is followed by 0. Before a marker, there may be more than one 255.
  const isData = code => code === 0 || code === 0xff || isRestart(code);
  let at = from;
  while (at < bytes.length - 1 && (bytes[at] !== 0xff || isData(bytes[at + 1]))) at++;
  return at;
}

// The factors for brightness from the JPEG standard. Most programs multiply them to set the quality.
const STANDARD_FACTORS = [
  16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56,
  14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113,
  92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99,
];
const sumOf = numbers => numbers.reduce((sum, number) => sum + number, 0);

/** The quality from 1 to 100 that a file was probably saved with. */
function estimateQuality(factors) {
  const percent = (100 * sumOf(factors)) / sumOf(STANDARD_FACTORS);
  const quality = percent <= 100 ? (200 - percent) / 2 : 5000 / percent;
  return Math.max(1, Math.min(100, Math.round(quality)));
}

const isFrameHeader = ({ marker }) =>
  marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);

/** sof: 0 baseline, 1 extended, 2 progressive, others are rare. factors: the sampling of each channel, [across, down] */
function readFrameHeader({ marker, data }) {
  const channels = Array.from({ length: data[5] }, (_, i) => data.subarray(6 + i * 3, 9 + i * 3));
  return {
    sof: marker - MARKER.BASELINE,
    progressive: marker === MARKER.PROGRESSIVE,
    bits: data[0],
    height: be16(data, 1),
    width: be16(data, 3),
    components: data[5],
    ids: channels.map(([id]) => id),
    factors: channels.map(([, sampling]) => [sampling >> 4, sampling & 15]),
  };
}

/** Print resolution of a JFIF header in dots per inch as [x, y], or null. */
function readResolution(data) {
  const unit = data[7];
  const resolution = [be16(data, 8), be16(data, 10)];
  if (unit === 1) return resolution;
  return unit === 2 ? resolution.map(perCentimetre => perCentimetre * 2.54) : null;
}

/** A long profile is spread over several segments, which have numbers. */
function joinProfile(parts) {
  if (!parts.length) return null;
  const sorted = parts.sort((a, b) => a.data[12] - b.data[12]);
  return concat(sorted.map(({ data }) => data.subarray(14)));
}

export function info(input) {
  const { segs, scanStart } = segments(u8(input));
  const facts = {
    format: 'jpeg',
    width: 0,
    height: 0,
    bits: 8,
    components: 0,
    progressive: false,
    orientation: 1,
    dpi: null,
    hasExif: false,
    icc: joinProfile(segs.filter(isProfile)),
    adobe: null,
    quality: null,
    gainMap: segs.some(isPictureList),
    scanStart,
  };
  let exifDpi = null; // many scanners and photo programs write the print resolution only there
  for (const segment of segs) {
    const { marker, data } = segment;
    if (isFrameHeader(segment)) Object.assign(facts, readFrameHeader(segment));
    else if (marker === MARKER.FACTORS && data[0] >> 4 === 0)
      facts.quality ??= estimateQuality(data.subarray(1, 65));
    else if (isJfif(segment)) facts.dpi = readResolution(data) || facts.dpi;
    else if (isAdobe(segment)) facts.adobe = data[11];
    else if (isExif(segment)) {
      const block = data.subarray(EXIF_WORD.length);
      facts.hasExif = true;
      facts.orientation = EXIF.orientation(block);
      exifDpi = EXIF.resolution(block);
    }
  }
  facts.dpi ||= exifDpi;
  return facts;
}

const MOST_BYTES = 65535 - 2 - PROFILE_WORD.length - 2; // of a profile in one segment

function profileSegments(profile) {
  const count = Math.ceil(profile.length / MOST_BYTES);
  return Array.from({ length: count }, (_, i) => {
    const part = profile.subarray(i * MOST_BYTES, (i + 1) * MOST_BYTES);
    return segment(MARKER.PROFILE, concat(te.encode(PROFILE_WORD), [i + 1, count], part));
  });
}

/** A JFIF header, version 1.1, with the resolution in dots per inch and no preview. */
const jfif = (x, y) =>
  segment(MARKER.JFIF, concat(te.encode('JFIF\0'), [1, 1, 1], pbe16(x), pbe16(y), [0, 0]));
const exifSegment = block => segment(MARKER.EXIF, concat(te.encode(EXIF_WORD), block));

/** TRAP: libjpeg takes every file with a JFIF header for YCbCr. An RGB file that gets one turns green and purple. */
const mustStayWithoutJfif = ({ components, adobe, ids }, segs) =>
  components === 3 && !segs.some(isJfif) && (adobe === 0 || String(ids) === '82,71,66');

/** Segments that say something about the owner or hold other pictures. The Adobe marker is needed for the colours. */
const isPersonal = ({ marker }) =>
  (marker >= MARKER.EXIF && marker <= MARKER.IPTC) || marker === 0xef || marker === MARKER.COMMENT;

/** The EXIF segment of the original with new values in it. */
function changedExif(bytes, { start, end }, { orientation, dpi, wipeThumbnail }) {
  const copy = bytes.slice(start, end);
  const block = copy.subarray(4 + EXIF_WORD.length);
  if (wipeThumbnail) EXIF.wipePreview(block);
  if (dpi) EXIF.setResolution(block, dpi);
  const isSet = EXIF.setOrientation(block, orientation);
  return isSet || orientation === 1 ? copy : exifSegment(EXIF.create({ orientation }));
}

/**
 * Rewrite metadata without touching pixels. Options:
 * dpi: number or [x, y]  the print resolution in dots per inch
 * orientation: 1 to 8    the orientation, instead of the one in the file
 * icc: Uint8Array        a colour profile, instead of the one in the file
 * wipeThumbnail: true    empties the small preview inside the EXIF block
 * strip: true            drops EXIF, GPS, XMP, IPTC, comments, previews and appended pictures. The colour profile,
 *                        the Adobe marker, the orientation and the print resolution stay, because the picture
 *                        would look different without them.
 */
export function rewrite(input, options = {}) {
  const bytes = u8(input);
  const { segs, scanStart } = segments(bytes);
  const facts = info(bytes);
  const { strip, icc, wipeThumbnail } = options;
  const orientation = options.orientation || facts.orientation;
  const wantedDpi = options.dpi == null ? null : [options.dpi, options.dpi].flat().slice(0, 2);
  const dpi = (wantedDpi || facts.dpi)?.map(Math.round);
  const oldJfif = segs.find(isJfif);
  const isRgb = mustStayWithoutJfif(facts, segs);
  const keepsExif = !strip && segs.some(isExif);

  const parts = [[0xff, MARKER.START]];
  // Without the EXIF block, the JFIF header is the only place left for the print resolution.
  if (dpi && !isRgb && (wantedDpi || oldJfif || strip)) parts.push(jfif(...dpi));
  else if (oldJfif) parts.push(bytes.subarray(oldJfif.start, oldJfif.end));
  const exifDpi = isRgb && (wantedDpi || strip) ? dpi : null;
  if (!keepsExif && (orientation !== 1 || exifDpi))
    parts.push(exifSegment(EXIF.create({ orientation, dpi: exifDpi })));
  if (icc) parts.push(...profileSegments(icc));

  const exifChanges = { orientation, dpi: wantedDpi && dpi, wipeThumbnail };
  for (const old of segs) {
    if (old.marker === MARKER.JFIF) continue; // the JFIF header, or an old kind of preview
    if (isProfile(old) ? icc : strip && isPersonal(old)) continue;
    if (isExif(old)) parts.push(changedExif(bytes, old, exifChanges));
    else parts.push(bytes.subarray(old.start, old.end));
  }
  parts.push(bytes.subarray(scanStart, strip ? endOfImage(bytes, scanStart) : bytes.length));
  return concat(parts);
}

/** Where the picture ends, from the start of its data on. Phones append more pictures and videos there. */
export function endOfImage(bytes, scanStart) {
  let at = nextMarker(bytes, scanStart);
  while (at < bytes.length - 1) {
    if (bytes[at + 1] === MARKER.END) return at + 2;
    at = nextMarker(bytes, at + 2 + be16(bytes, at + 2));
  }
  return bytes.length;
}

const MAX_EXIF_BYTES = 65500; // what fits into one segment
/** Carry the camera details of another file over to a freshly written JPEG, whose pixels are upright. */
export function withExif(bytes, details, { width, height, dpi } = {}) {
  if (!details || details.length < 14 || details.length > MAX_EXIF_BYTES) return bytes;
  const facts = info(bytes);
  const block = details.slice();
  EXIF.wipePreview(block);
  EXIF.setOrientation(block, 1);
  EXIF.setPixelSize(block, width || facts.width, height || facts.height);
  const jfifSegment = segments(bytes).segs.find(isJfif);
  const at = jfifSegment ? jfifSegment.end : 2;
  const result = concat(bytes.subarray(0, at), exifSegment(block), bytes.subarray(at));
  const resolution = dpi || facts.dpi;
  return resolution ? rewrite(result, { dpi: resolution }) : result;
}
/** See health.js. Decoders fill what is missing with grey and say nothing. */
export function health(bytes) {
  const { scanStart } = segments(bytes);
  const leastHeader = 12; // bytes that a scan has in front of its data
  if (scanStart > bytes.length - leastHeader) return 'empty';
  const end = endOfImage(bytes, scanStart);
  if (bytes[end - 2] === 0xff && bytes[end - 1] === MARKER.END) return 'ok';
  const { width, height } = info(bytes);
  const leastBytes = (width * height) / 400; // even a blank picture needs more than that
  return bytes.length - scanStart < leastBytes ? 'empty' : 'cut';
}
