// Finds words the way a reader would. The same word can be stored in many ways, above all in Urdu and Arabic, and
// numbers are written with and without dashes. The PDFium worker and the engine both search with this file.

/* ---------- one spelling for all variants of a letter ---------- */

/** Joiners, direction marks, soft hyphens and the vowel marks of Urdu, Arabic and Hebrew: a reader does not type them. */
const DROPPED =
  /[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff\u0640]|[\u0591-\u05bd\u05bf-\u05c7\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06dc\u06df-\u06e8\u06ea-\u06ed\u08d3-\u08ff\ufe70-\ufe7f]/;

/** Accents that were taken off their letters. They only count when the user wants exactly what was typed. */
const ACCENT = /[\u0300-\u036f]/;
/** Letters with a stroke or stuck together: Unicode does not take them apart. */
const PLAIN = { ø: 'o', đ: 'd', ł: 'l', ħ: 'h', ŧ: 't', æ: 'ae', œ: 'oe' };

/** Each line: the letter that is kept, then the ones that count as the same. */
const SAME = new Map(
  [
    'ی يىېۍ', // Arabic and Urdu keyboards have different ones
    'ک كڪ',
    'ہ هھەةۃ',
    'ا ٱ',
    "' \u2018\u2019\u201a\u201b\u2032`\u00b4\u02b9\u02bb\u02bc\u02bd",
    '" \u201c\u201d\u201e\u201f\u2033\u00ab\u00bb',
    '- \u2010\u2011\u2012\u2013\u2014\u2015\u2212',
    '. ۔٫',
    ', ،٬',
    '; ؛',
    '? ؟',
  ].flatMap(line => {
    const [kept, ...others] = line.replace(' ', '');
    return others.map(other => [other, kept]);
  }),
);
for (let digit = 0; digit < 10; digit++)
  for (const zero of [0x0660, 0x06f0]) SAME.set(String.fromCodePoint(zero + digit), String(digit));

const foldedLetters = [new Map(), new Map()];

function foldLetter(letter, keepCase) {
  const known = foldedLetters[keepCase ? 1 : 0];
  let folded = known.get(letter);
  if (folded === undefined) {
    folded = '';
    const parts = SAME.get(letter) ?? letter.normalize('NFKD'); // Unicode takes some apostrophes apart, too
    for (const part of parts)
      if (!DROPPED.test(part) && (keepCase || !ACCENT.test(part))) folded += SAME.get(part) ?? part;
    if (!keepCase) folded = withoutCase(folded);
    known.set(letter, folded);
  }
  return folded;
}

/** Some small letters have the same capital, such as ı and i or both kinds of sigma, and the capital of ß is SS. */
function withoutCase(letters) {
  const small = letters.toLowerCase().toUpperCase().toLowerCase();
  return [...small].map(letter => PLAIN[letter] ?? (ACCENT.test(letter) ? '' : letter)).join('');
}

/** The text in one spelling. from and to tell which part of the original each folded character comes from. */
export function fold(text, keepCase = false) {
  const from = [];
  const to = [];
  let folded = '';
  let at = 0;
  for (const letter of text) {
    const part = foldLetter(letter, keepCase);
    for (let i = 0; i < part.length; i++) {
      from.push(at);
      to.push(at + letter.length);
    }
    folded += part;
    at += letter.length;
  }
  from.push(at);
  return { folded, from, to };
}

/* ---------- words ---------- */

const WORD = /[\p{L}\p{N}]/u;
const DIGIT = /\d/;
const BETWEEN_WORDS = '([\\s_.\\-/]*)'; // "Ali Raza" is also found in "ali.raza@", "Ali_Raza" and "AliRaza"
const BETWEEN_ANY_WORDS = '([^\\p{L}\\p{N}]{0,6})'; // the comma or colon of a line, too
const BETWEEN_DIGITS = '(?:[-./ ]{0,3}|[-./]?\\s*\\n\\s*)';
const WORD_BREAK = '(?:[-\\u0002\\ufffe]\\s*\\n\\s*)?'; // a word that goes on in the next line
const LINE_BREAK = '(?:[-\\u0002\\ufffe]?\\s*\\n\\s*)?'; // addresses and codes go on there without a hyphen
const IS_CODE = /[\d@./_\\]/;
const LONG_CODE = 6; // characters. In a table, short ones would be found in cells that stand below each other
const BETWEEN_CELLS = '[-./ \\t]{0,5}'; // forms have a box for every single letter
const LONG_NUMBER = 5; // digits. Shorter numbers are not searched across spaces, or "1 2" in a table would be "12"

