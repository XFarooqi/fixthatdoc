'use strict';
const DC = window.DC;

const DASHES = /\s*[-\u2010-\u2015\u2212]\s*/g; // "1 - 3" is one part, not three
const SEPARATORS = /[,;\s\u060c\u061b]+/; // also the Arabic comma and semicolon
const ARABIC_DIGITS = /[\u0660-\u0669\u06f0-\u06f9]/g;
const latinDigit = digit => String(digit.charCodeAt(0) & 15);

/** How to write a choice of pages, for the help of an option. */
DC.PAGES_HELP = 'For example 1-3, 5, 8-last, odd or even.';

/** The option of every tool that can leave pages out. */
DC.pagesOption = {
  id: 'pages',
  type: 'text',
  label: 'Pages',
  def: '',
  placeholder: 'All pages',
  help: DC.PAGES_HELP,
};

/**
 * Reads a page choice such as "1-3, 5, last" or "odd" and returns page indexes from 0, in the order
 * written. "7-3" counts down. Pages that do not exist are an error, not something to skip.
 */
DC.parsePages = (text, pageCount, { allowEmpty = true } = {}) => {
  const choice = String(text ?? '')
    .trim()
    .toLowerCase();
  if (!choice && !allowEmpty)
    throw new DC.UserError('Enter which pages to use, for example 1-3, 5.');
  if (!choice || choice === 'all') return countUp(1, pageCount);
  const pages = choice
    .replace(ARABIC_DIGITS, latinDigit)
    .replace(DASHES, '-')
    .split(SEPARATORS)
    .filter(Boolean)
    .flatMap(part => pagesOf(part, pageCount));
  if (!pages.length)
    throw new DC.UserError(
      'No pages match "' + text + '". This file has ' + DC.plural(pageCount, 'page') + '.',
    );
  return pages;
};

function pagesOf(part, pageCount) {
  if (part === 'odd') return countUp(1, pageCount, 2);
  if (part === 'even') return countUp(2, pageCount, 2);
  const range = /^([a-z0-9]*)-([a-z0-9]*)$/.exec(part);
  if (!range || !(range[1] || range[2])) return [pageNumber(part, pageCount) - 1];
  const from = range[1] ? pageNumber(range[1], pageCount) : 1;
  const to = range[2] ? pageNumber(range[2], pageCount) : pageCount;
  return from <= to ? countUp(from, to) : countUp(to, from).reverse();
}

/** Page indexes for the page numbers from..to. */
function countUp(from, to, step = 1) {
  const pages = [];
  for (let number = from; number <= to; number += step) pages.push(number - 1);
  return pages;
}

function pageNumber(text, pageCount) {
  if (text === 'last' || text === 'end') return pageCount;
  const number = Number(text);
  if (!/^\d+$/.test(text) || !number)
    throw new DC.UserError('"' + text + '" is not a page number.');
  if (number > pageCount)
    throw new DC.UserError(
      'Page ' + number + ' does not exist. This file has ' + DC.plural(pageCount, 'page') + '.',
    );
  return number;
}
