// Which numbers the letters of a font get. An order that comes from the text would tell what was written first, and
// a gap would tell that a letter is gone. So the numbers follow from the letters that stay, and from nothing else.
import { CannotRebuild } from './font-bytes.js';
import { hasPublicCodes } from './font-encoding.js';

const SPACE = 32;
const FIRST = 33; // the first code of a character with ink, in all public tables
const LAST_BYTE = 255;
const TAB = 9;
const RETURN = 13;

/** Everything that a reader can see of a letter, and what it is when somebody copies it. */
export const identityOf = ({ meaning, width, upright = null, shape }) =>
  JSON.stringify([meaning, width, upright, shape]);

/**
 * letters: those that are shown, see SimpleFont.letter(), and isSpaced: it is somewhere shown with wider spaces.
 * isTelling: the old numbers follow the text, as far as anybody knows.
 * Returns { letters, codes, isRenumbered }: the letters with their new code as `to`, in the order of these codes,
 * and a Map from every old code to the new one.
 */
export function numbersFor(font, letters, isTelling) {
  if (font.size > 1 && letters.some(letter => isFixed(font, letter)))
    throw new CannotRebuild('the spaces are of a rare kind');
  const isRenumbered = needNewNumbers(font, letters, isTelling);
  const list = isRenumbered
    ? counted(font, letters)
    : letters.map(letter => ({ ...letter, from: [letter.code], to: codeThatStays(font, letter) }));
  list.sort((a, b) => a.to - b.to);
  const codes = new Map(list.flatMap(({ from, to }) => from.map(code => [code, to])));
  return { letters: withoutRepeats(list), codes, isRenumbered };
}

/** Programs make only this one code wider, so it has to stay what it is. */
const isFixed = (font, { code, isSpaced }) => isSpaced && font.isSpace(code);

const codeThatStays = (font, letter) => font.codeThatStays?.(letter) ?? letter.code;

/** Two codes can lead to the same number of a letter. */
const withoutRepeats = list => list.filter(({ to }, i) => !i || list[i - 1].to !== to);

/**
 * Numbers that everybody knows stay. So do those that nobody can read, when they have nothing to do with the text:
 * programs guess what such letters mean from their numbers.
 */
function needNewNumbers(font, letters, isTelling) {
  if (!font.canRenumber(letters)) return false;
  if (font.hasPublicNumbers?.() || (font.size === 1 && hasPublicCodes(letters))) return false;
  const unknown = letters.filter(({ meaning }) => meaning === null).length;
  return isTelling || unknown * 2 <= letters.length;
}

/** Letters that are the same get one number together. */
function counted(font, letters) {
  const groups = new Map();
  for (const letter of letters) {
    const isSpace = isFixed(font, letter);
    const key = isSpace + identityOf(letter);
    if (!groups.has(key)) groups.set(key, { ...letter, isSpace, isSpaced: false, from: [] });
    const group = groups.get(key);
    group.from.push(letter.code);
    group.isSpaced ||= letter.isSpaced;
  }
  const sorted = [...groups.values()].sort(compare);
  if (font.size > 1) return withSpaceInPlace(sorted);
  const space =
    sorted.find(({ isSpace }) => isSpace) ??
    sorted.find(({ meaning, isSpaced }) => meaning === ' ' && !isSpaced);
  const others = sorted.filter(letter => letter !== space);
  if (others.length > BYTES.length) throw new CannotRebuild();
  return [...(space ? [{ ...space, to: SPACE }] : []), ...withNumbers(others, BYTES)];
}

/**
 * Some programs take the number 32 for a space, also where it has two bytes, and look for words there. So the space
 * gets it, when there are that many letters.
 */
function withSpaceInPlace(letters) {
  const numbers = letters.map((_, i) => i + 1);
  const space = letters.find(({ meaning }) => meaning === ' ');
  if (!space || letters.length < SPACE) return withNumbers(letters, numbers);
  const others = letters.filter(letter => letter !== space);
  const free = numbers.filter(number => number !== SPACE);
  return [{ ...space, to: SPACE }, ...withNumbers(others, free)];
}

/**
 * Programs that do not know what a letter means take its number for a character. So such letters get numbers that
 * show nothing. Otherwise the dots of Arabic letters would turn into brackets and digits when somebody copies them.
 */
function withNumbers(letters, numbers) {
  const known = letters.filter(({ meaning }) => meaning !== null);
  const unknown = letters.filter(({ meaning }) => meaning === null);
  const silent = numbers.filter(isSilent).slice(0, unknown.length);
  const others = numbers.filter(number => !silent.includes(number));
  const loud = [...known, ...unknown.slice(silent.length)];
  return [
    ...silent.map((to, i) => ({ ...unknown[i], to })),
    ...loud.map((letter, i) => ({ ...letter, to: others[i] })),
  ];
}

/** Control characters, but for tabs and the ends of lines: those would take words apart. */
const isSilent = number => number > 0 && number < SPACE && !(number >= TAB && number <= RETURN);

/** All codes but the space, those for characters with ink first. */
const BYTES = [
  ...Array.from({ length: LAST_BYTE - FIRST + 1 }, (_, i) => FIRST + i),
  ...Array.from({ length: SPACE - 1 }, (_, i) => i + 1),
  0,
];

/** By meaning, then by width and look. Letters without a meaning come last. */
function compare(a, b) {
  if ((a.meaning === null) !== (b.meaning === null)) return a.meaning === null ? 1 : -1;
  if (a.meaning !== b.meaning) return a.meaning < b.meaning ? -1 : 1;
  if (a.width !== b.width) return a.width - b.width;
  const [first, second] = [a, b].map(identityOf);
  return first < second ? -1 : 1;
}
