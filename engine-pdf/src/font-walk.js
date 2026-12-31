// Goes through a whole file: every object in it, every font, and every drawing that can show text in some fonts.
import { N, PDFArray, PDFDict, PDFRef, PDFStream, inherited, nameOf } from './doc.js';
import { commentsOf } from './comments.js';
import { CannotRebuild } from './font-bytes.js';
import { CompositeFont } from './font-composite.js';
import { DrawnFont } from './font-drawn.js';
import { SimpleFont } from './font-simple.js';
import { FontUse } from './font-use.js';

export const dictOf = object => (object instanceof PDFStream ? object.dict : object);

/** Every dictionary, list and stream of the file, once. Those that stand inside of others are included. */
export function* objectsOf(context) {
  const waiting = context.enumerateIndirectObjects().map(([, object]) => object);
  while (waiting.length) {
    const object = waiting.pop();
    const holder = dictOf(object);
    if (!(holder instanceof PDFDict || holder instanceof PDFArray)) continue;
    yield object;
    const values = holder instanceof PDFArray ? holder.asArray() : holder.values();
    for (const value of values) if (!(value instanceof PDFRef)) waiting.push(value);
  }
}

const kindOf = font => nameOf(font.lookup(N('Subtype')));

export const isFont = object =>
  object instanceof PDFDict &&
  /^(Type0|Type1|MMType1|TrueType|Type3)$/.test(kindOf(object)) &&
  !!(object.get(N('BaseFont')) || object.get(N('CharProcs')));

/** Reads each font once. */
export class Readers {
  #known = new Map();

  /** Throws CannotRebuild when the font cannot be read. */
  of(font) {
    if (!this.#known.has(font))
      this.#known.set(
        font,
        attempt(() => newReader(font)),
      );
    const { value, error } = this.#known.get(font);
    if (error) throw error;
    return value;
  }

  /** The drawing of a letter in a Type 3 font, or null. */
  drawingOf = (font, code) => attempt(() => this.of(font).drawingOf(code)).value ?? null;
}

function newReader(font) {
  const kind = kindOf(font);
  if (kind === 'Type0') return new CompositeFont(font);
  if (kind === 'Type3') return new DrawnFont(font);
  if (/^(Type1|MMType1|TrueType)$/.test(kind)) return new SimpleFont(font);
  throw new CannotRebuild();
}

/** { value } or { error }. Damaged data can break any step, and then a font stays as it is. */
export function attempt(work) {
  try {
    return { value: work() };
  } catch (error) {
    if (!(error instanceof CannotRebuild)) console.warn(error);
    return { error: error instanceof CannotRebuild ? error : new CannotRebuild() };
  }
}

/* ---------- drawings ---------- */

/**
 * Follows every drawing of the file that can show a wanted font, also those that no page draws. isWhole(font): all
 * letters of this Type 3 font stay in the file, whether something shows them or not.
 */
export function followFile(doc, { isWanted, isWhole, readers }) {
  const leads = finder(isWanted);
  const use = follow(doc, { isWanted, isWhole, readers, leads });
  // A form can take a font from the page that draws it. Then pages without such a font matter as well.
  const isBorrowed = [...use.units.values()].some(({ shows }) =>
    [...shows.values()].some(show => show.isBorrowed && isWanted(show.font)),
  );
  return isBorrowed ? follow(doc, { isWanted, isWhole, readers, leads: () => true }) : use;
}

function follow(doc, { isWanted, isWhole, readers, leads }) {
  const use = new FontUse({ isWanted, drawingOf: readers.drawingOf });
  const pages = doc.getPages();
  const fields = doc.catalog.lookup(N('AcroForm'));
  const outers = [fields instanceof PDFDict ? fields.lookup(N('DR')) : null];
  const isOuterWanted = outers.some(leads);
  pages.forEach(({ node }, page) => {
    const resources = inherited(node, 'Resources');
    const isWantedHere = leads(resources);
    if (isWantedHere) use.page(node, page);
    // The look of a comment can use the fonts of the page.
    for (const comment of commentsOf({ node }))
      if (isWantedHere || isOuterWanted || leads(comment.lookup(N('AP'))))
        use.comment(comment, { page, resources, outers });
  });
  const known = new Set(pages.map(({ node }) => node));
  for (const object of objectsOf(doc.context)) {
    if (use.units.has(object) || known.has(object)) continue;
    if (isDrawing(object) && leads(object)) use.drawing(object);
    else if (isPage(object) && leads(inherited(object, 'Resources'))) use.page(object);
    else if (isFont(object) && isWhole(object)) followLetters(use, object, leads);
  }
  return use;
}

const isPage = object =>
  object instanceof PDFDict && /^(Page|Template)$/.test(nameOf(object.lookup(N('Type'))));

const isDrawing = object =>
  object instanceof PDFStream &&
  (nameOf(object.dict.lookup(N('Subtype'))) === 'Form' ||
    object.dict.get(N('PatternType')) !== undefined);

function followLetters(use, font, leads) {
  const drawings = font.lookup(N('CharProcs'));
  if (!(drawings instanceof PDFDict) || !leads(font)) return;
  for (const name of drawings.keys()) {
    const drawing = drawings.lookup(name);
    if (drawing instanceof PDFStream && !use.units.has(drawing))
      use.drawing(drawing, { resources: font.lookup(N('Resources')) });
  }
}

const UPWARDS = /^\/(Parent|P|Pg)$/; // entries that lead back to a page

/** Returns a function that tells whether a wanted font can be reached from a part of the file. */
function finder(isWanted) {
  const leading = new Set();
  const others = new Set();
  return start => {
    const seen = new Set();
    const waiting = [start];
    while (waiting.length) {
      const object = waiting.pop();
      if (leading.has(object) || (object instanceof PDFDict && isWanted(object))) {
        leading.add(start);
        return true;
      }
      const holder = dictOf(object);
      const isList = holder instanceof PDFArray;
      if (!(isList || holder instanceof PDFDict) || others.has(object) || seen.has(object))
        continue;
      seen.add(object);
      if (isFont(holder) && kindOf(holder) !== 'Type3') continue;
      const keys = isList ? holder.asArray().map((_, i) => i) : holder.keys();
      for (const key of keys) if (!UPWARDS.test(String(key))) waiting.push(holder.lookup(key));
    }
    for (const object of seen) others.add(object);
    return false;
  };
}
