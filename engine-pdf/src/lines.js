// Lines and shapes, and how marked boxes are cut out of them.
//
// A point has four numbers: its place in the units of the drawing, and the same place on the page. Boxes are compared
// with the place on the page. A new point always lies between two known ones, so both of its places are known without
// converting anything back.
//
// A figure is one connected part of a path: { start, pieces, isClosed }. A piece is { to, bend, isBent }: a straight
// line, or a curve when `bend` holds its two control points. isBent: a straight line that stands for a part of a curve.
import { grown } from './boxes.js';

const STRAY = 0.05; // points. How far the straight pieces may lie beside a curve
const MOST_PIECES = 500; // for one curve
const OVERLAP = 0.5; // points. So far a drawing still reaches under a box, or a thin gap would show at its edge
const HAIR = 0.1; // points. What reaches out of a box by less than this cannot be seen
const NEAR = 1; // points
const TINY = 1e-6; // points. Computers do not calculate more exactly

export const between = (a, b, share) => a.map((value, i) => value + (b[i] - value) * share);

const distance = (a, b) => Math.hypot(a[2] - b[2], a[3] - b[3]);

const contains = ([left, bottom, right, top], [, , x, y]) =>
  x >= left && x <= right && y >= bottom && y <= top;

/** The part of a straight line that lies in a box, as two shares of its length, or null. */
function shareInside([left, bottom, right, top], a, b) {
  let from = 0;
  let to = 1;
  for (const [axis, least, most] of [
    [2, left, right],
    [3, bottom, top],
  ]) {
    const step = b[axis] - a[axis];
    if (!step && (a[axis] < least || a[axis] > most)) return null;
    if (!step) continue;
    const [first, second] = [(least - a[axis]) / step, (most - a[axis]) / step];
    from = Math.max(from, Math.min(first, second));
    to = Math.min(to, Math.max(first, second));
  }
  return from < to ? [from, to] : null;
}

/** The same for several boxes: all parts that lie in any of them, in their order. */
function sharesInside(boxes, a, b) {
  const all = boxes.map(box => shareInside(box, a, b)).filter(Boolean);
  const merged = [];
  for (const [from, to] of all.sort((one, other) => one[0] - other[0])) {
    const last = merged[merged.length - 1];
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else merged.push([from, to]);
  }
  return merged;
}

function isCovered(boxes, a, b) {
  const [share] = sharesInside(boxes, a, b);
  return !!share && share[0] <= 0 && share[1] >= 1;
}

/* ---------- figures ---------- */

export const pointsOf = ({ start, pieces }) => [
  start,
  ...pieces.flatMap(({ to, bend }) => [...(bend || []), to]),
];

export const endOf = ({ start, pieces }) => (pieces.length ? pieces[pieces.length - 1].to : start);

/** The box on the page around a figure. The control points of a curve count, the curve lies between them. */
export function boundsOf(figure) {
  const bounds = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [, , x, y] of pointsOf(figure)) {
    bounds[0] = Math.min(bounds[0], x);
    bounds[1] = Math.min(bounds[1], y);
    bounds[2] = Math.max(bounds[2], x);
    bounds[3] = Math.max(bounds[3], y);
  }
  return bounds;
}

/** Marks that a drawing with these bounds may touch. */
export const marksNear = (bounds, marks) =>
  marks.filter(
    mark =>
      bounds[0] <= mark[2] + HAIR &&
      bounds[2] >= mark[0] - HAIR &&
      bounds[1] <= mark[3] + HAIR &&
      bounds[3] >= mark[1] - HAIR,
  );

/** A figure with the line back to its start as a piece of its own. */
export function closed(figure) {
  const { start, pieces } = figure;
  const isBack = pieces.length > 0 && distance(start, endOf(figure)) === 0;
  return { start, pieces: isBack ? pieces : [...pieces, { to: start }], isClosed: true };
}

/** Straight pieces along a curve. */
function straightened(from, { to, bend }) {
  const [first, second] = bend;
  const turn = (a, b, c) => Math.hypot(a[2] - 2 * b[2] + c[2], a[3] - 2 * b[3] + c[3]);
  const most = Math.max(turn(from, first, second), turn(first, second, to));
  const count = Math.min(MOST_PIECES, Math.max(1, Math.ceil(Math.sqrt((0.75 * most) / STRAY))));
  return Array.from({ length: count }, (_, i) => {
    const share = (i + 1) / count;
    const rest = 1 - share;
    const weights = [rest ** 3, 3 * rest * rest * share, 3 * rest * share * share, share ** 3];
    const point = from.map((_, axis) =>
      [from, first, second, to].reduce((sum, p, k) => sum + p[axis] * weights[k], 0),
    );
    return { to: i === count - 1 ? to : point, isBent: true };
  });
}

/** A figure whose curves are straight pieces where they come under a mark, or everywhere without marks. */
export function withoutCurves({ start, pieces, isClosed }, marks = null) {
  let from = start;
  const flat = [];
  for (const piece of pieces) {
    const straight = piece.bend ? straightened(from, piece) : [piece];
    const isFree = marks && piece.bend && !marks.some(mark => enters(from, straight, mark));
    flat.push(...(isFree ? [piece] : straight));
    from = piece.to;
  }
  return { start, pieces: flat, isClosed };
}

