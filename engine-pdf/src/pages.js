// Where the visible part of a page is, and how points on the screen and in the file belong together.
import { inherited, N, numbers } from './doc.js';

/** Visible box, rotation and the matrix from "as seen on screen" points (origin bottom-left, y up) to PDF user space. */
export function pageView(page) {
  const leaf = page.node,
    mb = norm(numbers(inherited(leaf, 'MediaBox'))) || [0, 0, 612, 792],
    c = norm(numbers(inherited(leaf, 'CropBox'))) || mb;
  let box = [
    Math.max(mb[0], c[0]),
    Math.max(mb[1], c[1]),
    Math.min(mb[2], c[2]),
    Math.min(mb[3], c[3]),
  ];
  if (box[2] <= box[0] || box[3] <= box[1]) box = mb;
  const r = (((inherited(leaf, 'Rotate')?.asNumber?.() || 0) % 360) + 360) % 360,
    w = box[2] - box[0],
    h = box[3] - box[1],
    [x, y] = box;
  const m =
    r === 90
      ? [0, 1, -1, 0, x + w, y]
      : r === 180
        ? [-1, 0, 0, -1, x + w, y + h]
        : r === 270
          ? [0, -1, 1, 0, x, y + h]
          : [1, 0, 0, 1, x, y];
  const unit = leaf.lookup(N('UserUnit'))?.asNumber?.() || 1;
  return {
    box,
    unit: unit > 0 ? unit : 1, // points that one unit of the page stands for
    rotate: r,
    width: r % 180 ? h : w,
    height: r % 180 ? w : h,
    matrix: m,
    toUser: (vx, vy) => [m[0] * vx + m[2] * vy + m[4], m[1] * vx + m[3] * vy + m[5]],
  };
}
const norm = a =>
  a.length === 4 && a.every(isFinite)
    ? [Math.min(a[0], a[2]), Math.min(a[1], a[3]), Math.max(a[0], a[2]), Math.max(a[1], a[3])]
    : null;
/** crop rectangle drawn on screen (fractions of the visible page, top-left origin) -> CropBox in user space */
export function cropFromScreen(page, { left, top, right, bottom }) {
  const v = pageView(page),
    a = v.toUser(left * v.width, (1 - bottom) * v.height),
    b = v.toUser(right * v.width, (1 - top) * v.height);
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
}
