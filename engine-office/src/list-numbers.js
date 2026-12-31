// The numbers of lists and pages in the formats of Word and PowerPoint: 1, 01, a, iv, 2nd, Third.

/** The highest number in Word. A file can ask for 2147483647, which would be two million letters in Roman digits. */
const HIGHEST = 32767;
const MOST_LETTERS = 30;

const ROMAN = [
  [1000, 'm'],
  [900, 'cm'],
  [500, 'd'],
  [400, 'cd'],
  [100, 'c'],
  [90, 'xc'],
  [50, 'l'],
  [40, 'xl'],
  [10, 'x'],
  [9, 'ix'],
  [5, 'v'],
  [4, 'iv'],
  [1, 'i'],
];

function roman(number) {
  let rest = number;
  let text = '';
  for (const [value, letters] of ROMAN)
    while (rest >= value) {
      text += letters;
      rest -= value;
    }
  return text;
}

/** a to z, then aa to zz, then aaa: the letter stands once more in every further round. Word ends with 30 letters, too. */
function letter(number, alphabet) {
  const letters = [...alphabet];
  const round = Math.ceil(number / letters.length);
  if (round > MOST_LETTERS) return String(number);
  return letters[(number - 1) % letters.length].repeat(round);
}

const ONES =
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(
    ' ',
  );
const TENS = '- - twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const IRREGULAR = {
  one: 'first',
  two: 'second',
  three: 'third',
  five: 'fifth',
  eight: 'eighth',
  nine: 'ninth',
  twelve: 'twelfth',
};

function inWords(number) {
  if (number < 20) return ONES[number];
  if (number < 100)
    return TENS[Math.floor(number / 10)] + (number % 10 ? '-' + ONES[number % 10] : '');
  const rest = number % 100;
  return ONES[Math.floor(number / 100)] + ' hundred' + (rest ? ' ' + inWords(rest) : '');
}

const rankInWords = number =>
  inWords(number).replace(/[a-z]+$/, last => IRREGULAR[last] ?? last.replace(/y$/, 'ie') + 'th');

function rank(number) {
  const isTeen = Math.floor((number % 100) / 10) === 1;
  const ending = isTeen ? undefined : { 1: 'st', 2: 'nd', 3: 'rd' }[number % 10];
  return number + (ending ?? 'th');
}

const capital = text => text[0].toUpperCase() + text.slice(1);
const LATIN = 'abcdefghijklmnopqrstuvwxyz';

const FORMATS = {
  decimal: String,
  decimalZero: number => String(number).padStart(2, '0'),
  lowerLetter: number => letter(number, LATIN),
  upperLetter: number => letter(number, LATIN).toUpperCase(),
  lowerRoman: roman,
  upperRoman: number => roman(number).toUpperCase(),
  ordinal: rank,
  cardinalText: number => (number < 1000 ? capital(inWords(number)) : String(number)),
  ordinalText: number => (number < 1000 ? capital(rankInWords(number)) : rank(number)),
  numberInDash: number => `- ${number} -`,
  decimalEnclosedCircle: number =>
    number <= 20 ? String.fromCodePoint(0x245f + number) : String(number),
  chicago: number => letter(number, '*†‡§'),
  arabicAlpha: number => letter(number, 'أبتثجحخدذرزسشصضطظعغفقكلمنهوي'),
  arabicAbjad: number => letter(number, 'أبجدهوزحطيكلمنسعفصقرشتثخذضظغ'),
  none: () => '',
};

export const isKnownFormat = format => format in FORMATS;

/** The text of a number in a format of Word. Formats that are not known here, and numbers without a place in them, become digits. */
export function numberText(number, format = 'decimal') {
  if (format === 'none') return '';
  const isPossible = number >= 1 && number <= HIGHEST;
  return isPossible ? (FORMATS[format] ?? String)(number) : String(number);
}
