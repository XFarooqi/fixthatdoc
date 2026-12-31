// Reading order of a line. A PDF places words from left to right, whatever the language is. An Urdu or Arabic line is read
// from right to left, but the numbers and Latin words in it from left to right. A sign such as "%" or "+" can stand on
// either side of its number, depending on the program that made the PDF.
import { hasRTL, isUrdu } from './writing.js';

// The digits of the Arabic script and the signs inside numbers lie between its letters, but ۱۲۵ is written like 125.
const NUMBER_SIGNS = /[\u0660-\u066c\u06f0-\u06f9]/g;

/** Is this text read from right to left? */
export const isRtlText = text => hasRTL(text.replace(NUMBER_SIGNS, ''));

const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;
const PRICE_MARK = /^\/[-=]$/; // "1,25,000/-" and "1,25,000/=", the usual way to write an amount in Pakistan
const FOLLOWS_NUMBER = /[%\u066a\u2030°]/;
const LEADS_NUMBER = /[-+#$£€₨\u2212\u2116]/;
const MIRROR = { '(': ')', ')': '(', '[': ']', ']': '[', '{': '}', '}': '{', '«': '»', '»': '«' };

/** What is between two neighbours of a line: the gap in letter sizes, and whether a space sign stands there. */
export function gapBetween(before, item) {
  const right = before.x + before.w;
  const size = Math.min(item.size, before.size);
  const isBetween = place => place > right - size * 0.1;
  const hasSign = isBetween(item.spaceAt);
  return {
    gap: (item.x - right) / size,
    hasSign,
    isBreak: hasSign && item.startsLine,
    isDrawnApart: isBetween(item.apartFrom),
  };
}

const textOf = characters => characters.map(c => c.text).join('');

/**
 * Items that touch each other, from left to right. A right-to-left word is a group of its own.
 * `apart`: there is a space between this group and the one on its left.
 */
function groupsOf(items) {
  const hasSpaces = items.some(item => item.spaceAt !== undefined);
  const groups = [];
  items.forEach((item, i) => {
    const { gap, hasSign, isDrawnApart } = i ? gapBetween(items[i - 1], item) : {};
    const rtl = Boolean(item.img) || isRtlText(item.str);
    const last = groups[groups.length - 1];
    // Letters of one Arabic word can stand apart a little. Chromium leaves out the space signs between numbers.
    const wide = hasSpaces && rtl && last?.rtl ? 0.24 : 0.13;
    const apart = Boolean(hasSign || isDrawnApart || gap > wide);
    if (last && !apart && !rtl && !last.rtl) last.characters.push(...charactersOf(item));
    else
      groups.push({
        rtl,
        apart,
        characters: rtl ? [{ text: item.str, item }] : charactersOf(item),
      });
  });
  return groups;
}
const charactersOf = item => [...item.str].map(text => ({ text, item }));

/** Moves the signs that belong to a number or Latin word from `left` and `right` (nearest first) to where they are read. */
function takeSigns({ left, right, isNumber, isLabel, leftIsFree, rightIsFree }) {
  const before = [];
  const after = [];
  for (const side of [left, right]) {
    if (PRICE_MARK.test(textOf(side.slice(0, 2)))) after.push(...side.splice(0, 2));
    while (isNumber && side.length) {
      const sign = side[0].text;
      const joinsWord = side === left ? !leftIsFree : !rightIsFree; // the hyphen in "19-کا"
      if (FOLLOWS_NUMBER.test(sign) || (isLabel && /[-.)]/.test(sign))) after.push(side.shift());
      else if (LEADS_NUMBER.test(sign) && !joinsWord) before.unshift(side.shift());
      else break;
    }
  }
  while (right.length && rightIsFree && /[.,;!?]/.test(right[0].text)) after.push(right.shift());
  return { before, after };
}

/** Cuts a group into units that move as a whole: signs, the number or word itself, signs. */
function unitsOf(group, position) {
  const { characters, apart, rtl } = group;
  if (rtl) return [{ kind: 'rtl', characters, apart }];
  const from = characters.findIndex(c => LETTER_OR_DIGIT.test(c.text));
  if (from < 0)
    return characters.map((c, i) => ({ kind: 'sign', characters: [c], apart: apart && !i }));
  const to = characters.findLastIndex(c => LETTER_OR_DIGIT.test(c.text)) + 1;
  const left = characters.slice(0, from).reverse();
  const core = characters.slice(from, to);
  const right = characters.slice(to);
  const isNumber = !/\p{L}/u.test(textOf(core));
  const isLabel = isNumber && position.isFirst && !position.isLast && core.length <= 3;
  const { before, after } = takeSigns({ left, right, isNumber, isLabel, ...position });
  const units = [
    ...left.reverse().map(c => ({ kind: 'sign', characters: [c] })),
    { kind: isNumber ? 'number' : 'latin', characters: [...before, ...core, ...after] },
    ...right.map(c => ({ kind: 'sign', characters: [c] })),
  ];
  units.forEach((unit, i) => (unit.apart = apart && !i));
  return units;
}

/** Stretches [from, to] of units without right-to-left words. */
function* otherStretches(units) {
  for (let from = 0; from < units.length; from++) {
    if (units[from].kind === 'rtl') continue;
    let to = from;
    while (units[to + 1] && units[to + 1].kind !== 'rtl') to++;
    yield [from, to];
    from = to;
  }
}

