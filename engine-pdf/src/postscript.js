// The small part of PostScript that PDF files may use for formulas (ISO 32000-1, section 7.10.5). It has no loops, so every
// formula ends.

const DEGREES = 180 / Math.PI;
const MOST_VALUES = 100; // on the stack, as in the standard. "copy" could double them again and again

const unary = calculate => stack => stack.push(calculate(stack.pop()));
const binary = calculate => stack => {
  const second = stack.pop();
  const first = stack.pop();
  stack.push(calculate(first, second));
};
/** For truth values and, bit by bit, for whole numbers. */
const logical = (ofTruths, ofNumbers) =>
  binary((a, b) => (typeof a === 'boolean' ? ofTruths(a, b) : ofNumbers(a, b)));

const OPERATORS = {
  abs: unary(Math.abs),
  add: binary((a, b) => a + b),
  atan: binary((a, b) => (Math.atan2(a, b) * DEGREES + 360) % 360),
  ceiling: unary(Math.ceil),
  cos: unary(angle => Math.cos(angle / DEGREES)),
  cvi: unary(Math.trunc),
  cvr: () => {},
  div: binary((a, b) => a / b),
  exp: binary((a, b) => a ** b),
  floor: unary(Math.floor),
  idiv: binary((a, b) => Math.trunc(a / b)),
  ln: unary(Math.log),
  log: unary(Math.log10),
  mod: binary((a, b) => a % b),
  mul: binary((a, b) => a * b),
  neg: unary(a => -a),
  round: unary(a => Math.floor(a + 0.5)),
  sin: unary(angle => Math.sin(angle / DEGREES)),
  sqrt: unary(Math.sqrt),
  sub: binary((a, b) => a - b),
  truncate: unary(Math.trunc),

  and: logical(
    (a, b) => a && b,
    (a, b) => a & b,
  ),
  or: logical(
    (a, b) => a || b,
    (a, b) => a | b,
  ),
  xor: logical(
    (a, b) => a !== b,
    (a, b) => a ^ b,
  ),
  not: unary(a => (typeof a === 'boolean' ? !a : ~a)),
  bitshift: binary((a, places) => (places < 0 ? a >> -places : a << places)),
  eq: binary((a, b) => a === b),
  ne: binary((a, b) => a !== b),
  gt: binary((a, b) => a > b),
  ge: binary((a, b) => a >= b),
  lt: binary((a, b) => a < b),
  le: binary((a, b) => a <= b),
  true: stack => stack.push(true),
  false: stack => stack.push(false),

  pop: stack => stack.pop(),
  dup: stack => stack.push(stack.at(-1)),
  exch: stack => stack.push(stack.pop(), stack.pop()),
  index: stack => stack.push(stack.at(-1 - stack.pop())),
  copy(stack) {
    const count = stack.pop();
    if (count > 0) stack.push(...stack.slice(-count));
  },
  /** Turns the last `count` values: the last `by` of them come first. */
  roll(stack) {
    const by = stack.pop();
    const count = stack.pop();
    if (!(count > 0)) return;
    const values = stack.splice(-count);
    const first = values.length - (((by % values.length) + values.length) % values.length);
    stack.push(...values.slice(first), ...values.slice(0, first));
  },

  if(stack) {
    const block = stack.pop();
    if (stack.pop()) run(block, stack);
  },
  ifelse(stack) {
    const otherwise = stack.pop();
    const block = stack.pop();
    run(stack.pop() ? block : otherwise, stack);
  },
};

function run(program, stack) {
  for (const step of program) {
    if (typeof step === 'function') step(stack);
    else stack.push(step); // a number, or a block for "if"
    if (stack.length > MOST_VALUES) throw new Error('Formula with too many values');
  }
}

/** The text between { and } as a list of numbers, operators and inner lists. */
function parse(text) {
  const outer = [];
  const open = [outer];
  for (const [word] of text.replace(/%[^\r\n]*/g, ' ').matchAll(/[{}]|[^\s{}]+/g)) {
    if (word === '{') {
      const block = [];
      open.at(-1).push(block);
      open.push(block);
    } else if (word === '}') {
      if (open.length < 2) break;
      open.pop();
    } else if (Object.hasOwn(OPERATORS, word)) open.at(-1).push(OPERATORS[word]);
    else if (Number.isFinite(Number(word))) open.at(-1).push(Number(word));
    else throw new Error('Unknown word in a formula: ' + word);
  }
  const [program] = outer;
  if (!Array.isArray(program)) throw new Error('Formula without a beginning');
  return program;
}

/** A formula as a function from a list of numbers to a list of numbers. */
export function postscript(text) {
  const program = parse(text);
  return inputs => {
    const stack = [...inputs];
    run(program, stack);
    return stack;
  };
}
