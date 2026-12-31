// Changes to TrueType fonts. See https://learn.microsoft.com/typography/opentype/spec for the tables.
//
// The letters of Arabic consist of several glyphs, for the body, the dots and the vowel signs, and in Nastaliq every letter stands at
// a height of its own. Each such cluster becomes one composite glyph on one baseline. Only then every PDF reader copies the text in
// the right order.

const HEADER = 12;
const RECORD = 16;
/** Places in the tables, in bytes from their beginning. */
const HEAD = { checkSumAdjustment: 8, indexToLocFormat: 50 };
const HHEA = { numberOfHMetrics: 34 };
const MAXP = {
  numGlyphs: 4,
  maxPoints: 6,
  maxContours: 8,
  maxCompositePoints: 10,
  maxCompositeContours: 12,
  maxComponentElements: 28,
  maxComponentDepth: 30,
};
/** What the sum of all numbers of a font file has to be. */
const CHECK_SUM = 0xb1b0afba;
/** The flags of a part of a composite glyph: its offsets are words, they are distances, and another part follows. */
const PART = { words: 1, distances: 2, more: 0x20 };
/** The usual number of parts at most. It keeps the limits in maxp the same for most fonts. */
const USUAL_PARTS = 6;

const viewOf = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const word = value => Math.max(-32768, Math.min(Math.round(value), 32767));
const unsigned = value => Math.max(0, Math.min(value, 65535));
const padded = length => (length + 3) & ~3;

/** Every table of a font as [its name, its bytes]. The bytes belong to the font. */
function* tablesOf(font) {
  const view = viewOf(font);
  const count = view.getUint16(4);
  for (let at = HEADER; at < HEADER + count * RECORD; at += RECORD) {
    const start = view.getUint32(at + 8);
    const name = String.fromCharCode(...font.subarray(at, at + 4));
    yield [name, font.subarray(start, start + view.getUint32(at + 12))];
  }
}

export function glyphCount(font) {
  for (const [name, table] of tablesOf(font))
    if (name === 'maxp') return viewOf(table).getUint16(MAXP.numGlyphs);
  return 0;
}

/** One composite glyph: { bytes, left: its left edge }. outline(glyph) gives the DataView of a glyph. */
function compositeOf(parts, outline) {
  const length = 10 + parts.length * 8;
  const bytes = new Uint8Array(padded(length));
  const view = viewOf(bytes);
  // The box around the glyph, from those of its parts: left, bottom, right, top.
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { g, x, y } of parts) {
    const part = outline(g);
    box[0] = Math.min(box[0], part.getInt16(2) + x);
    box[1] = Math.min(box[1], part.getInt16(4) + y);
    box[2] = Math.max(box[2], part.getInt16(6) + x);
    box[3] = Math.max(box[3], part.getInt16(8) + y);
  }
  view.setInt16(0, -1); // a composite glyph
  box.forEach((edge, at) => view.setInt16(2 + at * 2, word(edge)));
  parts.forEach(({ g, x, y }, index) => {
    const at = 10 + index * 8;
    const more = index < parts.length - 1 ? PART.more : 0;
    view.setUint16(at, PART.words | PART.distances | more);
    view.setUint16(at + 2, g);
    view.setInt16(at + 4, word(x));
    view.setInt16(at + 6, word(y));
  });
  return { bytes, left: word(box[0]) };
}

/** The widths and left edges of all glyphs. Many fonts write the width of the last glyphs only once. */
function metricsOf(table, given, count, total) {
  const old = viewOf(table);
  const bytes = new Uint8Array(total * 4);
  const view = viewOf(bytes);
  for (let glyph = 0; glyph < count; glyph++) {
    const hasWidth = glyph < given;
    view.setUint16(glyph * 4, old.getUint16(Math.min(glyph, given - 1) * 4));
    const left = hasWidth ? glyph * 4 + 2 : given * 4 + (glyph - given) * 2;
    view.setInt16(glyph * 4 + 2, old.getInt16(left));
  }
  return { bytes, view };
}

/** Raises the limits in maxp, from which programs learn how much memory a glyph can need. */
function raiseLimits(maxp, mostParts) {
  if (maxp.byteLength < 32) return;
  const parts = Math.max(USUAL_PARTS, mostParts);
  const raise = (place, value) =>
    maxp.setUint16(place, unsigned(Math.max(maxp.getUint16(place), value)));
  raise(MAXP.maxCompositePoints, maxp.getUint16(MAXP.maxPoints) * parts + 200);
  raise(MAXP.maxCompositeContours, maxp.getUint16(MAXP.maxContours) * parts + 20);
  raise(MAXP.maxComponentElements, mostParts);
  maxp.setUint16(MAXP.maxComponentDepth, Math.max(maxp.getUint16(MAXP.maxComponentDepth), 1) + 1);
}

