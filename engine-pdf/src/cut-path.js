// Takes the drawings under a mark out of a page: lines, frames and filled shapes. Used by cut.js, which reads the
// instructions. Outside of the marks everything looks exactly as before; lines.js tells how that works.
import { apply, corners, grown, inverse, over, under } from './boxes.js';
import { CannotCut } from './fonts.js';
import {
  boundsOf,
  closed,
  cutLine,
  cutShape,
  innerBox,
  marksNear,
  withoutCurves,
} from './lines.js';
import { areUnderSquareEnds, dashesOf, isDashed, shapesOf } from './strokes.js';

/** A shape without any area. As a clip it hides everything that is drawn through it. */
export const NOTHING = '0 0 0 0 re';
const EVERYWHERE = [-20000, -20000, 20000, 20000]; // points, far outside of every page
const THIN = 0.5; // points beside the middle of a line. So far its end is hidden under the mark, whatever it looks like

const latin = new TextDecoder('latin1');

/** Collects the parts of a path until it is painted, and then cuts the marks out. */
export class PathCutter {
  /** cutter: see Cutter in cut.js. Its state changes with q and Q, so it is always read from there. */
  constructor(cutter) {
    this.cutter = cutter;
    this.start();
  }

  start() {
    this.figures = []; // see lines.js. places: where in the content the instructions of a figure stand
    this.clip = null; // { place, isEvenOdd } of the instruction that makes the path a clip
    this.matrix = null;
  }

  /* ---------- reading ---------- */

  at([x, y]) {
    this.matrix ??= this.cutter.state.matrix;
    return [x, y, ...apply(this.matrix, [x, y])];
  }

  moveTo(place, point) {
    this.figures.push({ start: this.at(point), pieces: [], isClosed: false, places: [place] });
  }

  /** The figure that goes on. After a closed one the next begins in the same point, which the content does not say. */
  current(point) {
    const last = this.figures[this.figures.length - 1];
    if (last && !last.isClosed) return last;
    const start = last ? last.start : this.at(point);
    const next = { start, pieces: [], isClosed: false, places: [], isUntold: true };
    this.figures.push(next);
    return next;
  }

  lineTo(place, point) {
    const figure = this.current(point);
    figure.pieces.push({ to: this.at(point) });
    figure.places.push(place);
  }

  /** first, second: the control points. null stands for the start and for the end of the curve. */
  curveTo(place, first, second, to) {
    const figure = this.current(first || second);
    const from = figure.pieces.length ? figure.pieces[figure.pieces.length - 1].to : figure.start;
    const end = this.at(to);
    const bend = [first ? this.at(first) : from, second ? this.at(second) : end];
    figure.pieces.push({ to: end, bend });
    figure.places.push(place);
  }

  addRectangle(place, x, y, width, height) {
    const [right, top] = [x + width, y + height];
    this.moveTo(place, [x, y]);
    const figure = this.figures[this.figures.length - 1];
    for (const corner of [
      [right, y],
      [right, top],
      [x, top],
    ])
      figure.pieces.push({ to: this.at(corner) });
    figure.isClosed = true;
  }

  closeFigure(place) {
    const figure = this.figures[this.figures.length - 1];
    if (!figure) return;
    figure.isClosed = true;
    figure.places.push(place);
  }

  /* ---------- cutting ---------- */

  /** A path is painted with lines, filled, both, or only used as a clip. */
  paint(operator, place) {
    if (!this.clip && this.figures.length) this.dropOutside(operator, place);
    const { figures } = this;
    if (figures.length) {
      const last = figures[figures.length - 1];
      last.isClosedByPaint = /^[sb]/.test(operator) && !last.isClosed;
      last.isClosed ||= last.isClosedByPaint;
      const bounds = figures.map(boundsOf);
      const near = bounds.map(box => marksNear(box, this.cutter.area.marks));
      if (near.some(marks => marks.length)) {
        const use = { isFilled: /^[fFbB]/.test(operator), hasLines: /^[sSbB]/.test(operator) };
        this.checkColors(bounds, use);
        this.cut(operator, place, near, use);
      }
      if (this.clip) this.cutter.narrowClip(bounds);
    }
    this.start();
  }

  /** Figures that nobody can see, because the page was cropped. */
  dropOutside(operator, place) {
    const { cutter } = this;
    const margin = /^[sSbB]/.test(operator) ? this.lineStyle().reach : 0;
    const isOutside = figure => cutter.isOutside(grown(boundsOf(figure), margin));
    const outside = new Set(this.figures.filter(isOutside));
    if (!outside.size) return;
    for (const figure of outside) for (const old of figure.places) cutter.replace(old, '');
    this.figures = this.figures.filter(figure => !outside.has(figure));
    if (!this.figures.length) cutter.replace(place, '');
  }

