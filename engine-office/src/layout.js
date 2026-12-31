// Lays out a document: from the model of the readers to pages with a display list each.
//
// The items of a display list have a kind `k` and are drawn in their order. Lengths are points, y counts from the top of the page:
//   t               the token `t` of the text engine, on the baseline y
//   rect, img, path a filled rectangle, a picture, the outline of a shape
//   link            the area of a link
//   anchor          the place of a heading, for the bookmarks of the PDF
//   place           the place of a paragraph with bookmarks: their names
// These hold until the item `end`, and there can be others in between:
//   clip            only what lies in a rectangle is drawn
//   turn            everything is turned around a point
import { layOutBlocks } from './layout-flow.js';
import { placeFloats } from './layout-floats.js';
import { drawHeads, layOutHeads } from './layout-heads.js';
import { fillPages } from './layout-pages.js';
import { overhangOf, paperOf } from './layout-paper.js';
import { drawSlide } from './layout-slide.js';
import { PageFields, nextNumber } from './page-fields.js';
import { Warn } from './warn.js';

/** All runs of these blocks, with those in tables and the numbers of lists. */
export function* walkRuns(blocks) {
  for (const block of blocks || []) {
    if (block.t === 'p') {
      yield* block.runs;
      if (block.list) yield { ...block.list.style, x: block.list.text };
    }
    if (block.t === 'table')
      for (const row of block.rows) for (const cell of row.cells) yield* walkRuns(cell.blocks);
  }
}

/** A page that is still empty: { w, h, bg, items: the display list, section, number, isFirst: in its section, paper }. */
function newPage(section, paper, pages) {
  const isFirst = pages.at(-1)?.section !== section;
  const number = nextNumber(section, isFirst, pages.at(-1));
  const { w, h } = paper;
  return { w, h, bg: section.bg, items: [], section, number, isFirst, paper };
}

async function layOutSection(section, pages, context) {
  const paper = paperOf(section);
  if (section.slide) {
    const slide = newPage(section, paper, pages);
    slide.items = await drawSlide(section, paper, context);
    pages.push(slide);
    return;
  }
  const inside = { ...context, overhang: overhangOf(paper) };
  const pieces = await layOutBlocks(section.blocks, paper.w - paper.ml - paper.mr, inside);
  const startPage = async () => {
    const page = newPage(section, paper, pages);
    page.heads = await layOutHeads(page, context);
    pages.push(page);
    return { display: page.items, x: paper.ml, top: page.heads.top, bottom: page.heads.bottom };
  };
  await fillPages(pieces, startPage, context.pause);
}

/** Lays out everything, except that the headers and footers are not on the pages yet. */
async function layOutBody(sections, context) {
  const pages = [];
  for (const section of sections)
    await layOutSection(section, pages, {
      ...context,
      fieldText: run => context.fields.textInBody(run, section),
      measured: new WeakMap(),
    });
  return pages;
}

/**
 * Lays out the headers and footers again, now that the number of pages is known. Resolves whether one of them leaves another room for
 * the text than before, for example because "page 10 of 120" needs a second line.
 */
async function renewHeads(pages, context) {
  let hasChanged = false;
  for (const page of pages) {
    if (!page.heads) continue;
    const { top, bottom } = page.heads;
    page.heads = await layOutHeads(page, context);
    if (page.heads.top !== top || page.heads.bottom !== bottom) hasChanged = true;
    await context.pause();
  }
  return hasChanged;
}

/** Lays out the document once more, now that the numbers in it are known. */
async function repeat(sections, context) {
  const { fields, engine } = context;
  const pages = await layOutBody(sections, context);
  // Numbers of another length can move a line, and with it a heading to another page. Then only the numbers are corrected. A third
  // round could move the heading back again, and so on for ever.
  if (fields.learn(pages)) for (const page of pages) fields.correct(page, engine);
  await renewHeads(pages, context);
  return pages;
}

/**
 * Lays out a document. Resolves with { pages, warnings }. A page is { w, h, bg, items: the display list }.
 * engine: a TextEngine with all fonts. pause: a function to await often, which lets the page react from time to time.
 */
export async function layOutPages(doc, engine, { pause }) {
  // Without any section there is one empty page, because a PDF needs at least one.
  const sections = doc.sections.length ? doc.sections : [{ blocks: [] }];
  const context = { engine, pause, fields: new PageFields(), warnings: new Warn() };
  let pages = await layOutBody(sections, context);
  // The text can name page numbers, as in a table of contents, or how many pages there are.
  const hasNewNumbers = context.fields.learn(pages);
  const hasNewHeads = await renewHeads(pages, context);
  if (hasNewNumbers || hasNewHeads) {
    context.warnings = new Warn();
    pages = await repeat(sections, context);
  }
  for (const page of pages) {
    if (page.heads) {
      drawHeads(page);
      placeFloats(page);
      if (page.heads.isCut) context.warnings.add('cuthead');
    }
    await pause();
  }
  return { pages, warnings: context.warnings };
}