/**
 * A copy of the font with composite glyphs after its own ones. composites: [{ parts: [{ g: the glyph, x, y }], adv: the width }].
 */
export function appendComposites(font, composites) {
  const tables = {};
  for (const [name, table] of tablesOf(font)) tables[name] = table.slice();
  const [head, maxp, hhea, loca] = ['head', 'maxp', 'hhea', 'loca'].map(name =>
    viewOf(tables[name]),
  );
  const count = maxp.getUint16(MAXP.numGlyphs);
  const total = count + composites.length;
  const isLong = head.getInt16(HEAD.indexToLocFormat) === 1;
  const startOf = glyph => (isLong ? loca.getUint32(glyph * 4) : loca.getUint16(glyph * 2) * 2);
  const outline = glyph => viewOf(tables.glyf.subarray(startOf(glyph), startOf(glyph + 1)));

  const starts = new Uint32Array(total + 1);
  for (let glyph = 0; glyph <= count; glyph++) starts[glyph] = startOf(glyph);
  const given = hhea.getUint16(HHEA.numberOfHMetrics);
  const metrics = metricsOf(tables.hmtx, given, count, total);
  let end = padded(startOf(count));
  starts[count] = end;
  let mostParts = 1;
  const added = composites.map(({ parts, adv }, index) => {
    // Glyphs without an outline, such as spaces, cannot be parts.
    const visible = parts.filter(({ g }) => startOf(g + 1) > startOf(g));
    const { bytes, left } = visible.length
      ? compositeOf(visible, outline)
      : { bytes: new Uint8Array(0), left: 0 };
    mostParts = Math.max(mostParts, visible.length);
    end += bytes.length;
    starts[count + index + 1] = end;
    metrics.view.setUint16((count + index) * 4, unsigned(adv));
    metrics.view.setInt16((count + index) * 4 + 2, left);
    return bytes;
  });

  const glyf = new Uint8Array(end);
  glyf.set(tables.glyf.subarray(0, startOf(count)));
  added.forEach((bytes, index) => glyf.set(bytes, starts[count + index]));
  const places = new Uint8Array((total + 1) * 4);
  starts.forEach((start, glyph) => viewOf(places).setUint32(glyph * 4, start));

  maxp.setUint16(MAXP.numGlyphs, total);
  raiseLimits(maxp, mostParts);
  head.setInt16(HEAD.indexToLocFormat, 1);
  hhea.setUint16(HHEA.numberOfHMetrics, total);
  return fileOf({ ...tables, glyf, loca: places, hmtx: metrics.bytes }, font.subarray(0, 4));
}

/** The largest power of two that is not above `count`, and its exponent. */
function powerBelow(count) {
  const exponent = Math.floor(Math.log2(count));
  return [2 ** exponent, exponent];
}

/** A font file with these tables. version: the first four bytes. */
function fileOf(tables, version) {
  const names = Object.keys(tables).sort();
  let size = HEADER + names.length * RECORD;
  const starts = names.map(name => {
    const start = size;
    size += padded(tables[name].length);
    return start;
  });
  const file = new Uint8Array(size);
  const view = viewOf(file);
  file.set(version);
  // These help old programs to search the list of tables.
  const [power, exponent] = powerBelow(names.length);
  view.setUint16(4, names.length);
  view.setUint16(6, power * RECORD);
  view.setUint16(8, exponent);
  view.setUint16(10, (names.length - power) * RECORD);

  const sumOf = (start, length) => {
    let sum = 0;
    for (let at = start; at < start + length; at += 4) sum = (sum + view.getUint32(at)) >>> 0;
    return sum;
  };
  viewOf(tables.head).setUint32(HEAD.checkSumAdjustment, 0);
  names.forEach((name, index) => {
    const { length } = tables[name];
    const start = starts[index];
    const record = HEADER + index * RECORD;
    file.set(tables[name], start);
    for (let at = 0; at < 4; at++) file[record + at] = name.charCodeAt(at);
    view.setUint32(record + 4, sumOf(start, padded(length)));
    view.setUint32(record + 8, start);
    view.setUint32(record + 12, length);
  });
  const adjustment = starts[names.indexOf('head')] + HEAD.checkSumAdjustment;
  view.setUint32(adjustment, (CHECK_SUM - sumOf(0, size)) >>> 0);
  return file;
}