function enters(from, pieces, mark) {
  const box = grown(mark, HAIR);
  return pieces.some(({ to }, i) => shareInside(box, i ? pieces[i - 1].to : from, to));
}

/* ---------- the boxes ---------- */

/** What of a mark is cut out. A drawing may reach a little under a mark, so that no gap shows at its edge. */
export const innerBox = mark =>
  grown(mark, -Math.min(OVERLAP, Math.min(mark[2] - mark[0], mark[3] - mark[1]) / 12));

/**
 * The boxes to cut out of a figure. Where it runs along the inside of an edge it would tell what the mark hides, so
 * there the edge itself counts. It also counts where another mark goes on, so that both hide one region without a gap.
 */
function boxesFor(figure, marks) {
  const boxes = marks.map(mark => {
    const inner = innerBox(mark);
    const outer = grown(mark, HAIR);
    const isOuter = sidesAlong(figure, inner, outer);
    for (const other of marks) addSidesTo(other, mark, isOuter);
    return inner.map((edge, i) => (isOuter[i] ? outer[i] : edge));
  });
  const isIn = (a, b) => a[0] >= b[0] && a[1] >= b[1] && a[2] <= b[2] && a[3] <= b[3];
  return boxes.filter(
    (box, i) =>
      !boxes.some((other, k) => k !== i && isIn(box, other) && !(k > i && isIn(other, box))),
  );
}

/** Marks the sides of a box across which another mark goes on. */
function addSidesTo(other, mark, isOuter) {
  const gaps = [
    Math.max(other[1], mark[1]) - Math.min(other[3], mark[3]),
    Math.max(other[0], mark[0]) - Math.min(other[2], mark[2]),
  ];
  for (const side of [0, 1]) {
    if (Math.max(...gaps) > 2 * HAIR) return;
    if (other[side] < mark[side]) isOuter[side] = true;
    if (other[side + 2] > mark[side + 2]) isOuter[side + 2] = true;
  }
}

/** For each side of a box: does the figure run between the inner and the outer edge there? */
function sidesAlong({ start, pieces }, inner, outer) {
  const isAlong = [false, false, false, false];
  const isFar = (point, end) => !end || distance(point, end) > NEAR;
  let run = contains(outer, start) ? { entry: null, points: [start] } : null;
  const finish = exit => {
    for (const point of run.points) {
      if (!isFar(point, run.entry) || !isFar(point, exit)) continue;
      const [, , x, y] = point;
      if (x < inner[0]) isAlong[0] = true;
      if (y < inner[1]) isAlong[1] = true;
      if (x > inner[2]) isAlong[2] = true;
      if (y > inner[3]) isAlong[3] = true;
    }
    run = null;
  };
  let from = start;
  for (const { to, bend } of pieces) {
    const inside = bend ? null : shareInside(outer, from, to);
    if (inside) {
      run ||= { entry: between(from, to, inside[0]), points: [] };
      if (inside[1] < 1) finish(between(from, to, inside[1]));
      else run.points.push(to);
    } else if (run) finish(from);
    from = to;
  }
  if (run) finish(null);
  return isAlong;
}

/** The places where the outline of several boxes together has a dent. The edges of two boxes cross there. */
function dentsOf(boxes) {
  const places = boxes.flatMap(upright =>
    boxes.flatMap(level =>
      [upright[0], upright[2]]
        .flatMap(x => [level[1], level[3]].map(y => [x, y]))
        .filter(([x, y]) => x >= level[0] && x <= level[2] && y >= upright[1] && y <= upright[3]),
    ),
  );
  const inner = boxes.map(box => grown(box, -TINY));
  return places.filter(([x, y]) => !inner.some(box => contains(box, [x, y, x, y])));
}

/**
 * The corners of a way from one point to another that never leaves the boxes. Dents of their outline are enough for
 * that, and they tell nothing about what the boxes hide.
 */
function wayThrough(boxes, from, to, onPaper) {
  const wide = boxes.map(box => grown(box, TINY));
  if (isCovered(wide, from, to)) return [];
  const unseen = new Set(dentsOf(boxes).map(onPaper));
  const waiting = [{ point: from, way: [] }];
  for (const { point, way } of waiting) {
    if (way.length && isCovered(wide, point, to)) return way;
    for (const dent of unseen) {
      if (!isCovered(wide, point, dent)) continue;
      unseen.delete(dent);
      waiting.push({ point: dent, way: [...way, dent] });
    }
  }
  return []; // the boxes are not connected
}

/* ---------- cutting ---------- */

/**
 * Cuts marks out of a figure. Returns null when it has nothing to hide there, or
 *   left    what remains, as open lines in their order
 *   hidden  the lines under the marks
 *   used    the marks that hide something
 *   boxes   see boxesFor()
 * A straight line that runs through a box from one side to the other stays: nothing about it is hidden.
 */
