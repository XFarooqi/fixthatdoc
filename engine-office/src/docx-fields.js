// Fields of a Word file: parts of the text that Word works out itself, such as page numbers, dates and boxes to tick. A file
// holds the instruction of a field, and often, but not always, the text that Word last showed for it.
import { all, at, kid, kids } from './xmlzip.js';
import { UNKNOWN_SIGN, isSymbolFont, readSigns } from './symbol-fonts.js';

const isOn = element => element && !/^(0|false|off)$/i.test(at(element, 'w:val') ?? '1');

function tickBox(form) {
  const box = kid(form, 'checkBox');
  return isOn(kid(box, 'checked') ?? kid(box, 'default')) ? '☒' : '☐';
}

function chosenEntry(form) {
  const list = kid(form, 'ddList');
  const chosen = kid(list, 'result') ?? kid(list, 'default');
  const entries = kids(list, 'listEntry').map(entry => at(entry, 'w:val') ?? '');
  return entries[Number(at(chosen, 'w:val') ?? 0)] ?? '';
}

/** { SYMBOL 252 \f "Wingdings" }: a sign by its number. \u: the number is Unicode. */
function signByNumber(code) {
  const number = Number(/^\s*\w+\s+(0x[0-9a-f]+|\d+)/i.exec(code)?.[1]);
  if (!Number.isInteger(number) || number > 0x10ffff) return UNKNOWN_SIGN;
  const font = /\\f\s*"?([^"\\]+)/i.exec(code)?.[1].trim();
  if (/\\u/i.test(code) || number > 0xff) return String.fromCodePoint(number);
  if (isSymbolFont(font)) return readSigns(String.fromCharCode(number), font).text;
  return new TextDecoder('windows-1252').decode(Uint8Array.of(number));
}

/** { EQ \f(1,2) }: a formula of old Word versions, in one line. */
const formula = code =>
  code
    .replace(/^\s*EQ\s*/i, '')
    .replace(/\\f\s*\(([^(),;]*)[,;]([^(),;]*)\)/gi, '$1/$2')
    .replace(/\\r\s*\(([^(),;]*)[,;]([^(),;]*)\)/gi, '$1√$2')
    .replace(/\\[a-z]+\d*/gi, '');

/** Fields that only store something, such as an entry of the index. Word shows nothing for them. */
const INVISIBLE = /^(TC|XE|TA|RD|SET|PRIVATE|ADVANCE|NEXT|NEXTIF|SKIPIF|ASK|BIBLIOGRAPHY|DATA)$/;

/**
 * What Word shows for a field without a stored result: { text, isFormula }. Nothing when Word shows nothing either.
 * `missing` holds the name of a field for which nobody can tell the text. `form`: the settings of a form field.
 */
export function resultOfField(code, form) {
  const name = /^\s*(\w+)/.exec(code)?.[1].toUpperCase() ?? '';
  if (name === 'FORMCHECKBOX') return { text: tickBox(form) };
  if (name === 'FORMDROPDOWN') return { text: chosenEntry(form) };
  if (name === 'SYMBOL') return { text: signByNumber(code) };
  if (name === 'EQ') return { text: formula(code), isFormula: true };
  // { MACROBUTTON NoMacro [Click here and type the address] }
  if (name === 'MACROBUTTON' || name === 'GOTOBUTTON')
    return { text: code.replace(/^\s*\w+\s+\S+\s?/, '') };
  if (!name || name.startsWith('FORM') || INVISIBLE.test(name)) return {};
  return { missing: name };
}

/** The switch \\* of a field says how a number is written. In capitals, or with a capital letter, the result has capitals. */
const NUMBER_SWITCHES = {
  arabic: ['decimal', 'decimal'],
  arabicdash: ['numberInDash', 'numberInDash'],
  roman: ['lowerRoman', 'upperRoman'],
  alphabetic: ['lowerLetter', 'upperLetter'],
  ordinal: ['ordinal', 'ordinal'],
  cardtext: ['cardinalText', 'cardinalText'],
  ordtext: ['ordinalText', 'ordinalText'],
};

function numberFormat(code) {
  for (const [, name] of code.matchAll(/\\\*\s*([a-z]+)/gi)) {
    const formats = NUMBER_SWITCHES[name.toLowerCase()];
    if (formats) return formats[/^[A-Z]/.test(name) ? 1 : 0];
  }
  return undefined;
}

/**
 * Fields that depend on where the pages end: { field, format, target }. `field` is 'PAGE', 'NUMPAGES', 'SECTIONPAGES' (pages of
 * the section) or 'PAGEREF', the page on which the bookmark `target` stands. Nothing for all other fields.
 */
export function pageField(code) {
  const [, name, rest] = /^\s*(PAGE|NUMPAGES|SECTIONPAGES|PAGEREF)\b(.*)$/is.exec(code) ?? [];
  if (!name) return undefined;
  const field = name.toUpperCase();
  const format = numberFormat(rest);
  return {
    field,
    ...(format && { format }),
    ...(field === 'PAGEREF' && { target: /^\s*"?([^\s"]+)/.exec(rest)?.[1] }),
  };
}

/** The address of { HYPERLINK "https://…" \\l "part" }. A link to a place in the same file has none. */
export function linkOfField(code) {
  const [, address, rest] = /^\s*HYPERLINK\s+"([^"]+)"(.*)$/is.exec(code) ?? [];
  const part = /\\l\s+"([^"]+)"/i.exec(rest)?.[1];
  return address && part ? `${address}#${part}` : address;
}

/** Word replaces the stored text of these fields with the date or time of the moment in which it opens the file. */
export const isAutomaticDate = code => /^\s*(DATE|TIME)\b/i.test(code);

/**
 * The first marks of fields that are never closed, in a damaged file for example. They have to be ignored. Otherwise everything
 * after such a mark would count as the instruction of the field, and vanish.
 */
export function unclosedFields(root) {
  const open = [];
  for (const mark of all(root, 'fldChar')) {
    if (mark.closest('del, moveFrom')) continue;
    const type = at(mark, 'w:fldCharType');
    if (type === 'begin') open.push(mark);
    if (type === 'end') open.pop();
  }
  return new Set(open);
}

/** The bookmarks whose page is named somewhere, for example in a table of contents. */
export function namedBookmarks(root) {
  const codes = [
    ...all(root, 'instrText').map(part => part.textContent),
    ...all(root, 'fldSimple').map(part => at(part, 'w:instr') ?? ''),
  ];
  return new Set(codes.map(code => pageField(code)?.target).filter(Boolean));
}

/** Whether a stored result exists for a field written in one element. */
export const hasStoredText = field =>
  all(field, 't').some(text => text.textContent) || all(field, 'drawing').length > 0;
