// The first step of a redaction: takes everything under the marked boxes out of the pages. The black boxes are
// drawn afterwards, and traces.js cleans the rest of the file.
import {
  N,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFRef,
  inherited,
  numbers,
  pageContent,
} from './doc.js';
import { PictureBlanker } from './blank.js';
import { around, meets, over } from './boxes.js';
import {
  commentsOf,
  dropComments,
  looksOf,
  rectOf,
  showsItsText,
  visibleTexts,
} from './comments.js';
import { cutContent } from './cut.js';
import { markFonts } from './font-marks.js';
import { CannotCut, readFont } from './fonts.js';
import { stream } from './overlay.js';
import { Copier } from './copier.js';
import { leftoverFinder } from './match.js';
import { writePdf } from './open.js';
import { pruneResources } from './prune.js';
import { pageView } from './pages.js';
import { newQpdf, qpdfAvailable } from './qpdf.js';

/**
 * marks: [{ page, rects, letters, asPicture }], with the letters that PDFium found (see pdfium-worker.js).
 *   asPicture: the page becomes a picture afterwards, so only its comments and descriptions are taken care of here.
 * words: searched by the user. Comments that say them are removed, wherever they are.
 * decoded: samples of pictures that only PDFium can read, see PictureBlanker.
 * Returns
 *   failed     [{ page, why }], pages that cannot be cut and have to become pictures
 *   gone       [{ page, boxes }], where something was taken out as a whole
 *   cropped    pages where something was taken out that lay outside of their visible part
 *   empty      [{ page, count, total }], how many of the boxes on a page hid nothing
 *   comments   number of comments, links and fields that were removed
 *   texts      what these comments and fields said
 *   removed    [{ page, rect }], where they were
 *   elsewhere  [{ page, pages, isHere }], a picture under a box on `page` that is also on other pages, or in another
 *              place on the same page
 *   wanted     references of pictures that PDFium has to read before this can be done again
 */
export async function cutPages(doc, { marks, words = [], decoded }) {
  const pages = doc.getPages();
  const markedPages = marks.map(({ page }) => page);
  markFonts(doc, markedPages, commentsSaying(pages, words)); // while the words are still there
  const pictures = new PictureBlanker(
    doc.context,
    qpdfAvailable() ? await newQpdf() : null,
    decoded,
  );
  const fontOf = remembered(readFont);
  const result = { failed: [], gone: [], cropped: [] };
  const silenced = [];
  const replaced = new Map(); // tag -> what is drawn instead, or null
  const replacedOn = new Map(); // page -> tags
  const used = new Set(); // boxes that hid something
  const tidied = new Map();
  pruneResources(doc);
  const usersBefore = drawnBy(pages);
  for (const { page, rects, letters, asPicture } of marks) {
    const area = {
      marks: rects,
      visible: visiblePart(pages[page]),
      fontOf,
      inkAt: inkFinder(letters),
      blank: asPicture ? ref => ref : (ref, places) => pictures.blank(ref, places),
      samplesOf: asPicture ? () => null : picture => pictures.samplesOfInline(picture),
      tidied,
      gone: [],
      used,
      replaced: [],
      silenced: asPicture ? [] : silenced,
    };
    const leaf = pages[page].node;
    try {
      const cut = cutPage(doc.context, leaf, area);
      if (cut && !asPicture) {
        leaf.set(N('Contents'), stream(doc, cut.bytes));
        leaf.set(N('Resources'), cut.resources);
      }
    } catch (error) {
      if (!(error instanceof CannotCut)) throw error;
      if (!asPicture) result.failed.push({ page, why: error.message });
      for (const rect of rects) used.add(rect); // something is there, or it could have been cut
    }
    if (asPicture) {
      silenced.push([leaf, ANY]);
      continue;
    }
    result.gone.push({ page, boxes: area.gone });
    if (area.hasLostOutside) result.cropped.push(page);
    for (const { from, to } of area.replaced) replaced.set(from.tag, to);
    const cut = area.replaced.filter(({ hasLost }) => hasLost);
    replacedOn.set(page, new Set(cut.map(({ from }) => from.tag)));
  }
  pruneResources(doc);
  const users = drawnBy(pages);
  result.elsewhere = [...replacedOn].flatMap(([page, tags]) =>
    stillDrawn(page, tags, usersBefore, users),
  );
  silenceDescriptions(doc, silenced);
  for (const tag of replaced.keys()) if (users.has(tag)) replaced.delete(tag);
  const doomed = [...commentsUnder(pages, marks, used), ...commentsSaying(pages, words)];
  result.removed = pages.flatMap((page, i) =>
    commentsOf(page)
      .filter(comment => doomed.includes(comment))
      .map(comment => ({ page: i, rect: rectOf(comment) })),
  );
  Object.assign(result, dropComments(doc, doomed, replaced));
  result.empty = marks.flatMap(({ page, rects }) => {
    const count = rects.filter(rect => !used.has(rect)).length;
    return count ? [{ page, count, total: rects.length }] : [];
  });
  result.wanted = [...pictures.wanted.values()];
  return result;
}

