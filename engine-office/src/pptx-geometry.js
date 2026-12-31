// Places and outlines of the shapes on slides.
import { kid, kids } from './xmlzip.js';

/** Lengths in PowerPoint files are in English Metric Units. This many are a point. */
export const EMU = 12700;
const DEGREE = 60000;

/** The value of an attribute as a number. A share is in thousandths of a percent, or, in the strict form of the format, "75%". */
export function numberOf(element, name) {
  const value = element?.getAttribute(name);
  if (value == null) return undefined;
  return value.endsWith('%') ? parseFloat(value) * 1000 : Number(value);
}
const isOn = (element, name) => element.getAttribute(name) === '1';

/** The shapes that layout.js can draw. Anything else becomes a rectangle and is reported. */
export const KNOWN_SHAPES = new Set(
  `rect line straightConnector1 bentConnector2 bentConnector3 curvedConnector3 ellipse flowChartConnector
  roundRect round2SameRect flowChartAlternateProcess flowChartProcess flowChartTerminator snipRoundRect
  triangle rtTriangle diamond flowChartDecision rightArrow leftArrow upArrow downArrow leftRightArrow
  chevron homePlate hexagon pentagon octagon parallelogram flowChartInputOutput trapezoid star5 plus donut
  textBox flowChartDocument wedgeRectCallout wedgeRoundRectCallout can flowChartMagneticDisk`.split(
    /\s+/,
  ),
);

/**
 * The place of a shape from its a:xfrm: { x, y, w, h, rot, flipH, flipV } in points and degrees. The places inside a group are
 * in the coordinates of the group, see groupOf().
 */
export function placeOf(transform, group) {
  const offset = kid(transform, 'off');
  const size = kid(transform, 'ext');
  if (!offset || !size) return null;
  const place = {
    x: numberOf(offset, 'x') / EMU,
    y: numberOf(offset, 'y') / EMU,
    w: numberOf(size, 'cx') / EMU,
    h: numberOf(size, 'cy') / EMU,
    rot: (numberOf(transform, 'rot') ?? 0) / DEGREE,
    flipH: isOn(transform, 'flipH'),
    flipV: isOn(transform, 'flipV'),
  };
  return group ? placeInGroup(place, group) : place;
}

/** Where a place inside a group is on the slide: scaled, mirrored and turned with the group. */
function placeInGroup(place, { frame, left, top, scaleX, scaleY }) {
  const w = place.w * scaleX;
  const h = place.h * scaleY;
  const middle = { x: frame.x + frame.w / 2, y: frame.y + frame.h / 2 };
  let fromMiddleX = frame.x + (place.x - left) * scaleX + w / 2 - middle.x;
  let fromMiddleY = frame.y + (place.y - top) * scaleY + h / 2 - middle.y;
  if (frame.flipH) fromMiddleX = -fromMiddleX;
  if (frame.flipV) fromMiddleY = -fromMiddleY;
  const angle = (frame.rot * Math.PI) / 180;
  const x = middle.x + fromMiddleX * Math.cos(angle) - fromMiddleY * Math.sin(angle);
  const y = middle.y + fromMiddleX * Math.sin(angle) + fromMiddleY * Math.cos(angle);
  const isMirrored = frame.flipH !== frame.flipV;
  return {
    x: x - w / 2,
    y: y - h / 2,
    w,
    h,
    rot: frame.rot + (isMirrored ? -place.rot : place.rot),
    flipH: place.flipH !== frame.flipH,
    flipV: place.flipV !== frame.flipV,
  };
}

/** A group for placeOf(): its own frame on the slide, and the coordinates that its shapes use. */
export function groupOf(transform, outerGroup) {
  const frame = placeOf(transform, outerGroup);
  const offset = kid(transform, 'chOff');
  const size = kid(transform, 'chExt');
  if (!frame || !offset || !size) return outerGroup;
  return {
    frame,
    left: numberOf(offset, 'x') / EMU,
    top: numberOf(offset, 'y') / EMU,
    scaleX: frame.w / (numberOf(size, 'cx') / EMU || 1),
    scaleY: frame.h / (numberOf(size, 'cy') / EMU || 1),
  };
}

/** How far a square inside a circle stays away from the corners of the square around it, as a share of the radius. */
const CORNER = 1 - Math.SQRT1_2;
const evenly = (across, down = across) => [across, down, across, down];

/** Where PowerPoint writes in round and pointed shapes: the distances from the left, the top, the right and the bottom. */
const TEXT_AREAS = {
  ellipse: ({ w, h }) => evenly((CORNER * w) / 2, (CORNER * h) / 2),
  roundRect: ({ short, adj = 1 / 6 }) => evenly(CORNER * short * adj),
  flowChartTerminator: ({ w, h }) => evenly(w / 21, h / 7),
  triangle: ({ w, h, adj = 1 / 2 }) => [(w * adj) / 2, h / 2, (w * (1 - adj)) / 2, 0],
  rtTriangle: ({ w, h }) => [w / 12, (h * 7) / 12, (w * 5) / 12, h / 12],
  diamond: ({ w, h }) => evenly(w / 4, h / 4),
  rightArrow: ({ h, short }) => [0, h / 4, short / 4, h / 4],
  leftArrow: ({ h, short }) => [short / 4, h / 4, 0, h / 4],
  downArrow: ({ w, short }) => [w / 4, 0, w / 4, short / 4],
  upArrow: ({ w, short }) => [w / 4, short / 4, w / 4, 0],
  leftRightArrow: ({ h, short }) => evenly(short / 4, h / 4),
  homePlate: ({ short, adj = 1 / 2 }) => [0, 0, (short * adj) / 2, 0],
  chevron({ w, short, adj = 1 / 2 }) {
    const tip = short * adj;
    return tip < w / 2 ? evenly(tip, 0) : evenly(0);
  },
  hexagon: ({ w, h }) => evenly(w / 6, h / 6),
  pentagon: ({ w, h }) => [w / 5, h / 4, w / 5, 0],
  octagon: ({ short, adj = CORNER }) => evenly((short * adj) / 2),
  parallelogram: ({ w, h }) => evenly(w / 7, h / 7),
  flowChartInputOutput: ({ w }) => evenly(w / 5, 0),
  trapezoid: ({ w, h }) => [w / 6, h / 6, w / 6, 0],
  star5: ({ w, h }) => [w * 0.31, h * 0.38, w * 0.31, h * 0.24],
  plus: ({ w, h, short, adj = 1 / 4 }) => (w > h ? evenly(0, short * adj) : evenly(short * adj, 0)),
  can: ({ short }) => [0, short / 4, 0, short / 8],
};
Object.assign(TEXT_AREAS, {
  donut: TEXT_AREAS.ellipse,
  flowChartConnector: TEXT_AREAS.ellipse,
  flowChartDecision: TEXT_AREAS.diamond,
  flowChartMagneticDisk: ({ h }) => [0, h / 3, 0, h / 6],
});

