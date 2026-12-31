// What a cell of a spreadsheet shows. SheetJS formats the values. This module takes over where its text differs from Excel,
// where Excel shows less than the value (long numbers), and where people read the same text in two ways (dates).
import { readFormat, sectionFor, showsMinus, withQuotes } from './number-format.js';

const SECONDS_OF_A_DAY = 86400;
/** Numbers are saved with 17 digits, but only 15 are reliable: 0.1 + 0.2 is saved as 0.30000000000000004. */
const RELIABLE_DIGITS = 15;
/** Excel shows 12 and more digits without a number format as 3.52021E+12. */
const LONG_NUMBER = 1e11;
/** From here on, JavaScript writes numbers with an exponent as well. */
const TOO_LONG = 1e21;

/** Day and month change places from computer to computer in these two formats, whatever the file says. */
const COMPUTER_DATE = /^m\/d\/yy( h:mm)?$/i;
/** B2, or a calendar number of 06 or 17 in a tag such as [$-2060401], stands for the Islamic calendar. */
const ISLAMIC_CALENDAR = /^B2|\[\$[^\]-]*-[0-9a-f]{0,2}(?:06|17)[0-9a-f]{4}\]/i;

const HAS_MINUS = /[-−(]/;

const reliable = value => Number(value.toPrecision(RELIABLE_DIGITS));
const withoutTexts = format => format.replace(/"[^"]*"|\\.|\[(?!h+\]|m+\]|s+\])[^\]]*\]/gi, '');
const hasDay = format => /[dy]/i.test(withoutTexts(format));

/** The text that SheetJS gives, or undefined when it does not know the format. */
function withFormat(SSF, code, value, date1904) {
  try {
    return SSF.format(code, value, { date1904 });
  } catch {
    return undefined;
  }
}

/** SheetJS only knows a percent sign right behind the digits, not in "0.0 %". Each sign means a hundredfold number. */
function percentText(SSF, code, value, date1904) {
  let factor = 1;
  const quoted = code.replace(/"[^"]*"|\\.|%/g, part => {
    if (part !== '%') return part;
    factor *= 100;
    return '"%"';
  });
  return factor > 1 ? withFormat(SSF, quoted, reliable(value * factor), date1904) : undefined;
}

