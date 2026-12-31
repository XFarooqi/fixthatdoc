// Writes a new TrueType font program from some letters of another one. Every table is made from its parts, so
// nothing of the other letters can stay behind.
import { boxesOfText, newBox } from './font-box.js';
import { CannotRebuild, Reader, Writer, latinBytes } from './font-bytes.js';

const CHECKSUM_OF_FONT = 0xb1b0afba; // "head" holds what is missing to this sum
const MOST_GLYPHS = 0xffff;
const MAGIC = 0x5f0f3cf5;
const SYMBOLS = 0xf000; // a font without known characters has its codes in this range
const PROGRAMS = ['cvt ', 'fpgm', 'prep']; // what all letters share for sharp edges at small sizes
const FULL_LIMITS = 32; // bytes. Some programs write a short "maxp" without limits
const COPIED_LIMITS = [14, 26]; // the part of "maxp" that belongs to these programs

/**
 * letters: glyph numbers of `font` in their new order. The first one is drawn for missing letters; null stands
 * for a glyph without ink.
 * charmap: how codes lead to letters, { isSymbolic, codes: [[code, new number]] }, or null when the PDF does not
 * need it. Without isSymbolic the codes are Unicode characters.
 */
export function writeTrueType(font, letters, charmap) {
  const glyphs = withParts(font, letters);
  if (glyphs.length > MOST_GLYPHS) throw new CannotRebuild();
  const numberOf = new Map();
  glyphs.forEach((glyph, number) => {
    if (glyph !== null && !numberOf.has(glyph)) numberOf.set(glyph, number);
  });
  const { glyf, loca } = outlines(font, glyphs, numberOf);
  const metrics = glyphs.map(glyph =>
    glyph === null ? { advance: 0, bearing: 0 } : font.metrics(glyph),
  );
  const boxes = glyphs.map(glyph => (glyph === null ? null : font.box(glyph)));
  const tables = {
    glyf: glyf.done(),
    head: head(font, newBox(font.ownBox, boxesOfText(font), boxes.filter(Boolean)), loca.isLong),
    hhea: hhea(font, metrics, boxes),
    hmtx: metrics
      .reduce((out, { advance, bearing }) => out.u16(advance).u16(bearing), new Writer())
      .done(),
    loca: loca.bytes,
    maxp: maxp(font, glyphs),
  };
  for (const tag of PROGRAMS) if (font.tables.has(tag)) tables[tag] = font.table(tag);
  if (charmap) tables.cmap = cmap(charmap);
  return joined(tables);
}

/** Letters such as "é" are put together from others. These stand at the end when no page shows them. */
function withParts(font, letters) {
  const glyphs = [...letters];
  const known = new Set(letters);
  for (const glyph of glyphs) {
    if (glyph === null) continue;
    for (const { glyph: part } of font.glyph(glyph).parts) {
      if (known.has(part)) continue;
      known.add(part);
      glyphs.push(part); // the loop reaches it too
    }
  }
  return glyphs;
}

function outlines(font, glyphs, numberOf) {
  const glyf = new Writer();
  const offsets = [0];
  for (const glyph of glyphs) {
    if (glyph !== null) {
      const { bytes, parts } = font.glyph(glyph);
      const copy = bytes.slice();
      for (const { at, glyph: part } of parts)
        copy.set(new Writer().u16(numberOf.get(part)).bytes, at);
      glyf.add(copy).pad(4);
    }
    offsets.push(glyf.length);
  }
  const isLong = glyf.length > 0x1fffe; // short offsets count in steps of two bytes
  const loca = new Writer();
  for (const offset of offsets) isLong ? loca.u32(offset) : loca.u16(offset / 2);
  return { glyf, loca: { bytes: loca.done(), isLong } };
}

function head(font, box, hasLongOffsets) {
  const old = font.table('head');
  return new Writer()
    .add(old.subarray(0, 8)) // version and revision
    .u32(0) // the checksum comes at the very end
    .u32(MAGIC)
    .add(old.subarray(16, 20)) // flags and units
    .add(new Uint8Array(16)) // when the font was made and changed
    .u16(...box)
    .add(old.subarray(44, 50)) // style, smallest size, direction
    .u16(hasLongOffsets ? 1 : 0, 0)
    .done();
}

function hhea(font, metrics, boxes) {
  const old = font.table('hhea');
  const sides = metrics.flatMap(({ advance, bearing }, i) => {
    if (!boxes[i]) return [];
    const width = boxes[i][2] - boxes[i][0];
    return [{ left: bearing, right: advance - bearing - width, extent: bearing + width }];
  });
  const least = key => sides.reduce((min, side) => Math.min(min, side[key]), sides[0]?.[key] ?? 0);
  return new Writer()
    .add(old.subarray(0, 10)) // version and the height of lines
    .u16(metrics.reduce((most, { advance }) => Math.max(most, advance), 0))
    .u16(least('left'), least('right'))
    .u16(sides.reduce((most, { extent }) => Math.max(most, extent), 0))
    .add(old.subarray(18, 34))
    .u16(metrics.length)
    .done();
}

