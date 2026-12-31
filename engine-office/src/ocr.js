// Text recognition with tesseract.js-core, driven from a small worker of our own: no download addresses, no browser database.
import { lineTurn } from './ocr-layer.js';
import { serve } from './ocr-worker.js';
import { inReadingOrder, isRightToLeftLine, isRightToLeftPage } from './word-order.js';

/** Tesseract finds the columns, lines and words of a whole page itself. */
const WHOLE_PAGE = 3;

/** The worker with the recogniser. Its calls are answered in the order in which they come. */
class Recogniser {
  #waiting = new Map(); // number of a job -> the functions that settle its promise
  #jobs = 0;
  #tell;
  #closedBy; // the error for all jobs once it is closed

  constructor(library) {
    const code = new Blob([library, `\n(${serve})();`], { type: 'text/javascript' });
    this.address = URL.createObjectURL(code);
    this.worker = new Worker(this.address);
    this.worker.onmessage = ({ data }) => this.#receive(data);
    this.worker.onerror = ({ message }) =>
      this.#giveUp(new Error(message || 'the worker for text recognition did not start'));
  }

  #receive({ id, progress, result, error }) {
    if (progress !== undefined) {
      this.#tell?.(progress / 100);
      return;
    }
    const job = this.#waiting.get(id);
    this.#waiting.delete(id);
    if (error) job?.reject(new Error(error));
    else job?.resolve(result);
  }

  #giveUp(error) {
    for (const { reject } of this.#waiting.values()) reject(error);
    this.#waiting.clear();
  }

  /** `tell` hears about the progress, from 0 to 1. */
  run(kind, job, tell) {
    this.#tell = tell;
    // A worker that has ended would never answer. This is so when Stop is pressed between two pages.
    if (this.#closedBy) return Promise.reject(this.#closedBy);
    this.#jobs += 1;
    const id = this.#jobs;
    return new Promise((resolve, reject) => {
      this.#waiting.set(id, { resolve, reject });
      this.worker.postMessage({ id, kind, ...job });
    });
  }

  close(error = new Error('closed')) {
    this.#closedBy ??= error;
    this.worker.terminate();
    URL.revokeObjectURL(this.address);
    this.#giveUp(error);
  }
}

/**
 * Starts a recogniser. js, wasm: the library. langs: [{ code, data }]. close() ends it at once, also while it reads: then
 * recognize() fails with the error that close() got.
 */
export async function createOcr({ js, wasm, langs }) {
  const recogniser = new Recogniser(js);
  try {
    await recogniser.run('start', { wasm, langs });
  } catch (error) {
    recogniser.close();
    throw error;
  }
  return {
    async recognize(image, { psm = WHOLE_PAGE, vars, progress } = {}) {
      const settings = { preserve_interword_spaces: '0', ...vars };
      const { table, conf } = await recogniser.run(
        'read',
        { image, psm, vars: settings },
        progress,
      );
      return { conf, lines: linesOfTable(table) };
    },
    close: error => recogniser.close(error),
  };
}

const NUMBER = /^[([]?[+-]?\d[\d.,/:-]*%?[)\]]?[.,:;]?$/;
const ARABIC_LETTER = /[\u0621-\u064A\u066E-\u06D3]/;
const ARABIC_DIGIT = /[\u0660-\u0669\u06F0-\u06F9]/;
const ANY_DIGIT = /[\d\u0660-\u0669\u06F0-\u06F9]/;

const isSamePlace = (a, b) => {
  const across = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const down = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return across > 0.6 * Math.max(a.w, b.w) && down > 0.5 * Math.min(a.h, b.h);
};

/**
 * The language data for Arabic and Urdu misreads Western digits, even with high confidence (12750 as 0). So English reads the
 * same picture too, and its numbers count. Every number that is not certain gets a `doubt`: { why, was }.
 */
export function mergeNumbers(lines, englishLines, minConf = 70) {
  const numbers = englishLines
    .flatMap(line => line.words)
    .filter(word => NUMBER.test(word.text) && word.conf >= minConf);
  for (const word of lines.flatMap(line => line.words)) {
    if (ARABIC_DIGIT.test(word.text)) {
      word.doubt = { why: 'arabic-digits' };
      continue;
    }
    if (ARABIC_LETTER.test(word.text)) continue;
    const english = numbers.find(number => isSamePlace(number, word));
    if (!english) {
      if (/\d/.test(word.text)) word.doubt = { why: 'unconfirmed' };
    } else if (english.text !== word.text) {
      word.doubt = { why: 'corrected', was: word.text };
      word.text = english.text;
      word.conf = english.conf;
    }
  }
}

/** Marks the words that may be wrong. A wrong digit does more harm than a wrong letter, so numbers need more confidence. */
export function markDoubtful(lines) {
  const words = lines.flatMap(line => line.words);
  const numbers = words.filter(word => ANY_DIGIT.test(word.text));
  const inArabicDigits = numbers.filter(word => ARABIC_DIGIT.test(word.text));
  // Then the other numbers of the page are most likely Arabic digits too, taken for Western ones: ١٥ is read as 10.
  if (inArabicDigits.length > 1 && inArabicDigits.length > numbers.length * 0.2)
    for (const word of numbers) word.doubt ||= { why: 'arabic-digits' };
  for (const word of words)
    if (word.conf < (numbers.includes(word) ? 80 : 60)) word.doubt ||= { why: 'unsure' };
}

/** Puts the words of all level lines into the order in which they are read. */
export function putInReadingOrder(lines) {
  const isArabicPage = isRightToLeftPage(lines);
  for (const line of lines)
    if (!lineTurn(line))
      line.words = inReadingOrder(line.words, isRightToLeftLine(line, isArabicPage));
}

/** The words of the lines. With `mark` it comes after every word that may be wrong. */
export const linesToText = (lines, mark = '') =>
  lines
    .map(line => line.words.map(word => word.text + (word.doubt ? mark : '')).join(' '))
    .join('\n');

/** Reads in the languages given and marks doubtful words. `eng`: English data for a second reader of numbers, or null. */
export async function createChecked({ js, wasm, langs, eng }) {
  const [main, english] = await Promise.all([
    createOcr({ js, wasm, langs }),
    eng ? createOcr({ js, wasm, langs: [{ code: 'eng', data: eng }] }) : null,
  ]);
  return {
    async recognize(image, options = {}) {
      const { psm, vars } = options;
      const [found, numbers] = await Promise.all([
        main.recognize(image, options),
        english?.recognize(image, { psm, vars }),
      ]);
      if (numbers) mergeNumbers(found.lines, numbers.lines);
      markDoubtful(found.lines);
      putInReadingOrder(found.lines);
      return found;
    },
    close(error) {
      main.close(error);
      english?.close(error);
    },
  };
}

/** The levels in the table of the recogniser. Above them are pages, blocks and paragraphs. */
const LINE = '4';
const WORD = '5';

/** The lines with their words, from the table that the recogniser writes: one row for each thing on the page. */
function linesOfTable(table) {
  const lines = new Map();
  for (const row of table.split('\n')) {
    const [level, page, block, paragraph, line, , x, y, w, h, conf, text] = row.split('\t');
    const key = [page, block, paragraph, line].join('.');
    const place = { x: Number(x), y: Number(y), w: Number(w), h: Number(h) };
    if (level === LINE) lines.set(key, { ...place, words: [] });
    if (level === WORD && text?.trim())
      lines.get(key)?.words.push({ ...place, conf: Number(conf), text: text.trim() });
  }
  return [...lines.values()].filter(({ words }) => words.length);
}
