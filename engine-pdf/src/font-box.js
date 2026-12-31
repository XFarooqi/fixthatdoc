// The box around all letters of a font. It is written in several places of a font, and it can tell about letters:
// when only the "Q" of a text reaches so far down, the box shows that there was one.
import { CannotRebuild } from './font-bytes.js';

const NEAR = 2; // units; programs round in different ways
/** With more letters than this, a font is a complete typeface and not only the letters of a text. */
const MOST_OF_A_TEXT = 3000;
const MOST_WITHOUT_A_MARK = 200; // when its name does not say either that it is only a part

/** The smallest box around some boxes [left, bottom, right, top], or null when there are none. */
export function boxAround(boxes) {
  if (!boxes.length) return null;
  const edge = side => boxes.map(box => box[side]);
  const least = (a, b) => Math.min(a, b);
  const most = (a, b) => Math.max(a, b);
  return [edge(0).reduce(least), edge(1).reduce(least), edge(2).reduce(most), edge(3).reduce(most)];
}

/** The box of a letter that is put together from two others. shift: how far the accent is moved. */
export function boxWithAccent(letter, accent, [dx, dy]) {
  const moved = accent?.map((edge, side) => edge + (side % 2 ? dy : dx));
  return boxAround([letter, moved].filter(Boolean));
}

/** The boxes of all letters with ink in a font program, or null when there are more than allowed. */
export function boxesOf(program, most = Infinity) {
  const boxes = [];
  for (const glyph of program.glyphs()) {
    const box = boxOf(program, glyph);
    if (box) boxes.push(box);
    if (boxes.length > most) return null;
  }
  return boxes;
}

/** The same for the letters of a text, and null for a complete typeface: its box has nothing to do with a text. */
export const boxesOfText = program =>
  boxesOf(program, program.isPart ? MOST_OF_A_TEXT : MOST_WITHOUT_A_MARK);

function boxOf(program, glyph) {
  try {
    return program.box(glyph);
  } catch (error) {
    if (error instanceof CannotRebuild) return null; // a letter that nobody can draw
    throw error;
  }
}

const isAtEdge = (own, box, side) => Math.abs(own[side] - box[side]) <= NEAR;

/** Can a letter be the reason why the box of its font ends where it does? own: null when nobody knows its box. */
export const canShape = (own, box) => !own || box.some((_, side) => isAtEdge(own, box, side));

/**
 * The box of a new font. box: the one that the old font names, if it does. before, after: the boxes of its letters,
 * see boxesOfText(), and of those that stay. An edge that belongs to the typeface stays. One that only removed
 * letters reach moves to the letters that stay.
 */
export function newBox(box, before, after) {
  const rest = (boxAround(after) ?? [0, 0, 0, 0]).map((edge, side) =>
    side < 2 ? Math.floor(edge) : Math.ceil(edge),
  );
  if (box?.length !== 4 || !box.every(Number.isFinite)) return rest;
  const reaches = (letters, side) => letters.some(own => isAtEdge(own, box, side));
  return box.map((edge, side) =>
    before && reaches(before, side) && !reaches(after, side) ? rest[side] : edge,
  );
}
