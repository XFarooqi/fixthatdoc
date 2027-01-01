'use strict';
// The steps of a redaction, without any page around them. Our own engine takes text, pictures and comments out of
// the pages. PDFium only reads: it finds the letters, looks under the boxes again after the cut, and compares how
// the pages look before and after. A page that cannot be cut exactly becomes a picture instead. At the end the
// finished file is searched once more by three readers that share no code: PDFium, pdf.js and our engine.
const DC = window.DC;
const P = DC.pdf;
const { UserError } = DC;
const { listed, partNames, quoted, unique } = P.redactionNotes;

const ROOM = 0.8; // points above and below found words
const PICTURE = { dpi: 200, quality: 0.85 }; // of a page that becomes a picture
const HOW_TO_BE_SURE = ' Turn on "Turn marked pages into pictures" and try again.';

/** PDFium is stricter than the viewer. What it cannot read cannot be checked either. */
async function pdfium(operation, args, ctx, onProgress) {
  try {
    return await P.pdfium(operation, args, onProgress, { signal: ctx.signal });
  } catch (error) {
    if (error.name !== 'Damaged' && error.name !== 'RuntimeError') throw error;
    console.warn(error.message);
    throw new UserError(
      'This PDF is damaged or too complex to check whether everything would be gone, so nothing was saved. Try the Repair PDF tool first.',
    );
  }
}

/* ---------- coordinates ---------- */

const viewportOf = async (doc, page) => (await doc.getPage(page + 1)).getViewport({ scale: 1 });

/** A box in the coordinates of the page, as fractions of the page as it is shown. */
function toScreen(viewport, [left, bottom, right, top]) {
  const [x0, y0] = viewport.convertToViewportPoint(left, bottom);
  const [x1, y1] = viewport.convertToViewportPoint(right, top);
  return {
    x: Math.min(x0, x1) / viewport.width,
    y: Math.min(y0, y1) / viewport.height,
    w: Math.abs(x1 - x0) / viewport.width,
    h: Math.abs(y1 - y0) / viewport.height,
  };
}

/** The other way round. */
function toPage(viewport, { x, y, w, h }) {
  const { width, height } = viewport;
  const [x0, y0] = viewport.convertToPdfPoint(x * width, y * height);
  const [x1, y1] = viewport.convertToPdfPoint((x + w) * width, (y + h) * height);
  return [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)];
}

/** Boxes on the screen -> [{ page, rects }], sorted by page. */
async function marksOf(doc, boxes) {
  const pages = unique(boxes.map(({ page }) => page)).sort((a, b) => a - b);
  const marks = [];
  for (const page of pages) {
    const viewport = await viewportOf(doc, page);
    const own = boxes.filter(box => box.page === page);
    marks.push({ page, rects: own.map(box => toPage(viewport, box)) });
  }
  return marks;
}

/* ---------- searching ---------- */

/**
 * Every place of some words. words: [{ text, matchCase, whole }]. Returns
 *   boxes     [{ page, x, y, w, h }] around everything that shows them on a page
 *   count     the number of these places
 *   comments  the number of comments that say them without showing it on the page
 *   hidden    names of the parts of the file that hold them where nobody sees it
 *   blind     a sentence about pages where a search finds nothing, or ''
 *   isMute    no page has any letters
 */
async function findWords(bytes, doc, words, ctx, onProgress) {
  const found = await pdfium('find', { bytes, words }, ctx, onProgress);
  const outside = await P.engine('findOutside', { bytes, words }, null, { signal: ctx.signal });
  const boxes = [];
  const add = async (page, [left, bottom, right, top], room) => {
    const viewport = await viewportOf(doc, page);
    const box = toScreen(viewport, [left, bottom - room, right, top + room]);
    if (box.w > 0 && box.h > 0) boxes.push({ page, ...box });
  };
  for (const { page, rects } of found.hits) for (const rect of rects) await add(page, rect, ROOM);
  const shown = await looksWith(words, outside, ctx);
  for (const { page, rect } of shown) await add(page, rect, 0);
  return {
    boxes: boxes.sort((a, b) => a.page - b.page),
    count: found.matches + shown.length,
    comments: outside.comments,
    hidden: outside.hidden,
    blind: blindSpots(found),
    isMute: found.empty.length === doc.numPages,
  };
}

