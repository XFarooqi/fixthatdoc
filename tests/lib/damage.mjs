// Damages files in many ways. The same seed always gives the same damage.
import { zipEntries, zipOf } from './zip.mjs';

/** Random numbers from a seed. */
function dice(seed) {
  let state = Math.imul(seed + 1, 0x9e3779b1) >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let bits = Math.imul(state ^ (state >>> 15), state | 1);
    bits ^= bits + Math.imul(bits ^ (bits >>> 7), bits | 61);
    return ((bits ^ (bits >>> 14)) >>> 0) / 2 ** 32;
  };
  const between = (low, high) => low + Math.floor(next() * (high - low + 1));
  return { between, pick: list => list[between(0, list.length - 1)] };
}

/* ---------- bytes ---------- */

/** Changes a part of a copy of the file. change gets the part. */
function changed(file, { between, pick }, lengths, change) {
  const copy = Buffer.from(file);
  const from = between(4, copy.length - 1);
  change(copy.subarray(from, from + pick(lengths)));
  return copy;
}

const BYTES = {
  'the end is missing': (file, { between }) => file.subarray(0, between(1, file.length - 1)),
  'the last bytes are missing': (file, { between }) =>
    file.subarray(0, Math.max(1, file.length - between(1, 200))),
  'the start is missing': (file, { between }) => file.subarray(between(1, 100)),
  'a part is empty': (file, random) =>
    changed(file, random, [4, 60, 1000], part => part.fill(random.pick([0, 255]))),
  'a part is noise': (file, random) =>
    changed(file, random, [1, 16, 300], part => part.set(part.map(() => random.between(0, 255)))),
  'a part is missing': (file, { between, pick }) => {
    const from = between(4, file.length - 1);
    return Buffer.concat([file.subarray(0, from), file.subarray(from + pick([1, 10, 500]))]);
  },
  'a part is there twice': (file, { between, pick }) => {
    const from = between(0, file.length - 1);
    return Buffer.concat([file.subarray(0, from + pick([10, 500])), file.subarray(from)]);
  },
};

/* ---------- text ---------- */

/** Replaces one of the matches. */
function replaceOne(text, pattern, { pick }, replacement) {
  const matches = [...text.matchAll(pattern)];
  if (!matches.length) return text;
  const { 0: match, index } = pick(matches);
  return text.slice(0, index) + replacement(match) + text.slice(index + match.length);
}

const ODD_VALUES = ['0', '-1', '99999999999', '2147483648', '0.0000001', 'NaN', '', 'x'];

const XML = {
  'an odd value': (text, random) =>
    replaceOne(text, /"[^"<>]*"/g, random, () => '"' + random.pick(ODD_VALUES) + '"'),
  'odd content': (text, random) =>
    replaceOne(text, />[^<>]+</g, random, () => '>' + random.pick(ODD_VALUES) + '<'),
  'a tag is missing': (text, random) => replaceOne(text, /<[^<>]+>/g, random, () => ''),
  'a small element is missing': (text, random) =>
    replaceOne(text, /<(\S+)[^<>]*>[^<>]*<\/\1>/g, random, () => ''),
  'a small element is there many times': (text, random) =>
    replaceOne(text, /<(\S+)[^<>]*>[^<>]*<\/\1>/g, random, element => element.repeat(500)),
  'an element in itself': (text, random) =>
    replaceOne(text, /<(\S+)[^<>]*>[^<>]*<\/\1>/g, random, element => {
      const [start] = element.match(/^<[^<>]*>/);
      const [end] = element.match(/<[^<>]*>$/);
      return start.repeat(300) + element + end.repeat(300);
    }),
};

const PDF = {
  'an odd number': (text, random) =>
    replaceOne(text, /(?<=[ [])\d+(?=[ \]\n])/g, random, () => random.pick(ODD_VALUES)),
  'a wrong reference': (text, random) =>
    replaceOne(text, /\d+ 0 R/g, random, () => random.pick(['1 0 R', '2 0 R', '99 0 R', 'null'])),
  'another name': (text, random) =>
    replaceOne(text, /\/[A-Z]\w*/g, random, () => random.pick(['/X', '/Page', '/Kids', '/'])),
  'a line is missing': (text, random) => replaceOne(text, /\n[^\n]*(?=\n)/g, random, () => ''),
  'a line is there many times': (text, random) =>
    replaceOne(text, /\n[^\n]*(?=\n)/g, random, line => line.repeat(500)),
  'a bracket is missing': (text, random) => replaceOne(text, /<<|>>|\[|\]/g, random, () => ''),
};

/** Damage to a text. All bytes come back as they were, apart from the damage. */
const inText = (kinds, encoding) => (file, random) => {
  const kind = random.pick(Object.keys(kinds));
  return [Buffer.from(kinds[kind](file.toString(encoding), random), encoding), kind];
};

/* ---------- files ---------- */

const inBytes = inText(
  Object.fromEntries(
    Object.entries(BYTES).map(([kind, change]) => [
      kind,
      (text, random) => change(Buffer.from(text, 'latin1'), random).toString('latin1'),
    ]),
  ),
  'latin1',
);
const inXml = inText(XML, 'utf8');
const inPdf = inText(PDF, 'latin1');

/** Damage to one of the files in a ZIP file, as in DOCX, XLSX and PPTX. */
function inZip(file, random) {
  const entries = zipEntries(file);
  const at = random.between(0, entries.length - 1);
  const { name, data } = entries[at];
  if (random.between(1, 8) === 1) return [zipOf(entries.toSpliced(at, 1)), name + ' is missing'];
  const damage = /\.(xml|rels)$/.test(name) ? inXml : inBytes;
  const [bad, kind] = damage(data, random);
  return [zipOf(entries.with(at, { name, data: bad })), name + ': ' + kind];
}

const INSIDE = { docx: inZip, xlsx: inZip, pptx: inZip, pdf: inPdf, html: inXml, svg: inXml };

/** Returns { file, damage }: the damaged file, and in words what was done to it. */
export function damaged(file, kind, seed) {
  const random = dice(seed);
  const inside = INSIDE[kind];
  const [bad, damage] = (inside && random.between(1, 4) > 1 ? inside : inBytes)(file, random);
  return { file: bad, damage };
}
