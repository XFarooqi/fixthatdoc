// Page headers and footers of a PDF: lines that stand at the same height with the same words on most pages. They are taken
// out of the pages and kept once, so they must really be the same. "Invoice No. 1001" and "Invoice No. 1002" look alike,
// but each belongs to its own page. Only a page number may count up.

const NUMBER = /[0-9\u0660-\u0669\u06f0-\u06f9]+/g; // also Arabic and Urdu digits
/** 12 for "12" and also for the same number in Arabic or Urdu digits. */
export const pageNumber = digits => Number(digits.replace(/./g, digit => digit.charCodeAt(0) & 15));

const PAGE_WORD_BEFORE =
  /(?:^|[^\p{L}])(?:page|pg|p|صفح\p{L}*)(?:\s*(?:no|number|نمبر))?[\s.:#]*$/iu;
// Right-to-left text is still in the order seen on the page here, so the word can also stand behind the number.
const PAGE_WORD_AFTER = /^\s*(?:[|\u2013-]\s*)?(?:page(?!\p{L})|(?:نمبر\s+)?صفح)/iu;
const LABEL = /(?:no|nr|number|ref|id|نمبر)\.?\s*$|[:#]\s*$/iu;

/** The words of a line from left to right, with a tab for each wide gap. */
function textOf(line) {
  const items = [...line.items].sort((a, b) => a.x - b.x);
  let text = '';
  items.forEach((item, i) => {
    const gap = i ? item.x - items[i - 1].x - items[i - 1].w : 0;
    text += (i ? (gap > line.size * 1.5 ? '\t' : ' ') : '') + item.str;
  });
  return text;
}

/** Is the number at `index` a page number by its place in the line? `ahead`: by how much it is higher than the page of the file. */
function looksLikePageNumber(text, index, digits, ahead, pageCount) {
  const before = text.slice(0, index);
  const after = text.slice(index + digits.length);
  if (PAGE_WORD_BEFORE.test(before) || PAGE_WORD_AFTER.test(after)) return true;
  // "User guide | 7": set apart by a sign, and it is really the seventh page
  if (!ahead && /[|\u2022\u00b7]\s*$/.test(before) && !/\S/.test(after)) return true;
  if (!ahead && /^\s*[|\u2022\u00b7]/.test(after) && !/\S/.test(before)) return true;
  const from = before.lastIndexOf('\t') + 1;
  const to = after.includes('\t') ? after.indexOf('\t') : after.length;
  const piece = before.slice(from) + '#' + after.slice(0, to);
  const total = /^[^\p{L}\p{N}]*#\s*(?:\/|of|من|از)\s*(\d+)[^\p{L}\p{N}]*$/iu.exec(piece);
  if (total) return !ahead && Number(total[1]) === pageCount; // "3 / 12", but not "03/26" for March 2026
  if (!/^[^\p{L}\p{N}]*#[^\p{L}\p{N}]*$/u.test(piece)) return false;
  const label = before.slice(0, from);
  if (!/[\p{L}\p{N}]/u.test(label + after.slice(to))) return true;
  return !ahead && !LABEL.test(label.trim());
}

/** Finds out whether the number at position `at` counts the pages. Returns how far it runs ahead, or null. */
function pageCounter(group, at, pages, pageCount) {
  const ahead = group.map(e => pageNumber(e.numbers[at][0]) - (pages[e.page].no || e.page + 1));
  const usual = ahead.find(v => ahead.filter(w => w === v).length >= group.length * 0.75);
  if (usual === undefined || group.length < 2) return null;
  const { text, numbers } = group[ahead.indexOf(usual)];
  const { 0: digits, index } = numbers[at];
  return looksLikePageNumber(text, index, digits, usual, pageCount) ? usual : null;
}

/** The lines of a group that say the same on at least half of the pages. */
function sameLines(group, pages, pageCount) {
  const counter = group[0].numbers.findIndex(
    (_, at) => pageCounter(group, at, pages, pageCount) !== null,
  );
  const byNumbers = new Map();
  for (const entry of group) {
    entry.counter = entry.numbers[counter]?.[0];
    const fixed = entry.numbers.filter((_, at) => at !== counter).join();
    if (!byNumbers.has(fixed)) byNumbers.set(fixed, []);
    byNumbers.get(fixed).push(entry);
  }
  const largest = [...byNumbers.values()].reduce((a, b) => (b.length > a.length ? b : a));
  const onPages = new Set(largest.map(entry => entry.page)).size;
  return onPages >= Math.max(2, pages.length * 0.5) ? largest : [];
}

const zoneOf = (line, height) =>
  line.y < height * 0.12 ? 'header' : line.y > height * 0.9 ? 'footer' : null;

function groupsOfLines(pages, lines, inTable) {
  const groups = new Map();
  lines.forEach((list, page) => {
    for (const line of list) {
      const zone = zoneOf(line, pages[page].h);
      if (!zone || inTable(page, line)) continue; // table heads repeat too
      const text = textOf(line);
      const words = text.replace(NUMBER, '#').replace(/\s/g, '');
      const key = [zone, Math.round(line.y / 4), words].join('|');
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ key, zone, page, line, text, numbers: [...text.matchAll(NUMBER)] });
    }
  });
  return [...groups.values()];
}

/**
 * Takes the repeated lines out of `pages[].items` and returns { header, footer }, each null or
 * { lines, page, counters, on }: the lines of the first page that has them, the page number in each of them, and the
 * pages they were on. Lines that repeat differently, such as those of left and right pages, stay where they are.
 */
export function takeRunningLines(pages, lines, { inTable, pageCount }) {
  const running = groupsOfLines(pages, lines, inTable).flatMap(group =>
    sameLines(group, pages, pageCount),
  );
  const result = { header: null, footer: null };
  for (const zone of ['header', 'footer']) {
    const found = running.filter(entry => entry.zone === zone);
    if (!found.length) continue;
    const page = Math.min(...found.map(entry => entry.page));
    const first = found.filter(entry => entry.page === page);
    const keys = new Set(first.map(entry => entry.key));
    const taken = found.filter(entry => keys.has(entry.key));
    for (const { page: at, line } of taken)
      pages[at].items = pages[at].items.filter(item => !line.items.includes(item));
    result[zone] = {
      lines: first.map(entry => entry.line),
      page,
      counters: first.map(entry => entry.counter),
      on: new Set(taken.map(entry => entry.page)),
    };
  }
  return result;
}
