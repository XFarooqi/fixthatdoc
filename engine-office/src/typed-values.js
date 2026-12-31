// Text from a CSV file or a PDF table as values for Excel. What can be read in two ways stays text, exactly as it is written:
// a wrong number in a sheet is worse than one that Excel does not add up.

const DAY = 864e5;
const SERIAL_OF_1970 = 25569;
/** Excel counts a 29 February 1900 that never was, so its earlier day numbers are not reliable. */
const FIRST_DAY = Date.UTC(1900, 2, 1);
/** Excel keeps 15 digits of a number. A longer one, such as the number of a card, would change. */
const MOST_DIGITS = 15;

const CURRENCY = '[$€£¥₨₹]|Rs\\.?|PKR|USD|EUR|GBP|SAR|AED|QAR|OMR|KWD|BHD|INR';
const MINUS = '[-−–]';
const AMOUNT = new RegExp(
  `^(?<open>\\()?(?<sign>${MINUS})?\\s*(?<before>(?:${CURRENCY})\\s*)?(?<inner>${MINUS})?` +
    `(?<digits>\\d(?:[\\d.,'’\\u00a0\\u202f ]*\\d)?)` +
    `(?<after>\\s*(?:/[-=]|%|${CURRENCY}))?(?<last>${MINUS})?(?<close>\\))?$`,
  'i',
);

