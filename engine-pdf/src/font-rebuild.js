// The last step of a redaction. The fonts of a file still hold the letters of the words that are gone, and many
// programs number the letters in the order in which a text uses them. So every font that showed something on a
// changed page gets a new program and new tables with exactly the letters that the file still shows, in an order
// that has nothing to do with the text. Which fonts these are is known from font-marks.js.
//
// Everything is planned first, then done, and then the new file is read again and compared letter by letter. A font
// that cannot be rebuilt with certainty stays as it is, and the caller is told.
import { N, PDFDict, PDFStream } from './doc.js';
import { Sight, changedFonts, pagesToCompare } from './font-check.js';
import { Tags, fullName, isPartOfFont, replaceEntries, typeface } from './font-dict.js';
import { isPrivate } from './font-encoding.js';
import { fitForTyping, fontsForTyping } from './font-fields.js';
import { tellsNothing } from './font-harmless.js';
import { takeMarks } from './font-marks.js';
import { numbersFor } from './font-numbers.js';
import { newTexts, replaceTexts } from './font-texts.js';
import { Readers, attempt, dictOf, followFile, isFont, objectsOf } from './font-walk.js';
import { dropUnreached } from './places.js';

const TYPED = 'form fields need all letters for typing';
const DIFFERENT = 'the text would not be the same afterwards';

/**
 * Rebuilds all marked fonts of a document that is ready to be written. except: [{ number, why }], marked fonts that
 * stay as they are, by their numbers in this file. Returns
 *   failed   [{ number, why }]. When there are any, the document is not usable. Load the file again, and call this
 *            with them as exceptions
 *   kept     [{ font, why }], names of the fonts that stay as they are, and the reason
 *   pages, fontsOn  where to look at the result, see pagesToCompare()
 */
export function rebuildFonts(doc, { except = [] } = {}) {
  const marked = takeMarks(doc);
  const all = [...marked.keys()];
  const kept = new Map(except.map(({ number, why }) => [all[number], why]));
  const typed = fontsForTyping(doc);
  const wanted = new Map([...marked].filter(([font]) => !kept.has(font)));
  leaveSomeFonts(typed, wanted, kept);

  if (!wanted.size) return { failed: [], kept: named(kept), pages: [], fontsOn: [] };

  let job = planAll(doc, wanted);
  while (job.refused.size) {
    // The letters inside of a font that stays have to stay as well, so everything is counted again.
    for (const [font, why] of job.refused) {
      kept.set(font, why);
      wanted.delete(font);
    }
    job = planAll(doc, wanted);
  }
  const numberOf = font => all.indexOf(font);
  const { value: failed, error } = attempt(() => carryOut(doc, job, typed));
  const lost = failed ?? new Map([...wanted.keys()].map(font => [font, error.message]));
  return {
    failed: [...lost].map(([font, why]) => ({ number: numberOf(font), why })),
    kept: named(kept),
    ...pagesToCompare(job.use, job.plans, numberOf),
  };
}

const named = kept => [...kept].map(([font, why]) => ({ font: typeface(font), why }));

/**
 * Fonts that say nothing about a text stay. Those with known codes also have to stay complete for people who fill in
 * a form. An incomplete one is worth a sentence then.
 */
function leaveSomeFonts(typed, wanted, kept) {
  const readers = new Readers();
  for (const font of [...wanted.keys()]) {
    if (attempt(() => tellsNothing(font)).value) wanted.delete(font);
    else if (typed.has(font)) {
      const { value: fit } = attempt(() => fitForTyping(font, readers.of(font)));
      if (!fit?.isComplete && !fit?.isPublic) continue;
      wanted.delete(font);
      if (!fit.isComplete) kept.set(font, TYPED);
    }
  }
}

/* ---------- planning ---------- */

/**
 * wanted: Map font -> what may follow the text, see takeMarks(). Returns
 *   plans    Map font -> { reader, letters, codes, isRenumbered, name, encode }
 *   gone     fonts that nothing shows any more
 *   refused  Map font -> why it cannot be rebuilt
 */
function planAll(doc, wanted) {
  const readers = new Readers();
  const isWanted = font => wanted.has(font);
  const isWhole = font => !wanted.has(font);
  const { value: use, error } = attempt(() => followFile(doc, { isWanted, isWhole, readers }));
  const everything = error ? [...wanted.keys()].map(font => [font, error.message]) : [];
  const job = { use, readers, plans: new Map(), gone: new Set(), refused: new Map(everything) };
  if (error) return job;
  for (const [font, why] of use.problems) job.refused.set(font, why);
  const tags = new Tags(namesIn(doc));
  const shown = codesShown(use, readers, wanted, job.refused);
  for (const [font, { isNumbered, isScrambled }] of wanted) {
    if (job.refused.has(font)) continue;
    if (!shown.get(font).size) {
      job.gone.add(font);
      continue;
    }
    const { value: plan, error: problem } = attempt(() => {
      const reader = readers.of(font);
      if (isScrambled) reader.toUnicode = withoutPrivate(reader.toUnicode);
      const letters = [...shown.get(font)].map(([code, isSpaced]) => ({
        ...reader.letter(code),
        isSpaced,
      }));
      return { reader, ...numbersFor(reader, letters, isNumbered) };
    });
    if (problem) job.refused.set(font, problem.message);
    else job.plans.set(font, { ...plan, name: newName(font, plan.reader, tags) });
  }
  for (const plan of job.plans.values()) plan.encode = encoder(plan);
  return job;
}

