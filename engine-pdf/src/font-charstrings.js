// Type 2 charstrings: the drawing instructions of the letters in CFF fonts, see Adobe's Technical Note 5177.
// Letters share pieces of their drawing. A piece that only a removed letter used would point at that letter, so
// each drawing is written out in full here.
import { CannotRebuild, Reader, Writer } from './font-bytes.js';

const DEEPEST = 10; // pieces inside pieces, as in the note
const END = 14;
const ESCAPE = 12;
const DIVIDE = 12;

/** How many numbers stand in front of an instruction that starts a drawing. One more is the width. */
const MOVES = { 21: 2, 22: 1, 4: 1 };
const STEMS = [1, 3, 18, 23];
const MASKS = [19, 20];

/**
 * The drawing of a letter without calls of shared pieces. font: { globals, locals, usual, nominal }, the shared
 * pieces and the two numbers from which widths are counted. Returns
 *   width
 *   code     the instructions without the width
 *   box      around all points, or null
 *   accents  the codes of the two letters that it is put together from, or null
 *   shift    how far the second of them is moved
 */
export const flatten = (code, font) => new Flattener(font).flatten(code);

class Flattener {
  constructor(font) {
    this.font = font;
    this.out = new Writer();
    this.stack = []; // numbers: { value, bytes }
    this.width = null;
    this.stems = 0;
    this.pen = new Pen();
    this.accents = null;
  }

  flatten(code) {
    if (!this.run(code, 0)) this.end();
    return {
      width: this.width,
      code: this.out.done(),
      box: this.pen.box,
      accents: this.accents,
      shift: this.shift,
    };
  }

  /** Returns true when the drawing has come to its end. */
  run(code, depth) {
    if (depth > DEEPEST) throw new CannotRebuild();
    const reader = new Reader(code);
    while (reader.at < code.length) {
      const from = reader.at;
      const first = reader.u8();
      if (first >= 32 || first === 28) {
        const value = readNumber(first, reader);
        this.stack.push({ value, bytes: code.subarray(from, reader.at) });
      } else if (first === 11) return false;
      else if (first === 10 || first === 29) {
        const pieces = first === 10 ? this.font.locals : this.font.globals;
        if (this.run(this.called(pieces), depth + 1)) return true;
      } else if (first === END) {
        this.end();
        return true;
      } else if (first === ESCAPE) this.escape(reader.u8());
      else this.draw(first, reader);
    }
    return false;
  }

  called(pieces) {
    const count = pieces?.count ?? 0;
    const bias = count < 1240 ? 107 : count < 33900 ? 1131 : 32768;
    const number = this.stack.pop()?.value + bias;
    if (!Number.isInteger(number) || number < 0 || number >= count) throw new CannotRebuild();
    return pieces.at(number);
  }

  /** The first instruction can have the width in front of its own numbers. */
  takeWidth(isThere) {
    if (this.width !== null) return;
    this.width = isThere ? this.font.nominal + this.stack.shift().value : this.font.usual;
  }

  write(...instruction) {
    for (const { bytes } of this.stack) this.out.add(bytes);
    this.out.add(instruction);
    this.stack = [];
  }

  end() {
    const count = this.stack.length;
    this.takeWidth(count === 1 || count === 5);
    if (this.stack.length === 4) {
      const [dx, dy, ...codes] = this.stack.map(({ value }) => value);
      this.accents = codes;
      this.shift = [dx, dy];
    } else if (this.stack.length) throw new CannotRebuild();
    this.write(END);
  }

  escape(second) {
    if (second === DIVIDE) {
      const [a, b] = this.stack.splice(-2);
      if (!b?.value) throw new CannotRebuild();
      const bytes = [...a.bytes, ...b.bytes, ESCAPE, DIVIDE];
      this.stack.push({ value: a.value / b.value, bytes });
      return;
    }
    const flex = FLEXES[second];
    const values = this.stack.map(({ value }) => value);
    if (!flex || values.length !== flex.count) throw new CannotRebuild();
    for (const curve of flex.curves(values)) this.pen.curve(...curve);
    this.write(ESCAPE, second);
  }

  draw(instruction, reader) {
    const { stack } = this;
    if (MASKS.includes(instruction) || STEMS.includes(instruction)) {
      this.takeWidth(stack.length % 2 === 1);
      this.stems += this.stack.length / 2;
      this.write(instruction);
      if (MASKS.includes(instruction)) this.out.add(reader.take(Math.ceil(this.stems / 8)));
      return;
    }
    if (MOVES[instruction]) {
      this.takeWidth(stack.length > MOVES[instruction]);
      if (stack.length !== MOVES[instruction]) throw new CannotRebuild();
    }
    const path = PATHS[instruction];
    if (!path || !stack.length) throw new CannotRebuild();
    path(
      this.pen,
      stack.map(({ value }) => value),
    );
    this.write(instruction);
  }
}