/** The distances between the sides of a shape and the area for its text: left, top, right, bottom. */
export function textAreaOf({ geom, w, h, adj, flipH, flipV }) {
  const area = TEXT_AREAS[geom]?.({ w, h, short: Math.min(w, h), adj }) ?? evenly(0);
  const [left, top, right, bottom] = area;
  return [flipH ? right : left, flipV ? bottom : top, flipH ? left : right, flipV ? top : bottom];
}

/** Values that a free-form outline uses by name. */
function guidesOf(geometry) {
  const guides = new Map();
  for (const list of ['avLst', 'gdLst'])
    for (const guide of kids(kid(geometry, list), 'gd')) {
      const [, value] = /^val (-?\d+)$/.exec(guide.getAttribute('fmla') ?? '') ?? [];
      if (value) guides.set(guide.getAttribute('name'), Number(value));
    }
  return guides;
}

/** A quadratic curve as a cubic one. */
function cubicOf(from, control, to) {
  const towards = (point, place) => point[place] + (2 / 3) * (control[place] - point[place]);
  return ['C', towards(from, 0), towards(from, 1), towards(to, 0), towards(to, 1), ...to];
}

/** An arc as cubic curves of at most a quarter of a circle. Angles are in radians. */
function arcOf([startX, startY], { radiusX, radiusY, start, sweep }) {
  const middleX = startX - radiusX * Math.cos(start);
  const middleY = startY - radiusY * Math.sin(start);
  const count = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2)));
  const step = sweep / count;
  const reach = (4 / 3) * Math.tan(step / 4);
  const pointAt = angle => [
    middleX + radiusX * Math.cos(angle),
    middleY + radiusY * Math.sin(angle),
  ];
  return Array.from({ length: count }, (_, place) => {
    const from = start + place * step;
    const to = from + step;
    const [fromX, fromY] = pointAt(from);
    const [toX, toY] = pointAt(to);
    return [
      'C',
      fromX - reach * radiusX * Math.sin(from),
      fromY + reach * radiusY * Math.cos(from),
      toX + reach * radiusX * Math.sin(to),
      toY - reach * radiusY * Math.cos(to),
      toX,
      toY,
    ];
  });
}

/** One step of an outline, from where the pen is. */
function opsOf(step, pen, valueOf) {
  const radians = name => ((valueOf(step.getAttribute(name)) / DEGREE) * Math.PI) / 180;
  const points = kids(step, 'pt').map(point => [
    valueOf(point.getAttribute('x')),
    valueOf(point.getAttribute('y')),
  ]);
  switch (step.localName) {
    case 'moveTo':
      return [['M', ...points[0]]];
    case 'lnTo':
      return [['L', ...points[0]]];
    case 'cubicBezTo':
      return [['C', ...points.flat()]];
    case 'quadBezTo':
      return [cubicOf(pen, ...points)];
    case 'arcTo':
      return arcOf(pen, {
        radiusX: valueOf(step.getAttribute('wR')),
        radiusY: valueOf(step.getAttribute('hR')),
        start: radians('stAng'),
        sweep: radians('swAng'),
      });
    case 'close':
      return [['Z']];
    default:
      return [];
  }
}

function readPath(element, guides) {
  const w = numberOf(element, 'w') || 0;
  const h = numberOf(element, 'h') || 0;
  const named = { w, r: w, h, b: h, l: 0, t: 0 };
  const valueOf = text => named[text] ?? guides.get(text) ?? (Number(text) || 0);
  const ops = [];
  let pen = [0, 0];
  for (const step of kids(element)) {
    const added = opsOf(step, pen, valueOf);
    ops.push(...added);
    const isDrawing = step.localName !== 'close' && added.length;
    if (isDrawing) pen = added.at(-1).slice(-2);
  }
  return {
    w,
    h,
    fill: element.getAttribute('fill') !== 'none',
    stroke: element.getAttribute('stroke') !== '0',
    ops,
  };
}

/**
 * The outlines of a free-form shape (a:custGeom), each in coordinates of its own:
 * [{ w, h, fill, stroke, ops: [['M', x, y] | ['L', x, y] | ['C', ...6 numbers] | ['Z']] }]
 */
export function outlinesOf(geometry) {
  const guides = guidesOf(geometry);
  const paths = kids(kid(geometry, 'pathLst'), 'path').map(path => readPath(path, guides));
  return paths.filter(path => path.ops.length);
}
