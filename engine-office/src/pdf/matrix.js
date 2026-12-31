// Matrices as PDF writes them: [a, b, c, d, e, f], see 8.3.3 of ISO 32000-1.

export const UNCHANGED = [1, 0, 0, 1, 0, 0];

export const multiply = (m, n) => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];

export const move = (m, x, y) => multiply(m, [1, 0, 0, 1, x, y]);

/** Where a point comes to lie. */
export const place = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/** Turns everything around a point by an angle in degrees, clockwise on a page whose y grows downwards. */
export function rotation(degrees, x, y) {
  const angle = (degrees * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  return [cos, sin, -sin, cos, x - x * cos + y * sin, y - x * sin - y * cos];
}
