// The outlines of drawn shapes, such as arrows, stars and boxes with round corners. An outline is a list of steps:
// ['M', x, y] begins at a point, ['L', x, y] draws a line, ['C', x1, y1, x2, y2, x, y] a curve, ['Z'] closes the outline.

/** Four curves with this factor make a circle. */
const ROUND = 0.5523;
/** English Metric Units in a point: the unit of free forms without a size of their own. */
const EMU = 12700;

const polyline = points => points.map(([x, y], index) => [index ? 'L' : 'M', x, y]);
const polygon = points => [...polyline(points), ['Z']];

function oval(cx, cy, rx, ry) {
  const kx = rx * ROUND;
  const ky = ry * ROUND;
  return [
    ['M', cx + rx, cy],
    ['C', cx + rx, cy + ky, cx + kx, cy + ry, cx, cy + ry],
    ['C', cx - kx, cy + ry, cx - rx, cy + ky, cx - rx, cy],
    ['C', cx - rx, cy - ky, cx - kx, cy - ry, cx, cy - ry],
    ['C', cx + kx, cy - ry, cx + rx, cy - ky, cx + rx, cy],
    ['Z'],
  ];
}

/** A box with round corners, or with round corners only at the top. */
function roundBox({ x, y, right, bottom }, radius, isRoundBelow = true) {
  const near = radius * (1 - ROUND); // from the corner to the control point of its curve
  const below = isRoundBelow
    ? [
        ['L', right, bottom - radius],
        ['C', right, bottom - near, right - near, bottom, right - radius, bottom],
        ['L', x + radius, bottom],
        ['C', x + near, bottom, x, bottom - near, x, bottom - radius],
      ]
    : [
        ['L', right, bottom],
        ['L', x, bottom],
      ];
  return [
    ['M', x + radius, y],
    ['L', right - radius, y],
    ['C', right - near, y, right, y + near, right, y + radius],
    ...below,
    ['L', x, y + radius],
    ['C', x, y + near, x + near, y, x + radius, y],
    ['Z'],
  ];
}

const plainBox = ({ x, y, right, bottom }) =>
  polygon([
    [x, y],
    [right, y],
    [right, bottom],
    [x, bottom],
  ]);

const diamond = ({ x, y, right, bottom, midX, midY }) =>
  polygon([
    [midX, y],
    [right, midY],
    [midX, bottom],
    [x, midY],
  ]);

/** An arrow to the right, or to the left as its mirror image. */
function sideArrow({ x, y, w, h, right, bottom, midY }, isMirrored) {
  const head = right - Math.min(h / 2, w);
  const points = [
    [x, y + h / 4],
    [head, y + h / 4],
    [head, y],
    [right, midY],
    [head, bottom],
    [head, bottom - h / 4],
    [x, bottom - h / 4],
  ];
  return polygon(isMirrored ? points.map(([px, py]) => [2 * x + w - px, py]) : points);
}

/** An arrow down, or up as its mirror image. */
function uprightArrow({ x, y, w, h, right, bottom, midX }, isMirrored) {
  const head = bottom - Math.min(w / 2, h);
  const points = [
    [x + w / 4, y],
    [x + w / 4, head],
    [x, head],
    [midX, bottom],
    [right, head],
    [right - w / 4, head],
    [right - w / 4, y],
  ];
  return polygon(isMirrored ? points.map(([px, py]) => [px, 2 * y + h - py]) : points);
}

/** The corners of a pentagon, or of a star, whose inner corners lie between them. */
function corners({ y, w, h, midX }, isStar) {
  const count = isStar ? 10 : 5;
  // The width and the height of a regular pentagon in a circle with the radius 1.
  const [pentagonWidth, pentagonHeight] = [1.902, 1.809];
  return polygon(
    Array.from({ length: count }, (_, index) => {
      const angle = -Math.PI / 2 + (index * 2 * Math.PI) / count;
      const radius = isStar && index % 2 ? 0.382 : 1;
      return [
        midX + (radius * Math.cos(angle) * w) / pentagonWidth,
        y + (h * (1 + radius * Math.sin(angle))) / pentagonHeight,
      ];
    }),
  );
}

