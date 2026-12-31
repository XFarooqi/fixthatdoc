// What a line covers with its thickness, as shapes without dents. All of them turn the same way, so they can be filled
// together as one path and look exactly like the line. Needed next to a black box, where a thick line has to end
// along the edge of the box and not across its own direction.
import { between, pointsOf } from './lines.js';

const ROUND = { cap: 1, join: 1 };
const SQUARE_CAP = 2;
const MITER_JOIN = 0;
const SMOOTH = 0.985; // the cosine of a turn of 10 degrees. A curve is made of such turns, whatever the join is
const STRAY = 0.05; // points. How far a shape may lie beside a circle

const same = ([ax, ay], [bx, by]) => ax === bx && ay === by;

/**
 * line: see lines.js, without curves. style: { width, cap, join, miterLimit }, in the units of the drawing.
 * scale: points on the page for each of these units.
 * ends: whether the line really starts and ends there. Where it was cut, it is made a little longer instead, by
 * `overlap`, so that no gap shows between it and the part that is still drawn as a line.
 * Returns lists of corners [x, y].
 */
export function shapesOf(line, style, { scale, ends = [true, true], overlap = 0 }) {
  const half = style.width / 2;
  const points = pointsOf(line).filter((point, i, all) => !i || !same(point, all[i - 1]));
  const isRing = line.isClosed && points.length > 2 && same(points[0], points[points.length - 1]);
  const circle = center => around(center, half, scale);
  if (points.length < 2) return dot(points[0], half, style, circle);
  const parts = points.slice(1).map((to, i) => partOf(points[i], to, half));
  const shapes = parts.map((part, i) => {
    const isLast = i === parts.length - 1;
    const before = i || isRing ? 0 : longerBy(ends[0], style, half, overlap);
    const after = !isLast || isRing ? 0 : longerBy(ends[1], style, half, overlap);
    return body(part, before, after);
  });
  parts.forEach((part, i) => {
    const next = parts[i + 1] || (isRing ? parts[0] : null);
    if (next) shapes.push(...joined(part, next, style, half, circle));
  });
  if (style.cap === ROUND.cap && !isRing) {
    if (ends[0]) shapes.push(circle(points[0]));
    if (ends[1]) shapes.push(circle(points[points.length - 1]));
  }
  return shapes.map(turnedLeft);
}

const longerBy = (isEnd, { cap }, half, overlap) =>
  isEnd ? (cap === SQUARE_CAP ? half : 0) : overlap;

/** A line without length shows as its two caps. */
function dot(center, half, { cap }, circle) {
  const [x, y] = center;
  if (cap === ROUND.cap) return [circle(center)];
  if (cap !== SQUARE_CAP) return [];
  return [
    [
      [x - half, y - half],
      [x + half, y - half],
      [x + half, y + half],
      [x - half, y + half],
    ],
  ];
}

/** One straight part of a line. along: its direction, across: from its middle to its left side. */
function partOf([ax, ay], [bx, by], half) {
  const length = Math.hypot(bx - ax, by - ay);
  const along = [(bx - ax) / length, (by - ay) / length];
  return { from: [ax, ay], to: [bx, by], along, across: [-along[1] * half, along[0] * half] };
}

const moved = ([x, y], [dx, dy], times = 1) => [x + dx * times, y + dy * times];

function body({ from, to, along, across }, before, after) {
  const [start, end] = [moved(from, along, -before), moved(to, along, after)];
  return [
    moved(start, across),
    moved(start, across, -1),
    moved(end, across, -1),
    moved(end, across),
  ];
}