/**
 * A regular expression, as text, for words that went through fold(). betweenWords: one of the two above.
 * inCells: the letters may stand apart.
 */
function patternOf(words, betweenWords, inCells = false) {
  const isLongNumber = (words.match(/\d/g) || []).length >= LONG_NUMBER;
  let pattern = '';
  let previous = '';
  let gap = '';
  const codes = words.split(/\s/).map(word => word.length >= LONG_CODE && IS_CODE.test(word));
  for (const char of words) {
    if (/\s/.test(char)) codes.shift();
    if (/[\s_.\-/]/.test(char) && previous) {
      gap += char;
      continue;
    }
    if (previous) {
      const inWord = between(previous, gap, char, { isLongNumber, isCode: codes[0] });
      if (inWord === null) pattern += betweenWords;
      else pattern += inCells ? BETWEEN_CELLS : inWord;
    }
    pattern += char === '+' ? '\\+?' : char.replace(/[\\^$.*+?()[\]{}|/]/, '\\$&');
    previous = char;
    gap = '';
  }
  return pattern;
}

/** What may stand between two characters, or null between two words. */
function between(a, gap, b, { isLongNumber, isCode }) {
  const digits = [a, b].filter(char => DIGIT.test(char)).length;
  const areWords = WORD.test(a) && WORD.test(b);
  if (isLongNumber && areWords && digits > (/\s/.test(gap) ? 1 : 0)) return BETWEEN_DIGITS;
  if (gap) return null;
  if (isCode) return LINE_BREAK;
  return areWords && !digits ? WORD_BREAK : '';
}

/**
 * Returns a function that finds any of the words in a text: text => [[start, end], ...].
 * whole: only complete words count, so "Ali" is not found in "Alina".
 * punctuated: the text may have signs between the words that the query does not have.
 */
export function finder(queries, { matchCase = false, whole = false, punctuated = false } = {}) {
  const betweenWords = punctuated ? BETWEEN_ANY_WORDS : BETWEEN_WORDS;
  const words = [...new Set([queries].flat().map(query => fold(query, matchCase).folded.trim()))]
    .filter(query => patternOf(query, betweenWords))
    .sort((a, b) => b.length - a.length);
  if (!words.length) return () => [];
  const expression = new RegExp(words.map(query => patternOf(query, betweenWords)).join('|'), 'gu');
  const findCells = cellFinder(words, betweenWords);
  return text => {
    const { folded, from, to } = fold(text, matchCase);
    const isWhole = ([start, end]) => !isWordAt(folded, start - 1) && !isWordAt(folded, end);
    const found = matchesOf(expression, folded, (match, place) => {
      const isRunTogether = match.slice(1).includes('');
      const hasOtherAccent = matchCase && ACCENT.test(folded[place[1]] ?? '');
      return !hasOtherAccent && (!(whole || isRunTogether) || isWhole(place));
    });
    if (LOOSE_LETTERS.test(folded)) found.push(...findCells(folded).filter(isWhole));
    return found.map(([start, end]) => [from[start], Math.max(to[end - 1], from[end])]);
  };
}

/** [[start, end], ...] of all matches that are accepted. */
function matchesOf(expression, text, accepts) {
  const places = [];
  expression.lastIndex = 0;
  for (let match; (match = expression.exec(text));) {
    const place = [match.index, match.index + match[0].length];
    if (accepts(match, place)) places.push(place);
    else expression.lastIndex = place[0] + 1;
  }
  return places;
}

const LOOSE_LETTERS = /\s\S\s+\S(?:\s|$)/;

/**
 * Finds words whose letters stand apart: "Z u b a i r", or a number in the boxes of a form. Narrow letters leave
 * wider gaps than wide ones, so not every gap counts as a space, but at least two and half of them have to.
 */
function cellFinder(words, betweenWords) {
  const finders = words.map(word => {
    const letters = [...word].filter(char => WORD.test(char)).length;
    const wordCount = word.split(/[^\p{L}\p{N}]+/u).filter(Boolean).length;
    const gaps = letters - wordCount;
    const expression = new RegExp(patternOf(word, betweenWords, true), 'gu');
    const standsApart = ([match]) =>
      match.split(/[^\p{L}\p{N}]+/u).length - wordCount >= Math.max(2, gaps / 2);
    return text => matchesOf(expression, text, standsApart);
  });
  return text => finders.flatMap(find => find(text));
}