/** Fields and comments that show some words on a page. Stamps and signatures only have them in their drawing. */
async function looksWith(words, { boxes, sheet, places }, ctx) {
  if (!sheet) return boxes;
  const { hits } = await pdfium('find', { bytes: sheet, words }, ctx);
  const drawn = hits.flatMap(({ page }) => places[page]).filter(({ rect }) => rect);
  const isNew = ({ page, rect }, i, all) =>
    all.findIndex(other => other.page === page && String(other.rect) === String(rect)) === i;
  return [...boxes, ...drawn].filter(isNew);
}

function blindSpots({ empty, unknown }) {
  const sentences = [];
  if (unknown.length)
    sentences.push(
      `${
        P.pageText(unknown) + (unknown.length > 1 ? ' have' : ' has')
      } text that cannot be searched, because the file does not say which letters it shows.`,
    );
  if (empty.length)
    sentences.push(
      `${P.pageText(empty) + (empty.length > 1 ? ' have' : ' has')} no text that can be searched.`,
    );
  if (!sentences.length) return '';
  return `${sentences.join(' ')} Look there yourself, and draw boxes where it is needed.`;
}

/** Where words are besides the pages, as a list to print. */
const elsewhere = ({ comments, hidden }) =>
  [comments && DC.plural(comments, 'comment'), partNames(hidden)].filter(Boolean).join(', ');

/** Which of some pages have text that nobody can see, such as the text layer of a scan. A box can miss it. */
const unseenText = (bytes, pages, ctx, onProgress) =>
  pdfium('unseen', { bytes, pages }, ctx, onProgress);

/* ---------- cutting ---------- */

/**
 * Takes everything under the marks out of the pages and draws the boxes. Pages in asPicture are left alone, but for
 * their comments.
 * Some scans can only be read by PDFium. Then the engine asks for them and starts again.
 */
async function cut(bytes, { marks, words, stamp, asPicture }, ctx) {
  const decoded = {};
  const job = {
    bytes,
    words,
    stamp,
    decoded,
    marks: marks.map(mark => ({ ...mark, asPicture: asPicture.has(mark.page) })),
  };
  for (;;) {
    const result = await P.engine('cut', job, null, { signal: ctx.signal });
    if (!result.wanted) return result;
    const samples = await pdfium('samples', { bytes: result.sheet }, ctx);
    for (const [i, tag] of result.wanted.entries())
      decoded[tag] = decoded[tag] ? { failed: true } : samples[i];
  }
}

/** Pages where something is left under a box, or where something else looks different than before. */
async function badPages(before, { bytes, report }, { marks, boxes, asPicture }, ctx, onProgress) {
  const bad = new Set(report.failed.map(({ page }) => page));
  const pages = marks
    .filter(({ page }) => !asPicture.has(page) && !bad.has(page))
    .map(({ page, rects }) => ({
      page,
      rects,
      gone: report.gone.find(entry => entry.page === page)?.boxes || [],
    }));
  if (!pages.length) return bad;
  const { left, changed } = await pdfium(
    'compare',
    { before, after: bytes, pages },
    ctx,
    onProgress,
  );
  const doc = await P.view(bytes);
  try {
    const seen = await pagesWithWords(
      doc,
      boxes.filter(box => pages.some(({ page }) => page === box.page)),
    );
    return new Set([...bad, ...left, ...changed, ...seen]);
  } finally {
    P.close(doc);
  }
}

