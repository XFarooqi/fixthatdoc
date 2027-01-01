'use strict';
// What a redaction tells the user: which words are still somewhere, what else was removed, and what looks different now.
const DC = window.DC;
const P = DC.pdf;

/** The hidden parts of a file by their names in the engine, in the order in which they are listed. */
const PARTS = {
  bookmarks: 'bookmarks',
  properties: 'document properties',
  fields: 'form fields',
  comments: 'comments',
  descriptions: 'hidden descriptions',
  links: 'link addresses',
  'link targets': 'link targets',
  'page labels': 'page labels',
  layers: 'layer names',
  scripts: 'scripts',
  names: 'internal names',
  other: 'hidden data',
};
/** The same for one place, when only a single word of a removed text is there. */
const PLACES = {
  bookmarks: 'a bookmark',
  fields: 'a form field',
  field: 'a form field',
  comments: 'a comment',
  comment: 'a comment',
  descriptions: 'a hidden description',
  links: 'a link address',
  'link targets': 'a link target',
  'page labels': 'a page label',
  layers: 'a layer name',
  scripts: 'a script',
  names: 'an internal name',
};
const partNames = parts =>
  Object.keys(PARTS)
    .filter(part => parts.includes(part))
    .map(part => PARTS[part])
    .join(', ');

const unique = list => [...new Set(list)];
const quoted = text => `"${text.length > 40 ? `${text.slice(0, 40)}…` : text}"`;
/** At most `most` items, and how many more there are. */
const listed = (items, most, between = ', ') =>
  items.slice(0, most).join(between) +
  (items.length > most ? ` and ${items.length - most} more` : '');

/* ---------- after a run ---------- */

const LOOK_THROUGH = 'Look through the pages before you pass the file on.';
const AFTER_SEARCH = `Search finds text only. Look for the same words in pictures and scans yourself. Words that are split between two pages or written in an unusual way may be missed. ${LOOK_THROUGH}`;
const AFTER_BOXES = `The same words may still be elsewhere in the file, in pictures or written differently. ${LOOK_THROUGH}`;

function tellAbout(report, { words }, ctx) {
  const { cleaned, visible, comments, attachments, asPicture, safest, fonts, unseen } = report;
  if (unseen.length) ctx.note(unseenNote(unseen));
  for (const entry of report.empty) ctx.note(emptyNote(entry));
  for (const page of report.cropped)
    ctx.note(`Page ${page + 1} was cropped. What lay outside of the visible part is removed, too.`);
  for (const { page, letters } of report.touched)
    ctx.note(
      `Page ${page + 1}: a box touches these letters, but they are still there: ${listed(
        letters.map(quoted),
        10,
      )}. Make the box larger to remove them.`,
    );
  if (visible.length)
    ctx.note(
      `The same text is still in places you did not mark: ${listed(places(visible), 6, '; ')}.`,
    );
  if (cleaned.length)
    ctx.note(`The same text was also removed from: ${partNames(cleaned)}.`, 'fact');
  tellAboutEchoes(report.echoes, ctx);
  if (report.hadProperties)
    ctx.note("The document's title, author and other properties were removed as well.", 'fact');
  if (report.signatures)
    ctx.note(
      'The digital signatures were removed, because they are no longer valid after a change. The document has to be signed again.',
    );
  if (attachments.length) ctx.note(attachmentNote(attachments));
  if (comments) {
    const where = words.length ? 'under a box or with the words you searched for' : 'under a box';
    const what =
      comments === 1 ? '1 comment, link or field ' : `${comments} comments, links or fields `;
    ctx.note(what + where + (comments === 1 ? ' was removed.' : ' were removed.'));
  }
  const wasCut = ({ page }) => !asPicture.includes(page);
  for (const { page, pages, isHere } of merged(report.elsewhere.filter(wasCut))) {
    const others = [
      isHere && 'in another place on that page',
      pages.length && `on ${P.pageText(pages, 'page')}`,
    ];
    ctx.note(
      `A picture under a box on page ${page + 1} is also ${others
        .filter(Boolean)
        .join(' and ')}, where it was not changed.`,
    );
  }
  for (const why of unique(fonts.map(font => font.why)))
    ctx.note(fontNote(unique(fonts.filter(font => font.why === why).map(({ font }) => font)), why));
  if (safest)
    ctx.note(
      'Marked pages are now pictures. Their text can no longer be selected or searched.',
      'fact',
    );
  else if (asPicture.length)
    ctx.note(
      `${
        P.pageText(asPicture) +
        (asPicture.length > 1 ? ' were turned into pictures' : ' was turned into a picture')
      }, because the content could not be taken out exactly. Text there can no longer be selected or searched.`,
    );
  if (words.length) ctx.note(AFTER_SEARCH);
  else if (report.hadText) ctx.note(AFTER_BOXES);
}