  /** What a pattern paints cannot be cut, so only a plain one may lie partly under a mark. */
  checkColors(bounds, { isFilled, hasLines }) {
    const { cutter } = this;
    const { marks } = cutter.area;
    const margin = hasLines ? this.lineStyle().reach : 0;
    const isPartlyHidden = bounds
      .map(box => grown(box, margin))
      .some(box => over(box, marks).length && !under(box, marks));
    if (!isPartlyHidden) return;
    if (isFilled) cutter.checkPattern(cutter.state.pattern);
    if (hasLines) cutter.checkPattern(cutter.state.linePattern);
  }

  /** near: for each figure the marks that may touch it. */
  cut(operator, place, near, { isFilled, hasLines }) {
    const { figures, clip, cutter } = this;
    const cutBy = cut => figures.map((figure, i) => (near[i].length ? cut(figure, near[i]) : null));
    const isOnlyLines = hasLines && !isFilled && !clip;
    const shapes = isOnlyLines ? figures.map(() => null) : cutBy(this.cutShape);
    const lines = hasLines ? cutBy(cutLine) : figures.map(() => null);
    const changes = [...shapes, ...lines].filter(Boolean);
    if (!changes.length) return;
    if (this.matrix !== cutter.state.matrix)
      throw new CannotCut('a drawing changes its scale while it is drawn');
    this.setScale();
    this.near = near;
    const shape = figures
      .map((figure, i) => (shapes[i] ? this.write(shapes[i].shape) : this.sourceOf([figure])))
      .filter(Boolean)
      .join(' ');
    const marksInShape = shapes.flatMap(cut => (cut?.shape ? cut.marks : []));
    const outside = this.outside([...new Set(marksInShape)]);
    const fill = operator.endsWith('*') ? 'f*' : 'f';
    const text = [];
    if (isFilled && hasLines && cutter.isSeeThrough)
      text.push(this.shapesWithLines(lines, fill, outside));
    else {
      if (isFilled && shape)
        text.push(outside ? joined(['q', outside, shape, fill, 'Q']) : joined([shape, fill]));
      if (hasLines) text.push(this.drawLines(lines));
    }
    if (clip) text.push(outside, shape || NOTHING, clip.isEvenOdd ? 'W* n' : 'W n');
    for (const { places } of figures) for (const old of places) cutter.replace(old, '');
    if (clip) cutter.replace(clip.place, '');
    cutter.replace(place, joined(text));
    if (isFilled || hasLines)
      cutter.noteGone(
        null,
        changes.flatMap(({ marks }) => marks),
      );
  }

  cutShape = (figure, marks) => {
    const back = inverse(this.matrix);
    return cutShape(figure, marks, place => [...apply(back, place), ...place]);
  };

  /**
   * Clips that leave out some marks. What is left of a shape is closed by straight lines under the marks, so without
   * them it would still paint something there.
   */
  outside(marks) {
    const back = inverse(this.matrix);
    const outline = box => {
      const [first, ...others] = corners(box).map(point => this.numbers(apply(back, point)));
      return first + ' m ' + others.join(' l ') + ' l h';
    };
    return joined(marks.flatMap(mark => [outline(EVERYWHERE), outline(innerBox(mark)), 'W* n']));
  }

  setScale() {
    const [a, b, c, d] = this.matrix;
    this.scale = Math.max(Math.hypot(a, b), Math.hypot(c, d)); // points on the page for a unit of the drawing
    // A hundredth of a point is enough. With more digits one could work out how a curve goes on under the mark.
    this.digits = Math.min(6, Math.max(0, Math.round(2 + Math.log10(this.scale || 1))));
  }

  /* ---------- lines ---------- */

  /** The settings for lines. reach: how far they go beside their middle, in points on the page. */
  lineStyle() {
    const { lineWidth: width, cap, join, miterLimit, dash, matrix } = this.cutter.state;
    const [a, b, c, d] = matrix;
    const reach = (width * Math.max(Math.hypot(a, b), Math.hypot(c, d))) / 2;
    return { width, cap, join, miterLimit, dash, reach };
  }

  /** Instructions that draw what is left of the lines. cuts: what cutLine says about each figure. */
  drawLines(cuts) {
    const { figures, cutter } = this;
    if (!cuts.some(Boolean)) return joined([this.sourceOf(figures), 'S']);
    const style = this.lineStyle();
    const dashed = isDashed(style.dash);
    if (cutter.isSeeThrough && (dashed || style.reach > THIN)) return this.linesAsShapes(style);
    const parts = cuts.flatMap((cut, i) => {
      if (!cut) return [];
      return dashed ? this.cutDashes(figures[i], this.near[i], style.dash) : [cut];
    });
    const untouched = this.sourceOf(figures.filter((_, i) => !cuts[i]));
    const left = parts.flatMap(part => part.left.map(line => this.write(line)));
    const remains = parts.flatMap(part => this.remainsOf(part.hidden, style));
    const text = [];
    if (dashed) {
      if (untouched) text.push(untouched, 'S');
      if (left.length) text.push('q [] 0 d', ...left, 'S Q');
    } else if (untouched || left.length) text.push(untouched, ...left, 'S');
    if (remains.length) text.push(this.fillLikeLines(remains));
    return joined(text);
  }