/** The pages where pdf.js still reads a word inside a box. */
async function pagesWithWords(doc, boxes) {
  const pages = new Set();
  for (const page of unique(boxes.map(box => box.page))) {
    const own = boxes.filter(box => box.page === page);
    const words = (await P.words(doc, page)).filter(({ w }) => w.length > 1);
    if (words.some(word => own.some(box => covers(box, word)))) pages.add(page);
  }
  return pages;
}

/**
 * Does a box cover a word from side to side, and from its baseline to the top of its capitals? pdf.js tells the
 * place of a line, not of every letter, so a word that is only partly under a box is left to PDFium.
 */
function covers(box, word) {
  const tiny = 0.001; // of the page. Numbers in a PDF are rounded
  const capitals = word.y + 0.1 * word.height;
  const baseline = word.y + 0.79 * word.height;
  return (
    box.x <= word.x + tiny &&
    box.x + box.w >= word.x + word.width - tiny &&
    box.y <= capitals &&
    box.y + box.h >= baseline
  );
}

const EVERYWHERE = [-1e5, -1e5, 1e5, 1e5];

/** What stamps and other comments showed that were removed. removed: [{ page, rect }]. */
async function textsOfLooks(bytes, removed, ctx) {
  if (!removed.length) return [];
  const { sheet, places } = await P.engine('looks', { bytes }, null, { signal: ctx.signal });
  const isRemoved = ({ page, rect }) =>
    removed.some(other => other.page === page && String(other.rect) === String(rect));
  const marks = places.flatMap((users, page) =>
    users.some(isRemoved) ? [{ page, rects: [EVERYWHERE] }] : [],
  );
  if (!marks.length) return [];
  const letters = await pdfium('letters', { bytes: sheet, marks }, ctx);
  return letters.flatMap(entry => entry.texts);
}

/* ---------- black boxes ---------- */

/** What the engine needs to draw the boxes. */
async function stampOf(doc, boxes, ctx) {
  const overlay = await P.overlay();
  const items = [];
  for (const page of unique(boxes.map(box => box.page))) {
    const { width, height } = await viewportOf(doc, page);
    const sheet = overlay.page(width, height);
    for (const { x, y, w, h } of boxes.filter(box => box.page === page))
      sheet.drawRectangle({
        x: x * width,
        y: (1 - y - h) * height,
        width: w * width,
        height: h * height,
        color: overlay.L.rgb(0, 0, 0),
      });
    items.push({ page, from: items.length });
  }
  return { overlay: await overlay.bytes(ctx), items };
}

/* ---------- the last look ---------- */

const refusal = (what, advice = HOW_TO_BE_SURE) =>
  new UserError(`The check found that ${what}, so no file was made.${advice}`);

/**
 * Searches the finished file. Throws when something is left that should be gone. Returns
 *   visible  places the user did not mark: [{ text, kind, page }], where kind is page, field, comment or link
 *   touched  letters that a box covers only partly: [{ page, letters }]
 *   unseen   marked pages that still have text that nobody can see
 */
async function lastLook(bytes, { marks, boxes, needles, mustGo, pageCount }, ctx) {
  const doc = await P.view(bytes, { repair: false });
  try {
    if (doc.numPages !== pageCount) throw new Error('Pages went missing');
    const letters = await pdfium('letters', { bytes, marks }, ctx);
    const read = letters.filter(({ texts }) => texts.length).map(({ page }) => page);
    const left = [...read, ...(await pagesWithWords(doc, boxes))];
    if (left.length) throw refusal(`${P.pageText(left, 'page')} still has text under a box`);
    if (mustGo.length) await expectGone(bytes, doc, mustGo, ctx);
    return {
      visible: await leftovers(bytes, needles, ctx),
      touched: letters.flatMap(({ page, touched }) =>
        touched.length ? [{ page, letters: touched }] : [],
      ),
      unseen: await unseenText(
        bytes,
        marks.map(({ page }) => page),
        ctx,
        part => ctx.progress(0.85 + part * 0.1),
      ),
    };
  } finally {
    P.close(doc);
  }
}