const isWordAt = (text, at) => at >= 0 && at < text.length && WORD.test(text[at]);

/* ---------- traces of a removed text ---------- */

/** Words that say nothing by themselves, in English, Urdu and Arabic. */
const LITTLE_WORDS = new Set(
  (
    'the of and to in for on or a an by with from is are was were be been as at it its this that these those ' +
    'any all no not but if so than then there which who has have had you your we our they their he she his her ' +
    'کا کی کے کو سے میں پر اور ہے ہیں نے یہ وہ تک لیے فی من علی الی عن ان ہذا'
  ).split(' '),
);
const isLittle = word => LITTLE_WORDS.has(word.toLowerCase());
const FEW_WORDS = 6; // a text of this length is a name or an address, not a sentence

/**
 * Finds what repeats a removed text: the whole text, two or more of its words in a row, or one telling part of
 * it (a long number, an e-mail address). A box often covers a whole line, while a bookmark only has the name in it.
 * onlyNames: of the words in a row only those that look like a name count. Pages are full of repeated phrases.
 */
export function traceFinder(texts, { onlyNames = false } = {}) {
  const lines = [...new Set(texts.map(text => wordsOf(fold(text, true).folded).join(' ')))].filter(
    line => line.replace(/ /g, '').length > 2 && !line.split(' ').every(isLittle),
  );
  const telling = lines.flatMap(line => [
    line,
    ...(line.match(/\d(?:[-./ ]?\d){4,}/g) || []),
    ...line.split(' ').filter(word => word.includes('@')),
  ]);
  const findTelling = finder(telling, { whole: true, punctuated: true });
  const followers = new Map(); // word -> the words that came after it
  for (const line of lines) {
    const words = line.split(' ');
    const isName = word =>
      !isLittle(word) &&
      (/^\p{Lu}/u.test(word) || (/^\p{Lo}/u.test(word) && words.length <= FEW_WORDS));
    for (let i = 0; i + 1 < words.length; i++) {
      if (onlyNames && !(isName(words[i]) && isName(words[i + 1]))) continue;
      const [word, next] = [words[i], words[i + 1]].map(w => fold(w).folded);
      if (!followers.has(word)) followers.set(word, new Set());
      followers.get(word).add(next);
    }
  }
  return text => {
    if (!telling.length) return [];
    return merged([...findTelling(text), ...findSequences(text, followers)]);
  };
}

const wordsOf = folded => folded.match(/[\p{L}\p{N}](?:\S*[\p{L}\p{N}])?/gu) || [];

/** Two words in a row are enough when they are not just little words such as "of the". */
function findSequences(text, followers) {
  const { folded, from, to } = fold(text);
  const words = [...folded.matchAll(/[\p{L}\p{N}](?:\S*[\p{L}\p{N}])?/gu)];
  const found = [];
  for (let first = 0; first < words.length;) {
    let last = first;
    while (words[last + 1] && followers.get(words[last][0])?.has(words[last + 1][0])) last++;
    const run = words.slice(first, last + 1).map(word => word[0]);
    if (last > first && run.join('').length >= 7 && run.some(word => word.length > 3)) {
      const end = words[last].index + words[last][0].length;
      found.push([from[words[first].index], Math.max(to[end - 1], from[end])]);
    }
    first = last + 1;
  }
  return found;
}

function merged(ranges) {
  const out = [];
  for (const [start, end] of ranges.sort((a, b) => a[0] - b[0])) {
    const previous = out[out.length - 1];
    if (previous && start <= previous[1]) previous[1] = Math.max(previous[1], end);
    else out.push([start, end]);
  }
  return out;
}

/**
 * What to look for after a redaction. words: searched by the user, [{ text, matchCase, whole }].
 * texts: what stood under the boxes.
 */
export function leftoverFinder({ words = [], texts = [] }, options) {
  const finders = words.map(({ text, ...rules }) => finder(text, rules));
  finders.push(traceFinder(texts, options));
  return text => merged(finders.flatMap(find => find(text)));
}

/* ---------- single words ---------- */

const SINGLE_WORD = /\p{N}+(?:[-./,:]\p{N}+)+|[\p{L}\p{N}]+/gu; // a number keeps the signs between its digits

