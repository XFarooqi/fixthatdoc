// Turns, mirrors and crops JPEG files without any loss: the coefficients of their blocks are moved, never calculated
// again. This only works with whole units of 8 or 16 pixels, so some edges cannot stay exactly where they are.
import { u8 } from './bytes.js';
import { info, isProfile, MARKER, rewrite, segments } from './jpeg.js';
import { BLOCK, readCoefficients, withOneChannel } from './jpeg-read.js';
import { writeJpeg } from './jpeg-write.js';

/**
 * What each edit does, in this order: swap rows and columns, then mirror (left to right), then flip (top to bottom).
 * The names are those of the program jpegtran.
 */
const EDITS = {
  none: { swap: false, mirror: false, flip: false },
  fliph: { swap: false, mirror: true, flip: false },
  flipv: { swap: false, mirror: false, flip: true },
  rot180: { swap: false, mirror: true, flip: true },
  transpose: { swap: true, mirror: false, flip: false },
  rot90: { swap: true, mirror: true, flip: false },
  rot270: { swap: true, mirror: false, flip: true },
  transverse: { swap: true, mirror: true, flip: true },
};

/** The edit that turns a picture upright, for each value of the EXIF orientation. The first one is 1. */
const UPRIGHT = [
  null,
  'none',
  'fliph',
  'rot180',
  'flipv',
  'transpose',
  'rot90',
  'transverse',
  'rot270',
];

/* ---------- places ---------- */

/** The size of a unit in pixels. */
function unitOf({ factors }) {
  if (factors.length === 1) return { width: 8, height: 8 };
  return {
    width: 8 * Math.max(...factors.map(([across]) => across)),
    height: 8 * Math.max(...factors.map(([, down]) => down)),
  };
}

/** The edges that come to the left or the top. They have to be at the end of a unit. */
const movedEdges = ({ swap, mirror, flip }) => ({
  right: swap ? flip : mirror,
  bottom: swap ? mirror : flip,
});

/** How many pixels an edit cannot keep at the right and the bottom of the stored picture. */
function trimNeeded({ width, height, factors }, edit) {
  const unit = unitOf({ factors });
  const { right, bottom } = movedEdges(edit);
  return { w: right ? width % unit.width : 0, h: bottom ? height % unit.height : 0 };
}

/** True when the picture can be turned upright without losing an edge. */
export function canBeUpright(facts) {
  const { w, h } = trimNeeded(facts, EDITS[UPRIGHT[facts.orientation]]);
  return w + h === 0;
}

/** The size of a picture after an edit. */
const sizeAfter = ({ swap }, { width, height }) =>
  swap ? { width: height, height: width } : { width, height };

/** A rectangle of the edited picture, in the stored one. seen: the size of the edited picture */
function toStored({ x, y, w, h }, { swap, mirror, flip }, seen) {
  const left = mirror ? seen.width - x - w : x;
  const top = flip ? seen.height - y - h : y;
  return swap ? { x: top, y: left, w: h, h: w } : { x: left, y: top, w, h };
}

/** The opposite of toStored(). */
function toSeen(area, { swap, mirror, flip }, seen) {
  const { x, y, w, h } = swap ? { x: area.y, y: area.x, w: area.h, h: area.w } : area;
  return { x: mirror ? seen.width - x - w : x, y: flip ? seen.height - y - h : y, w, h };
}

/* ---------- edits ---------- */

/** The numbers of a small picture after an edit, to compare edits with each other. */
function editNumbers({ numbers, width, height }, { swap, mirror, flip }) {
  const size = sizeAfter({ swap }, { width, height });
  const edited = [];
  for (let y = 0; y < size.height; y++)
    for (let x = 0; x < size.width; x++) {
      const column = mirror ? size.width - 1 - x : x;
      const row = flip ? size.height - 1 - y : y;
      edited.push(swap ? numbers[column * width + row] : numbers[row * width + column]);
    }
  return { numbers: edited, ...size };
}

/** The name of the one edit that does the same as two after each other. */
export function compose(first, second) {
  const sample = { numbers: [0, 1, 2, 3, 4, 5], width: 2, height: 3 };
  const textAfter = (picture, name) => editNumbers(picture, EDITS[name]).numbers.join();
  const wanted = textAfter(editNumbers(sample, EDITS[first]), second);
  return Object.keys(EDITS).find(name => textAfter(sample, name) === wanted);
}

