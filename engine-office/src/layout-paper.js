// The paper of a section: its size and its margins, with values that leave room for text whatever the file says.

/** For everything that a section does not say: A4 with margins of an inch. hd, fd: how far header and footer are off the edge. */
const A4 = { w: 595.3, h: 841.9, mt: 72, mr: 72, mb: 72, ml: 72, hd: 36, fd: 36 };
/** The sides of a page in points that every PDF reader can show, see ISO 32000-1, annex C.2. */
const SHORTEST_SIDE = 3;
const LONGEST_SIDE = 14400;
/** The text gets at least this part of the paper, between the margins, and between the header and the footer. */
export const LEAST_TEXT = 0.25;

const sideOf = (length, otherwise) =>
  length > 0 ? Math.min(Math.max(length, SHORTEST_SIDE), LONGEST_SIDE) : otherwise;

/** Two margins that leave enough of `length`. */
function marginsOf(first, second, length) {
  const factor = Math.min(1, (length * (1 - LEAST_TEXT)) / (first + second || 1));
  return [first * factor, second * factor];
}

/**
 * { w, h, mt, mr, mb, ml, hd, fd } in points, and hasFixedTop, hasFixedBottom: true when the text begins or ends exactly there, even
 * if the header or the footer is higher. Word writes such margins as negative numbers.
 */
export function paperOf({ page }) {
  const given = side => (Number.isFinite(page?.[side]) ? page[side] : A4[side]);
  const w = sideOf(page?.w, A4.w);
  const h = sideOf(page?.h, A4.h);
  const [ml, mr] = marginsOf(Math.max(0, given('ml')), Math.max(0, given('mr')), w);
  const [mt, mb] = marginsOf(Math.abs(given('mt')), Math.abs(given('mb')), h);
  const [hd, fd] = marginsOf(Math.max(0, given('hd')), Math.max(0, given('fd')), h);
  const hasFixedTop = given('mt') < 0;
  const hasFixedBottom = given('mb') < 0;
  return { w, h, mt, mr, mb, ml, hd, fd, hasFixedTop, hasFixedBottom };
}

/** Text that reaches over a margin still ends this far before the edge of the paper. */
const EDGE = 6;
/** Word lets text that stands at a tab reach this far over the margin. */
const WIDEST_OVERHANG = 60;

/** How far text can reach over the left and the right margin. */
export const overhangOf = ({ ml, mr }) => ({
  left: Math.max(0, ml - EDGE),
  right: Math.max(0, Math.min(mr - EDGE, WIDEST_OVERHANG)),
});
