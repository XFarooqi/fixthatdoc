// Finds the pixels of a picture that lie under marked boxes, and clears them.

const TINY = 1e-6; // Numbers that come out of a matrix are not exact. A mark that ends at a pixel does not touch it

export const rowLength = (width, bits) => Math.ceil((width * bits) / 8);

/**
 * Sets all pixels to 0 that are hidden by marks, and tells whether there were any. A pixel that sticks out of the
 * marks can be seen beside them, so it stays. Scanners often put a coarse picture of the paper behind the letters,
 * and that would look different around every box if the touched pixels went as well.
 *
 * samples: { width, height, comps, bits, data }
 * places: [{ mark, reach }], two outlines of every mark as lists of corners: as it is, and larger by the distance that
 *   a pixel may stick out. The picture reaches from 0,0 at the bottom left to 1,1 at the top right.
 */
export function clearHidden(samples, places) {
  const { width, height, comps, bits } = samples;
  const pixel = comps * bits;
  const row = rowLength(width, pixel);
  let hasCleared = false;
  for (let y = 0; y < height; y++)
    for (const [from, to] of hiddenInRow(places, 1 - (y + 1) / height, 1 - y / height, width)) {
      clearBits(samples.data, y * row * 8 + from * pixel, y * row * 8 + to * pixel);
      hasCleared = true;
    }
  return hasCleared;
}

/** The hidden pixels of the row between two heights: [[first, after the last]]. */
function hiddenInRow(places, low, high, width) {
  const tiny = TINY * (high - low);
  const touched = places
    .map(({ mark }) => spanBetween(mark, low + tiny, high - tiny))
    .filter(Boolean);
  if (!touched.length) return [];
  const outlines = places.map(({ reach }) => reach);
  return coveredAlong(outlines, low, high)
    .flatMap(([left, right]) =>
      touched.map(([first, last]) => [
        Math.max(0, Math.ceil(left * width - TINY), Math.floor(first * width + TINY)),
        Math.min(width, Math.floor(right * width + TINY), Math.ceil(last * width - TINY)),
      ]),
    )
    .filter(([from, to]) => to > from);
}

/** Where some outlines together cover a strip from its lower to its upper edge: [[left, right]]. */
function coveredAlong(outlines, low, high) {
  const inside = y => y > low && y < high;
  const corners = outlines.flat().map(([, y]) => y);
  const heights = [low, ...corners.filter(inside).sort((a, b) => a - b), high];
  // Between two of these heights every outline has straight sides, so what holds at both holds in between.
  const strips = heights
    .slice(1)
    .map((above, i) => outlines.map(outline => spanAlong(outline, heights[i], above)));
  return strips.map(spans => joined(spans.filter(Boolean))).reduce(inBoth);
}

/** What an outline covers over the whole height of a strip: [left, right], or null. */
function spanAlong(outline, low, high) {
  const below = spanBetween(outline, low, low);
  const above = spanBetween(outline, high, high);
  if (!below || !above) return null;
  const [left, right] = [Math.max(below[0], above[0]), Math.min(below[1], above[1])];
  return right > left ? [left, right] : null;
}

/** From where to where an outline without dents reaches between two heights: [left, right], or null. */
function spanBetween(outline, low, high) {
  const xs = [];
  outline.forEach(([x0, y0], i) => {
    const [x1, y1] = outline[(i + 1) % outline.length];
    if (y0 >= low && y0 <= high) xs.push(x0);
    for (const y of [low, high])
      if ((y0 - y) * (y1 - y) < 0) xs.push(x0 + ((x1 - x0) * (y - y0)) / (y1 - y0));
  });
  return xs.length ? [Math.min(...xs), Math.max(...xs)] : null;
}

/** Spans that meet become one. */
function joined(spans) {
  const result = [];
  for (const [left, right] of spans.sort((a, b) => a[0] - b[0])) {
    const last = result[result.length - 1];
    if (last && left <= last[1]) last[1] = Math.max(last[1], right);
    else result.push([left, right]);
  }
  return result;
}

const inBoth = (some, others) =>
  some
    .flatMap(a => others.map(b => [Math.max(a[0], b[0]), Math.min(a[1], b[1])]))
    .filter(([left, right]) => right > left);

function clearBits(data, from, to) {
  const [first, last] = [Math.ceil(from / 8), Math.floor(to / 8)];
  for (let bit = from; bit < Math.min(first * 8, to); bit++) data[bit >> 3] &= ~(128 >> (bit & 7));
  if (last > first) data.fill(0, first, last);
  for (let bit = Math.max(last * 8, from); bit < to; bit++) data[bit >> 3] &= ~(128 >> (bit & 7));
}