/** The blocks of a channel at their new places. left and top: the first block that is kept */
function editChannel(channel, { swap, mirror, flip }, frame, left, top) {
  const samplingX = swap ? channel.samplingY : channel.samplingX;
  const samplingY = swap ? channel.samplingX : channel.samplingY;
  const storedX = frame.unitsX * samplingX;
  const storedY = frame.unitsY * samplingY;
  const coefficients = new Int16Array(storedX * storedY * BLOCK);

  // Inside of a block, rows and columns change places as well, and every second pattern gets the opposite sign.
  const from = new Uint8Array(BLOCK);
  const isNegative = new Uint8Array(BLOCK);
  for (let i = 0; i < BLOCK; i++) {
    const row = i >> 3;
    const column = i & 7;
    from[i] = swap ? column * 8 + row : i;
    isNegative[i] = (mirror && column & 1 ? 1 : 0) ^ (flip && row & 1 ? 1 : 0);
  }

  for (let y = 0; y < storedY; y++)
    for (let x = 0; x < storedX; x++) {
      const column = mirror ? storedX - 1 - x : x;
      const row = flip ? storedY - 1 - y : y;
      const oldX = left + (swap ? row : column);
      const oldY = top + (swap ? column : row);
      if (oldX >= channel.storedX || oldY >= channel.storedY) continue;
      const source = (oldY * channel.storedX + oldX) * BLOCK;
      const target = (y * storedX + x) * BLOCK;
      for (let i = 0; i < BLOCK; i++) {
        const value = channel.coefficients[source + from[i]];
        coefficients[target + i] = isNegative[i] ? -value : value;
      }
    }
  const { width, height, maxSamplingX, maxSamplingY } = frame;
  return {
    id: channel.id,
    samplingX,
    samplingY,
    storedX,
    storedY,
    blocksX: Math.ceil(Math.ceil((width * samplingX) / maxSamplingX) / 8),
    blocksY: Math.ceil(Math.ceil((height * samplingY) / maxSamplingY) / 8),
    factors: channel.factors.map((_, i) => channel.factors[from[i]]),
    coefficients,
  };
}

/** A frame (see jpeg-read.js) after an edit. area: what is kept. Its left and top edges move to the edge of a unit. */
function editFrame(original, edit, area) {
  const source =
    original.channels.length === 1 ? withOneChannel(original, original.channels[0]) : original;
  const unitWidth = source.maxSamplingX * 8;
  const unitHeight = source.maxSamplingY * 8;
  const { x, y, w, h } = area || { x: 0, y: 0, w: source.width, h: source.height };
  const firstX = Math.floor(x / unitWidth);
  const firstY = Math.floor(y / unitHeight);
  let width = Math.min(source.width, x + w) - firstX * unitWidth;
  let height = Math.min(source.height, y + h) - firstY * unitHeight;
  const { right, bottom } = movedEdges(edit);
  if (right) width -= width % unitWidth;
  if (bottom) height -= height % unitHeight;
  if (width <= 0 || height <= 0) throw new Error('Picture too small for this lossless edit');

  const { maxSamplingX, maxSamplingY } = source;
  const frame = {
    ...sizeAfter(edit, { width, height }),
    maxSamplingX: edit.swap ? maxSamplingY : maxSamplingX,
    maxSamplingY: edit.swap ? maxSamplingX : maxSamplingY,
  };
  frame.unitsX = Math.ceil(frame.width / 8 / frame.maxSamplingX);
  frame.unitsY = Math.ceil(frame.height / 8 / frame.maxSamplingY);
  frame.channels = source.channels.map(channel =>
    editChannel(channel, edit, frame, firstX * channel.samplingX, firstY * channel.samplingY),
  );
  return frame;
}

/* ---------- files ---------- */

const DETAILS = [MARKER.EXIF, MARKER.IPTC, MARKER.COMMENT];

/** Whether a segment goes into the result: always when the colours depend on it, or when it holds wanted details. */
const isKept = (segment, keepMeta) =>
  [MARKER.JFIF, MARKER.ADOBE].includes(segment.marker) ||
  isProfile(segment) ||
  (keepMeta && DETAILS.includes(segment.marker));

/** The part of the stored picture that a crop needs. Edges that have to be at the end of a unit move outwards. */
function areaToKeep(crop, facts, upright, edit) {
  const seen = sizeAfter(EDITS[upright], facts);
  const x = Math.max(0, Math.round(crop.x));
  const y = Math.max(0, Math.round(crop.y));
  const w = Math.min(seen.width - x, Math.round(crop.w));
  const h = Math.min(seen.height - y, Math.round(crop.h));
  const area = toStored({ x, y, w, h }, EDITS[upright], seen);
  const unit = unitOf(facts);
  const { right, bottom } = movedEdges(edit);
  const upTo = (end, size, most) => Math.min(most, Math.ceil(end / size) * size);
  if (right) area.w = upTo(area.x + area.w, unit.width, facts.width) - area.x;
  if (bottom) area.h = upTo(area.y + area.h, unit.height, facts.height) - area.y;
  return area;
}

/**
 * Turns, mirrors, crops or only packs a JPEG file again, without loss. Options:
 * op: one of EDITS     applied after the picture was turned upright, as its EXIF orientation says
 * crop: { x, y, w, h } in the upright picture, before op. The result can have up to 15 pixels more on each side.
 * trim: true           cuts up to 15 pixels off at an edge that cannot be kept
 * keepMeta: false      drops camera details, texts and comments
 * progressive          true or false. Without it, the smaller file of the two is taken.
 * raw: true            does not look at the EXIF orientation
 * -> { ok: true, bytes, width, height, trimmed, op }, or { ok: false, reason: 'edge', trimmed } when pixels at an
 * edge would be lost and trim is not set
 */
