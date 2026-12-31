// ToUnicode tables: which text the codes of a font stand for. Programs use them to search and copy.
import { CannotRebuild, Writer, latinBytes } from './font-bytes.js';
import { operands, scan } from './content.js';

const MOST_ENTRIES = 100; // in one block, a rule of the format

const valueOf = bytes => bytes.reduce((value, byte) => value * 256 + byte, 0);

/** Bytes as UTF-16 numbers. Some writers leave out a zero in front. */
function units(bytes) {
  const whole = bytes.length % 2 ? [0, ...bytes] : bytes;
  return Array.from({ length: whole.length / 2 }, (_, i) => whole[i * 2] * 256 + whole[i * 2 + 1]);
}

/** Returns a function from a code to its text, null when the table says nothing about it. */
export function readToUnicode(bytes) {
  const ranges = []; // { first, last, units } or { first, last, list }
  for (const [operator, , start, end] of scan(bytes)) {
    if (operator === 'usecmap')
      throw new CannotRebuild('the table for searching is of a rare kind');
    const size = { endbfchar: 2, endbfrange: 3 }[operator];
    if (!size) continue;
    const values = operands(bytes, start, end);
    for (let i = 0; i + size <= values.length; i += size) {
      const [first, last, target] =
        size === 2 ? [values[i], values[i], values[i + 1]] : values.slice(i);
      if (![first, last].every(value => value instanceof Uint8Array)) throw new CannotRebuild();
      const range = { first: valueOf(first), last: valueOf(last) };
      if (target instanceof Uint8Array) range.units = units(target);
      else if (Array.isArray(target)) range.list = target;
      else continue; // the name of a glyph, which hardly any program understands
      ranges.push(range);
    }
  }
  return code => {
    const range = ranges.findLast(({ first, last }) => code >= first && code <= last);
    if (!range) return null;
    const own = range.list ? range.list[code - range.first] : null;
    if (range.list) return own instanceof Uint8Array ? String.fromCharCode(...units(own)) : null;
    const numbers = [...range.units];
    if (numbers.length) numbers[numbers.length - 1] += code - range.first;
    return String.fromCharCode(...numbers);
  };
}

const hex = (value, digits) => value.toString(16).toUpperCase().padStart(digits, '0');

/** texts: [[code, text]]. size: how many bytes a code has. */
export function writeToUnicode(texts, size) {
  const code = value => '<' + hex(value, size * 2) + '>';
  const lines = [...texts]
    .sort((a, b) => a[0] - b[0])
    .map(([value, text]) => {
      const numbers = Array.from({ length: text.length }, (_, i) => hex(text.charCodeAt(i), 4));
      return code(value) + ' <' + numbers.join('') + '>\n';
    });
  const out = new Writer().add(
    latinBytes(`/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def
/CMapName /Adobe-Identity-UCS def
/CMapType 2 def
1 begincodespacerange
${code(0)} ${code(256 ** size - 1)}
endcodespacerange
`),
  );
  for (let i = 0; i < lines.length; i += MOST_ENTRIES) {
    const block = lines.slice(i, i + MOST_ENTRIES);
    out.add(latinBytes(`${block.length} beginbfchar\n${block.join('')}endbfchar\n`));
  }
  return out
    .add(
      latinBytes(`endcmap
CMapName currentdict /CMap defineresource pop
end
end
`),
    )
    .done();
}
