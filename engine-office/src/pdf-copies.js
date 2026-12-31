// Text that is drawn more than once at the same place. Programs without a bold font draw every letter twice, a little apart,
// and a shadow is a copy of the text above it. A person reads such a text once, so "12,750.50" must not become
// "12,750.5012,750.50". The digits of "00" are two letters: they lie a full width apart.

// Distances in letter sizes. The narrowest letters, such as "l" in Arial, are 0.22 wide. Some PDFs give a letter a width it
// does not have, so half a width alone would not be safe.
const CLOSE = 0.16;
// Further away a letter counts as a copy when it is off the line, where no neighbour can stand, or when the letter drawn
// before or after it is a copy with the same shift.
const FAR = 0.3;
const OFF_THE_LINE = 0.05;
const SAME_SHIFT = 0.04;

const CELL = 4; // points

/** Glyphs by character and place, to find the ones near a point without looking at the whole page. */
class Grid {
  #cells = new Map();

  static #key = (glyph, column, row) => column + ' ' + row + ' ' + glyph.u;

  #homeOf(glyph) {
    return Grid.#key(glyph, Math.floor(glyph.x / CELL), Math.floor(glyph.y / CELL));
  }

  add(glyph) {
    const key = this.#homeOf(glyph);
    if (!this.#cells.has(key)) this.#cells.set(key, new Set());
    this.#cells.get(key).add(glyph);
  }

  remove(glyph) {
    this.#cells.get(this.#homeOf(glyph)).delete(glyph);
  }

  /** The same character within `reach` points, whatever its font and colour. */
  near(glyph, reach) {
    const found = [];
    const to = { column: (glyph.x + reach) / CELL, row: (glyph.y + reach) / CELL };
    for (let column = Math.floor((glyph.x - reach) / CELL); column <= to.column; column++)
      for (let row = Math.floor((glyph.y - reach) / CELL); row <= to.row; row++)
        for (const other of this.#cells.get(Grid.#key(glyph, column, row)) || [])
          if (Math.abs(other.size - glyph.size) <= 0.25 * glyph.size) found.push(other);
    return found;
  }
}

const shiftBetween = (glyph, other) => ({ x: glyph.x - other.x, y: glyph.y - other.y });
const lengthOf = shift => Math.max(Math.abs(shift.x), Math.abs(shift.y));

/** How far a copy can lie from the glyph under it when nothing else speaks for a copy. */
function closeTo(glyph, shift) {
  if (!(glyph.w > 0)) return /^\p{M}+$/u.test(glyph.u) ? 0.05 * glyph.size : -1; // a letter without a width can be anywhere
  if (!glyph.rot && Math.abs(shift.y) > OFF_THE_LINE * glyph.size) return FAR * glyph.size;
  return Math.min(glyph.w / 2, CLOSE * glyph.size);
}

/**
 * The glyphs without the ones that are drawn again later. The last copy stays, because it is the one that is seen.
 * `glyphs`: { u: text, x, y, w, size, n: number of the drawing operator, sp: is it a space, rot: does its line not run
 * from left to right }, in the order of drawing.
 */
export function withoutCopies(glyphs) {
  const printed = glyphs.filter(glyph => !glyph.sp);
  const order = new Map(printed.map((glyph, i) => [glyph, i]));
  const grid = new Grid();
  const covered = new Set();
  const shifts = new Map(); // of the glyphs that are copies

  /** Finds the glyph that this one is a copy of. `usual`: the shift of the glyph drawn before or after it. */
  const match = (glyph, usual) => {
    const reach = Math.min(FAR * glyph.size, 5 * CELL);
    let best = null;
    for (const other of grid.near(glyph, reach)) {
      // The letters of one operator follow each other, even where the file gives them no width.
      if (other.n === glyph.n || order.get(other) > order.get(glyph)) continue;
      const shift = shiftBetween(glyph, other);
      const difference = usual
        ? lengthOf({ x: shift.x - usual.x, y: shift.y - usual.y })
        : Infinity;
      const isUsual = difference <= SAME_SHIFT * glyph.size && lengthOf(shift) <= reach;
      if (!isUsual && lengthOf(shift) > closeTo(glyph, shift)) continue;
      const distance = isUsual ? difference - reach : lengthOf(shift); // the usual shift comes first
      if (!best || distance < best.distance) best = { other, shift, distance };
    }
    return best;
  };
  const cover = (glyph, { other, shift }) => {
    covered.add(other);
    grid.remove(other);
    shifts.set(glyph, shift);
  };

  let usual;
  for (const glyph of printed) {
    const found = match(glyph, usual);
    if (found) cover(glyph, found);
    usual = found?.shift;
    grid.add(glyph);
  }
  if (!covered.size) return glyphs;
  // Narrow letters at the start of a copy, such as the "l" of "lot", are only known by the letter after them.
  usual = undefined;
  for (const glyph of printed.reverse()) {
    if (!shifts.has(glyph) && usual) {
      const found = match(glyph, usual);
      if (found) cover(glyph, found);
    }
    usual = shifts.get(glyph);
  }
  return glyphs.filter(glyph => !covered.has(glyph));
}
