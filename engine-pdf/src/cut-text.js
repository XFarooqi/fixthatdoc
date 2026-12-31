// Takes the letters under a mark out of the text of a page. Used by cut.js, which reads the instructions.
import { mul, source } from './content.js';
import { hiding, placed } from './boxes.js';
import { NOTHING } from './cut-path.js';
import { CannotCut } from './fonts.js';

const IDENTITY = [1, 0, 0, 1, 0, 0];

/** A space has no ink. */
const isFlat = ([, bottom, , top]) => top - bottom < 0.1;

/** Follows where the text stands, and shortens what shows it. */
export class TextCutter {
  /** cutter: see Cutter in cut.js. Its state changes with q and Q, so it is always read from there. */
  constructor(cutter) {
    this.cutter = cutter;
    this.start();
  }

  start() {
    this.textMatrix = IDENTITY;
    this.lineMatrix = IDENTITY;
    this.moves = []; // instructions that placed the text since the last letters that stayed
    this.hasLostLetters = false; // were letters taken out since then?
    this.clip = { lost: 0, stayed: 0 }; // letters of this text that are a clip for what comes after it
  }

  /** A text without letters is no clip at all, and what was cut out with the letters would be seen as a whole. */
  end({ end }) {
    if (this.hasLostLetters) this.dropMoves();
    if (this.clip.lost && !this.clip.stayed)
      this.cutter.replace({ start: end, end }, NOTHING + ' W n');
    this.start();
  }

  /** place: where the instruction stands. keep: what has to stay of it when it is dropped. */
  moveTo(matrix, place, keep = '') {
    this.lineMatrix = matrix;
    this.textMatrix = matrix;
    if (place) this.moves.push({ place, keep });
  }

  moveBy(x, y, place, keep) {
    this.moveTo(mul([1, 0, 0, 1, x, y], this.lineMatrix), place, keep);
  }

  advance(distance) {
    this.textMatrix = mul([1, 0, 0, 1, distance * this.cutter.state.stretch, 0], this.textMatrix);
  }

  /**
   * When all letters of an instruction go, the instructions that placed them go as well, and the next letters
   * that stay get a placement of their own. Otherwise the file would still tell the width of every single
   * letter, and with the widths one can work out the word.
   */
  dropMoves() {
    for (const { place, keep } of this.moves) this.cutter.replace(place, keep);
    this.moves = [];
    this.hasLostLetters = false;
  }

  /** Instructions that place the text at a position on the current line. */
  placement(textMatrix) {
    const [a, b, , , x, y] = this.lineMatrix;
    const { size, stretch } = this.cutter.state;
    const distance = ((textMatrix[4] - x) * a + (textMatrix[5] - y) * b) / (a * a + b * b);
    const line = this.lineMatrix.map(value => +value.toFixed(5)).join(' ') + ' Tm';
    if (!(Math.abs(distance) > 1e-4) || !size || !stretch) return line;
    return line + ' [' + source((-1000 * distance) / (size * stretch)) + '] TJ';
  }

  /**
   * An instruction that shows text. parts: strings as bytes, and numbers that move the text.
   * spacing: settings that the instruction brings along. startsLine: it goes to the next line first.
   */
  show(parts, place, { spacing = '', startsLine = false } = {}) {
    const from = this.textMatrix;
    const { kept, lost, stayed } = this.sortLetters(parts);
    if (this.cutter.state.textMode >= 4) {
      this.clip.lost += lost;
      this.clip.stayed += stayed;
    }
    if (lost && stayed) this.cutter.checkPattern(this.cutter.state.pattern);
    if (!stayed) {
      if (lost) {
        this.cutter.replace(place, spacing);
        this.hasLostLetters = true;
      }
      return;
    }
    const needsPlace = this.hasLostLetters;
    const before = [spacing];
    if (needsPlace) before.push(this.placement(from));
    else if (startsLine) before.push('T*');
    if (needsPlace) this.dropMoves();
    this.moves = [];
    if (lost || (needsPlace && startsLine))
      this.cutter.replace(place, before.join(' ') + ' ' + source(kept) + ' TJ');
    else if (needsPlace) this.cutter.insertBefore(place, before.join(' '));
  }

  /** Walks over the letters. kept: the parts without the letters under a mark; one number stands for all in a row. */
  sortLetters(parts) {
    const { state, area } = this.cutter;
    const kept = [];
    let lost = 0;
    let stayed = 0;
    const leaveRoom = room => {
      if (typeof kept[kept.length - 1] === 'number') kept[kept.length - 1] += room;
      else kept.push(room);
    };
    for (const part of parts) {
      if (typeof part === 'number') {
        this.advance((-part / 1000) * state.size);
        leaveRoom(part);
        continue;
      }
      if (!(part instanceof Uint8Array) || !part.length) continue;
      if (!state.font) throw new CannotCut('a text has no font');
      let keepFrom = 0;
      const keepUpTo = to => {
        if (to > keepFrom) kept.push(part.subarray(keepFrom, to));
      };
      for (const { from, to, width, isSpace } of state.font(part)) {
        const step = width * state.size + state.charSpace + (isSpace ? state.wordSpace : 0);
        const ink = this.inkOf(width);
        const marks = hiding(ink, area.marks);
        if (marks.length || this.cutter.isOutside(isFlat(ink) ? this.frameOf(width) : ink)) {
          keepUpTo(from);
          keepFrom = to;
          if (state.size) leaveRoom((-1000 * step) / state.size);
          this.cutter.noteGone(ink, marks);
          lost++;
        } else stayed++;
        this.advance(step);
      }
      keepUpTo(part.length);
    }
    return { kept, lost, stayed };
  }

  /** Where the ink of the next letter stands on the page. */
  inkOf(width) {
    return this.cutter.area.inkAt(this.letterMatrix()) || this.frameOf(width);
  }

  /** The place that a font has for the next letter. */
  frameOf(width) {
    return placed(this.letterMatrix(), [0, -0.2, width, 0.7]);
  }

  letterMatrix() {
    const { size, stretch, rise, matrix } = this.cutter.state;
    return mul(mul([size * stretch, 0, 0, size, 0, rise], this.textMatrix), matrix);
  }
}
