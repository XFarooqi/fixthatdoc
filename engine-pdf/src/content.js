// Reading the drawing instructions of pages and forms. Tolerant, because many files bend the rules.
const SPACE = new Uint8Array(256);
const DELIMITER = new Uint8Array(256);
for (const code of [0, 9, 10, 12, 13, 32]) SPACE[code] = 1;
for (const char of '()<>[]{}/%') DELIMITER[char.charCodeAt(0)] = 1;

const LINE_FEED = 10;
const RETURN = 13;
const [COMMENT, SLASH, OPEN, CLOSE, LESS, MORE, BACKSLASH, D, E, I] = Array.from(
  '%/()<>\\DEI',
  char => char.charCodeAt(0),
);

export const unescapeName = name =>
  name.replace(/#([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));

/**
 * Yields [operator, operands, start, end] for every instruction. start and end are byte positions of the
 * whole instruction. Numbers and names ('/F1') are given; strings are null and arrays are flattened, use
 * operands() for those. An inline picture is one instruction called BI.
 * remarks: a list that gets the places of all comments, { start, end }.
 */
export function* scan(bytes, remarks = null) {
  const size = bytes.length;
  let at = 0;
  let args = [];
  let start = -1;
  const word = () => {
    let text = '';
    while (at < size && !SPACE[bytes[at]] && !DELIMITER[bytes[at]])
      text += String.fromCharCode(bytes[at++]);
    return text;
  };
  while (at < size) {
    const byte = bytes[at];
    if (SPACE[byte]) {
      at++;
      continue;
    }
    if (byte === COMMENT) {
      const end = endOfLine(bytes, at);
      remarks?.push({ start: at, end });
      at = end;
      continue;
    }
    if (start < 0) start = at;
    if (byte === OPEN) {
      at = Math.min(size, endOfText(bytes, at));
      args.push(null);
      continue;
    }
    if (byte === LESS && bytes[at + 1] === LESS) {
      at += 2;
      args.push('<<');
      continue;
    }
    if (byte === LESS) {
      while (at < size && bytes[at] !== MORE) at++;
      at = Math.min(size, at + 1);
      args.push(null);
      continue;
    }
    if (byte === SLASH) {
      at++;
      args.push('/' + unescapeName(word()));
      continue;
    }
    const text = DELIMITER[byte] ? '' : word();
    if (!text) {
      at++; // brackets do not matter here
      continue;
    }
    if (/^[+-]?[\d.]/.test(text) || text === '-') {
      args.push(parseFloat(text) || 0);
      continue;
    }
    if (text === 'BI') at = endOfPicture(bytes, at);
    yield [text, args, start, at];
    args = [];
    start = -1;
  }
}

function endOfLine(bytes, at) {
  while (at < bytes.length && bytes[at] !== LINE_FEED && bytes[at] !== RETURN) at++;
  return at;
}

/** The position after a text in round brackets that starts at `at`. Infinity when it is never closed. */
export function endOfText(bytes, at) {
  let depth = 0;
  do {
    const byte = bytes[at++];
    if (byte === BACKSLASH) at++;
    else if (byte === OPEN) depth++;
    else if (byte === CLOSE) depth--;
  } while (depth && at < bytes.length);
  return depth ? Infinity : at;
}

/** The position after EI. The data in between can contain anything, so EI only counts when text follows it. */
function endOfPicture(bytes, at) {
  const size = bytes.length;
  const wordAt = (position, first, second) =>
    bytes[position] === first &&
    bytes[position + 1] === second &&
    SPACE[bytes[position - 1]] &&
    (position + 2 >= size || SPACE[bytes[position + 2]]);
  while (at < size && !wordAt(at, I, D)) at++;
  at += 3;
  while (at < size && !(wordAt(at, E, I) && looksLikeText(bytes, at + 2, at + 14))) at++;
  return Math.min(size, at + 2);
}

const looksLikeText = (bytes, from, to) =>
  bytes.subarray(from, to).every(byte => (byte >= 32 && byte <= 126) || SPACE[byte]);

/* ---------- operands as values ---------- */

/**
 * The operands between two positions as values: numbers, names with their slash, Uint8Arrays for strings,
 * arrays, and Maps for dictionaries. Other words, such as the operator, are left out.
 */
export function operands(bytes, from = 0, to = bytes.length) {
  const values = [];
  const open = [{ list: values }]; // the arrays and dictionaries around the current position
  const add = value => open[open.length - 1].list.push(value);
  const close = () => {
    if (open.length < 2) return;
    const { list, isDictionary } = open.pop();
    add(isDictionary ? pairs(list) : list);
  };
  let at = from;
  while (at < to) {
    const char = String.fromCharCode(bytes[at]);
    const doubled = bytes[at + 1] === bytes[at];
    if (char === '%') at = endOfLine(bytes, at);
    else if (char === '(') {
      const end = endOfText(bytes, at);
      add(readText(bytes.subarray(at + 1, end - 1)));
      at = Math.min(to, end);
    } else if (char === '<' && doubled) {
      open.push({ list: [], isDictionary: true });
      at += 2;
    } else if (char === '<') {
      let end = bytes.indexOf(MORE, at);
      if (end < 0) end = to;
      add(readHex(bytes.subarray(at + 1, end)));
      at = end + 1;
    } else if (char === '>') {
      close();
      at += doubled ? 2 : 1;
    } else if (char === '[') {
      open.push({ list: [] });
      at++;
    } else if (char === ']') {
      close();
      at++;
    } else if (SPACE[bytes[at]] || (DELIMITER[bytes[at]] && char !== '/')) at++;
    else {
      const start = at++;
      while (at < to && !SPACE[bytes[at]] && !DELIMITER[bytes[at]]) at++;
      const word = String.fromCharCode(...bytes.subarray(start, at));
      if (char === '/') add(unescapeName(word));
      else if (/^[+-]?[\d.]/.test(word)) add(parseFloat(word) || 0);
      else if (/^(true|false|null)$/.test(word)) add(word);
    }
  }
  while (open.length > 1) close();
  return values;
}

/** The strings between two positions, with their own places: [{ from, to, bytes, isHex }]. */
export function strings(bytes, from = 0, to = bytes.length) {
  const found = [];
  for (let at = from; at < to;) {
    const byte = bytes[at];
    const isHex = byte === LESS && bytes[at + 1] !== LESS;
    let end = at + 1;
    if (byte === COMMENT) end = endOfLine(bytes, at);
    else if (byte === OPEN) end = Math.min(to, endOfText(bytes, at));
    else if (byte === LESS && !isHex) end = at + 2;
    else if (isHex) while (end < to && bytes[end - 1] !== MORE) end++;
    if (byte === OPEN || isHex) {
      const raw = bytes.subarray(at + 1, end - 1);
      found.push({ from: at, to: end, bytes: isHex ? readHex(raw) : readText(raw), isHex });
    }
    at = end;
  }
  return found;
}

function pairs(list) {
  const map = new Map();
  for (let i = 0; i + 1 < list.length; i += 2) map.set(list[i], list[i + 1]);
  return map;
}

const ESCAPES = { n: 10, r: 13, t: 9, b: 8, f: 12 };

/** The bytes that a text in round brackets stands for. */
export function readText(raw) {
  const out = [];
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] !== BACKSLASH) {
      out.push(raw[i]);
      continue;
    }
    const octal = /^[0-7]{1,3}/.exec(String.fromCharCode(...raw.subarray(i + 1, i + 4)));
    if (octal) {
      out.push(parseInt(octal[0], 8) & 255);
      i += octal[0].length;
      continue;
    }
    const next = raw[++i];
    if (next === RETURN && raw[i + 1] === LINE_FEED) i++;
    if (next === undefined || next === RETURN || next === LINE_FEED) continue; // a line that goes on
    out.push(ESCAPES[String.fromCharCode(next)] ?? next);
  }
  return Uint8Array.from(out);
}