function divide(figure, marks) {
  const boxes = boxesFor(figure, marks);
  const lines = { left: [], hidden: [] };
  let line = null; // the one that is being followed
  let kind = null; // in which of the two lists it is
  const follow = (nextKind, start, piece) => {
    if (kind !== nextKind) {
      line = { start, pieces: [] };
      lines[nextKind].push(line);
      kind = nextKind;
    }
    line.pieces.push(piece);
  };
  let from = figure.start;
  let firstKind = null;
  for (const piece of figure.pieces) {
    const { to, bend, isBent } = piece;
    const inside = bend ? [] : sharesInside(boxes, from, to);
    let at = from;
    for (const [enter, leave] of inside) {
      if (!isBent && enter > 0 && leave < 1) continue;
      if (enter > 0) {
        const edge = between(from, to, enter);
        follow('left', at, { to: edge, isBent });
        at = edge;
      }
      const exit = leave < 1 ? between(from, to, leave) : to;
      follow('hidden', at, { to: exit, isBent });
      at = exit;
    }
    if (at !== to) follow('left', at, at === from ? piece : { to, isBent });
    firstKind ||= lines.hidden.length && lines.hidden[0].start === from ? 'hidden' : 'left';
    from = to;
  }
  if (!lines.hidden.length) return null;
  if (figure.isClosed && firstKind === kind) joinEnds(lines[kind]);
  const { left, hidden } = sorted(lines, marks);
  const used = marks.filter(mark => hidden.some(one => touches(one, mark)));
  return { left, hidden, used, boxes };
}

/** The start of a closed figure lies somewhere in the middle of a line, which must not fall apart there. */
function joinEnds(lines) {
  if (lines.length < 2) return;
  const last = lines.pop();
  lines[0] = { ...last, pieces: [...last.pieces, ...lines[0].pieces] };
}

/** Lines that reach out of the marks by less than a hair do not count as visible. */
function sorted({ left, hidden }, marks) {
  const outer = marks.map(mark => grown(mark, HAIR));
  const isSeen = ({ start, pieces }) =>
    pieces.some(({ to, bend }, i) => bend || !isCovered(outer, i ? pieces[i - 1].to : start, to));
  return { left: left.filter(isSeen), hidden: [...hidden, ...left.filter(line => !isSeen(line))] };
}

const touches = ({ start, pieces }, mark) =>
  pieces.some(({ to }, i) => shareInside(mark, i ? pieces[i - 1].to : start, to));

/** A point that nothing leads to. It is not painted. */
const isLonely = ({ pieces, isClosed }) => !pieces.length && !isClosed;

/**
 * Cuts marks out of a line. Returns null when nothing of it is hidden, or
 *   left    what remains, as open lines
 *   hidden  the lines under a mark. ends: whether the figure itself starts there, and whether it ends there
 *   marks   the marks that hide something
 */
export function cutLine(figure, marks) {
  if (isLonely(figure))
    return isUnderAny(figure.start, marks) && { left: [], hidden: [], marks: [] };
  const whole = withoutCurves(figure.isClosed ? closed(figure) : figure, marks);
  const cut = divide(whole, marks);
  if (!cut) return null;
  const isOwnEnd = point => !figure.isClosed && (point === whole.start || point === endOf(whole));
  const hidden = cut.hidden.map(({ start, pieces }) => {
    const end = endOf({ start, pieces });
    const isClosed = !!figure.isClosed && distance(start, end) === 0;
    return { start, pieces, isClosed, ends: [isOwnEnd(start), isOwnEnd(end)] };
  });
  return { left: cut.left, hidden, marks: cut.used };
}

const isUnderAny = (point, marks) => marks.some(mark => contains(mark, point)) || null;

/**
 * Cuts marks out of a shape. Returns null when nothing of it is hidden, or { shape, marks }. shape is null when
 * nothing remains. onPaper: gives a place on the page as a point, see above.
 *
 * The lines that remain are connected by straight lines through the marks. Outside of the marks the shape is exactly
 * as before: how often its outline winds around a point does not depend on the way it takes through a box in which
 * the point does not lie. In the boxes it only tells where the outline went in and out.
 */
export function cutShape(figure, marks, onPaper) {
  if (isLonely(figure)) return isUnderAny(figure.start, marks) && { shape: null, marks: [] };
  const cut = divide(withoutCurves(closed(figure), marks), marks);
  if (!cut) return null;
  const { left, boxes, used } = cut;
  if (!left.length) return { shape: null, marks: used };
  const pieces = left.flatMap((line, i) => {
    const next = left[(i + 1) % left.length].start;
    const way = wayThrough(boxes, endOf(line), next, onPaper);
    return [...line.pieces, ...[...way, next].map(to => ({ to }))];
  });
  const shape = { start: left[0].start, pieces, isClosed: true };
  return { shape: isFlat(shape) && !isFlat(closed(figure)) ? null : shape, marks: used };
}

/** Has a shape no area? Programs show such a shape as a thin line. */
function isFlat(shape) {
  const points = pointsOf(shape);
  const area = points.reduce((sum, [, , x, y], i) => {
    const [, , nextX, nextY] = points[(i + 1) % points.length];
    return sum + x * nextY - nextX * y;
  }, 0);
  return Math.abs(area) / 2 < 0.001;
}