/** A box whose corners are cut off. */
const snippedBox = ({ x, y, right, bottom }, cut) =>
  polygon([
    [x + cut, y],
    [right - cut, y],
    [right, y + cut],
    [right, bottom - cut],
    [right - cut, bottom],
    [x + cut, bottom],
    [x, bottom - cut],
    [x, y + cut],
  ]);

/** A box that points to the right; as a chevron its left side is hollow. */
function pointedBox(box, isHollow) {
  const { x, y, w, right, bottom, midY } = box;
  const tip = Math.min(box.adjusted(0.5, w), w);
  const points = [
    [x, y],
    [right - tip, y],
    [right, midY],
    [right - tip, bottom],
    [x, bottom],
  ];
  if (isHollow) points.push([x + tip, midY]);
  return polygon(points);
}

const slantedBox = ({ x, y, right, bottom }, slant) =>
  polygon([
    [x + slant, y],
    [right, y],
    [right - slant, bottom],
    [x, bottom],
  ]);

function cross({ x, y, right, bottom, adjusted, short }) {
  const arm = adjusted(0.25, short * 0.5);
  return polygon([
    [x + arm, y],
    [right - arm, y],
    [right - arm, y + arm],
    [right, y + arm],
    [right, bottom - arm],
    [right - arm, bottom - arm],
    [right - arm, bottom],
    [x + arm, bottom],
    [x + arm, bottom - arm],
    [x, bottom - arm],
    [x, y + arm],
    [x + arm, y + arm],
  ]);
}

/** A cylinder, the sign for a store of data. */
function can({ x, y, w, h, right, bottom, midX, short }) {
  const rim = Math.min(h / 3, short * 0.125);
  const kx = (w / 2) * ROUND;
  const ky = rim * ROUND;
  return [
    ['M', x, y + rim],
    ['C', x, y + rim - ky, midX - kx, y, midX, y],
    ['C', midX + kx, y, right, y + rim - ky, right, y + rim],
    ['L', right, bottom - rim],
    ['C', right, bottom - rim + ky, midX + kx, bottom, midX, bottom],
    ['C', midX - kx, bottom, x, bottom - rim + ky, x, bottom - rim],
    ['Z'],
    ['M', x, y + rim],
    ['C', x, y + rim + ky, midX - kx, y + 2 * rim, midX, y + 2 * rim],
    ['C', midX + kx, y + 2 * rim, right, y + rim + ky, right, y + rim],
  ];
}

function doubleArrow({ x, y, w, h, right, bottom, midY }) {
  const head = Math.min(h / 2, w / 2);
  return polygon([
    [x, midY],
    [x + head, y],
    [x + head, y + h / 4],
    [right - head, y + h / 4],
    [right - head, y],
    [right, midY],
    [right - head, bottom],
    [right - head, bottom - h / 4],
    [x + head, bottom - h / 4],
    [x + head, bottom],
  ]);
}

const hexagon = ({ x, y, right, bottom, midY }, cut) =>
  polygon([
    [x + cut, y],
    [right - cut, y],
    [right, midY],
    [right - cut, bottom],
    [x + cut, bottom],
    [x, midY],
  ]);

const trapezoid = ({ x, y, right, bottom }, cut) =>
  polygon([
    [x + cut, y],
    [right - cut, y],
    [right, bottom],
    [x, bottom],
  ]);

const triangle = ({ x, y, right, bottom }, top) =>
  polygon([
    [top, y],
    [right, bottom],
    [x, bottom],
  ]);

