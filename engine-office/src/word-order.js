// The order in which the words of a scanned line are read. The recogniser guesses the direction of each line, and takes a line
// of Arabic or Urdu with several numbers for English. Then the phrases of the line come out in reverse.

const RIGHT_TO_LEFT =
  /[\u05D0-\u05EA\u0620-\u064A\u066E-\u06D3\u06FA-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/;

/** 'rtl' for a word in Arabic or Hebrew letters, 'ltr' for other letters, 'none' for a number or a sign. */
function directionOf({ text }) {
  if (RIGHT_TO_LEFT.test(text)) return 'rtl';
  return /\p{L}/u.test(text) ? 'ltr' : 'none';
}

const count = (words, direction) => words.filter(word => directionOf(word) === direction).length;

const centreX = ({ x, w }) => x + w / 2;

/** Splits words into phrases: neighbours that follow each other in the direction of their letters. */
function phrasesOf(words, lineDirection) {
  const phrases = [];
  let last; // { words, direction, left, right } of the phrase that may go on
  for (const word of words) {
    const own = directionOf(word);
    // A number runs with the line, because nothing says that it belongs to a name in other letters.
    const direction = own === 'none' ? lineDirection : own;
    // The boxes of Arabic words lie partly over each other. Only a word beside the whole phrase starts a new one.
    const isBeyondStart =
      direction === 'rtl' ? centreX(word) > last?.right : centreX(word) < last?.left;
    if (last?.direction !== direction || isBeyondStart)
      phrases.push((last = { words: [], direction, left: Infinity, right: -Infinity }));
    last.words.push(word);
    last.left = Math.min(last.left, word.x);
    last.right = Math.max(last.right, word.x + word.w);
  }
  return phrases.map(phrase => phrase.words);
}

/** The words of a level line in the order in which they are read. */
export function inReadingOrder(words, isRightToLeft) {
  if (words.length < 2) return words;
  const startsAtTheRight = centreX(words[0]) > centreX(words[words.length - 1]);
  if (startsAtTheRight === isRightToLeft) return words;
  const phrases = phrasesOf(words, isRightToLeft ? 'rtl' : 'ltr');
  return phrases.length > 1 ? phrases.reverse().flat() : words;
}

/** Whether most words of a page are written from right to left. */
export function isRightToLeftPage(lines) {
  const words = lines.flatMap(line => line.words);
  return count(words, 'rtl') > count(words, 'ltr');
}

/** Whether a line starts at the right. In an Urdu page this also holds for a line with a long English name. */
export function isRightToLeftLine({ words }, isRightToLeftPage) {
  const arabic = count(words, 'rtl');
  return arabic > count(words, 'ltr') || (isRightToLeftPage && arabic > 0);
}
