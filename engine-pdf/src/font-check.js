// Compares what a file shows before and after its fonts were rebuilt: every letter of every text, with its look,
// its width and its meaning. The new fonts are read from the new file for that.
import { PDFStream } from './doc.js';
import { identityOf } from './font-numbers.js';

const MOST_PAGES = 12; // that are looked at for letters which the marked pages do not show

/** What all letters of a file look like, as numbers: the same number for the same letter. */
export class Sight {
  #letters = new Map(); // font -> code -> number
  #texts = new Map();

  /** numbers: a Map that two objects share when they are compared. */
  constructor(use, readers, numbers) {
    Object.assign(this, { use, readers, numbers });
  }

  /** [{ font, look }] for every instruction of a page or stream that shows text in one of the fonts. */
  of(holder, fonts) {
    if (!this.#texts.has(holder)) {
      const shows = [...(this.use.units.get(holder)?.shows.values() ?? [])];
      const looks = shows
        .filter(({ font }) => fonts.has(font))
        .map(({ font, texts, isSpaced }) => {
          const reader = this.readers.of(font);
          const codes = texts.map(({ bytes }) => reader.codesIn(bytes));
          const look = codes.map(list =>
            list.map(code => this.numberOf(font, code, isSpaced, fonts)),
          );
          return { font, look: look.map(list => list.join(' ')).join('|') };
        });
      this.#texts.set(holder, looks);
    }
    return this.#texts.get(holder);
  }

  numberOf(font, code, isSpaced, fonts) {
    const reader = this.readers.of(font);
    if (!this.#letters.has(font)) this.#letters.set(font, new Map());
    const known = this.#letters.get(font);
    if (!known.has(code)) {
      const letter = reader.letter(code);
      const inner = letter.glyph instanceof PDFStream ? this.of(letter.glyph, fonts) : [];
      const key = identityOf(letter) + inner.map(({ look }) => look).join('/');
      if (!this.numbers.has(key)) this.numbers.set(key, this.numbers.size);
      known.set(code, this.numbers.get(key));
    }
    // The width of a space can depend on its code.
    return known.get(code) + (isSpaced && reader.isSpace(code) ? '+' : '');
  }
}

/**
 * Fonts whose texts are not what they were. before, after: Sights. placeOf(holder): where the drawing of a page or
 * stream is after the change, or null when a font holds it.
 */
export function changedFonts(before, after, fonts, placeOf) {
  const changed = new Set();
  for (const holder of before.use.units.keys()) {
    const place = placeOf(holder);
    if (!place) continue;
    const [old, now] = [before.of(holder, fonts), after.of(place, fonts)];
    if (old.length !== now.length) for (const { font } of [...old, ...now]) changed.add(font);
    else
      old.forEach(({ font, look }, i) => {
        if (font !== now[i].font || look !== now[i].look) changed.add(font).add(now[i].font);
      });
  }
  return changed;
}

/**
 * Where to look at the result. numberOf(font): its number. Returns
 *   pages    numbers of pages that together show as many letters of the fonts as possible
 *   fontsOn  [{ page, fonts }], the numbers of the changed fonts on every page
 */
export function pagesToCompare({ units }, plans, numberOf) {
  const seenOn = new Map(); // page -> font -> codes
  for (const { pages, shows } of units.values())
    for (const page of pages) {
      if (!seenOn.has(page)) seenOn.set(page, new Map());
      const fonts = seenOn.get(page);
      for (const { font, texts } of shows.values()) {
        if (!plans.has(font)) continue;
        if (!fonts.has(font)) fonts.set(font, new Set());
        const { reader } = plans.get(font);
        for (const { bytes } of texts)
          for (const code of reader.codesIn(bytes)) fonts.get(font).add(code);
      }
    }
  const lists = [...seenOn].map(([page, fonts]) => ({
    page,
    letters: [...fonts].flatMap(([font, codes]) =>
      [...codes].map(code => numberOf(font) + ' ' + code),
    ),
  }));
  const known = new Set();
  const pages = [];
  for (const { page, letters } of lists.sort((a, b) => b.letters.length - a.letters.length)) {
    if (pages.length === MOST_PAGES) break;
    if (letters.every(letter => known.has(letter))) continue;
    pages.push(page);
    for (const letter of letters) known.add(letter);
  }
  const fontsOn = [...seenOn].map(([page, fonts]) => ({
    page,
    fonts: [...fonts.keys()].map(numberOf),
  }));
  return { pages, fontsOn };
}