/** Fonts that could not be cleaned. Some have no name. */
function fontNote(names, why) {
  const known = names.filter(Boolean).map(quoted);
  return `${
    forOneOrMore(names, 'The font ', 'The fonts ') +
    (known.length ? listed(known, 4) : 'without a name')
  } could not be cleaned, because ${why}${forOneOrMore(
    names,
    '. Its letters',
    '. Their letters',
  )} may still give hints about removed words. To be sure, print this PDF to a new PDF file, and redact that one.`;
}

/** Boxes that hid nothing: { page, count, total }. */
function emptyNote({ page, count, total }) {
  const which =
    total === 1 ? 'the box' : count === 1 ? 'one of the boxes' : `${count} of the boxes`;
  return `Page ${page + 1}: there was nothing to remove under ${which}.`;
}

/** At most five words, each with all its places. Of words that are all over the document only names are listed. */
function tellAboutEchoes(echoes, ctx) {
  const isOrdinary = ({ text }) => /^\p{Ll}/u.test(text);
  const often = echoes.filter(echo => echo.isOften && echo.places.length && !isOrdinary(echo));
  if (often.length)
    ctx.note(
      `${forOneOrMore(often, 'This word from under a box is', 'These words from under a box are')} also in many other places: ${listed(
        often.map(({ text }) => quoted(text)),
        10,
      )}.`,
    );
  const elsewhere = echoes.filter(({ places, isOften }) => places.length && !isOften);
  for (const { text, places } of elsewhere.slice(0, 5)) {
    const isOnPage = ({ kind }) => kind === 'page';
    const parts = places
      .filter(place => !isOnPage(place))
      .map(
        ({ kind, page }) =>
          (PLACES[kind] || 'hidden data') + (page === undefined ? '' : ` on page ${page + 1}`),
      );
    const pages = places.filter(isOnPage).map(({ page }) => page);
    if (pages.length) parts.push(P.pageText(pages, 'page'));
    ctx.note(`The word ${quoted(text)} from under a box is also in: ${unique(parts).join(', ')}.`);
  }
  const more = elsewhere.length - 5;
  if (more > 0)
    ctx.note(
      `${DC.plural(more, 'more word')} from under a box ${
        more === 1 ? 'is' : 'are'
      } also somewhere else in the file.`,
    );
  const inName = echoes.filter(({ isInName }) => isInName).map(({ text }) => quoted(text));
  if (inName.length) ctx.note(`The name of the file still contains ${listed(inName, 5)}.`);
}

const unseenOn = (pages, has, have) =>
  `${P.pageText(pages)} ${pages.length > 1 ? have : has} hidden text that anyone can copy, for example from text recognition (OCR) of a scan.`;
/** Before the run. */
const unseenPlan = pages =>
  `${unseenOn(pages, 'has', 'have')} It may not lie exactly on the words you see, so a box can miss it.`;
/** After it. */
const unseenNote = pages =>
  `${unseenOn(pages, 'still has', 'still have')} It may not lie exactly on the words you see, so something you wanted gone can still be in it. To remove all of it, turn on "Turn marked pages into pictures" and try again.`;

const namedFiles = names => `${DC.plural(names.length, 'attached file')} (${listed(names, 4)}). `;
const forOneOrMore = (names, one, more) => (names.length === 1 ? one : more);
/** Before the run. */
const attachmentPlan = names =>
  `This PDF carries ${namedFiles(names)}${forOneOrMore(
    names,
    'It',
    'They',
  )} will be removed, because files inside a PDF cannot be checked.`;
/** After it. */
const attachmentNote = names =>
  `This PDF carried ${namedFiles(names)}${forOneOrMore(
    names,
    'It was',
    'They were',
  )} removed, because files inside a PDF cannot be checked.`;

/** One entry for each page, however many pictures are on it. */
function merged(entries) {
  return unique(entries.map(({ page }) => page)).map(page => {
    const own = entries.filter(entry => entry.page === page);
    return {
      page,
      pages: unique(own.flatMap(({ pages }) => pages)),
      isHere: own.some(({ isHere }) => isHere),
    };
  });
}

/** [{ text, kind, page }] -> '"Sana Malik" on pages 2, 5', '"Sana Malik" in a comment on page 7' */
function places(visible) {
  const groups = new Map();
  for (const { text, kind, page } of visible) {
    const key = `${kind} ${text.toLowerCase()}`;
    if (!groups.has(key)) groups.set(key, { text, kind, pages: [] });
    groups.get(key).pages.push(page);
  }
  return [...groups.values()].map(({ text, kind, pages }) => {
    const holder = /^(comment|field|link)$/.test(kind) ? ` in a ${kind}` : '';
    const known = pages.filter(page => page !== undefined);
    return quoted(text) + holder + (known.length ? P.pageText(known, ' on page') : '');
  });
}

P.redactionNotes = { attachmentPlan, listed, partNames, quoted, tellAbout, unique, unseenPlan };