function formatted(SSF, code, value, date1904) {
  // SheetJS does not know a minus sign after the number. In quotes it does.
  const quoted = code.replace(/([0#?])-(?![0#?])/g, '$1"-"');
  const text =
    withFormat(SSF, code, value, date1904) ??
    withFormat(SSF, quoted, value, date1904) ??
    percentText(SSF, code, value, date1904);
  return text?.trim() ?? String(reliable(value));
}

/** A date that nobody can misread, with the time when the format shows one. */
function clearDate(SSF, value, format, date1904) {
  const code = /h/i.test(withoutTexts(format)) ? 'dd-mmm-yyyy hh:mm' : 'dd-mmm-yyyy';
  return formatted(SSF, code, value, date1904) || String(reliable(value));
}

/** Excel shows ##### for a negative time. "-02:30" says what it is. */
function dateText(SSF, value, format, code, shown, date1904) {
  if (value < 0 && !hasDay(format)) return '-' + formatted(SSF, code, -value, date1904);
  if (shown || value < 0) return shown || String(reliable(value));
  // A date must not become a number such as 45000, even when its format is unknown.
  if (hasDay(format)) return clearDate(SSF, value, format, date1904);
  return formatted(SSF, 'hh:mm', value, date1904);
}

/** General as a format that shows all digits of a long number. */
function inFull(code, value) {
  const [, decimals = ''] = String(reliable(value)).split('.');
  return code.replace(/General|@/i, decimals ? '0.' + '0'.repeat(decimals.length) : '0');
}

/** What Excel shows for a number: { text, color, warning }. */
function numberText(SSF, value, format, shown, date1904) {
  const isDate = SSF.is_date(format);
  if (isDate && ISLAMIC_CALENDAR.test(format))
    return { text: clearDate(SSF, value, format, date1904), warning: 'islamicdates' };
  if (COMPUTER_DATE.test(format))
    return { text: clearDate(SSF, value, format, date1904), warning: 'computerdates' };
  const read = readFormat(format);
  const { section, isForNegatives } = sectionFor(read, value);
  if (!section) return { text: String(reliable(value)) };
  const { code, color } = section;
  if (isDate) return { text: dateText(SSF, value, format, code, shown, date1904), color };
  const size = Math.abs(value);
  const isLong = size >= LONG_NUMBER && size < TOO_LONG && /General|^@$/i.test(code);
  let text = shown;
  if (read.hasConditions || isLong || text === undefined) {
    text = formatted(SSF, isLong ? inFull(code, value) : code, size, date1904);
  }
  // LibreOffice writes "5,000" into ODS files for -5000 when the format has conditions.
  const needsMinus = value < 0 && !isForNegatives && !showsMinus(section);
  if (needsMinus && text && !HAS_MINUS.test(text)) text = '-' + text;
  return { text, color, warning: text || !value ? undefined : 'hiddenvalues' };
}

/**
 * What Excel shows in a cell: { text, color, warning }. The warning says what the user has to know about the text:
 * 'computerdates', 'islamicdates' or 'hiddenvalues'.
 */
export function shownCell(SSF, cell, { date1904 = false } = {}) {
  if (!cell || cell.t === 'z' || cell.v == null) return { text: '' };
  if (cell.t !== 'n') {
    const text = cell.w ?? String(cell.v);
    return { text, warning: cell.v !== '' && !text ? 'hiddenvalues' : undefined };
  }
  const written = typeof cell.z === 'string' ? cell.z : 'General';
  const format = withQuotes(written);
  const text = format === written ? cell.w : withFormat(SSF, format, cell.v, date1904);
  return numberText(SSF, cell.v, format, text?.trim(), date1904);
}

/** The same for files without colours. A negative number that Excel only marks in red gets a minus sign. */
export function shownText(SSF, cell, options) {
  const { text, color, warning } = shownCell(SSF, cell, options);
  if (!color || !(cell.v < 0)) return { text, warning };
  const opposite = { ...cell, v: -cell.v, w: undefined };
  const isOnlyMarkedByColor = shownCell(SSF, opposite, options).text === text;
  return { text: isOnlyMarkedByColor ? '-' + text : text, warning };
}

const twoDigits = number => String(number).padStart(2, '0');

/** Hours can go beyond a day: 2.0625 is 49:30:00. */
function clockTime(days) {
  const seconds = Math.round(Math.abs(days) * SECONDS_OF_A_DAY);
  const parts = [seconds / 3600, (seconds / 60) % 60, seconds % 60];
  return (days < 0 ? '-' : '') + parts.map(part => twoDigits(Math.floor(part))).join(':');
}

/** A date as 2026-06-05, with the time as 2026-06-05T14:30:00 when there is one. */
function isoDate(SSF, value, date1904) {
  const date = SSF.parse_date_code(value, { date1904 });
  if (!date) return reliable(value);
  const day = [String(date.y).padStart(4, '0'), twoDigits(date.m), twoDigits(date.d)].join('-');
  const time = [date.H, date.M, Math.floor(date.S)].map(twoDigits).join(':');
  return time === '00:00:00' ? day : `${day}T${time}`;
}

/** The value of a cell for other programs: numbers without separators, dates as 2026-06-05, times as 14:30:00. */
export function plainValue(SSF, cell, { date1904 = false } = {}) {
  if (!cell || cell.t === 'z' || cell.v == null) return null;
  if (cell.t === 'e') return cell.w || '#ERROR';
  if (cell.t !== 'n') return cell.v;
  const isDate = typeof cell.z === 'string' && SSF.is_date(withQuotes(cell.z));
  if (!isDate) return reliable(cell.v);
  return hasDay(cell.z) ? isoDate(SSF, cell.v, date1904) : clockTime(cell.v);
}
