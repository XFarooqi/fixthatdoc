// A formula of Word or PowerPoint in one line of text. Brackets keep together what the drawn formula keeps together. Without
// them, the fraction 1/2 before "bh" would become 12bh.
import { at, kid, kids, path } from './xmlzip.js';

/** A formula is read into pieces of text: { x, sup, sub }. */
const piece = (x, look = {}) => ({ x, ...look });
const textOf = pieces => pieces.map(({ x }) => x).join('');

const valueOf = (element, usual) => (element ? (at(element, 'm:val') ?? '') : usual);
const setting = (element, group, name, usual) => valueOf(path(element, group, name), usual);

const partsOf = (element, name) => read(kid(element, name));
const inBrackets = pieces => [piece('('), ...pieces, piece(')')];

/** A fraction stands alone or in brackets, so that it is clear where it begins and ends. */
function fraction(element) {
  const above = partsOf(element, 'num');
  const below = partsOf(element, 'den');
  if (setting(element, 'fPr', 'type') === 'noBar')
    return inBrackets([...above, piece(' over '), ...below]);
  const isLong = pieces => /[^\p{L}\p{N}.,]/u.test(textOf(pieces)) || pieces.length > 1;
  const written = [
    ...(isLong(above) ? inBrackets(above) : above),
    piece('/'),
    ...(isLong(below) ? inBrackets(below) : below),
  ];
  const isAlone = !element.previousElementSibling && !element.nextElementSibling;
  return isAlone ? written : inBrackets(written);
}

/** Digits and signs can be raised or lowered. Anything longer is written as ^(…) or _(…), which stays clear without a shape. */
function shifted(pieces, look, mark) {
  const text = textOf(pieces);
  if (!text) return [];
  const isSimple =
    pieces.every(({ sup, sub }) => !sup && !sub) && /^[+\-−]?[\p{L}\p{N}]{1,3}$/u.test(text);
  return isSimple ? [piece(text, look)] : [piece(mark), ...inBrackets(pieces)];
}

const raised = pieces => shifted(pieces, { sup: true }, '^');
const lowered = pieces => shifted(pieces, { sub: true }, '_');

function root(element) {
  const degree = partsOf(element, 'deg');
  return [...raised(degree), piece('√'), ...inBrackets(partsOf(element, 'e'))];
}

/** Sums and integrals: ∑ (i=1 to 10) x */
function withLimits(element) {
  const sign = setting(element, 'naryPr', 'chr', '∫');
  const [from, to] = [partsOf(element, 'sub'), partsOf(element, 'sup')];
  const limits = to.length ? [...from, piece(' to '), ...to] : from;
  return [
    piece(sign + ' '),
    ...(limits.length ? [...inBrackets(limits), piece(' ')] : []),
    ...partsOf(element, 'e'),
  ];
}

const joined = (lists, separator) =>
  lists.flatMap((pieces, place) => (place ? [piece(separator), ...pieces] : pieces));

const bracketed = element => [
  piece(setting(element, 'dPr', 'begChr', '(')),
  ...joined(kids(element, 'e').map(read), setting(element, 'dPr', 'sepChr', '|')),
  piece(setting(element, 'dPr', 'endChr', ')')),
];

const matrix = element =>
  joined(
    kids(element, 'mr').map(row => joined(kids(row, 'e').map(read), ', ')),
    '; ',
  );

const withLimit = element => [...partsOf(element, 'e'), ...inBrackets(partsOf(element, 'lim'))];

function namedFunction(element) {
  const argument = partsOf(element, 'e');
  const isBracketed = textOf(argument).startsWith('(');
  return [...partsOf(element, 'fName'), ...(isBracketed ? [] : [piece(' ')]), ...argument];
}

/** An accent such as the bar of a mean value follows the letter that it stands on. */
const accented = element => [
  ...partsOf(element, 'e'),
  piece(setting(element, 'accPr', 'chr', '\u0302')),
];

const line = element => (setting(element, 'barPr', 'pos') === 'top' ? '\u0305' : '\u0332');

const PARTS = {
  t: element => [piece(element.textContent)],
  br: () => [piece(' ')],
  f: fraction,
  rad: root,
  nary: withLimits,
  d: bracketed,
  m: matrix,
  eqArr: element => joined(kids(element, 'e').map(read), ' ; '),
  func: namedFunction,
  limLow: withLimit,
  limUpp: withLimit,
  acc: accented,
  bar: element => [...partsOf(element, 'e'), piece(line(element))],
  sSup: element => [...partsOf(element, 'e'), ...raised(partsOf(element, 'sup'))],
  sSub: element => [...partsOf(element, 'e'), ...lowered(partsOf(element, 'sub'))],
  sSubSup: element => [
    ...partsOf(element, 'e'),
    ...lowered(partsOf(element, 'sub')),
    ...raised(partsOf(element, 'sup')),
  ],
  sPre: element => [
    ...raised(partsOf(element, 'sup')),
    ...lowered(partsOf(element, 'sub')),
    ...partsOf(element, 'e'),
  ],
};

function read(element) {
  return kids(element).flatMap(part => PARTS[part.localName]?.(part) ?? read(part));
}

/** The text of a formula element (m:oMath) as pieces: { x, sup, sub }. */
export const formulaPieces = element => read(element).filter(({ x }) => x !== '');