async function expectGone(bytes, doc, words, ctx) {
  const { boxes, comments, hidden } = await findWords(bytes, doc, words, ctx);
  const places = [
    boxes.length &&
      P.pageText(
        boxes.map(({ page }) => page),
        'page',
      ),
    elsewhere({ comments, hidden }),
  ].filter(Boolean);
  if (places.length)
    throw refusal(
      `${listed(
        words.map(({ text }) => quoted(text)),
        3,
      )} is still in: ${places.join(', ')}`,
    );
}

/** Other places of the removed text. needles: { words, texts }, see leftoverFinder in the engine. */
async function leftovers(bytes, needles, ctx) {
  const { left, sheet, places } = await P.engine('leftovers', { bytes, needles }, null, {
    signal: ctx.signal,
  });
  const isSeen = ({ kind, page }) => /^(field|comment)$/.test(kind) && page !== undefined;
  const unseen = left.filter(place => !isSeen(place)).map(({ kind }) => kind);
  if (unseen.length)
    throw refusal(
      `the same text is also in: ${partNames(unseen)}. It could not be removed there`,
      ' Print this PDF to a new PDF file, and redact that one.',
    );
  const onPages = await pdfium('leftovers', { bytes, needles }, ctx);
  const inLooks = sheet ? await pdfium('leftovers', { bytes: sheet, needles }, ctx) : [];
  return [
    ...onPages.flatMap(({ page, texts }) => texts.map(text => ({ text, kind: 'page', page }))),
    ...left.filter(isSeen).map(({ text, kind, page }) => ({ text, kind, page })),
    ...inLooks.flatMap(({ page: i, texts }) =>
      places[i].flatMap(({ kind, page }) => texts.map(text => ({ text, kind, page }))),
    ),
  ];
}

/**
 * Single words from under a box that still stand somewhere: [{ text, places, isInName, isOften }]. They stay, because
 * most of them are ordinary words, but among them can be a name. isOften: it is all over the document.
 * visible: what lastLook() has found. name: of the file.
 */
async function echoesOf(bytes, { texts, visible, name, pageCount }, ctx) {
  const words = await P.engine('echoes', { bytes, texts, visible, name }, null, {
    signal: ctx.signal,
  });
  if (!words.length) return [];
  const counts = await pdfium('count', { bytes, keys: words.map(({ key }) => key) }, ctx);
  return words.flatMap(({ text, places, told, isInName }, i) => {
    const pages = [...counts[i].keys()];
    const total = [...counts[i].values()].reduce((sum, count) => sum + count, 0);
    const isOften = total > OFTEN || pages.length > Math.max(3, pageCount / 3);
    const isNew = place =>
      !told.some(({ kind, page }) => kind === place.kind && page === place.page);
    const found = [...places, ...pages.map(page => ({ kind: 'page', page }))].filter(isNew);
    return found.length || isInName ? [{ text, places: found, isInName, isOften }] : [];
  });
}
const OFTEN = 10; // a word that stands on the pages more often than this

/* ---------- all steps ---------- */

/**
 * Redacts a PDF. doc: the same file in pdf.js.
 *   boxes   [{ page, x, y, w, h }], fractions of the page as it is shown
 *   words   [{ text, matchCase, whole }] that the user searched for. They are also removed from hidden places
 *   mustGo  those of them that must not be left anywhere
 *   safest  turn all marked pages into pictures
 *   name    of the file, without its ending
 * Returns { bytes, report }, see tellAbout().
 */
