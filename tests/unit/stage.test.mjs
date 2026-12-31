import assert from 'node:assert/strict';
import { test } from 'node:test';
import { load } from './core.mjs';

const { Stage } = load('ui/stage.js', {
  clamp: (value, low, high) => Math.min(high, Math.max(low, value)),
});

const close = (actual, expected) => {
  for (const side of ['x', 'y', 'w', 'h'])
    assert.ok(Math.abs(actual[side] - expected[side]) < 1e-9, side + ' is ' + actual[side]);
};
const box = { x: 0.2, y: 0.2, w: 0.4, h: 0.2 };

test('a moved box stops at the edges', () => {
  close(Stage.move(box, 0.1, -0.1), { x: 0.3, y: 0.1, w: 0.4, h: 0.2 });
  close(Stage.move(box, 5, 5), { x: 0.6, y: 0.8, w: 0.4, h: 0.2 });
  close(Stage.move(box, -5, -5), { x: 0, y: 0, w: 0.4, h: 0.2 });
});

test('a free box follows the handle and keeps the opposite side', () => {
  close(Stage.resize(box, 'se', 0.1, 0.1), { x: 0.2, y: 0.2, w: 0.5, h: 0.3 });
  close(Stage.resize(box, 'nw', 0.1, 0.1), { x: 0.3, y: 0.3, w: 0.3, h: 0.1 });
  close(Stage.resize(box, 'e', 9, 0.1), { x: 0.2, y: 0.2, w: 0.8, h: 0.2 });
  close(Stage.resize(box, 'w', 9, 0), { x: 0.59, y: 0.2, w: 0.01, h: 0.2 });
});

test('a new box at the edge does not leave the picture, even when it is too small', () => {
  const dot = { x: 0.003, y: 0.003, w: 0, h: 0 };
  close(Stage.resize(dot, 'nw', -0.1, -0.1), { x: 0, y: 0, w: 0.003, h: 0.003 });
});

test('a box with a fixed shape keeps it, whatever is dragged', () => {
  for (const handle of ['nw', 'ne', 'sw', 'se', 'e', 's'])
    for (const [dx, dy] of [
      [0.1, 0],
      [0, -0.3],
      [9, 9],
      [-9, -9],
    ]) {
      const { x, y, w, h } = Stage.resize(box, handle, dx, dy, 2);
      assert.ok(Math.abs(w / h - 2) < 1e-9, handle);
      assert.ok(x >= -1e-9 && y >= -1e-9 && x + w <= 1 + 1e-9 && y + h <= 1 + 1e-9, handle);
    }
});

test('the largest box of a shape touches two edges', () => {
  close(Stage.fit(400, 200, 1), { x: 0.25, y: 0, w: 0.5, h: 1 });
  close(Stage.fit(200, 400, 1), { x: 0, y: 0.25, w: 1, h: 0.5 });
  close(Stage.fit(300, 200, 1.5, 0.8), { x: 0.1, y: 0.1, w: 0.8, h: 0.8 });
});