/** The words of a text: [{ key, text }]. key is the same for all ways to write a word. */
export function singleWords(text) {
  const { folded, from, to } = fold(text);
  return [...folded.matchAll(SINGLE_WORD)].map(({ 0: word, index }) => ({
    key: word.replace(/[^\p{L}\p{N}]/gu, ''),
    text: text.slice(from[index], to[index + word.length - 1]),
  }));
}

/** The words of some texts that say something by themselves, each once. Numbers and names come first. */
export function tellingWords(texts) {
  const words = new Map();
  for (const text of texts)
    singleWords(text).forEach(({ key, text: word }, i) => {
      if ([...key].length < 3 || isLittle(key)) return;
      const isName = /^\p{Lu}/u.test(word);
      const weight = /\p{N}/u.test(key) ? 3 : isName ? (i ? 2 : 1) : 0;
      if (!(words.get(key)?.weight >= weight)) words.set(key, { key, text: word, weight });
    });
  return [...words.values()].sort((a, b) => b.weight - a.weight || b.key.length - a.key.length);
}

/* ---------- lines that mix right-to-left and left-to-right writing ---------- */

const RIGHT_TO_LEFT = /[\u0590-\u05ff\u0600-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/;

function directionOf(letter) {
  if (/\p{N}/u.test(letter)) return 'digit';
  if (!/\p{L}/u.test(letter)) return 'neutral';
  return RIGHT_TO_LEFT.test(letter) ? 'right' : 'left';
}

/**
 * The letters of a line as they stand from left to right, put into the order in which they are read. Several
 * answers are possible where Urdu meets English or numbers: the line does not tell in which direction it was
 * written, and "42101-1234567-1" stands as "1-1234567-42101" after an Urdu word. So all of them are returned,
 * each as a list of positions.
 */
export function readingOrders(letters) {
  const types = letters.map(directionOf);
  const natural = letters.map((_, i) => i);
  if (!types.includes('right') && types.includes('left')) return [natural];
  const orders = new Map([[natural.join(), natural]]);
  for (const isRightToLeft of [false, true])
    for (const keepsNumbers of [true, false]) {
      const order = reversedRuns(levelsOf(letters, types, isRightToLeft, keepsNumbers));
      orders.set(order.join(), order);
    }
  return [...orders.values()];
}

/** How often each letter is turned around, in the way of the Unicode rules for two directions. */
function levelsOf(letters, types, isRightToLeft, keepsNumbers) {
  const isInNumber = i =>
    keepsNumbers &&
    /[-+./:,]/.test(letters[i]) &&
    types[i - 1] === 'digit' &&
    types[i + 1] === 'digit';
  const kinds = types.map((type, i) => (isInNumber(i) ? 'digit' : type));
  const before = nearestWords(kinds);
  const after = nearestWords([...kinds].reverse()).reverse();
  const isLeft = i => {
    if (kinds[i] !== 'digit') return kinds[i] === 'left';
    const sides = [before[i], after[i]];
    return sides.includes('left') || (!sides.includes('right') && !isRightToLeft); // it runs with the English words
  };
  const levels = kinds.map((kind, i) => {
    if (isLeft(i)) return isRightToLeft ? 2 : 0;
    return { right: 1, digit: 2, neutral: null }[kind];
  });
  // Spaces and signs go with their neighbours when both run in the same direction, else with the line.
  const runsLeft = i => (i < 0 || i >= kinds.length ? !isRightToLeft : isLeft(i));
  for (let i = 0; i < levels.length; i++) {
    if (levels[i] !== null) continue;
    let end = i;
    while (levels[end] === null) end++;
    const sides = [runsLeft(i - 1), runsLeft(end)];
    const isSame = sides[0] === sides[1];
    const isBetweenLeft = isSame ? sides[0] : !isRightToLeft;
    levels.fill(isBetweenLeft ? (isRightToLeft && isSame ? 2 : 0) : 1, i, end);
  }
  return levels;
}

/** For every position the direction of the last letter before it. */
function nearestWords(kinds) {
  let last = null;
  return kinds.map(kind => {
    const nearest = last;
    if (kind === 'left' || kind === 'right') last = kind;
    return nearest;
  });
}

function reversedRuns(levels) {
  const order = levels.map((_, i) => i);
  for (let level = Math.max(0, ...levels); level > 0; level--)
    for (let start = 0; start < order.length; start++) {
      let end = start;
      while (end < order.length && levels[order[end]] >= level) end++;
      if (end > start) order.splice(start, end - start, ...order.slice(start, end).reverse());
      start = end;
    }
  return order;
}