export function readHex(raw) {
  const digits = String.fromCharCode(
    ...raw.filter(byte => /[0-9a-f]/i.test(String.fromCharCode(byte))),
  );
  const whole = digits.length % 2 ? digits + '0' : digits;
  return Uint8Array.from(whole.match(/../g) || [], pair => parseInt(pair, 16));
}

/** A value from operands() written as PDF source again. */
export function source(value) {
  if (value instanceof Uint8Array)
    return '<' + Array.from(value, byte => byte.toString(16).padStart(2, '0')).join('') + '>';
  if (Array.isArray(value)) return '[' + value.map(source).join(' ') + ']';
  if (value instanceof Map)
    return '<<' + [...value].map(pair => pair.map(source).join(' ')).join(' ') + '>>';
  if (typeof value === 'number') return String(+value.toFixed(4));
  if (typeof value !== 'string') return String(value); // true, false and null
  if (!value.startsWith('/')) return value;
  const special = /[^!-~]|[#()<>[\]{}/%]/g;
  const hex = char => '#' + char.charCodeAt(0).toString(16).padStart(2, '0');
  return '/' + value.slice(1).replace(special, hex);
}

/* ---------- saved graphics states ---------- */

/**
 * Pages are drawn between q and Q when something is added to them. That only works when their own q and Q
 * match. A Q without a q does nothing in a viewer, but would end our q too early, so it is cut out; missing
 * ones are added at the end. Returns the bytes as they are when nothing is wrong.
 */
export function balanced(bytes) {
  const stray = [];
  let depth = 0;
  for (const [operator, , start, end] of scan(bytes)) {
    if (operator === 'q') depth++;
    else if (operator === 'Q' && depth) depth--;
    else if (operator === 'Q') stray.push({ start, end, text: '' });
  }
  if (!stray.length && !depth) return bytes;
  return replaceParts(bytes, [
    ...stray,
    { start: bytes.length, end: bytes.length, text: 'Q '.repeat(depth) },
  ]);
}

/** Some pieces of bytes as one. */
export function joined(pieces) {
  const out = new Uint8Array(pieces.reduce((sum, piece) => sum + piece.length, 0));
  let position = 0;
  for (const piece of pieces) {
    out.set(piece, position);
    position += piece.length;
  }
  return out;
}

/** A copy of the bytes with some parts replaced by other instructions, as text or as bytes: [{ start, end, text }] */
export function replaceParts(bytes, parts) {
  const encoder = new TextEncoder();
  const pieces = [];
  let at = 0;
  for (const { start, end, text } of [...parts].sort((a, b) => a.start - b.start)) {
    const isBytes = text instanceof Uint8Array;
    pieces.push(bytes.subarray(at, start), isBytes ? text : encoder.encode(' ' + text + ' '));
    at = end;
  }
  pieces.push(bytes.subarray(at));
  return joined(pieces);
}

/* ---------- places ---------- */

/** Matrix product: first `m`, then `n`. */
export const mul = (m, n) => [
  m[0] * n[0] + m[1] * n[2],
  m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2],
  m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4],
  m[4] * n[1] + m[5] * n[3] + n[5],
];