const THOUSANDS = /^[1-9]\d{0,2}(?:,\d{3})+$/;
/** Lakh and crore: 12,50,000 and 1,25,00,000 */
const LAKH = /^[1-9]\d{0,2}(?:,\d{2})+,\d{3}$/;
const OTHER_GROUPS = /^[1-9]\d{0,2}(?:['’\u00a0\u202f ]\d{3})+$/;
const ADDRESS_OF_COMPUTER = /^\d{1,3}(?:\.\d{1,3}){3}$/;

const swapped = digits => digits.replace(/[.,]/g, sign => (sign === ',' ? '.' : ','));

/** Digits with a point before the decimals: { number, grouping, decimals }. Nothing when the groups make no sense. */
function readDigits(digits) {
  const [whole, decimals = '', ...more] = digits.split('.');
  if (more.length || /\D/.test(decimals) || (digits.includes('.') && !decimals)) return undefined;
  const isGrouped = THOUSANDS.test(whole) || OTHER_GROUPS.test(whole);
  const grouping = LAKH.test(whole) ? 'lakh' : isGrouped ? 'thousands' : 'none';
  if (grouping === 'none' && /\D/.test(whole)) return undefined;
  const plain = whole.replace(/\D/g, '');
  return { number: Number(decimals ? `${plain}.${decimals}` : plain), grouping, decimals };
}

/** 1,234 and 2.000: thousands in one country, three decimals in another. */
const IS_UNCLEAR = /^[1-9]\d{0,2}[.,]\d{3}$/;

/**
 * Reads digits in the style of a file: 'point' (1,234.56), 'comma' (1.234,56), or 'unclear' when the file does not show its
 * style. Then only digits that have a single meaning are read.
 */
function digitsInStyle(digits, style) {
  if (ADDRESS_OF_COMPUTER.test(digits)) return undefined;
  if (style === 'point') return readDigits(digits);
  if (style === 'comma') return readDigits(swapped(digits));
  return IS_UNCLEAR.test(digits) ? undefined : (readDigits(digits) ?? readDigits(swapped(digits)));
}

/**
 * The style of the numbers of a file, from those that have a single meaning. `separator`: what stands between the columns.
 * Files with semicolons mostly come from countries with a comma before the decimals.
 */
export function numberStyleOf(rows, separator) {
  let [points, commas, longCommas] = [0, 0, 0];
  for (const value of rows.flat()) {
    const { digits } = AMOUNT.exec(String(value ?? '').trim())?.groups ?? {};
    if (!digits || !/[.,]/.test(digits) || IS_UNCLEAR.test(digits)) continue;
    if (ADDRESS_OF_COMPUTER.test(digits)) continue;
    if (readDigits(digits)) points++;
    else if (readDigits(swapped(digits))) {
      commas++;
      if (digits.includes('.')) longCommas++;
    }
  }
  if (separator === ';')
    return points && !commas ? 'point' : commas && !points ? 'comma' : 'unclear';
  // In other files, "3,5" can be a list of two numbers, so it proves nothing on its own.
  if (points || !commas) return 'point';
  return longCommas ? 'comma' : 'unclear';
}

const quoted = text => (text ? `"${text}"` : '');

/** Excel only groups by thousands. Lakhs and crores need a pattern for numbers of their size. */
const LAKHS = '##\\,##\\,##0';
const CRORES = '##\\,##\\,##\\,##0';
const ONE_LAKH = 1e5;
const ONE_CRORE = 1e7;

/** The number format that shows a value as it is written. */
function numberFormat({
  number,
  before = '',
  after = '',
  decimals,
  grouping,
  isNegative,
  isInBrackets,
}) {
  const end = decimals ? '.' + '0'.repeat(decimals.length) : '';
  const around = pattern =>
    quoted(before) + pattern + end + (after === '%' ? after : quoted(after));
  const plain = around(grouping === 'none' ? '0' : '#,##0');
  const isLakh = grouping === 'lakh';
  if (isLakh && !isNegative)
    return `[>=${ONE_CRORE}]${around(CRORES)};[>=${ONE_LAKH}]${around(LAKHS)};${plain}`;
  // Not with conditions such as [<=-100000]: some programs then show the minus sign twice or not at all.
  const negative = isLakh ? around(number < ONE_CRORE ? LAKHS : CRORES) : plain;
  if (isInBrackets) return `${plain};(${negative})`;
  return isLakh ? `${plain};-${negative}` : plain;
}

/** An amount such as "Rs. 1,25,000/-" or "(1,250.00)" as a cell. Nothing for anything else. */
function readAmount(text, style) {
  const parts = AMOUNT.exec(text)?.groups;
  if (!parts || /^0\d/.test(parts.digits)) return undefined;
  if (parts.digits.replace(/\D/g, '').length > MOST_DIGITS) return undefined;
  const { open, close, sign, inner, last, before, after = '', digits } = parts;
  const hasSeparator = /[.,]/.test(digits);
  const minusSigns = [open, sign, inner, last].filter(Boolean).length;
  // (5) can be the number of a remark, and "2024-" a time that has not ended.
  const isAmount = hasSeparator || Boolean(before);
  if (Boolean(open) !== Boolean(close) || minusSigns > 1 || ((open || last) && !isAmount))
    return undefined;
  const read = digitsInStyle(digits, style);
  if (!read) return undefined;
  const isPercent = after.trim() === '%';
  const size = isPercent ? Number((read.number / 100).toPrecision(MOST_DIGITS)) : read.number;
  const isNegative = minusSigns === 1;
  const look = {
    ...read,
    before,
    after: isPercent ? '%' : after,
    isNegative,
    isInBrackets: Boolean(open),
  };
  return { t: 'n', v: isNegative ? -size : size, z: numberFormat(look) };
}

/** The day number of Excel for a date. Nothing when there is no such day. */
function serialOf(year, month, day) {
  const time = Date.UTC(year, month - 1, day);
  const date = new Date(time);
  const isReal = date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  return isReal && year >= 1900 && time >= FIRST_DAY ? time / DAY + SERIAL_OF_1970 : undefined;
}

const DATE = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{4}|\d{2})$/;

/** Whether the dates of a column begin with the day ('dmy') or the month ('mdy'). One date after the 12th shows it for all. */
export function dateOrderOf(values) {
  let [dayFirst, monthFirst] = [false, false];
  for (const value of values) {
    const [, first, , second] = DATE.exec(String(value ?? '').trim()) ?? [];
    if (first > 12) dayFirst = true;
    if (second > 12) monthFirst = true;
  }
  if (dayFirst === monthFirst) return undefined;
  return dayFirst ? 'dmy' : 'mdy';
}

function readDate(text, order) {
  const iso = /^(\d{4})-(\d\d)-(\d\d)$/.exec(text);
  if (iso) {
    const serial = serialOf(...iso.slice(1).map(Number));
    return serial && { t: 'n', v: serial, z: 'yyyy-mm-dd' };
  }
  const [, first, separator, second, year] = DATE.exec(text) ?? [];
  if (!order || year?.length !== 4) return undefined;
  const [day, month] = order === 'dmy' ? [first, second] : [second, first];
  const serial = serialOf(Number(year), Number(month), Number(day));
  const letters = [first, second].map((part, place) => order[place].repeat(part.length));
  return serial && { t: 'n', v: serial, z: [...letters, 'yyyy'].join(`\\${separator}`) };
}

/**
 * A text as a cell of SheetJS: { t, v, z }. Leading zeros, plus signs, long digit groups (cards, IDs) and unclear dates stay
 * text. `style`: see numberStyleOf, `dateOrder`: see dateOrderOf.
 */
export function typed(value, { style = 'point', dateOrder } = {}) {
  const text = String(value).trim();
  return readAmount(text, style) ?? readDate(text, dateOrder) ?? { t: 's', v: String(value) };
}

/** What a value that stayed text looks like, when somebody could expect more: 'date', 'unclear' (1,234), 'number' or nothing. */
export function kindOfText(value, style) {
  const text = String(value).trim();
  if (DATE.test(text)) return 'date';
  const { digits } = AMOUNT.exec(text.replace(/\s*\b[CD]r\.?$/i, ''))?.groups ?? {};
  if (!digits || /^0\d/.test(digits) || digits.replace(/\D/g, '').length > MOST_DIGITS)
    return undefined;
  if (style === 'unclear' && IS_UNCLEAR.test(digits)) return 'unclear';
  const isMeantAsNumber = /[.,'’]/.test(digits) && !ADDRESS_OF_COMPUTER.test(digits);
  return isMeantAsNumber ? 'number' : undefined;
}