async function redact(input, doc, { boxes, words, mustGo, safest, name }, ctx) {
  const unsigned = await P.engine('unsign', { bytes: input }, null, { signal: ctx.signal });
  const bytes = unsigned.bytes || input;
  const marks = await marksOf(doc, boxes);
  const letters = await pdfium('letters', { bytes, marks }, ctx);
  letters.forEach((entry, i) => (marks[i].letters = entry.letters));

  ctx.progress(0.2, 'Removing content');
  const asPicture = new Set(safest ? marks.map(({ page }) => page) : []);
  const stamp = boxes.length ? await stampOf(doc, boxes, ctx) : null;
  let result = await cut(bytes, { marks, words, stamp, asPicture }, ctx);
  ctx.progress(0.35, 'Comparing the pages');
  const bad = await badPages(bytes, result, { marks, boxes, asPicture }, ctx, part =>
    ctx.progress(0.35 + part * 0.2),
  );
  if (bad.size) {
    for (const page of bad) asPicture.add(page);
    result = await cut(bytes, { marks, words, stamp, asPicture }, ctx);
    result.report.empty = result.report.empty.filter(({ page }) => !bad.has(page));
  }

  ctx.progress(0.55, 'Cleaning the rest of the file');
  const { report } = result;
  const texts = unique([
    ...letters.flatMap(entry => entry.texts),
    ...report.texts,
    ...(await textsOfLooks(bytes, report.removed, ctx)),
  ]);
  const needles = { words, texts };
  const cleaned = await finish(result.bytes, { boxes, asPicture, needles }, ctx);

  ctx.progress(0.75, 'Cleaning the fonts');
  const textPages = marks.map(({ page }) => page).filter(page => !asPicture.has(page));
  const { bytes: done, kept } = await cleanFonts(cleaned.bytes, textPages, ctx);

  ctx.progress(0.85, 'Checking the result');
  const pageCount = doc.numPages;
  const check = { marks, boxes, needles, mustGo, pageCount };
  const { visible, touched, unseen } = await lastLook(done, check, ctx);
  const echoes = await echoesOf(done, { texts, visible, name, pageCount }, ctx);
  return {
    bytes: done,
    report: {
      ...report,
      ...cleaned.report,
      fonts: kept,
      signatures: unsigned.count,
      visible,
      touched,
      unseen,
      echoes,
      hadText: texts.length > 0,
      asPicture: [...asPicture],
      safest,
    },
  };
}

/** Turns pages into pictures, and only then cleans the file: nothing of the old pages may stay. */
async function finish(bytes, { boxes, asPicture, needles }, ctx) {
  let drawn = bytes;
  if (asPicture.size) {
    const pages = [...asPicture].sort((a, b) => a - b);
    drawn = await P.rasterise(bytes, pages, { ...PICTURE, boxes }, ctx, part =>
      ctx.progress(0.6 + part * 0.15, 'Turning pages into pictures'),
    );
  }
  const steps = [{ op: 'clean', needles }];
  const { bytes: done, out } = await P.engine(
    'edit',
    { bytes: drawn, steps },
    null,
    P.job(ctx, [drawn]),
  );
  return { bytes: done, report: out[0] };
}

/**
 * Fonts list their letters, often in the order in which the text uses them. Now they get exactly the letters that are
 * still shown. A page that would look different keeps its fonts. Returns { bytes, kept: [{ font, why }] }.
 */
async function cleanFonts(bytes, markedPages, ctx) {
  const except = [];
  for (;;) {
    const args = { bytes, except };
    const result = await P.engine('fonts', args, null, { signal: ctx.signal });
    const pages = unique([...markedPages, ...result.pages]);
    if (!result.fontsOn.length || !pages.length) return result;
    const { changed } = await pdfium(
      'compare',
      {
        before: bytes,
        after: result.bytes,
        pages: pages.map(page => ({ page, rects: [], gone: [] })),
      },
      ctx,
    );
    if (!changed.length) return result;
    const isKept = number => except.some(entry => entry.number === number);
    const on = list => unique(list.flatMap(({ fonts }) => fonts)).filter(font => !isKept(font));
    const suspects = on(result.fontsOn.filter(({ page }) => changed.includes(page)));
    for (const number of suspects.length ? suspects : on(result.fontsOn))
      except.push({ number, why: 'the pages would not look the same afterwards' });
  }
}

P.redaction = { elsewhere, findWords, redact, unseenText };
