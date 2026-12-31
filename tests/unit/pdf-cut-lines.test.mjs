// Cutting boxes out of lines and shapes for Redact PDF, tried with many random figures.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as lines from '../../engine-pdf/src/lines.js';
import { dashesOf, isDashed, shapesOf } from '../../engine-pdf/src/strokes.js';

const PAGE = 100;
const DEEPEST = 0.55; // points. So far a drawing may reach under a box, see OVERLAP in lines.js
const ROUND = { cap: 1, join: 1, miterLimit: 10 };

/** Numbers between 0 and 1 that are the same in every run. */
function randomNumbers(seed) {
  let state = seed;
  return () => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
}

const { cutLine, pointsOf, withoutCurves } = lines;

const at = (x, y) => [x, y, x, y];
const cutShape = (shape, boxes) => lines.cutShape(shape, boxes, ([x, y]) => at(x, y));
const line = (...points) => figure(points, false);
const outline = (...points) => figure(points, true);
function figure([start, ...others], isClosed) {
  return { start: at(...start), pieces: others.map(to => ({ to: at(...to) })), isClosed };
}

function randomFigure(random, isClosed) {
  const point = () => at(random() * PAGE, random() * PAGE);
  const start = point();
  const pieces = Array.from({ length: 2 + Math.floor(random() * 6) }, () => {
    if (random() < 0.4) return { to: point(), bend: [point(), point()] };
    return { to: point() };
  });
  return { start, pieces, isClosed };
}

function randomBoxes(random) {
  return Array.from({ length: 1 + Math.floor(random() * 3) }, () => {
    const [x, y] = [random() * 80, random() * 80];
    return [x, y, x + 5 + random() * 30, y + 5 + random() * 30];
  });
}

/** Where the pieces of a figure meet. The control points of curves can lie anywhere. */
const cornersOf = ({ start, pieces }) => [start, ...pieces.map(({ to }) => to)];

/** How deep a point lies in a box. Negative outside. */
const depthIn = ([left, bottom, right, top], [x, y]) =>
  Math.min(x - left, right - x, y - bottom, top - y);

/** How often an outline goes around a point. */
function windings(shape, [x, y]) {
  if (!shape) return 0;
  const points = pointsOf(withoutCurves(shape));
  return points.reduce((sum, [ax, ay], i) => {
    const [bx, by] = points[(i + 1) % points.length];
    if (ay <= y === by <= y) return sum;
    const isLeft = (bx - ax) * (y - ay) - (x - ax) * (by - ay) > 0;
    if (by > ay) return isLeft ? sum + 1 : sum;
    return isLeft ? sum : sum - 1;
  }, 0);
}

function distanceTo(all, [x, y]) {
  let least = Infinity;
  for (const one of all) {
    const points = pointsOf(withoutCurves(one));
    points.slice(1).forEach(([bx, by], i) => {
      const [ax, ay] = points[i];
      const [dx, dy] = [bx - ax, by - ay];
      const share = ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1);
      const nearest = Math.min(1, Math.max(0, share));
      least = Math.min(least, Math.hypot(ax + dx * nearest - x, ay + dy * nearest - y));
    });
  }
  return least;
}

/** Points along a line, about one for each point of its length. */
function pointsAlong(one) {
  const points = pointsOf(withoutCurves(one));
  return points.slice(1).flatMap((to, i) => {
    const from = points[i];
    const count = Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]));
    return Array.from({ length: count }, (_, k) => {
      const share = (k + 0.5) / count;
      return [from[0] + (to[0] - from[0]) * share, from[1] + (to[1] - from[1]) * share];
    });
  });
}

const isInConvex = (corners, [x, y]) =>
  corners.every(([ax, ay], i) => {
    const [bx, by] = corners[(i + 1) % corners.length];
    return (bx - ax) * (y - ay) - (x - ax) * (by - ay) >= -1e-9;
  });

test('a shape looks the same outside of the boxes that were cut out of it', () => {
  const random = randomNumbers(11);
  for (let round = 0; round < 1500; round++) {
    const shape = randomFigure(random, true);
    const boxes = randomBoxes(random);
    const cut = cutShape(shape, boxes);
    if (!cut) continue;
    const old = withoutCurves(shape);
    for (let i = 0; i < 40; i++) {
      const point = [random() * PAGE, random() * PAGE];
      if (boxes.some(box => depthIn(box, point) > -0.15)) continue;
      if (distanceTo([{ ...old, pieces: [...old.pieces, { to: old.start }] }], point) < 0.1)
        continue;
      assert.equal(
        windings(cut.shape, point),
        windings(shape, point),
        `round ${round} at ${point}`,
      );
    }
  }
});

