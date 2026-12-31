// What a page draws: glyphs, straight lines, filled areas, dots and pictures, each at its place on the page. pdf.js turns
// the content of a page into a list of operators. This file follows them with the graphics state of the specification
// (ISO 32000-1, 8.4 and 9.3). Points are measured from the top left corner of the page.
import { move, multiply, place, UNCHANGED } from './matrix.js';

const startState = view => ({
  matrix: view,
  fill: '000000',
  stroke: '000000',
  lineWidth: 1,
  font: null,
  size: 1,
  leading: 0,
  letterSpacing: 0,
  wordSpacing: 0,
  stretch: 1,
  rise: 0,
  isUnseen: false, // text that is not drawn, such as the text layer of a scan
  // The text matrices are not on the list of what q saves, but pdf.js and PDFium save them too, and that decides where text
  // stands in files with q between BT and ET.
  textMatrix: UNCHANGED,
  lineMatrix: UNCHANGED,
});

const hexColor = color =>
  typeof color === 'string' ? color.replace('#', '').toUpperCase() : undefined;

/** Text on a line that slopes less is level. In degrees. */
const LEVEL = 1.15;

const INVISIBLE = 3; // the text rendering mode of the PDF format

/** The operators that save, restore and change the graphics state. */
function stateOperators(O, graphics, view) {
  const saved = [];
  const save = () => saved.push({ ...graphics });
  const restore = () => Object.assign(graphics, saved.pop());
  const transform = matrix => (graphics.matrix = multiply(graphics.matrix, matrix));
  const startAgain = () => {
    saved.length = 0;
    Object.assign(graphics, startState(view));
  };
  const setFont = ([font, size]) => Object.assign(graphics, { font, size });
  return {
    [O.save]: save,
    [O.restore]: restore,
    [O.transform]: transform,
    [O.paintFormXObjectBegin]([matrix]) {
      save();
      if (matrix) transform(matrix);
    },
    [O.paintFormXObjectEnd]: restore,
    // A form field or a note is drawn on the finished page, in a place of its own.
    [O.beginAnnotation]([, , toPage, matrix]) {
      startAgain();
      transform(toPage);
      transform(matrix);
    },
    [O.endAnnotation]: startAgain,
    [O.setGState]([entries]) {
      for (const [key, value] of entries) {
        if (key === 'LW') graphics.lineWidth = value;
        if (key === 'Font') setFont(value);
      }
    },
    [O.setFillRGBColor]: ([color]) => (graphics.fill = hexColor(color) ?? graphics.fill),
    [O.setStrokeRGBColor]: ([color]) => (graphics.stroke = hexColor(color) ?? graphics.stroke),
    [O.setLineWidth]: ([width]) => (graphics.lineWidth = width),
    [O.setFont]: setFont,
    [O.setLeading]: ([leading]) => (graphics.leading = -leading),
    [O.setCharSpacing]: ([spacing]) => (graphics.letterSpacing = spacing),
    [O.setWordSpacing]: ([spacing]) => (graphics.wordSpacing = spacing),
    [O.setHScale]: ([percent]) => (graphics.stretch = percent / 100),
    [O.setTextRise]: ([rise]) => (graphics.rise = rise),
    [O.setTextRenderingMode]: ([mode]) => (graphics.isUnseen = mode === INVISIBLE),
  };
}

/** The operators that say where the next line of text begins. */
function lineOperators(O, graphics) {
  const startAt = matrix => (graphics.textMatrix = graphics.lineMatrix = matrix);
  const nextLine = (x, y) => startAt(move(graphics.lineMatrix, x, y));
  return {
    [O.beginText]: () => startAt(UNCHANGED),
    [O.setTextMatrix]: args => startAt([...(args[0]?.length ? args[0] : args)]),
    [O.moveText]: ([x, y]) => nextLine(x, y),
    [O.setLeadingMoveText]([x, y]) {
      graphics.leading = y;
      nextLine(x, y);
    },
    [O.nextLine]: () => nextLine(0, graphics.leading),
  };
}

/** How a line of text runs, in degrees clockwise. `isBackwards`: a negative size in a turned matrix is upright text. */
const angleOf = ([a, b], isBackwards) =>
  (Math.atan2(isBackwards ? -b : b, isBackwards ? -a : a) * 180) / Math.PI;

/**
 * Adds the glyphs of one operator to `glyphs`, also invisible ones: the text of a scan, or letters that cut out a picture.
 * What stays out of the result is decided later, where it is counted.
 */