function maxp(font, glyphs) {
  const old = font.table('maxp');
  const own = glyphs.filter(glyph => glyph !== null).map(glyph => measure(font, glyph));
  const most = key => own.reduce((max, entry) => Math.max(max, entry[key]), 0);
  const limits =
    old.length >= FULL_LIMITS
      ? old.subarray(...COPIED_LIMITS)
      : new Writer().u16(2, 0, 0, 0, 0, 0).bytes;
  return new Writer()
    .u32(0x00010000)
    .u16(glyphs.length)
    .u16(most('points'), most('contours'), most('allPoints'), most('allContours'))
    .add(limits)
    .u16(most('instructions'), most('parts'), most('depth'))
    .done();
}

/** What "maxp" wants to know of a letter. */
function measure(font, glyph) {
  const { bytes, parts, points, contours } = font.glyph(glyph);
  const own = { points, contours, allPoints: 0, allContours: 0, parts: parts.length, depth: 0 };
  own.instructions = contours ? new Reader(bytes, 10 + contours * 2).u16() : bytes.length;
  for (const part of parts) {
    const inner = measure(font, part.glyph);
    own.allPoints += inner.points || inner.allPoints;
    own.allContours += inner.contours || inner.allContours;
    own.depth = Math.max(own.depth, inner.depth + 1);
  }
  return own;
}

/** Programs look for the codes of a font with signs in two different tables, so it gets both. */
function cmap({ isSymbolic, codes }) {
  const sorted = [...codes].sort((a, b) => a[0] - b[0]);
  const tables = isSymbolic
    ? [
        { platform: 1, encoding: 0, bytes: trimmedTable(sorted) },
        {
          platform: 3,
          encoding: 0,
          bytes: segments(sorted.map(([c, glyph]) => [SYMBOLS + c, glyph])),
        },
      ]
    : [{ platform: 3, encoding: 1, bytes: segments(sorted) }];
  const out = new Writer().u16(0, tables.length);
  let at = 4 + tables.length * 8;
  for (const { platform, encoding, bytes } of tables) {
    out.u16(platform, encoding).u32(at);
    at += bytes.length;
  }
  for (const { bytes } of tables) out.add(bytes);
  return out.done();
}

/** Format 6: the glyphs of all codes from the first to the last. */
function trimmedTable(codes) {
  const first = codes[0]?.[0] ?? 0;
  const glyphs = Array(codes.length ? codes[codes.length - 1][0] - first + 1 : 0).fill(0);
  for (const [code, glyph] of codes) glyphs[code - first] = glyph;
  return new Writer()
    .u16(6, 10 + glyphs.length * 2, 0, first, glyphs.length)
    .u16(...glyphs)
    .done();
}

/** Format 4: runs of codes with glyphs that follow each other as well. Every program reads it. */
function segments(codes) {
  const runs = [];
  for (const [code, glyph] of codes) {
    const run = runs[runs.length - 1];
    if (run && run.end + 1 === code && run.glyph + run.end + 1 - run.start === glyph) run.end++;
    else runs.push({ start: code, end: code, glyph });
  }
  runs.push({ start: 0xffff, end: 0xffff, glyph: 0 }); // the format ends with this one
  const count = runs.length;
  const range = 2 ** Math.floor(Math.log2(count));
  return new Writer()
    .u16(4, 16 + count * 8, 0, count * 2)
    .u16(range * 2, Math.log2(range), (count - range) * 2)
    .u16(...runs.map(({ end }) => end))
    .u16(0)
    .u16(...runs.map(({ start }) => start))
    .u16(...runs.map(({ start, glyph }) => glyph - start))
    .u16(...runs.map(() => 0))
    .done();
}

/* ---------- the file ---------- */

function joined(tables) {
  const tags = Object.keys(tables).sort();
  const range = 2 ** Math.floor(Math.log2(tags.length));
  const directory = new Writer()
    .u32(0x00010000)
    .u16(tags.length, range * 16, Math.log2(range), (tags.length - range) * 16);
  const body = new Writer();
  const bodyAt = 12 + tags.length * 16;
  let headAt = 0;
  for (const tag of tags) {
    const bytes = tables[tag];
    if (tag === 'head') headAt = bodyAt + body.length;
    directory
      .add(latinBytes(tag))
      .u32(checksum(bytes))
      .u32(bodyAt + body.length)
      .u32(bytes.length);
    body.add(bytes).pad(4);
  }
  const font = directory.add(body.bytes).done();
  font.set(new Writer().u32(CHECKSUM_OF_FONT - checksum(font) + 2 ** 32).bytes, headAt + 8);
  return font;
}

/** The sum of all numbers of four bytes. */
function checksum(bytes) {
  const sums = [0, 0, 0, 0]; // one for each place in the number
  for (let i = 0; i < bytes.length; i++) sums[i % 4] += bytes[i];
  return sums.reduce((all, sum) => (all * 256 + sum) % 2 ** 32, 0);
}