function readNumber(first, reader) {
  if (first === 28) return reader.i16();
  if (first < 247) return first - 139;
  if (first < 251) return (first - 247) * 256 + reader.u8() + 108;
  if (first < 255) return -(first - 251) * 256 - reader.u8() - 108;
  return (reader.u32() | 0) / 65536;
}

/** Follows a drawing, to know how much room it takes. */
export class Pen {
  x = 0;
  y = 0;
  box = null;

  move(dx, dy) {
    this.x += dx;
    this.y += dy;
  }

  mark() {
    const { x, y } = this;
    const [left, bottom, right, top] = this.box || [x, y, x, y];
    this.box = [Math.min(left, x), Math.min(bottom, y), Math.max(right, x), Math.max(top, y)];
  }

  line(dx, dy) {
    this.mark();
    this.move(dx, dy);
    this.mark();
  }

  curve(...steps) {
    for (let i = 0; i < 6; i += 2) this.line(steps[i], steps[i + 1]);
  }
}

/** Numbers in groups of `size`. What is left over does not belong to a complete instruction. */
function groupsOf(size, values) {
  if (values.length % size) throw new CannotRebuild();
  return Array.from({ length: values.length / size }, (_, i) =>
    values.slice(i * size, (i + 1) * size),
  );
}

const lines = (pen, values) => groupsOf(2, values).forEach(step => pen.line(...step));
const curves = (pen, values) => groupsOf(6, values).forEach(steps => pen.curve(...steps));

/** Lines that go sideways and up in turns. */
const straight = isSideways => (pen, values) =>
  values.forEach((step, i) =>
    (i % 2 === 0) === isSideways ? pen.line(step, 0) : pen.line(0, step),
  );

/** Curves that begin sideways and end upwards, and the other way round, in turns. */
const turning = isSideways => (pen, values) => {
  const extra = values.length % 4 === 1 ? values.pop() : 0;
  const groups = groupsOf(4, values);
  groups.forEach(([a, b, c, d], i) => {
    const last = i === groups.length - 1 ? extra : 0;
    if ((i % 2 === 0) === isSideways) pen.curve(a, 0, b, c, last, d);
    else pen.curve(0, a, b, c, d, last);
  });
};

const PATHS = {
  21: (pen, [dx, dy]) => pen.move(dx, dy),
  22: (pen, [dx]) => pen.move(dx, 0),
  4: (pen, [dy]) => pen.move(0, dy),
  5: lines,
  6: straight(true),
  7: straight(false),
  8: curves,
  24(pen, values) {
    curves(pen, values.slice(0, -2));
    lines(pen, values.slice(-2));
  },
  25(pen, values) {
    lines(pen, values.slice(0, -6));
    curves(pen, values.slice(-6));
  },
  26(pen, values) {
    let side = values.length % 4 === 1 ? values.shift() : 0;
    for (const [a, b, c, d] of groupsOf(4, values)) {
      pen.curve(side, a, b, c, 0, d);
      side = 0;
    }
  },
  27(pen, values) {
    let rise = values.length % 4 === 1 ? values.shift() : 0;
    for (const [a, b, c, d] of groupsOf(4, values)) {
      pen.curve(a, rise, b, c, d, 0);
      rise = 0;
    }
  },
  30: turning(false),
  31: turning(true),
};

/** Two shallow curves that become a line at small sizes. */
const FLEXES = {
  34: {
    count: 7,
    curves: ([a, b, c, d, e, f, g]) => [
      [a, 0, b, c, d, 0],
      [e, 0, f, -c, g, 0],
    ],
  },
  35: { count: 13, curves: values => [values.slice(0, 6), values.slice(6, 12)] },
  36: {
    count: 9,
    curves: ([a, b, c, d, e, f, g, h, i]) => [
      [a, b, c, d, e, 0],
      [f, 0, g, h, i, -(b + d + h)],
    ],
  },
  37: {
    count: 11,
    curves(values) {
      const sum = side => [0, 2, 4, 6, 8].reduce((all, i) => all + values[i + side], 0);
      const [dx, dy] = [sum(0), sum(1)];
      const end = Math.abs(dx) > Math.abs(dy) ? [values[10], -dy] : [-dx, values[10]];
      return [values.slice(0, 6), [...values.slice(6, 10), ...end]];
    },
  },
};