  /** Every dash of a figure is cut like a line of its own. */
  cutDashes(figure, marks, dash) {
    return this.dashesIn(figure, dash).map(
      line => cutLine(line, marks) || { left: [line], hidden: [] },
    );
  }

  dashesIn(figure, dash) {
    const dashes = dashesOf(this.asLine(figure), dash);
    if (!dashes) throw new CannotCut('a line has too many dashes');
    return dashes;
  }

  asLine(figure) {
    return withoutCurves(figure.isClosed ? closed(figure) : figure);
  }

  /** What shows beside a mark of thick lines whose middle lies under it. */
  remainsOf(hidden, style) {
    if (style.reach <= THIN) return [];
    const overlap = this.cutter.isSeeThrough ? 0 : THIN / this.scale;
    return hidden.flatMap(line =>
      this.cutAll(shapesOf(line, style, { scale: this.scale, ends: line.ends, overlap })),
    );
  }

  /** shapes: lists of corners in the units of the drawing. Returns what lies outside of the marks, as figures. */
  cutAll(shapes) {
    const { marks } = this.cutter.area;
    return shapes.flatMap(corners => {
      const [start, ...others] = corners.map(corner => this.at(corner));
      const shape = { start, pieces: others.map(to => ({ to })), isClosed: true };
      const bounds = boundsOf(shape);
      const cut = this.cutShape(shape, marksNear(bounds, marks));
      return cut ? [cut.shape].filter(Boolean) : [shape];
    });
  }

  /** All lines of the path as one shape, because where a colour lets something through nothing may be painted twice. */
  linesAsShapes(style) {
    const lines = this.figures.flatMap(figure =>
      isDashed(style.dash) ? this.dashesIn(figure, style.dash) : [this.asLine(figure)],
    );
    const shapes = this.cutAll(lines.flatMap(line => shapesOf(line, style, { scale: this.scale })));
    return shapes.length ? this.fillLikeLines(shapes) : '';
  }

  fillLikeLines(shapes) {
    const text = shapes.map(shape => this.write(shape));
    return joined(['q', this.cutter.lineColorForShapes(), ...text, 'f Q']);
  }

  /**
   * A shape with an outline, in a colour that lets something through. One instruction has to paint both, because
   * programs do not agree on how two of them would look. That works when every line that is left starts and ends at
   * the same mark: the shape is then closed by a straight line under this mark, which is not drawn. outside: see
   * outside().
   */
  shapesWithLines(cuts, fill, outside) {
    const { figures } = this;
    const style = this.lineStyle();
    const isSimple = figures.every(
      ({ isClosed }, i) => !cuts[i] || (isClosed && cuts[i].marks.length === 1),
    );
    if (!isSimple || isDashed(style.dash))
      throw new CannotCut('a shape that lets something through has an outline');
    const changed = cuts.filter(Boolean);
    const left = changed.flatMap(cut => cut.left);
    const remains = changed.flatMap(cut => this.remainsOf(cut.hidden, style));
    const areEndsFree = style.cap === 2 || figures.every(({ isClosed }) => isClosed);
    const room = 0.2 / this.scale;
    if (
      remains.length &&
      !(areEndsFree && areUnderSquareEnds(remains, left, style.width / 2, room))
    )
      throw new CannotCut('a shape that lets something through has a thick outline');
    const untouched = this.sourceOf(figures.filter((_, i) => !cuts[i]));
    const path = joined([untouched, ...left.map(line => this.write(line))]);
    const operator = fill.replace('f', 'B');
    if (!path) return '';
    return joined(['q', remains.length && '2 J', outside, path, operator, 'Q']);
  }

  /* ---------- writing ---------- */

  /** Figures as they stand in the content. */
  sourceOf(figures) {
    const { bytes } = this.cutter;
    const text = [];
    for (const { start, places, isUntold, isClosedByPaint } of figures) {
      if (isUntold) text.push(this.numbers(start), 'm');
      for (const place of places) text.push(latin.decode(bytes.subarray(place.start, place.end)));
      if (isClosedByPaint) text.push('h');
    }
    return text.join(' ');
  }

  write(figure) {
    if (!figure) return '';
    const { start, pieces, isClosed } = figure;
    const text = [this.numbers(start) + ' m'];
    pieces.forEach(({ to, bend }, i) => {
      const isWayBack = isClosed && !bend && i === pieces.length - 1 && to === start;
      if (isWayBack) return;
      const points = [...(bend || []), to].map(point => this.numbers(point));
      text.push(points.join(' ') + (bend ? ' c' : ' l'));
    });
    if (isClosed) text.push('h');
    return text.join(' ');
  }

  numbers([x, y]) {
    return +x.toFixed(this.digits) + ' ' + +y.toFixed(this.digits);
  }
}

const joined = parts => parts.filter(Boolean).join(' ');