function showText(glyphs, graphics, shown, font, n) {
  const { size, stretch } = graphics;
  const matrix = multiply(graphics.matrix, graphics.textMatrix);
  // Type 3 fonts, and fonts with more than 1000 units, measure their letters in a unit of their own.
  const unit = (font?.fontMatrix?.[0] ?? 0.001) * 1000;
  const angle = angleOf(matrix, size * stretch < 0);
  let at = 0;
  for (const glyph of shown) {
    if (typeof glyph === 'number') at -= (glyph * size) / 1000;
    if (typeof glyph === 'number' || !glyph) continue;
    const width = ((glyph.width || 0) * unit * size) / 1000;
    const [x, y] = place(matrix, at * stretch, graphics.rise);
    glyphs.push({
      u: glyph.unicode,
      glyph,
      unmapped: glyph.unmapped,
      x,
      y,
      w: Math.abs(width * stretch) * Math.hypot(matrix[0], matrix[1]),
      size: Math.hypot(matrix[2], matrix[3]) * Math.abs(size),
      c: graphics.fill,
      f: graphics.font,
      angle,
      rot: Math.abs(angle) > LEVEL,
      isUnseen: graphics.isUnseen,
      n,
      sp: /^\s+$/.test(glyph.unicode), // not glyph.isSpace, which only means the code 0x20
    });
    at += width + graphics.letterSpacing + (glyph.isSpace ? graphics.wordSpacing : 0);
  }
  graphics.textMatrix = move(graphics.textMatrix, at * stretch, 0);
}

// The numbers that pdf.js gives to the parts of a path.
const [MOVE, LINE, CURVE, QUADRATIC_CURVE] = [0, 1, 2, 3];

/** The parts of a path as lists of points. A part with curves only keeps the points between them. */
function partsOf(path, matrix) {
  const parts = [];
  let points = [];
  const finish = () => {
    if (points.length > 1) parts.push(points);
  };
  const add = at => points.push(place(matrix, path[at], path[at + 1]));
  for (let at = 0; at < path.length;) {
    const kind = path[at++];
    if (kind === MOVE) {
      finish();
      points = [];
      add(at);
      at += 2;
    } else if (kind === LINE) {
      add(at);
      at += 2;
    } else if (kind === CURVE || kind === QUADRATIC_CURVE) {
      const length = kind === CURVE ? 6 : 4;
      add(at + length - 2);
      points.isCurved = true;
      at += length;
    } else if (points.length) points.push(points[0]);
  }
  finish();
  return parts;
}

function boxOf(points) {
  const [xs, ys] = [points.map(point => point[0]), points.map(point => point[1])];
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
}

const near = (value, a, b) => Math.abs(value - a) < 0.6 || Math.abs(value - b) < 0.6;
const isRectangle = (points, { x0, x1, y0, y1 }) =>
  points.length >= 4 && points.every(([x, y]) => near(x, x0, x1) && near(y, y0, y1));

/** Sorts what is painted into { across, down, strokes, areas, dots, other }: other is the number of all other shapes. */
class Shapes {
  across = []; // level lines as { y, a, b, w, c }: from a to b, w wide, in the colour c
  down = []; // upright lines as { x, a, b, w, c }
  strokes = []; // very short level lines, such as the underscore of LaTeX
  areas = [];
  dots = [];
  other = 0;

  paint(path, graphics, { fills, strokes }) {
    if (!fills && !strokes) return; // it only clips what follows
    for (const points of partsOf(path, graphics.matrix)) {
      if (points.isCurved) {
        this.#addRound(boxOf(points), fills ? graphics.fill : graphics.stroke);
        continue;
      }
      if (fills) this.#addFilled(points, graphics.fill);
      if (!strokes) continue;
      const width = graphics.lineWidth * Math.hypot(graphics.matrix[0], graphics.matrix[1]);
      for (let i = 1; i < points.length; i++)
        this.#addLine(points[i - 1], points[i], width, graphics.stroke);
    }
  }