/** Lines and connectors. They have no inside that could be filled. */
const LINES = {
  line: ({ x, y, right, bottom }) =>
    polyline([
      [x, y],
      [right, bottom],
    ]),
  bentConnector2: ({ x, y, right, bottom }) =>
    polyline([
      [x, y],
      [right, y],
      [right, bottom],
    ]),
  bentConnector3({ x, y, w, right, bottom, adj }) {
    const bend = x + w * (adj ?? 0.5);
    return polyline([
      [x, y],
      [bend, y],
      [bend, bottom],
      [right, bottom],
    ]);
  },
  curvedConnector3: ({ x, y, w, h, right, bottom, midX, midY }) => [
    ['M', x, y],
    ['C', x + w / 4, y, midX, y + h / 4, midX, midY],
    ['C', midX, bottom - h / 4, right - w / 4, bottom, right, bottom],
  ],
};
LINES.straightConnector1 = LINES.line;

/** The names are those of PowerPoint. A shape that is not listed here is drawn as a plain box. */
const OUTLINES = {
  ellipse: ({ midX, midY, w, h }) => oval(midX, midY, w / 2, h / 2),
  donut({ midX, midY, w, h, short, adjusted }) {
    const ring = adjusted(0.25, short * 0.5);
    return [...oval(midX, midY, w / 2, h / 2), ...oval(midX, midY, w / 2 - ring, h / 2 - ring)];
  },
  roundRect: box => roundBox(box, box.adjusted(0.1667, box.short * 0.5)),
  flowChartAlternateProcess: box => roundBox(box, box.short * 0.1667),
  round2SameRect: box => roundBox(box, box.adjusted(0.1667, box.short * 0.5), false),
  flowChartTerminator: box => roundBox(box, box.short / 2),
  triangle: box => triangle(box, box.x + box.w * Math.max(0, Math.min(1, box.adj ?? 0.5))),
  rtTriangle: box => triangle(box, box.x),
  diamond,
  rightArrow: box => sideArrow(box, false),
  leftArrow: box => sideArrow(box, true),
  downArrow: box => uprightArrow(box, false),
  upArrow: box => uprightArrow(box, true),
  leftRightArrow: doubleArrow,
  chevron: box => pointedBox(box, true),
  homePlate: box => pointedBox(box, false),
  hexagon: box => hexagon(box, box.adjusted(0.25, box.short * 0.5)),
  octagon: box => snippedBox(box, box.adjusted(0.2929, box.short * 0.5)),
  parallelogram: box => slantedBox(box, box.adjusted(0.25, box.w)),
  flowChartInputOutput: box => slantedBox(box, box.w / 5),
  trapezoid: box => trapezoid(box, box.adjusted(0.25, box.w / 2)),
  plus: cross,
  pentagon: box => corners(box, false),
  star5: box => corners(box, true),
  can,
};
Object.assign(OUTLINES, {
  flowChartConnector: OUTLINES.ellipse,
  wedgeRoundRectCallout: OUTLINES.flowChartAlternateProcess,
  flowChartDecision: OUTLINES.diamond,
  snipRoundRect: OUTLINES.octagon,
  flowChartMagneticDisk: OUTLINES.can,
});

/** The measures of a shape that the outlines are made of. */
function boxOf({ x, y, w, h, adj }) {
  const short = Math.min(w, h);
  return {
    x,
    y,
    w,
    h,
    right: x + w,
    bottom: y + h,
    midX: x + w / 2,
    midY: y + h / 2,
    short,
    adj,
    /** A length that the yellow handle of the shape sets, as a part of its short side, and `most` at most. */
    adjusted: (preset, most) => Math.max(0, Math.min(most, short * (adj ?? preset))),
  };
}

/** The same steps with every point moved. */
const mapPoints = (steps, moveX, moveY) =>
  steps.map(([step, ...values]) => [
    step,
    ...values.map((value, index) => (index % 2 ? moveY(value) : moveX(value))),
  ]);

