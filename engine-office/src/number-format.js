// Which part of an Excel number format is used for a number. SheetJS does the formatting itself, but with conditions such as
// [>=100000] it loses the minus sign or adds one that Excel does not show.

/** The standard palette of Excel. [Color3] in a number format is entry 3 + 7, styles.xml counts from 0. */
export const PALETTE = `
  000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF
  000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF
  800000 008000 000080 808000 800080 008080 C0C0C0 808080
  9999FF 993366 FFFFCC CCFFFF 660066 FF8080 0066CC CCCCFF
  000080 FF00FF FFFF00 00FFFF 800080 800000 008080 0000FF
  00CCFF CCFFFF CCFFCC FFFF99 99CCFF FF99CC CC99FF FFCC99
  3366FF 33CCCC 99CC00 FFCC00 FF9900 FF6600 666699 969696
  003366 339966 003300 333300 993300 993366 333399 333333`
  .trim()
  .split(/\s+/);

const NAMED_COLORS = {
  black: '000000',
  blue: '0000FF',
  cyan: '00FFFF',
  green: '00FF00',
  magenta: 'FF00FF',
  red: 'FF0000',
  white: 'FFFFFF',
  yellow: 'FFFF00',
};

/** Quoted text, a character after a backslash, a space or filler (_ and *), a bracket, or a single character. */
const PARTS = /"[^"]*"?|[\\_*][^]|\[[^\]]*\]|[^]/g;
/** What stands for a digit. In "ss.000" the noughts are parts of a second and belong to a date. */
const HAS_DIGITS = /[#?]|0/;
const PARTS_OF_A_SECOND = /s\.0+/gi;
const FIXED_PART = /^(?:"|[\\_*]|\[)/;
const CONDITION = /^\[(<=|>=|<>|<|>|=)\s*(-?[\d.]+)\]$/;
const HOLDS = {
  '<': (value, limit) => value < limit,
  '<=': (value, limit) => value <= limit,
  '>': (value, limit) => value > limit,
  '>=': (value, limit) => value >= limit,
  '=': (value, limit) => value === limit,
  '<>': (value, limit) => value !== limit,
};

function colorOf(part) {
  const [, name, number] = /^\[(?:([a-z]+)|color\s*(\d+))\]$/i.exec(part) ?? [];
  return number ? PALETTE[Number(number) + 7] : NAMED_COLORS[name?.toLowerCase()];
}

function readSection(parts) {
  const section = { code: '', literal: '', color: undefined, condition: undefined };
  for (const part of parts) {
    const [isCondition, sign, limit] = CONDITION.exec(part) ?? [];
    if (isCondition) {
      section.condition = { sign, limit: Number(limit) };
      continue;
    }
    section.color ??= colorOf(part);
    section.code += part;
    if (!/^[_*[]/.test(part)) section.literal += part.replace(/^\\|"/g, '');
  }
  return section;
}

/** Quotes what is only a text in an unquoted stretch of a format for numbers: "Rs. #,##0", "#,##0/-". General and E+ stay. */
const quoteInNumber = text =>
  text.replace(/General|E[+-]|[a-z]+(?:\.(?![0#?]))?|(?<![0-9#?])\/|\/-?(?![0-9#?-])/gi, found =>
    /^(general|e[+-])$/i.test(found) ? found : `"${found}"`,
  );

/** In a date, a point only belongs to the seconds: "dd.mm.yyyy". */
const quoteInDate = text => text.replace(/\.(?!0)/g, '"."');

function quoteSection(parts) {
  const isFixed = part => FIXED_PART.test(part) && part.length > 1;
  const ownText = parts.filter(part => !isFixed(part)).join('');
  const isNumber = HAS_DIGITS.test(ownText.replace(PARTS_OF_A_SECOND, ''));
  const quote = isNumber ? quoteInNumber : quoteInDate;
  let result = '';
  let open = '';
  for (const part of parts) {
    if (!isFixed(part)) {
      open += part;
      continue;
    }
    result += quote(open) + part;
    open = '';
  }
  return result + quote(open);
}

const quotedFormats = new Map();

/**
 * The same format with all texts in quotes. Excel writes "dd\\.mm\\.yyyy", but many programs write "dd.mm.yyyy", and SheetJS gives
 * up at that. In "AED 0" it even takes the letters for parts of a date.
 */
export function withQuotes(format) {
  if (!quotedFormats.has(format)) {
    const sections = [[]];
    for (const [part] of format.matchAll(PARTS)) {
      if (part === ';') sections.push([]);
      else sections.at(-1).push(part);
    }
    quotedFormats.set(format, sections.map(quoteSection).join(';'));
  }
  return quotedFormats.get(format);
}

const known = new Map();

/** A number format in its sections. A last section with @ is for text and is left out. */
export function readFormat(format) {
  if (known.has(format)) return known.get(format);
  const parts = [[]];
  for (const [part] of format.matchAll(PARTS)) {
    if (part === ';') parts.push([]);
    else parts.at(-1).push(part);
  }
  if (parts.length > 1 && parts.at(-1).includes('@')) parts.pop();
  const sections = parts.slice(0, 3).map(readSection);
  const read = { sections, hasConditions: sections.some(section => section.condition) };
  known.set(format, read);
  return read;
}

const isOnlyNegative = ({ sign, limit }) =>
  (sign === '<' && limit <= 0) || (/^<?=$/.test(sign) && limit < 0);
const takesAllPositive = ({ sign, limit }) => /^>=?$/.test(sign) && limit <= 0;

/**
 * The section that Excel uses for a number: { section, isForNegatives }. A section that is only for negative numbers shows
 * its own minus sign or none, in every other one Excel puts a minus sign before a negative number. There is no section when
 * no condition fits.
 */
export function sectionFor({ sections }, value) {
  const [first, second, third] = sections;
  if (!second) return { section: first, isForNegatives: false };
  const firstCondition = first.condition ?? { sign: third ? '>' : '>=', limit: 0 };
  const isRest = !third && !second.condition;
  const secondCondition = second.condition ?? { sign: '<', limit: 0 };
  const holds = ({ sign, limit }) => HOLDS[sign](value, limit);
  if (holds(firstCondition))
    return { section: first, isForNegatives: isOnlyNegative(firstCondition) };
  if (isRest) return { section: second, isForNegatives: takesAllPositive(firstCondition) };
  if (holds(secondCondition))
    return { section: second, isForNegatives: isOnlyNegative(secondCondition) };
  return { section: third, isForNegatives: false };
}

/** Whether a section shows by itself that a number is negative: -0, (0), 0- */
export const showsMinus = ({ literal }) => /^[^0#?]*[-−(]|[-−]\s*$/.test(literal);