const remembered = read => {
  const known = new Map();
  return key => {
    if (!known.has(key)) known.set(key, read(key));
    return known.get(key);
  };
};

/** The part of a page that is shown, or null when it is not smaller than the page. */
function visiblePart(page) {
  const { box } = pageView(page);
  const [a, b, c, d] = numbers(inherited(page.node, 'MediaBox'));
  const whole = [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];
  return box.some((side, i) => Math.abs(side - whole[i]) > 0.5) ? box : null;
}

function cutPage(context, leaf, area) {
  const bytes = pageContent(leaf);
  if (!bytes) throw new CannotCut('its drawing instructions could not be read');
  return cutContent(context, { bytes, resources: inherited(leaf, 'Resources'), owner: leaf }, area);
}

/** letters: six numbers each, the origin and then the box of the ink. Returns the ink of the letter at a matrix. */
function inkFinder(letters) {
  const cell = 2; // points; no letter is searched farther away than this
  const cells = new Map();
  const keyOf = (x, y) => Math.floor(x / cell) + ' ' + Math.floor(y / cell);
  for (let i = 0; i < letters.length; i += 6) {
    const key = keyOf(letters[i], letters[i + 1]);
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(i);
  }
  const boxAt = i => letters.subarray(i + 2, i + 6);
  return ([, , c, d, x, y]) => {
    const farthest = Math.min(cell, 0.35 * Math.hypot(c, d));
    let nearest = [];
    let least = farthest;
    for (const dx of [-cell, 0, cell])
      for (const dy of [-cell, 0, cell])
        for (const i of cells.get(keyOf(x + dx, y + dy)) || []) {
          const distance = Math.hypot(letters[i] - x, letters[i + 1] - y);
          if (distance > least + 0.01) continue;
          if (distance < least - 0.01) nearest = [];
          least = Math.min(least, distance);
          nearest.push(i); // "fi" as one glyph is two letters in the same place
        }
    if (!nearest.length) return null;
    return around(
      nearest.map(boxAt).flatMap(([l, b, r, t]) => [
        [l, b],
        [r, t],
      ]),
    );
  };
}

/** Pictures, forms and patterns by tag, with the pages that draw them. */
function drawnBy(pages) {
  const users = new Map();
  pages.forEach((page, i) => {
    const seen = new Set();
    const waiting = [
      inherited(page.node, 'Resources'),
      ...commentsOf(page)
        .flatMap(looksOf)
        .map(look => look.dict.lookup(N('Resources'))),
    ];
    while (waiting.length) {
      const resources = waiting.pop();
      if (!(resources instanceof PDFDict) || seen.has(resources)) continue;
      seen.add(resources);
      for (const kind of ['XObject', 'Pattern'])
        for (const [ref, thing] of entriesOf(resources.lookup(N(kind)))) {
          if (!users.has(ref.tag)) users.set(ref.tag, new Set());
          users.get(ref.tag).add(i);
          waiting.push(thing?.dict?.lookup(N('Resources')));
        }
      for (const [, settings] of entriesOf(resources.lookup(N('ExtGState')))) {
        const mask = settings?.lookup?.(N('SMask'));
        if (mask instanceof PDFDict)
          waiting.push(mask.lookup(N('G'))?.dict?.lookup(N('Resources')));
      }
    }
  });
  return users;
}

