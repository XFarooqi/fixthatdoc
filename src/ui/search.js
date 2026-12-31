'use strict';
// Finds tools by words in any order and puts the best match first. Small typing mistakes are forgiven.
const DC = window.DC;

/** One spelling for what people see as the same word: no capitals, no accents, one form of each Arabic letter. */
const simplify = text =>
  text
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[هةۃ]/g, 'ہ');

// What people write for the same thing. The names of the tools use the words on the right.
const SAME = {
  doc: 'word',
  docx: 'word',
  xls: 'excel',
  xlsx: 'excel',
  ppt: 'powerpoint',
  pptx: 'powerpoint',
  jpeg: 'jpg',
  tif: 'tiff',
  htm: 'html',
  txt: 'text',
  into: 'to',
  as: 'to',
};

/** The basic form of a word: "docx" is word, "pages" is page, and "الصور" is "صور" with its article. */
const basic = word =>
  SAME[word] || word.replace(/^(\w{2,}[^s])s$/, '$1').replace(/^[وبف]?ال(?=\p{L}{3})/u, '');

const wordsOf = text =>
  simplify(text)
    .replace(/(\p{L})2(?=\p{L})/gu, '$1 to ') // "pdf2word"
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

const spaced = text => ' ' + wordsOf(text).map(basic).join(' ') + ' ';

const FILLER = new Set(
  wordsOf(
    'a an and app can convert create do file files for free from how i in is it make me my need of on one or please the to tool use want with',
  ),
);

const MOST_GUESSES = 6; // shown when no tool matches all words

let index = null;

/** In the order of the start page, which decides between tools that fit equally well. */
function buildIndex() {
  return DC.categories
    .flatMap(({ tools }) => tools)
    .map(tool => {
      const kinds = DC.expand(tool.accept || []);
      const words = [
        [tool.name, 6],
        [tool.keywords, 4],
        [DC.searchWords(tool), 4],
        [[...kinds, ...kinds.map(DC.ext)].join(' '), 2],
        [tool.desc, 1],
      ].flatMap(([text, weight]) =>
        wordsOf(text).flatMap(word =>
          [...new Set([word, basic(word)])].map(form => ({ word: form, weight })),
        ),
      );
      return { tool, words, name: spaced(tool.name), keywords: spaced(tool.keywords) };
    });
}

const beginsOrContains = (word, query) =>
  word === query ? 4 : word.startsWith(query) ? 3 : word.includes(query) ? 1 : 0;

/** The number of wrong, missing, extra or swapped letters between two words. */
function mistakes(a, b) {
  let beforeLast = [];
  let last = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + same);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        row[j] = Math.min(row[j], beforeLast[j - 2] + 1);
    }
    beforeLast = last;
    last = row;
  }
  return last[b.length];
}

/** Compares with the whole word and with its beginning, because the query may not be finished. */
function almost(word, query) {
  const allowed = query.length < 4 ? 0 : query.length < 7 ? 1 : 2;
  if (!allowed || word.length < query.length - allowed) return 0;
  const beginning = word.slice(0, query.length);
  return Math.min(mistakes(word, query), mistakes(beginning, query)) <= allowed ? 1 : 0;
}

/** The best weight a query word reaches in a tool, or 0. */
const best = (words, query, compare) =>
  Math.max(0, ...words.map(({ word, weight }) => compare(word, query) * weight));

/** How a word of the query is compared: exactly if any tool has it, else with a few mistakes, else not at all. */
const comparison = word =>
  [beginsOrContains, almost].find(compare => index.some(({ words }) => best(words, word, compare)));

/**
 * "word to pdf" and "pdf to word" have the same words, so their order counts too. For "png to pdf" it
 * is enough that a name ends with "to pdf". The last word may still be unfinished.
 */
function orderBonus(query, { name, keywords }) {
  if (name.includes(' ' + query.join(' '))) return 60;
  let bonus = keywords.includes(' ' + query.join(' ')) ? 30 : 0;
  query.forEach((word, i) => {
    if (word !== 'to' || i === 0) return;
    const from = ' ' + query[i - 1] + ' to ';
    const to = ' to ' + (query[i + 1] || '');
    const whole = from + (query[i + 1] || '');
    if (name.includes(whole)) bonus = Math.max(bonus, 60);
    else if (keywords.includes(whole) || name.includes(from) || name.includes(to))
      bonus = Math.max(bonus, 30);
  });
  return bonus;
}

const sum = numbers => numbers.reduce((a, b) => a + b, 0);

/** Tools that match every word of the query, best first. If there is none, those that match it best. */
DC.findTools = query => {
  index ||= buildIndex();
  const all = wordsOf(query).map(basic);
  const useful = all.filter(word => !FILLER.has(word));
  const wanted = (useful.length ? useful : all)
    .map(word => ({ word, compare: comparison(word) }))
    .filter(({ compare }) => compare); // a word that fits no tool at all says nothing
  if (!wanted.length) return [];
  const found = index.map(entry => ({
    tool: entry.tool,
    scores: wanted.map(({ word, compare }) => best(entry.words, word, compare)),
    bonus: orderBonus(all, entry),
  }));
  const complete = found.filter(({ scores }) => scores.every(Boolean));
  if (complete.length)
    return ranked(complete.map(({ tool, scores, bonus }) => [tool, sum(scores) + bonus]));
  // A word that only a few tools have says more than one that many have.
  const spread = wanted.map((_, i) => found.filter(({ scores }) => scores[i]).length);
  const partly = found.map(({ tool, scores, bonus }) => {
    const score = sum(scores.map((points, i) => points / spread[i]));
    return [tool, score && score + bonus];
  });
  return ranked(partly).slice(0, MOST_GUESSES);
};

const ranked = pairs =>
  pairs
    .filter(([, score]) => score > 0)
    .sort(([, a], [, b]) => b - a)
    .map(([tool]) => tool);
