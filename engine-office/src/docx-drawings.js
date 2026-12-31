// The pictures, text boxes, charts and shapes in a drawing of a Word file. One drawing can be a whole group of them. Word knows
// two formats: DrawingML (w:drawing) and the older VML (w:pict).
import { all, at, kid, kids, path } from './xmlzip.js';

const POINTS_PER_EMU = 1 / 12700;

/** The elements below `root` that `isPart` accepts, in the order of the file. What stands in a text box is read as text. */
function partsBelow(root, isPart) {
  return kids(root).flatMap(child => {
    if (child.localName === 'txbxContent' || child.localName === 'shapetype') return [];
    return isPart(child) ? [child] : partsBelow(child, isPart);
  });
}

const numberAt = (element, name) => Number(element?.getAttribute(name)) || 0;

/** Place and size of a part in points. A group has units of its own, so each group around the part changes the scale. */
function frameInDrawing(part, drawing) {
  const size = kid(drawing, 'extent');
  const whole = {
    x: 0,
    y: 0,
    w: numberAt(size, 'cx') * POINTS_PER_EMU || 100,
    h: numberAt(size, 'cy') * POINTS_PER_EMU || 100,
  };
  const own = all(part, 'xfrm')[0];
  const groups = [];
  for (
    let element = part.parentElement;
    element && element !== drawing;
    element = element.parentElement
  ) {
    const frame = path(element, 'grpSpPr', 'xfrm');
    if (frame) groups.push(frame);
  }
  if (!own || !kid(own, 'ext') || !groups.length) return whole;
  const box = {
    x: numberAt(kid(own, 'off'), 'x'),
    y: numberAt(kid(own, 'off'), 'y'),
    w: numberAt(kid(own, 'ext'), 'cx'),
    h: numberAt(kid(own, 'ext'), 'cy'),
  };
  for (const frame of groups) {
    const [inner, outer] = [kid(frame, 'chExt'), kid(frame, 'ext')];
    const across = numberAt(outer, 'cx') / numberAt(inner, 'cx') || 1;
    const down = numberAt(outer, 'cy') / numberAt(inner, 'cy') || 1;
    box.x = (box.x - numberAt(kid(frame, 'chOff'), 'x')) * across;
    box.y = (box.y - numberAt(kid(frame, 'chOff'), 'y')) * down;
    box.w *= across;
    box.h *= down;
  }
  // The outermost group starts at the corner of the drawing.
  return Object.fromEntries(
    Object.entries(box).map(([key, value]) => [key, value * POINTS_PER_EMU]),
  );
}

function partsOfShape(shape, frame) {
  const blip = all(kid(shape, 'spPr'), 'blip')[0];
  const text = all(kid(shape, 'txbx'), 'txbxContent')[0];
  const parts = [];
  if (blip) parts.push({ kind: 'picture', element: shape, blip, ...frame });
  if (text) parts.push({ kind: 'textbox', element: text, ...frame });
  return parts.length ? parts : [{ kind: 'shape', element: shape, ...frame }];
}

const DRAWING_PARTS = new Set(['pic', 'wsp', 'sp', 'cxnSp', 'chart', 'relIds']);

function partsOfDrawingML(drawing) {
  const place = kid(drawing, 'inline') ?? kid(drawing, 'anchor');
  const elements = partsBelow(place, element => DRAWING_PARTS.has(element.localName));
  if (!elements.length && place) return [{ kind: 'shape', element: place }];
  return elements.flatMap(element => {
    const frame = frameInDrawing(element, place);
    if (element.localName === 'chart') return [{ kind: 'chart', element }];
    if (element.localName === 'relIds') return [{ kind: 'diagram', element }];
    if (element.localName === 'wsp') return partsOfShape(element, frame);
    const blip = element.localName === 'pic' && all(element, 'blip')[0];
    return blip
      ? [{ kind: 'picture', element, blip, ...frame }]
      : [{ kind: 'shape', element, ...frame }];
  });
}

const POINTS = { pt: 1, in: 72, px: 0.75, cm: 28.35, mm: 2.835 };

/** A length such as "width:120.5pt" from the style of a VML shape: { value, unit }. */
function styleLength(shape, name) {
  const pattern = new RegExp(`(?:^|;)\\s*${name}:\\s*([\\d.]+)(pt|in|px|cm|mm)?`);
  const found = pattern.exec(at(shape, 'style') ?? '');
  return found ? { value: Number(found[1]), unit: found[2] } : undefined;
}

/** Width or height of a VML shape in points. Inside a group, a length without a unit counts in units of that group. */
function vmlLength(shape, name) {
  const length = styleLength(shape, name);
  if (!length) return 100;
  const group = shape.parentElement;
  if (length.unit || group?.localName !== 'group') return length.value * (POINTS[length.unit] ?? 1);
  const units = (at(group, 'coordsize') ?? '1000,1000').split(',')[name === 'width' ? 0 : 1];
  return (length.value / (Number(units) || 1000)) * vmlLength(group, name);
}

const VML_SHAPES = new Set([
  'shape',
  'rect',
  'roundrect',
  'oval',
  'line',
  'polyline',
  'arc',
  'curve',
  'image',
]);

function partsOfVml(root) {
  return partsBelow(root, element => VML_SHAPES.has(element.localName)).flatMap(shape => {
    const frame = { w: vmlLength(shape, 'width'), h: vmlLength(shape, 'height') };
    const wordArt = kid(shape, 'textpath');
    if (wordArt) return [{ kind: 'watermark', element: shape, text: at(wordArt, 'string') ?? '' }];
    const picture = kid(shape, 'imagedata');
    const text = all(kid(shape, 'textbox'), 'txbxContent')[0];
    const parts = [];
    if (picture) parts.push({ kind: 'picture', element: shape, blip: picture, ...frame });
    if (text) parts.push({ kind: 'textbox', element: text, ...frame });
    return parts.length ? parts : [{ kind: 'shape', element: shape }];
  });
}

/**
 * What a drawing holds: [{ kind, element, blip, text, x, y, w, h }]. `kind` is 'picture', 'textbox', 'chart', 'diagram',
 * 'watermark' or 'shape', `blip` the element that names the file of a picture. Places and sizes are in points.
 */
export const partsOfDrawing = element =>
  element.localName === 'drawing' ? partsOfDrawingML(element) : partsOfVml(element);

/**
 * Word writes new things twice, the second time for old programs. That form is the better one for what is not known here: ink
 * and new kinds of charts are pictures there, and an emoji is a letter.
 */
export function readableContent(alternate) {
  const choice = kid(alternate, 'Choice');
  const fallback = kid(alternate, 'Fallback');
  const isNewChart = all(choice, 'chart').some(chart => /chartex/.test(chart.namespaceURI));
  const isUnknown =
    !kids(choice).length ||
    all(choice, 'contentPart').length ||
    all(choice, 'symEx').length ||
    (isNewChart && all(fallback, 'blip').length);
  return isUnknown && fallback ? fallback : choice;
}