  #addRound(box, c) {
    const [w, h] = [box.x1 - box.x0, box.y1 - box.y0];
    const isDot = w > 1.5 && w < 8 && h > w * 0.7 && h < w * 1.4 && c !== 'FFFFFF';
    if (isDot) this.dots.push({ ...box, c });
    else this.other++;
  }

  /** Programs also draw lines as thin filled areas. */
  #addFilled(points, c) {
    const box = boxOf(points);
    if (!isRectangle(points, box)) {
      this.other++;
      return;
    }
    const { x0, x1, y0, y1 } = box;
    const [w, h] = [x1 - x0, y1 - y0];
    if (h <= 1.2 && w > 1.5 && w <= 3)
      this.strokes.push({ y: (y0 + y1) / 2, a: x0, b: x1, w: h, c });
    else if (h <= 2.5 && w > 3) this.across.push({ y: (y0 + y1) / 2, a: x0, b: x1, w: h, c });
    else if (w <= 2.5 && h > 1.5) this.down.push({ x: (x0 + x1) / 2, a: y0, b: y1, w, c });
    else this.areas.push({ ...box, c });
  }

  #addLine([x0, y0], [x1, y1], w, c) {
    if (Math.abs(y0 - y1) < 1 && Math.abs(x1 - x0) > 3)
      this.across.push({ y: (y0 + y1) / 2, a: Math.min(x0, x1), b: Math.max(x0, x1), w, c });
    else if (Math.abs(x0 - x1) < 1 && Math.abs(y1 - y0) > 3)
      this.down.push({ x: (x0 + x1) / 2, a: Math.min(y0, y1), b: Math.max(y0, y1), w, c });
    else this.other++;
  }
}

/** Which operators fill a path, and which draw its outline. */
function paintsOf(O) {
  const both = [O.fillStroke, O.eoFillStroke, O.closeFillStroke, O.closeEOFillStroke];
  const fills = new Set([O.fill, O.eoFill, ...both]);
  const strokes = new Set([O.stroke, O.closeStroke, ...both]);
  return operator => ({ fills: fills.has(operator), strokes: strokes.has(operator) });
}

/** The box of a picture. A picture fills the square from 0 to 1. */
function pictureBox(matrix) {
  const [from, to] = [place(matrix, 0, 0), place(matrix, 1, 1)];
  return {
    x: Math.min(from[0], to[0]),
    y: Math.min(from[1], to[1]),
    w: Math.abs(from[0] - to[0]),
    h: Math.abs(from[1] - to[1]),
  };
}

/**
 * Follows the operators of a page and returns { glyphs, pictures, across, down, strokes, areas, dots, other }.
 * `view`: the matrix from the units of the PDF to the page as it is read. `fontOf` gives the font of pdf.js for its id.
 * `useActualText(glyphs, first, letters)` puts the real letters of marked glyphs in their place. `isShown(layer)` tells whether
 * a layer is switched on. What stands on the others is not in the result, and `hidden` counts its characters.
 */
export function drawingOf({ fnArray, argsArray }, O, view, { fontOf, useActualText, isShown }) {
  const graphics = startState(view);
  const glyphs = [];
  const pictures = [];
  const shapes = new Shapes();
  const paints = paintsOf(O);
  const marked = []; // marked content that is still open
  let hidden = 0;
  const isHidden = () => marked.some(span => span?.isHidden);
  const addPicture = ([image], n) => {
    if (!isHidden())
      pictures.push({ image, n, matrix: graphics.matrix, ...pictureBox(graphics.matrix) });
  };
  const operators = {
    ...stateOperators(O, graphics, view),
    ...lineOperators(O, graphics),
    [O.showText]([shown], n) {
      const before = glyphs.length;
      showText(glyphs, graphics, shown, fontOf(graphics.font), n); // it also moves the place of the next text
      if (isHidden()) hidden += glyphs.splice(before).filter(({ sp }) => !sp).length;
    },
    [O.constructPath]([operator, paths]) {
      if (paths?.[0] && !isHidden()) shapes.paint(paths[0], graphics, paints(operator));
    },
    [O.paintImageXObject]: addPicture,
    [O.paintInlineImageXObject]: addPicture,
    [O.beginMarkedContent]: () => marked.push(null),
    // The third argument is the ActualText. pdf.js only hands it over with our patch, see engine-pdf/plugins.mjs.
    [O.beginMarkedContentProps]([tag, properties, letters]) {
      if (tag === 'OC') marked.push({ isHidden: !isShown(properties) });
      else marked.push(letters == null ? null : { letters, first: glyphs.length });
    },
    [O.endMarkedContent]() {
      const span = marked.pop();
      if (span?.letters != null) useActualText(glyphs, span.first, span.letters);
    },
  };
  fnArray.forEach((operator, n) => operators[operator]?.(argsArray[n] ?? [], n));
  const { across, down, strokes, areas, dots, other } = shapes;
  return { glyphs, pictures, across, down, strokes, areas, dots, other, hidden };
}
