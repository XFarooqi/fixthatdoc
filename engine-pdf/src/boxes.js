// Boxes as [left, bottom, right, top] in the coordinates of a page, and the rules for what a marked box hides.
// The engine cuts by these rules and PDFium checks by them, so both must use this file.

/** The upright box around some points. */
export function around(points) {
  const xs = points.map(point => point[0]);
  const ys = points.map(point => point[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

export const corners = ([left, bottom, right, top]) => [
  [left, bottom],
  [right, bottom],
  [right, top],
  [left, top],
];

export const apply = (m, [x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/** The matrix that goes back. When there is no way back, because the drawing has no size, no number is finite. */
export function inverse([a, b, c, d, x, y]) {
  const area = a * d - b * c;
  return [d, -b, -c, a, c * y - d * x, b * x - a * y].map(value => value / area);
}

/** The upright box around `box` after it went through a matrix. */
export const placed = (m, box) => around(corners(box).map(point => apply(m, point)));

export const grown = ([left, bottom, right, top], by) => [
  left - by,
  bottom - by,
  right + by,
  top + by,
];

/** The box that two boxes have in common. It has no size, or a negative one, when they do not meet. */
export const common = (a, b) => [
  Math.max(a[0], b[0]),
  Math.max(a[1], b[1]),
  Math.min(a[2], b[2]),
  Math.min(a[3], b[3]),
];

const shared = (a, b) => [
  Math.min(a[2], b[2]) - Math.max(a[0], b[0]),
  Math.min(a[3], b[3]) - Math.max(a[1], b[1]),
];

/** The marks that lie over a box by more than `least` points in both directions. */
export const over = (box, marks, least = 0.5) =>
  marks.filter(mark => shared(box, mark).every(length => length > least));

const sizeOf = ([left, bottom, right, top]) => (right - left) * (top - bottom);

/**
 * How much of a box some marks cover together, from 0 to 1. Where they lie over each other it counts once. People
 * draw a second box beside the first when that was too small, so what counts is what both of them hide.
 */
export function coverage(box, marks) {
  const whole = grown(box, 0.005); // the ink of a letter can be flat
  const parts = marks.map(mark => common(whole, mark)).filter(part => part[2] > part[0]);
  const sides = [...new Set(parts.flatMap(([left, , right]) => [left, right]))];
  sides.sort((a, b) => a - b);
  let area = 0;
  for (const [i, left] of sides.slice(0, -1).entries()) {
    const right = sides[i + 1];
    const across = parts.filter(part => part[0] <= left && part[2] >= right);
    let reached = -Infinity;
    for (const [, bottom, , top] of across.sort((a, b) => a[1] - b[1])) {
      area += Math.max(0, top - Math.max(bottom, reached)) * (right - left);
      reached = Math.max(reached, top);
    }
  }
  return area / sizeOf(whole);
}

/** Do the marks cover a good part of the box, or lie inside of it with a good part? Just touching is not enough. */
export const meets = (box, marks) => {
  const side = Math.min(box[2] - box[0], box[3] - box[1]);
  const near = over(box, marks, Math.min(1, side / 2) - 0.01);
  const isMostlyInside = mark => sizeOf(common(box, mark)) >= 0.1 * sizeOf(mark);
  return near.length > 0 && (coverage(box, near) >= 0.1 || near.some(isMostlyInside));
};

/** Is the box completely under the marks? Half a point at its edges is forgiven. */
export const under = (box, marks) => {
  const side = Math.min(box[2] - box[0], box[3] - box[1]);
  return coverage(grown(box, -Math.min(0.5, side / 4)), marks) > 0.999;
};

/**
 * The marks over a letter, when they hide it. One mark hides a letter when it covers half of its height: a box that
 * is a little too tall also touches the tails of the line above and the tips of the line below, which can still be
 * read. Sideways a third is enough, because Urdu fonts often have a single sign for a whole word. Several marks hide
 * it when they cover half of it together.
 */
export const hiding = (letter, marks) => {
  const width = letter[2] - letter[0];
  const height = letter[3] - letter[1];
  const near = marks.filter(mark => shared(letter, mark).every(length => length >= 0));
  const isEnough = mark => {
    const [across, up] = shared(letter, mark);
    return across >= width / 3 && up >= height / 2;
  };
  return near.some(isEnough) || coverage(letter, near) >= 0.5 ? near : [];
};
export const hidden = (letter, marks) => hiding(letter, marks).length > 0;

/** A letter that stays although a mark lies over a part of it that one can see. */
export const isTouched = (letter, marks) =>
  !hidden(letter, marks) && coverage(letter, marks) >= 0.1;

/** Do two boxes have nothing in common? */
export const isApart = ([a, b, c, d], [left, bottom, right, top]) =>
  c <= left || a >= right || d <= bottom || b >= top;

/** Four boxes that cover everything around a box. */
export function beside([left, bottom, right, top]) {
  const far = 1e5; // points, more than any page has
  return [
    [-far, -far, left, far],
    [right, -far, far, far],
    [left, -far, right, bottom],
    [left, top, right, far],
  ];
}