test('no corner of a shape stays under a box', () => {
  const random = randomNumbers(12);
  for (let round = 0; round < 1500; round++) {
    const boxes = randomBoxes(random);
    const cut = cutShape(randomFigure(random, true), boxes);
    if (!cut?.shape) continue;
    for (const point of cornersOf(cut.shape))
      for (const box of boxes)
        assert.ok(depthIn(box, point) < DEEPEST, `round ${round}: ${point} in ${box}`);
  }
});

test('a line looks the same outside of the boxes, and ends at their edges', () => {
  const random = randomNumbers(13);
  for (let round = 0; round < 300; round++) {
    const isClosed = random() < 0.5;
    const whole = randomFigure(random, isClosed);
    const boxes = randomBoxes(random);
    const cut = cutLine(whole, boxes);
    if (!cut) continue;
    const old = isClosed ? { ...whole, pieces: [...whole.pieces, { to: whole.start }] } : whole;
    for (const point of pointsAlong(old)) {
      if (boxes.some(box => depthIn(box, point) > -0.15)) continue;
      assert.ok(distanceTo(cut.left, point) < 0.1, `round ${round}: nothing is left at ${point}`);
    }
    for (const point of cut.left.flatMap(pointsAlong))
      assert.ok(distanceTo([old], point) < 0.1, `round ${round}: something new at ${point}`);
    for (const point of cut.left.flatMap(cornersOf))
      for (const box of boxes)
        assert.ok(depthIn(box, point) < DEEPEST, `round ${round}: ${point} in ${box}`);
  }
});

test('what is left and what is hidden make up the whole line', () => {
  const random = randomNumbers(14);
  const lengthOf = one => {
    const points = pointsOf(withoutCurves(one));
    return points
      .slice(1)
      .reduce((sum, [x, y], i) => sum + Math.hypot(x - points[i][0], y - points[i][1]), 0);
  };
  for (let round = 0; round < 1500; round++) {
    const whole = randomFigure(random, false);
    const cut = cutLine(whole, randomBoxes(random));
    if (!cut) continue;
    const sum = [...cut.left, ...cut.hidden].reduce((length, one) => length + lengthOf(one), 0);
    assert.ok(Math.abs(sum - lengthOf(whole)) < 0.5, `round ${round}: ${sum}, ${lengthOf(whole)}`);
  }
});

test('a straight line that runs through a box is left alone', () => {
  const box = [40, 40, 60, 60];
  assert.equal(cutLine(line([10, 50], [90, 50]), [box]), null);
  assert.equal(cutLine(line([10, 20], [90, 75]), [box]), null);
  assert.equal(cutShape(outline([10, 45], [90, 45], [90, 55], [10, 55]), [box]), null);
  assert.equal(cutShape(outline([0, 0], [100, 0], [100, 100], [0, 100]), [box]), null);
});

test('a line that ends under a box is cut at its edge', () => {
  const box = [40, 40, 60, 60];
  const { left, hidden, marks } = cutLine(line([10, 50], [55, 50]), [box]);
  assert.deepEqual(left.map(pointsOf), [[at(10, 50), at(40.5, 50)]]);
  assert.deepEqual(hidden.map(pointsOf), [[at(40.5, 50), at(55, 50)]]);
  assert.deepEqual(hidden[0].ends, [false, true]);
  assert.deepEqual(marks, [box]);
});

test('boxes that touch hide a line like one box', () => {
  const boxes = [
    [40, 40, 60, 50],
    [40, 50, 60, 60],
    [50, 30, 70, 40.1],
  ];
  const { left } = cutLine(line([55, 90], [55, 35]), boxes);
  assert.deepEqual(left.map(pointsOf), [[at(55, 90), at(55, 59.5)]]);
});

test('the top of a bar under a box does not tell its height', () => {
  const box = [0, 50, 100, 100];
  const { shape } = cutShape(outline([20, 0], [40, 0], [40, 73], [20, 73]), [box]);
  const heights = pointsOf(shape).map(([, y]) => y);
  assert.equal(Math.max(...heights), 50.5);
});