/** The outline of a shape as it stands on the slide. */
function outlineOf(shape) {
  const { x, y, w, h, flipH, flipV, geom } = shape;
  const outline = (LINES[geom] ?? OUTLINES[geom] ?? plainBox)(boxOf(shape));
  return mapPoints(
    outline,
    value => (flipH ? 2 * x + w - value : value),
    value => (flipV ? 2 * y + h - value : value),
  );
}

/** A free form has points in units of its own. */
function freeForm(shape, path) {
  const { x, y, w, h, flipH, flipV, fill, line } = shape;
  const scaleX = path.w ? w / path.w : 1 / EMU;
  const scaleY = path.h ? h / path.h : 1 / EMU;
  return {
    k: 'path',
    steps: mapPoints(
      path.ops,
      value => (flipH ? x + w - value * scaleX : x + value * scaleX),
      value => (flipV ? y + h - value * scaleY : y + value * scaleY),
    ),
    fill: path.fill ? fill : null,
    stroke: path.stroke ? line?.color : null,
    lineWidth: line?.w,
  };
}

/** A filled triangle at the point `tip` of a line that comes from the point `from`. */
function arrowhead([tipX, tipY], [fromX, fromY], { w: lineWidth, color }) {
  const length = Math.hypot(tipX - fromX, tipY - fromY) || 1;
  const [ux, uy] = [(tipX - fromX) / length, (tipY - fromY) / length];
  const size = Math.max(5, lineWidth * 3.2);
  const steps = polygon([
    [tipX, tipY],
    [tipX - ux * size - (uy * size) / 2.2, tipY - uy * size + (ux * size) / 2.2],
    [tipX - ux * size + (uy * size) / 2.2, tipY - uy * size - (ux * size) / 2.2],
  ]);
  return { k: 'path', steps, fill: color, isArrowhead: true };
}

function arrowheads({ x, y, w, h, flipH, flipV, geom, line, head, tail }) {
  const start = [flipH ? x + w : x, flipV ? y + h : y];
  const end = [flipH ? x : x + w, flipV ? y : y + h];
  let [beforeEnd, afterStart] = [start, end];
  if (geom !== 'line' && geom !== 'straightConnector1') {
    // The first and the last part of a bent line are level. Only the last one of bentConnector2 is upright.
    afterStart = [end[0], start[1]];
    beforeEnd = geom === 'bentConnector2' ? [end[0], start[1]] : [start[0], end[1]];
  }
  return [
    tail && arrowhead(end, beforeEnd, line),
    head && arrowhead(start, afterStart, line),
  ].filter(Boolean);
}

/** The lines, the areas and the arrowheads of a shape, all of them opaque. */
function partsOf(shape) {
  const { geom, fill, line, paths } = shape;
  if (paths) return paths.map(path => freeForm(shape, path));
  const isLine = geom in LINES;
  const outline = {
    k: 'path',
    steps: outlineOf(shape),
    fill: isLine ? null : fill,
    stroke: line?.color,
    lineWidth: line?.w,
    isHollow: geom === 'donut',
  };
  return isLine && line?.color ? [outline, ...arrowheads(shape)] : [outline];
}

/**
 * What a shape of a slide draws, as items of a display list. shape: { x, y, w, h, geom: its name, adj: the place of its yellow
 * handle, fill, line: { w, color }, opacity: of the fill, strokeOpacity: of the line, both from 0 to 1 and opaque when they are
 * missing, flipH, flipV, head and tail: true for an arrowhead at the start and the end of a line, paths: the free forms it consists
 * of }. Text on the shape is always opaque.
 */
export function shapeItems(shape) {
  const { opacity, strokeOpacity } = shape;
  return partsOf(shape)
    .filter(({ fill, stroke }) => fill || stroke)
    .map(({ isArrowhead, ...part }) => ({
      ...part,
      // An arrowhead is an area, but it belongs to the line.
      opacity: isArrowhead ? strokeOpacity : opacity,
      strokeOpacity,
    }));
}
