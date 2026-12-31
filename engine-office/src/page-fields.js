// Fields: parts of the text that depend on where the pages end. Such a run has
//   field   'PAGE', the number of the page, 'NUMPAGES', how many pages there are, 'SECTIONPAGES', how many this section has,
//           or 'PAGEREF', the number of the page on which the paragraph with the bookmark `target` begins
//   format  how the number is written, see list-numbers.js
//   x       the text that the program which wrote the file has saved
import { numberText } from './list-numbers.js';

/** What stands in the text until the pages are known, when the file has not saved anything. */
const PLACEHOLDER = '1';

const pageNumber = ({ section, number }, format) =>
  numberText(number, format ?? section.pageNumbers?.format);

/** The number of the page after `previous`. The first page of a section can have a number of its own. */
export function nextNumber(section, isFirst, previous) {
  const start = section.pageNumbers?.start;
  return isFirst && Number.isInteger(start) ? start : (previous?.number ?? 0) + 1;
}

/** The texts of all fields. Pages are { section, number, items }. */
export class PageFields {
  constructor() {
    this.used = new Map(); // the fields in the text, each with its section and the text it got
  }

  /** The text of a field in the body of a section. At first that is the saved one, later the one for the pages of `learn`. */
  textInBody(run, section) {
    const text = this.textOf(run, { section });
    this.used.set(run, { section, text });
    return text;
  }

  /** The text of a field on a page. In the body of a section the number of the page is not known. */
  textOf({ field, format, target, x = PLACEHOLDER }, page) {
    if (field === 'PAGE') return page.number === undefined ? x : pageNumber(page, format);
    if (!this.count) return x;
    if (field === 'NUMPAGES') return numberText(this.count, format);
    if (field === 'SECTIONPAGES') return numberText(this.sectionCounts.get(page.section), format);
    const place = field === 'PAGEREF' && this.places.get(target);
    return place ? pageNumber(place, format) : x;
  }

  /** Takes over the numbers of a finished layout. Returns true when a field in its text shows something else. */
  learn(pages) {
    this.count = pages.length;
    this.sectionCounts = new Map();
    this.places = new Map(); // the page on which each bookmark stands
    for (const page of pages) {
      const { section } = page;
      this.sectionCounts.set(section, (this.sectionCounts.get(section) ?? 0) + 1);
      for (const { k, names } of page.items)
        if (k === 'place')
          for (const name of names) if (!this.places.has(name)) this.places.set(name, page);
    }
    const used = [...this.used];
    this.used.clear();
    return used.some(([run, { section, text }]) => this.textOf(run, { section }) !== text);
  }

  /**
   * Writes the right numbers into the finished lines of a page. The lines stay as they are. A number with as many digits as the
   * old one takes the same room, any other is centred on it.
   */
  correct(page, engine) {
    const corrected = new Set();
    page.items = page.items.flatMap(item => {
      const run = item.k === 't' ? item.t.s : null;
      if (!run?.field) return [item];
      const text = this.textOf(run, { section: page.section });
      if (text === run.x) return [item];
      if (corrected.has(run)) return []; // a number such as "- 12 -" has several parts
      corrected.add(run);
      const old = page.items.filter(({ k, t }) => k === 't' && t.s === run);
      return centred(engine.tokenize([{ ...run, x: text }], false).tokens, old);
    });
  }
}

const widthOf = parts => parts.reduce((sum, { w }) => sum + w, 0);

/** Tokens as items of a display list, in the middle of the place that the items `old` had. */
function centred(tokens, old) {
  let x = old[0].x + (widthOf(old) - widthOf(tokens)) / 2;
  return tokens.map(t => {
    const item = { k: 't', x, y: old[0].y, t, w: t.w };
    x += t.w;
    return item;
  });
}