const withoutPrivate = toUnicode => code => {
  const text = toUnicode(code);
  return isPrivate(text) ? null : text;
};

/** Font -> code -> whether it is somewhere shown with wider spaces. */
function codesShown({ units }, readers, wanted, refused) {
  const shown = new Map([...wanted.keys()].map(font => [font, new Map()]));
  for (const { shows } of units.values())
    for (const { font, texts, isSpaced } of shows.values()) {
      if (!shown.has(font) || refused.has(font)) continue;
      const codes = shown.get(font);
      const { error } = attempt(() => {
        const reader = readers.of(font);
        for (const { bytes } of texts)
          for (const code of reader.codesIn(bytes)) codes.set(code, codes.get(code) || isSpaced);
      });
      if (error) refused.set(font, error.message);
    }
  return shown;
}

/** The names of all fonts. Descriptions of fonts have their own. */
const namesIn = doc =>
  [...objectsOf(doc.context)]
    .map(dictOf)
    .filter(dict => dict instanceof PDFDict)
    .flatMap(dict => ['BaseFont', 'FontName'].map(key => dict.lookup(N(key))))
    .flatMap(name => (name?.decodeText ? [name.decodeText()] : []));

/** A font that is only a part of a typeface says so in its name. */
const newName = (font, { program }, tags) =>
  program || isPartOfFont(font) ? tags.next() + typeface(font) : fullName(font);

const encoder =
  ({ reader, codes }) =>
  bytes =>
    reader.bytesOf(reader.codesIn(bytes).map(code => codes.get(code)));

/* ---------- doing ---------- */

/** Changes the document. Returns a Map: font that has to stay as it is after all -> why. */
function carryOut(doc, { use, readers, plans, gone }, typed) {
  const fonts = new Set(plans.keys());
  const numbers = new Map();
  const before = new Sight(use, readers, numbers);
  for (const holder of use.units.keys()) before.of(holder, fonts); // while the old fonts are still there

  const changed = newTexts(use, plans, gone);
  const entries = new Map();
  const impossible = new Map();
  for (const [font, { reader, letters, isRenumbered, name }] of plans) {
    const { value, error } = attempt(() =>
      reader.rebuilt(letters, { isRenumbered, name, changed }),
    );
    if (error) impossible.set(font, error.message);
    else entries.set(font, value);
  }
  if (impossible.size) return impossible;
  for (const [font, list] of entries) replaceEntries(font, list);
  const refs = new Map(
    doc.context.enumerateIndirectObjects().map(([ref, object]) => [object, ref]),
  );
  replaceTexts(doc, changed, refs);
  dropFonts(doc, gone, use, typed);
  dropUnreached(doc);

  const isWanted = font => fonts.has(font);
  const newReaders = new Readers();
  const next = followFile(doc, {
    isWanted,
    isWhole: font => !isWanted(font),
    readers: newReaders,
  });
  const after = new Sight(next, newReaders, numbers);
  const drawn = new Set([...plans.values()].flatMap(({ letters }) => letters.map(l => l.glyph)));
  const placeOf = holder => {
    if (drawn.has(holder)) return null;
    return holder instanceof PDFStream ? doc.context.lookup(refs.get(holder)) : holder;
  };
  const different = [...next.problems.keys(), ...changedFonts(before, after, fonts, placeOf)];
  return new Map(different.map(font => [font, DIFFERENT]));
}

/**
 * Takes fonts out of all lists. One that a field or an instruction still names becomes a plain one that every
 * program has, and says nothing about letters.
 */
function dropFonts(doc, gone, { units }, typed) {
  if (!gone.size) return;
  const named = new Set(typed);
  for (const { choices } of units.values())
    for (const { font, isNeeded } of choices.values()) if (isNeeded) named.add(font);
  for (const font of gone)
    if (named.has(font)) replaceEntries(font, { Subtype: N('Type1'), BaseFont: N('Helvetica') });
  for (const object of objectsOf(doc.context)) {
    const holder = dictOf(object);
    if (!(holder instanceof PDFDict) || isFont(holder)) continue;
    for (const key of holder.keys()) {
      const font = holder.lookup(key);
      if (gone.has(font) && !named.has(font)) holder.delete(key);
    }
  }
}