/** Fills the gap on the outer side of a turn. */
function joined(part, next, { join, miterLimit }, half, circle) {
  const corner = part.to;
  const cosine = part.along[0] * next.along[0] + part.along[1] * next.along[1];
  const turn = part.along[0] * next.along[1] - part.along[1] * next.along[0];
  const isSmooth = cosine > SMOOTH;
  if (!turn && isSmooth) return [];
  if (join === ROUND.join && !isSmooth) return [circle(corner)];
  const side = turn > 0 ? -1 : 1;
  const [first, second] = [part, next].map(({ across }) => moved(corner, across, side));
  const reach = Math.sqrt(2 / (1 + cosine)); // from the corner to the tip, for half the width
  if (!isSmooth && !(join === MITER_JOIN && reach <= miterLimit)) return [[corner, first, second]];
  const middle = [part.across[0] + next.across[0], part.across[1] + next.across[1]];
  const length = Math.hypot(...middle);
  const tip = moved(corner, middle, (side * reach * half) / length);
  return [[corner, first, tip, second]];
}

/** Corners around a circle. */
function around([x, y], radius, scale) {
  const share = Math.min(1, STRAY / (radius * scale || 1));
  const count = Math.min(200, Math.max(8, Math.ceil(Math.PI / Math.acos(1 - share))));
  return Array.from({ length: count }, (_, i) => {
    const angle = (2 * Math.PI * i) / count;
    return [x + radius * Math.cos(angle), y + radius * Math.sin(angle)];
  });
}

function turnedLeft(corners) {
  const area = corners.reduce((sum, [x, y], i) => {
    const [nextX, nextY] = corners[(i + 1) % corners.length];
    return sum + x * nextY - nextX * y;
  }, 0);
  return area < 0 ? corners.reverse() : corners;
}

/* ---------- dashes ---------- */

const MOST_DASHES = 20000;

export const isDashed = ({ pattern }) =>
  pattern.some(length => length > 0) && !pattern.some(length => length < 0);

/**
 * The dashes of a line, as lines of their own, or null when there are too many. pattern: lengths that are drawn and
 * left out in turn; phase: where in the pattern the line starts.
 */
export function dashesOf(line, { pattern, phase }) {
  const dashes = [];
  const steps = pattern.length % 2 ? [...pattern, ...pattern] : pattern;
  const total = steps.reduce((sum, length) => sum + length, 0);
  let step = 0; // even ones are drawn
  let rest = phase - Math.floor(phase / total) * total;
  while (rest > 0 && rest >= steps[step]) rest -= steps[step++];
  rest = steps[step] - rest; // how much of this step is still to come
  const begin = start => dashes.push({ start, pieces: [] });
  const goOn = piece => dashes[dashes.length - 1].pieces.push(piece);
  if (step % 2 === 0) begin(line.start);
  let from = line.start;
  for (const { to, isBent } of line.pieces) {
    const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
    let done = 0;
    while (done + rest < length) {
      done += rest;
      const point = between(from, to, done / length);
      if (step % 2 === 0) goOn({ to: point, isBent });
      else begin(point);
      step = (step + 1) % steps.length;
      rest = steps[step];
      if (dashes.length > MOST_DASHES) return null;
    }
    rest -= length - done;
    if (step % 2 === 0) goOn({ to, isBent });
    from = to;
  }
  return dashes.filter(({ pieces }) => pieces.length);
}

/* ---------- square ends ---------- */

/**
 * Would square ends cover all these shapes? Then a line that was cut only needs other ends to look complete.
 * lines: what is left of it. half: half of its width.
 */
export function areUnderSquareEnds(shapes, lines, half, room) {
  const ends = lines.flatMap(line => {
    const points = pointsOf(line);
    return [
      [points[1], points[0]],
      [points[points.length - 2], points[points.length - 1]],
    ];
  });
  const covers = ([[ax, ay], [bx, by]], [x, y]) => {
    const length = Math.hypot(bx - ax, by - ay) || 1;
    const [alongX, alongY] = [(bx - ax) / length, (by - ay) / length];
    const beyond = (x - bx) * alongX + (y - by) * alongY;
    const beside = (x - bx) * alongY - (y - by) * alongX;
    return beyond > -half - room && beyond < half + room && Math.abs(beside) < half + room;
  };
  return shapes.every(shape =>
    ends.some(end => pointsOf(shape).every(point => covers(end, point))),
  );
}
