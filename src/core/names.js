'use strict';
// Numbers, sizes and file names as people read them.
const DC = window.DC;

DC.clamp = (value, low, high) => Math.min(high, Math.max(low, value));

DC.plural = (count, word) => count + ' ' + word + (count === 1 ? '' : 's');

/** (2026, 8, 14, '17:22') -> '14 August 2026, 17:22'. Without a month it is only the year, '' if there is no such day. */
DC.dateText = (year, month, day, time) => {
  if (!month) return String(year);
  const date = new Date(Date.UTC(year, month - 1, day || 1));
  if (date.getUTCMonth() !== month - 1) return '';
  const style = { month: 'long', year: 'numeric', timeZone: 'UTC', ...(day && { day: 'numeric' }) };
  return new Intl.DateTimeFormat('en-GB', style).format(date) + (time ? `, ${time}` : '');
};

DC.size = bytes => {
  if (bytes < 1024) return bytes + ' B';
  const units = [
    [' KB', 1],
    [' MB', 2],
    [' GB', 2],
  ];
  let text = '';
  for (const [unit, digits] of units) {
    bytes /= 1024;
    text = bytes.toFixed(digits);
    if (Number(text) < 1024) return text + unit;
  }
  return text + ' GB';
};

/** "report.final.pdf" becomes "report.final". A name that is only an ending stays as it is. */
DC.stem = name => name.replace(/\.[a-z0-9]{1,8}$/i, '') || name;

/** Sorts "page 2" before "page 10". */
DC.byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true });

// Most systems allow 255 bytes. The rest is left for " (2)" and for endings that browsers add.
const MAX_NAME_BYTES = 200;
const FORBIDDEN = /[\\/:*?"<>|\u0000-\u001f\u007f]+/g;
const DIRECTION_MARKS = /[\u202a-\u202e\u2066-\u2069]/g;
const RESERVED_ON_WINDOWS = /^(con|prn|aux|nul|conin\$|conout\$|(com|lpt)[0-9¹²³])\s*(\.|$)/i;

/** The name without invisible marks that turn the reading direction and can disguise an ending. */
DC.plainName = name => String(name).normalize('NFC').replace(DIRECTION_MARKS, '');

const byteLength = text => new TextEncoder().encode(text).length;

/** Cuts text to a number of UTF-8 bytes without splitting a character. */
function cutToBytes(text, limit) {
  let used = 0;
  let kept = '';
  for (const character of text) {
    used += byteLength(character);
    if (used > limit) break;
    kept += character;
  }
  return kept;
}

/** The text without dots and spaces at both ends. Windows drops them at the end. */
function trimDots(text) {
  const isDropped = character => character === '.' || !character.trim();
  let start = 0;
  let end = text.length;
  while (start < end && isDropped(text[start])) start++;
  while (end > start && isDropped(text[end - 1])) end--;
  return text.slice(start, end);
}

/** A name that every system can store. A long name is shortened before its ending, never after. */
DC.safeName = name => {
  let clean = trimDots(DC.plainName(name).replace(FORBIDDEN, '_'));
  if (RESERVED_ON_WINDOWS.test(clean)) clean = '_' + clean;
  const stem = DC.stem(clean);
  const ending = clean.slice(stem.length);
  const cut = cutToBytes(stem, MAX_NAME_BYTES - byteLength(ending));
  return trimDots(cut + ending) || 'file';
};

/** Copies of the results in which no two names are equal, also where capitals do not count. */
DC.uniqueNames = results => {
  const used = new Set();
  const lastNumber = new Map(); // by name, so that thousands of equal names do not take long
  return results.map(result => {
    const stem = DC.stem(result.name);
    const ending = result.name.slice(stem.length);
    const key = result.name.toLowerCase();
    let name = result.name;
    let number = lastNumber.get(key) || 1;
    while (used.has(name.toLowerCase())) name = stem + ' (' + ++number + ')' + ending;
    lastNumber.set(key, number);
    used.add(name.toLowerCase());
    return { ...result, name };
  });
};