/** What a dictionary refers to: [reference, object]. */
const entriesOf = list =>
  list instanceof PDFDict
    ? list
        .entries()
        .flatMap(([key, ref]) => (ref instanceof PDFRef ? [[ref, list.lookup(key)]] : []))
    : [];

/** Pictures that a page does not draw any more, or draws in another way in one place, but that are still somewhere. */
function stillDrawn(page, replacedTags, before, after) {
  return [...before].flatMap(([tag, pagesBefore]) => {
    if (!pagesBefore.has(page)) return [];
    const now = after.get(tag) || new Set();
    const isHere = now.has(page);
    if (isHere && !replacedTags.has(tag)) return []; // nothing happened to it
    const others = [...now].filter(i => i !== page);
    return others.length || isHere ? [{ page, pages: others, isHere }] : [];
  });
}

/* ---------- comments, links and fields ---------- */

/** used: gets the marks with a comment. */
const commentsUnder = (pages, marks, used) =>
  marks.flatMap(({ page, rects }) =>
    commentsOf(pages[page]).filter(comment => {
      const corners = numbers(comment.lookup(N('Rect')));
      if (corners.length !== 4) return false;
      const place = around([corners.slice(0, 2), corners.slice(2)]);
      if (!meets(place, rects)) return false;
      for (const rect of over(place, rects)) used.add(rect);
      return true;
    }),
  );

/** Those that show their text on the page are left out: they were marked, unless the user wants to keep them. */
function commentsSaying(pages, words) {
  if (!words.length) return [];
  const find = leftoverFinder({ words });
  return pages
    .flatMap(commentsOf)
    .filter(comment => !showsItsText(comment) && visibleTexts(comment).some(t => find(t).length));
}

/* ---------- descriptions ---------- */

const ANY = -1; // stands for all marked content of a page

/**
 * Programs that read a page aloud use descriptions from the structure of the document. They must not outlive the
 * words or the picture they describe. silenced: [[page or form, number of the marked content]].
 */
function silenceDescriptions(doc, silenced) {
  const root = doc.catalog.lookup(N('StructTreeRoot'));
  if (!silenced.length || !(root instanceof PDFDict)) return;
  const isSilenced = (owner, number) =>
    silenced.some(([o, n]) => o === owner && (n === ANY || n === number));
  const seen = new Set();
  const waiting = [{ element: root, page: null, parent: null }];
  while (waiting.length) {
    const item = waiting.pop();
    const { element } = item;
    if (seen.has(element)) continue;
    seen.add(element);
    const page = element.lookup(N('Pg')) || item.page;
    const kids = element.lookup(N('K'));
    const list = kids instanceof PDFArray ? kids.asArray().map((_, i) => kids.lookup(i)) : [kids];
    for (const kid of list) {
      if (kid instanceof PDFDict && !kid.get(N('MCID'))) {
        waiting.push({ element: kid, page, parent: item });
        continue;
      }
      const number = (kid instanceof PDFDict ? kid.lookup(N('MCID')) : kid)?.asNumber?.();
      const owner = kid instanceof PDFDict ? kid.lookup(N('Stm')) || kid.lookup(N('Pg')) : null;
      if (number === undefined || !isSilenced(owner || page, number)) continue;
      for (let up = item; up; up = up.parent)
        for (const key of ['Alt', 'ActualText', 'E']) up.element.delete(N(key));
    }
  }
}

/* ---------- pictures that only PDFium can read ---------- */

/** A file with one picture on each page. */
export async function pictureSheet(doc, refs) {
  const sheet = await PDFDocument.create({ updateMetadata: false });
  const copier = new Copier(doc, sheet);
  for (const ref of refs) {
    const page = sheet.addPage([100, 100]);
    const objects = sheet.context.obj({});
    objects.set(N('P'), copier.copy(ref));
    const resources = sheet.context.obj({});
    resources.set(N('XObject'), objects);
    page.node.set(N('Resources'), resources);
    page.node.set(N('Contents'), stream(sheet, 'q 100 0 0 100 0 0 cm /P Do Q'));
  }
  return writePdf(sheet, { useObjectStreams: false });
}