export function losslessTransform(
  input,
  { op = 'none', crop, trim = false, keepMeta = true, progressive, raw = false } = {},
) {
  const bytes = u8(input);
  const facts = info(bytes);
  const upright = raw ? 'none' : UPRIGHT[facts.orientation];
  const name = compose(upright, op);
  const edit = EDITS[name];
  const area = crop ? areaToKeep(crop, facts, upright, edit) : null;
  const end = area ? { width: area.x + area.w, height: area.y + area.h } : facts;
  const trimmed = trimNeeded({ ...end, factors: facts.factors }, edit);
  if ((trimmed.w || trimmed.h) && !trim) return { ok: false, reason: 'edge', trimmed };

  const frame = editFrame(readCoefficients(bytes), edit, area);
  const head = segments(bytes)
    .segs.filter(segment => isKept(segment, keepMeta))
    .map(({ start, end: stop }) => bytes.subarray(start, stop));
  const kinds = progressive == null ? [true, false] : [progressive];
  const files = kinds.map(isProgressive => writeJpeg(frame, { progressive: isProgressive, head }));
  let [best] = files.sort((a, b) => a.length - b.length);
  if (!raw && (facts.hasExif || keepMeta))
    best = rewrite(best, { orientation: 1, wipeThumbnail: true });
  const [dpiX, dpiY] = facts.dpi || [];
  if (edit.swap && dpiX !== dpiY) best = rewrite(best, { dpi: [dpiY, dpiX] });
  return { ok: true, bytes: best, width: frame.width, height: frame.height, trimmed, op: name };
}

/* ---------- crops that end exactly at units ---------- */

const clamp = (value, least, most) => Math.min(most, Math.max(least, value));

/** The length in whole units that is nearest. */
function wholeUnits(length, unit, most) {
  const nearest = Math.max(unit, Math.round(length / unit) * unit);
  return nearest <= most ? nearest : nearest - Math.ceil((nearest - most) / unit) * unit;
}

/** The start in whole units for which the middle moves least. */
function nearestStart(start, wantedLength, length, unit, most) {
  const wanted = Math.round((start + (wantedLength - length) / 2) / unit) * unit;
  const last = Math.floor((most - length) / unit) * unit;
  return Math.max(0, Math.min(wanted, last));
}

/** Changes a size as little as possible, so that it has this shape and the moved edges stay in whole units. */
function withRatio({ w, h }, ratio, moved, unit, most) {
  if (moved.right && moved.bottom) return Math.abs(w / h / ratio - 1) > 0.004 ? null : { w, h };
  let width = w;
  let height = h;
  if (moved.right) {
    height = Math.round(width / ratio);
    while (height > most.height) {
      width -= unit.width;
      height = Math.round(width / ratio);
    }
  } else if (moved.bottom) {
    width = Math.round(height * ratio);
    while (width > most.width) {
      height -= unit.height;
      width = Math.round(height * ratio);
    }
  }
  return { w: width, h: height };
}

/**
 * Moves a crop by up to 8 pixels, so that losslessTransform() gives exactly this size. Only edges that become the left
 * or the top one, because the picture is stored turned, can also change the size a little.
 * crop and the result: { x, y, w, h } in the upright picture. ratio: width / height, when the shape has to stay.
 * Null when there is no such crop.
 */
export function snapCrop(facts, crop, ratio) {
  const edit = EDITS[UPRIGHT[facts.orientation]];
  const seen = sizeAfter(edit, facts);
  const unit = unitOf(facts);
  const moved = movedEdges(edit);
  const w = clamp(Math.round(crop.w), 1, seen.width);
  const h = clamp(Math.round(crop.h), 1, seen.height);
  const x = clamp(Math.round(crop.x), 0, seen.width - w);
  const y = clamp(Math.round(crop.y), 0, seen.height - h);
  const wanted = toStored({ x, y, w, h }, edit, seen);

  let size = {
    w: moved.right ? wholeUnits(wanted.w, unit.width, facts.width) : wanted.w,
    h: moved.bottom ? wholeUnits(wanted.h, unit.height, facts.height) : wanted.h,
  };
  if (size.w < 1 || size.h < 1) return null;
  if (ratio) size = withRatio(size, edit.swap ? 1 / ratio : ratio, moved, unit, facts);
  if (!size || size.w < 1 || size.h < 1) return null;

  const area = {
    ...size,
    x: nearestStart(wanted.x, wanted.w, size.w, unit.width, facts.width),
    y: nearestStart(wanted.y, wanted.h, size.h, unit.height, facts.height),
  };
  if (area.x + area.w > facts.width || area.y + area.h > facts.height) return null;
  return toSeen(area, edit, seen);
}
