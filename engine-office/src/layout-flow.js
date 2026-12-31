// Blocks of a document (paragraphs, tables, rules, page breaks) as pieces that stand below each other.
import { layOutParagraph } from './layout-paragraph.js';
import { layOutTable } from './layout-table.js';

const RULE = { height: 1, space: 6, line: 0.75, color: 'BFBFBF' };

/** Whatever follows this piece begins on a new page. */
const pageBreak = () => ({ height: 0, draw() {}, breakAfter: true });

const rule = width => ({
  height: RULE.height,
  before: RULE.space,
  after: RULE.space,
  draw: (display, x, y) =>
    display.push({ k: 'rect', x, y, w: width, h: RULE.line, fill: RULE.color }),
});

const isEmpty = runs => !runs.some(run => run.x || run.img);

/** The runs before, between and after the page breaks of a paragraph. */
function partsOf(runs) {
  const parts = [[]];
  for (const run of runs)
    if (run.br === 'page') parts.push([]);
    else parts.at(-1).push(run);
  return parts;
}

/**
 * The lines of a paragraph with page breaks in it. The number of a list item, the heading and the bookmarks belong to the first
 * part with text. Floating pictures belong to the place where the paragraph begins, as on a cover that has nothing else.
 */
function paragraphPieces(paragraph, width, context) {
  const parts = partsOf(paragraph.runs);
  if (parts.length === 1) return layOutParagraph(paragraph, width, context);
  const { list, heading, bookmarks, floats, pageBreakBefore, before } = paragraph;
  const withText = Math.max(
    0,
    parts.findIndex(runs => !isEmpty(runs)),
  );
  return parts.flatMap((runs, index) => {
    const isFirst = index === 0;
    const isMain = index === withText;
    const part = {
      ...paragraph,
      runs,
      list: isMain ? list : null,
      heading: isMain ? heading : 0,
      bookmarks: isMain ? bookmarks : null,
      floats: isFirst ? floats : null,
      pageBreakBefore: isFirst && pageBreakBefore,
      before: isFirst ? before : 0,
    };
    const isNeeded = !isEmpty(runs) || part.floats || part.list || part.pageBreakBefore;
    const lines = isNeeded ? layOutParagraph(part, width, context) : [];
    return isFirst ? lines : [pageBreak(), ...lines];
  });
}

function blockPieces(block, width, context) {
  if (block.t === 'p') return paragraphPieces(block, width, context);
  if (block.t === 'table') return layOutTable(block, width, context, layOutBlocks);
  if (block.t === 'pagebreak') return [pageBreak()];
  if (block.t === 'hr') return [rule(width)];
  return [];
}

/** The blocks as pieces for a column of this width. context: see layOutParagraph. */
export async function layOutBlocks(blocks, width, context) {
  const pieces = [];
  for (const block of blocks) {
    for (const piece of await blockPieces(block, width, context)) pieces.push(piece);
    await context.pause();
  }
  return pieces;
}