test('a curve under a box is cut although all its points lie outside', () => {
  const curve = {
    start: at(30, 30),
    pieces: [{ to: at(70, 30), bend: [at(30, 90), at(70, 90)] }],
    isClosed: false,
  };
  const { left } = cutLine(curve, [[40, 60, 60, 80]]);
  assert.equal(left.length, 2);
  for (const point of left.flatMap(pointsOf)) assert.ok(depthIn([40, 60, 60, 80], point) < DEEPEST);
});

test('a curve that stays does not run through a box', () => {
  const random = randomNumbers(16);
  for (let round = 0; round < 1500; round++) {
    const boxes = randomBoxes(random);
    const cut = cutLine(randomFigure(random, false), boxes);
    const curves = (cut?.left || []).flatMap(({ start, pieces }) =>
      pieces.flatMap((piece, i) =>
        piece.bend ? [{ start: i ? pieces[i - 1].to : start, pieces: [piece] }] : [],
      ),
    );
    for (const point of curves.flatMap(pointsAlong))
      for (const box of boxes) assert.ok(depthIn(box, point) < 0.1, `round ${round}: ${point}`);
  }
});

test('nothing is left of a shape under a box', () => {
  assert.equal(cutShape(outline([45, 45], [55, 45], [50, 55]), [[40, 40, 60, 60]]).shape, null);
  assert.deepEqual(cutLine(outline([45, 45], [55, 45], [50, 55]), [[40, 40, 60, 60]]).left, []);
});

test('a thick line covers all that lies near it', () => {
  const random = randomNumbers(15);
  for (let round = 0; round < 150; round++) {
    const whole = withoutCurves(randomFigure(random, false));
    const width = 1 + random() * 12;
    const shapes = shapesOf(whole, { ...ROUND, width }, { scale: 1 });
    for (let i = 0; i < 100; i++) {
      const point = [random() * PAGE, random() * PAGE];
      const beyond = distanceTo([whole], point) - width / 2;
      if (Math.abs(beyond) < 0.12) continue;
      const isCovered = shapes.some(corners => isInConvex(corners, point));
      assert.equal(isCovered, beyond < 0, `round ${round} at ${point}`);
    }
  }
});

test('corners and ends of a thick line have the right form', () => {
  const covers = (style, point) =>
    shapesOf(
      line([10, 10], [50, 10], [50, 50]),
      { width: 8, miterLimit: 10, ...style },
      { scale: 1 },
    ).some(corners => isInConvex(corners, point));
  const [tip, slope, end] = [
    [53.8, 6.2],
    [52.5, 7.5],
    [6.5, 10],
  ];
  assert.deepEqual(
    [tip, slope, end].map(point => covers({ join: 0, cap: 0 }, point)),
    [true, true, false],
  );
  assert.deepEqual(
    [tip, slope, end].map(point => covers({ join: 1, cap: 1 }, point)),
    [false, true, true],
  );
  assert.deepEqual(
    [tip, slope, end].map(point => covers({ join: 2, cap: 2 }, point)),
    [false, false, true],
  );
  assert.equal(covers({ join: 0, cap: 0, miterLimit: 1 }, tip), false);
});

test('dashes are where a viewer draws them', () => {
  const spans = (pattern, phase) =>
    dashesOf(line([0, 0], [20, 0]), { pattern, phase }).map(dash => pointsOf(dash).map(([x]) => x));
  assert.deepEqual(spans([6, 4], 0), [
    [0, 6],
    [10, 16],
  ]);
  assert.deepEqual(spans([6, 4], 3), [
    [0, 3],
    [7, 13],
    [17, 20],
  ]);
  assert.deepEqual(spans([6, 4], 8), [
    [2, 8],
    [12, 18],
  ]);
  assert.deepEqual(spans([5], 0), [
    [0, 5],
    [10, 15],
  ]);
  assert.deepEqual(spans([6, 4], -2), [
    [2, 8],
    [12, 18],
  ]);
  const corner = dashesOf(line([0, 0], [4, 0], [4, 10]), { pattern: [6, 4], phase: 0 });
  assert.deepEqual(corner.map(pointsOf), [
    [at(0, 0), at(4, 0), at(4, 2)],
    [at(4, 6), at(4, 10)],
  ]);
});

test('a pattern without lengths is a solid line', () => {
  assert.equal(isDashed({ pattern: [] }), false);
  assert.equal(isDashed({ pattern: [0, 0] }), false);
  assert.equal(isDashed({ pattern: [0, 3] }), true);
  assert.equal(dashesOf(line([0, 0], [90, 0]), { pattern: [0.001], phase: 0 }), null);
});
