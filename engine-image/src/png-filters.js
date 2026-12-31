// A PNG file does not store the bytes of a row, but how far they are from what a filter expects. The differences are
// small, so they pack better. The filters expect: 0 nothing, 1 the pixel to the left, 2 the pixel above, 3 the average
// of both, 4 one of the pixels to the left, above and above to the left, whichever is nearest to left + above - corner
// (named after its inventor, Alan Paeth).
//
// All rows here start with one pixel of zeros, which is `step` bytes long. So the first pixel has neighbours as well.

function paeth(left, above, corner) {
  const toLeft = Math.abs(above - corner);
  const toAbove = Math.abs(left - corner);
  const toCorner = Math.abs(left + above - 2 * corner);
  if (toLeft <= toAbove && toLeft <= toCorner) return left;
  return toAbove <= toCorner ? above : corner;
}

/** How far a byte is from 0, when 255 stands for -1. */
const distance = value => Math.abs((value << 24) >> 24);

/** The filter with the smallest differences for a row. All five are tried in one loop, because that is fastest. */
export function bestFilter(row, above, step) {
  let none = 0;
  let left = 0;
  let up = 0;
  let average = 0;
  let nearest = 0;
  for (let i = step; i < row.length; i++) {
    const value = row[i];
    const a = row[i - step];
    const b = above[i];
    none += distance(value);
    left += distance(value - a);
    up += distance(value - b);
    average += distance(value - ((a + b) >> 1));
    nearest += distance(value - paeth(a, b, above[i - step]));
  }
  const sums = [none, left, up, average, nearest];
  return sums.indexOf(Math.min(...sums));
}

/** Writes a row the way a filter stores it, without the zeros at its start. */
export const APPLY = [
  (row, above, step, target) => target.set(row.subarray(step)),
  (row, above, step, target) => {
    for (let i = step; i < row.length; i++) target[i - step] = row[i] - row[i - step];
  },
  (row, above, step, target) => {
    for (let i = step; i < row.length; i++) target[i - step] = row[i] - above[i];
  },
  (row, above, step, target) => {
    for (let i = step; i < row.length; i++)
      target[i - step] = row[i] - ((row[i - step] + above[i]) >> 1);
  },
  (row, above, step, target) => {
    for (let i = step; i < row.length; i++)
      target[i - step] = row[i] - paeth(row[i - step], above[i], above[i - step]);
  },
];

/** Turns the stored differences of a row back into its bytes. */
export const UNDO = [
  () => {},
  (row, above, step) => {
    for (let i = step; i < row.length; i++) row[i] += row[i - step];
  },
  (row, above, step) => {
    for (let i = step; i < row.length; i++) row[i] += above[i];
  },
  (row, above, step) => {
    for (let i = step; i < row.length; i++) row[i] += (row[i - step] + above[i]) >> 1;
  },
  (row, above, step) => {
    for (let i = step; i < row.length; i++)
      row[i] += paeth(row[i - step], above[i], above[i - step]);
  },
];