/** Parts of a right-to-left line that are read from left to right: "ABC Traders (Pvt) Ltd.", "0300 1234567". */
function leftToRightParts(units) {
  const parts = [];
  for (let [from, to] of otherStretches(units)) {
    while (units[from]?.kind === 'sign' && from < to) from++;
    while (units[to].kind === 'sign' && to > from) to--;
    const inside = units.slice(from, to + 1);
    const phone = /^[+0\u0660\u06f0]/;
    const isPhone =
      inside.length > 1 &&
      inside.every(unit => unit.kind === 'number') &&
      inside.filter(unit => phone.test(textOf(unit.characters))).length === 1 &&
      phone.test(textOf(inside[0].characters));
    if (isPhone || inside.some(unit => unit.kind === 'latin')) parts.push([from, to]);
  }
  return parts;
}

/** Some PDFs name a bracket as it looks, others as it was typed. It opens when it touches only the word after it. */
function turnBrackets(order, units) {
  const brackets = order.filter(({ unit, kept }) => !kept && MIRROR[textOf(unit.characters)]);
  const opens = text => '([{«'.includes(text);
  let turned = null;
  for (const { unit, at } of brackets) {
    const touchesNext = at > 0 && !unit.apart;
    const touchesPrevious = at < units.length - 1 && !units[at + 1].apart;
    if (touchesNext !== touchesPrevious) turned = opens(textOf(unit.characters)) !== touchesNext;
    unit.turn = touchesNext === touchesPrevious ? null : turned;
  }
  turned ??= brackets.length > 1 && !opens(textOf(brackets[0].unit.characters));
  for (const { unit } of brackets)
    if (unit.turn ?? turned)
      unit.characters = unit.characters.map(c => ({ ...c, text: MIRROR[c.text] }));
}

function readRtl(items) {
  const groups = groupsOf(items);
  const units = groups.flatMap((group, i) =>
    unitsOf(group, {
      isFirst: i === groups.length - 1,
      isLast: i === 0,
      leftIsFree: i === 0 || group.apart,
      rightIsFree: i === groups.length - 1 || groups[i + 1].apart,
    }),
  );
  const parts = leftToRightParts(units);
  const order = [];
  for (let at = units.length - 1; at >= 0; at--) {
    const spaceBefore = at < units.length - 1 && units[at + 1].apart;
    const part = parts.find(([, to]) => to === at);
    if (!part) {
      order.push({ unit: units[at], at, space: spaceBefore });
      continue;
    }
    const [from, to] = part;
    for (let i = from; i <= to; i++)
      order.push({
        unit: units[i],
        at: i,
        kept: true,
        space: i === from ? spaceBefore : units[i].apart,
      });
    at = from;
  }
  turnBrackets(order, units);
  return order.flatMap(({ unit, space }) =>
    unit.characters.map((c, i) => ({ ...c, space: space && !i })),
  );
}

/**
 * Some programs leave a space sign hidden under the next letter: "sev eral". It does not count in a line whose other
 * spaces are wide. In a squeezed line all of them can be that narrow.
 */
function spaceRule(items) {
  const gaps = items
    .slice(1)
    .map((item, i) => gapBetween(items[i], item))
    .filter(({ hasSign }) => hasSign)
    .map(({ gap }) => gap)
    .sort((a, b) => a - b);
  const least = gaps[gaps.length >> 1] > 0.23 ? 0 : -Infinity;
  return ({ gap, hasSign, isBreak }) => isBreak || gap > 0.13 || (hasSign && gap > least);
}

/** The other way round: right-to-left words inside a line that is read from left to right. */
function readLtr(items) {
  const pieces = [];
  const isSpace = spaceRule(items);
  const isLatin = item => /\p{L}/u.test(item.str) && !isRtlText(item.str);
  for (let i = 0; i < items.length; i++) {
    const space = i > 0 && isSpace(gapBetween(items[i - 1], items[i]));
    if (!isRtlText(items[i].str)) {
      pieces.push({ text: items[i].str, item: items[i], space });
      continue;
    }
    let end = i;
    for (let j = i + 1; j < items.length && !isLatin(items[j]); j++)
      if (isRtlText(items[j].str)) end = j;
    const [first, ...rest] = readRtl(items.slice(i, end + 1));
    pieces.push({ ...first, space }, ...rest);
    i = end;
  }
  return pieces;
}

/** Arabic and Urdu digits share most of their shapes, so a PDF can mix the two sets in one number: ۲۰۲٦. */
function useOneSetOfDigits(pieces) {
  const text = pieces.map(piece => piece.text).join('');
  if (!/[\u0660-\u0669]/.test(text)) return;
  const hasUrduDigits = /[\u06f0-\u06f9]/.test(text);
  const isUrduText = isUrdu(text) || /[\u06f4-\u06f6]/.test(text); // only 4, 5 and 6 differ
  if (!isUrduText && !hasUrduDigits) return;
  const toUrdu = isUrduText || !/\p{L}/u.test(text);
  const zero = toUrdu ? 0x6f0 : 0x660;
  for (const piece of pieces)
    piece.text = piece.text.replace(/[\u0660-\u0669\u06f0-\u06f9]/g, digit =>
      String.fromCharCode(zero + (digit.charCodeAt(0) & 15)),
    );
}

/**
 * The items of a line (sorted from left to right) in reading order, as { text, item, space }.
 * `space`: a space belongs before this piece. An item can come in several pieces, because signs move around numbers.
 */
export function readingOrder(items, rtl) {
  const pieces = rtl ? readRtl(items) : readLtr(items);
  const joined = [];
  for (const piece of pieces) {
    const last = joined[joined.length - 1];
    if (last && last.item === piece.item && !piece.space) last.text += piece.text;
    else joined.push({ ...piece });
  }
  useOneSetOfDigits(joined);
  return joined;
}
