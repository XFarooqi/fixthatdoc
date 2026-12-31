// Fonts that people use to type in form fields. They need more letters than those that are shown today.
import { N, PDFHexString, PDFString } from './doc.js';
import { scan } from './content.js';
import { dictIn, isPartOfFont } from './font-dict.js';
import { attempt, dictOf, objectsOf } from './font-walk.js';

/** The fonts that the default looks of fields name. With forms of the kind XFA nobody knows, so it is all of them. */
export function fontsForTyping(doc) {
  const form = dictIn(doc.catalog, 'AcroForm');
  const fonts = dictIn(dictIn(form, 'DR'), 'Font');
  if (!fonts) return new Set();
  const names = new Set();
  for (const object of objectsOf(doc.context)) {
    const look = dictOf(object).lookup?.(N('DA'));
    if (!(look instanceof PDFString || look instanceof PDFHexString)) continue;
    for (const [operator, args] of scan(look.asBytes()))
      if (operator === 'Tf') names.add(args[args.length - 2]);
  }
  const isNamed = key => !!form.get(N('XFA')) || names.has('/' + key.decodeText());
  return new Set(
    fonts
      .keys()
      .filter(isNamed)
      .map(key => fonts.lookup(key)),
  );
}

const LAST_USUAL = 126;
/** What every keyboard has. */
const USUAL = Array.from({ length: LAST_USUAL - 32 }, (_, i) => String.fromCharCode(33 + i));

/**
 * What typing needs. isPublic: codes are characters, so programs know which code to write. isComplete: every usual
 * character is there, and the font does not say that it is only a part.
 */
export function fitForTyping(font, reader) {
  if (!reader.program) return { isPublic: true, isComplete: true };
  const found = new Set();
  const inPlace = new Set(); // the same, with the character as its code
  let isPublic = reader.size === 1;
  for (let number = 0; number < 256 ** reader.size; number++) {
    const bytes = reader.size > 1 ? [number >> 8, number & 255] : [number];
    const [code] = reader.codesIn(Uint8Array.from(bytes));
    const { value: meaning } = attempt(() => reader.meaningOf(code));
    if (!USUAL.includes(meaning)) continue;
    // Codes after these can stand for a second hyphen and the like.
    const isInPlace = meaning === String.fromCharCode(number);
    if (!isInPlace && number <= LAST_USUAL) isPublic = false;
    const { value: letter } = attempt(() => reader.letter(code));
    if (!letter || letter.glyph === null) continue;
    found.add(meaning);
    if (isInPlace) inPlace.add(meaning);
  }
  if (!found.size || inPlace.size < found.size) isPublic = false;
  const isComplete = !isPartOfFont(font) && USUAL.every(char => found.has(char));
  return { isPublic, isComplete };
}
