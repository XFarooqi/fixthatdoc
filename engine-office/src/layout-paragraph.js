// Paragraphs: from runs of text to lines. How a single line looks is in layout-line.js.
import { Line, fitTokens, totalWidth } from './layout-line.js';

/** The size of text that has none of its own. */
const DEFAULT_SIZE = 11;
/** Text that has to fit on one line gets smaller, but never below this part of its size. */
const SMALLEST_FIT = 0.4;
/** No line is broken for less width than this, so that every line can take at least a letter. */
const NARROWEST_LINE = 10;
/** Indents give way when they leave less room than this, and less than the longest word needs. */
const USEFUL_LINE = 36;
/** Pictures get smaller in a narrow column. This is the width they ask for at least. */
const SMALLEST_PICTURE = 60;
/** The space between the number of a list item and its text. */
const LIST_GAP = 3;
/** Border lines at the sides of a paragraph stand this far off its text. */
const SIDE_SPACE = 4;
/** Above and below, the document says how far off they are, but not more than this. It is the limit of Word. */
const WIDEST_BORDER_SPACE = 31;

const sizeOf = paragraph => paragraph.runs.find(run => run.size > 0)?.size ?? DEFAULT_SIZE;

/** The runs of a paragraph as the text engine wants them: each with a size, and fields with their text. */
function readyRuns(runs, fieldText) {
  return runs.map(run => {
    const sized = run.size > 0 ? run : { ...run, size: DEFAULT_SIZE };
    if (sized.field) return { ...sized, x: fieldText(sized) };
    if (sized.br === 'page') return { x: '', size: sized.size };
    return sized;
  });
}

/** The width of the widest part of a text that cannot be broken. Pictures count with at most `mostPicture` points. */
function longestWord(tokens, mostPicture = Infinity) {
  let longest = 0;
  let width = 0;
  for (const token of tokens) {
    if (/^(space|tab|br)$/.test(token.kind)) {
      width = 0;
      continue;
    }
    width += token.w;
    longest = Math.max(longest, token.kind === 'img' ? Math.min(width, mostPicture) : width);
    if (token.brk) width = 0;
  }
  return longest;
}

/** The width of the widest line of a text that is only broken where the document says so. */
function longestLine(tokens) {
  let longest = 0;
  let width = 0;
  for (const token of tokens) {
    width = token.kind === 'br' ? 0 : width + token.w;
    longest = Math.max(longest, width);
  }
  return longest;
}

function shapeText(paragraph, width, { engine, fieldText }) {
  const runs = readyRuns(paragraph.runs, fieldText);
  const shaped = engine.tokenize(runs, paragraph.rtl);
  if (!paragraph.fit) return shaped;
  const needed = totalWidth(shaped.tokens);
  const room = width - Math.max(0, paragraph.indS || 0) - Math.max(0, paragraph.indE || 0);
  if (needed <= room) return shaped;
  const factor = Math.max(SMALLEST_FIT, (room / needed) * 0.99);
  const smaller = runs.map(run => ({ ...run, size: run.size * factor }));
  return { ...shaped, tokens: engine.tokenize(smaller, paragraph.rtl).tokens };
}

/** The bullet or number of a list item: its tokens, their width, and the width with the space behind it. */
function listMarker({ list, runs }, rtl, engine) {
  if (!list?.text) return null;
  const run = { ...list.style, x: list.text };
  if (!(run.size > 0)) run.size = sizeOf({ runs });
  const { tokens } = engine.tokenize([run], rtl);
  const width = totalWidth(tokens);
  return { tokens: engine.reorder(tokens, rtl), width, reach: width + (list.gap ?? LIST_GAP) };
}

/**
 * The indents: { start, first: of the first line, end }. In a narrow column the document can ask for more than there is. Then they
 * get smaller, so that the text keeps `needed` points, and the first line has room for the number of a list item as well.
 * most: { start, end }, how far a negative indent can move the text out of the column.
 */
function indentsOf({ indS, indE, first }, width, needed, { reach = 0 }, most) {
  const start = Math.max(-most.start, indS || 0);
  const indents = {
    start,
    first: Math.max(-most.start, start + (first || 0)),
    end: Math.max(-most.end, indE || 0),
  };
  const share = (indent, content) => (indent > 0 ? (width - content) / indent : 1);
  const factor = Math.min(
    share(indents.start + indents.end, needed),
    share(indents.first + indents.end, needed + reach),
  );
  if (factor < 1) for (const side in indents) indents[side] *= Math.max(0, factor);
  return indents;
}

/** The width that a paragraph asks for: { min: for its longest word, max: for its longest line }. */
export function paragraphWidths(paragraph, { engine, fieldText }) {
  const { tokens, rtl } = engine.tokenize(readyRuns(paragraph.runs, fieldText), paragraph.rtl);
  const { reach = 0 } = listMarker(paragraph, rtl, engine) ?? {};
  const start = paragraph.indS || 0;
  const first = start + (paragraph.first || 0) + reach;
  const around = Math.max(start, first) + (paragraph.indE || 0);
  return {
    min: longestWord(tokens, SMALLEST_PICTURE) + around,
    max: longestLine(tokens) + around,
  };
}

/** 'start', 'end', 'center' or 'justify'. Left and right depend on the direction of the text. */
function alignmentOf({ align }, rtl) {
  if (align === 'left') return rtl ? 'end' : 'start';
  if (align === 'right') return rtl ? 'start' : 'end';
  return align || 'start';
}

/** The tokens of a line without the spaces and the line break at its end. */
function visibleTokens(tokens) {
  let end = tokens.length;
  while (end > 0 && /^(space|br)$/.test(tokens[end - 1].kind)) end--;
  return tokens.slice(0, end);
}

/** Where a list number stands: at the indent of the first line, or right before it. */
function placeMarker(marker, { list }, indent, width, rtl) {
  const start = list.align === 'right' ? Math.max(0, indent - marker.width) : indent;
  return { tokens: marker.tokens, x: rtl ? width - start - marker.width : start };
}

/** Breaks the text into lines. Resolves with them and the indents that were used. */
function breakText(paragraph, width, context) {
  const { engine, overhang, spill = 0, isCell } = context;
  const { tokens, rtl } = shapeText(paragraph, width, context);
  const marker = listMarker(paragraph, rtl, engine);
  const beside = rtl
    ? { start: overhang.right, end: overhang.left }
    : { start: overhang.left, end: overhang.right };
  const needed = Math.min(longestWord(tokens), USEFUL_LINE, width);
  // In a cell the text can move over the border, as in Word. On a page it has to stay on the paper.
  const most = isCell ? { start: Infinity, end: Infinity } : beside;
  const indents = indentsOf(paragraph, width, needed, marker ?? {}, most);

  const firstStart = marker ? Math.max(indents.start, indents.first + marker.reach) : indents.first;
  const startOf = index => (index === 0 ? firstStart : indents.start);
  const roomOf = index => width - startOf(index) - indents.end;
  const widthOf = index => Math.max(NARROWEST_LINE, roomOf(index) + spill);
  const broken = engine.breakLines(tokens, widthOf, paragraph.tabs, startOf);

  const text = {
    engine,
    width,
    rtl,
    align: alignmentOf(paragraph, rtl),
    spacing: paragraph.line,
    spills: spill > 0,
  };
  const emptySize = paragraph.markSize || sizeOf(paragraph);
  const emptyLine = [{ kind: 'space', font: engine.font('sans', {}), size: emptySize }];
  const lines = broken.map((line, index) => {
    const start = startOf(index);
    const isLast = index === broken.length - 1;
    return new Line(text, {
      // Text can end in the margin, for example at a tab that stands there. It never leaves the paper or the cell.
      tokens: fitTokens(visibleTokens(line.tokens), widthOf(index) + beside.end),
      start,
      room: roomOf(index),
      isJustified: text.align === 'justify' && !line.hard && !isLast,
      marker: marker && !index ? placeMarker(marker, paragraph, indents.first, width, rtl) : null,
      emptyLine,
    });
  });
  return { lines, indents, rtl };
}

/** Adds the shading and the borders. */
function setBoxes(lines, { borders, shade }, width, { start, end }, rtl) {
  if (!borders && !shade) return;
  const outset = borders?.l || borders?.r ? SIDE_SPACE : 0;
  const spaceOf = border =>
    border ? Math.min(border.space || 1, WIDEST_BORDER_SPACE) + border.w : 0;
  const box = {
    shade,
    borders,
    x: Math.min(rtl ? end : start, width) - outset,
    width: width - start - end + 2 * outset,
  };
  lines.forEach((line, index) => {
    const isFirst = index === 0;
    const isLast = index === lines.length - 1;
    const above = isFirst ? spaceOf(borders?.t) : 0;
    const below = isLast ? spaceOf(borders?.b) : 0;
    line.setBox({ ...box, isFirst, isLast }, above, below);
  });
}

/** The text of a heading for the bookmarks of the PDF, with its number. */
function titleOf({ runs, list }) {
  const text = runs.map(run => run.x || (run.tab || run.br ? ' ' : '')).join('');
  if (!text.trim()) return '';
  const number = list?.text && !list.bullet ? list.text + ' ' : '';
  return (number + text).replace(/\s+/g, ' ').trim();
}

/**
 * Which lines have to stay together. Without a wish of the paragraph no page ends after its first line, and none begins with its
 * last one. Rows of a table are divided line by line.
 */
function keepTogether(lines, { keepNext, keepLines }, isCell) {
  const last = lines.length - 1;
  lines.forEach((line, index) => {
    if (keepNext) line.keepWithNext = true;
    else if (keepLines) line.keepWithNext = index < last;
    else line.keepWithNext = !isCell && index < last && (index === 0 || index === last - 1);
  });
}

/**
 * The lines of a paragraph in a column of this width. context:
 *   engine     the text engine
 *   fieldText  a function that gives the text of a field
 *   overhang   { left, right }: how far text can reach over the edges of the column
 *   spill      how much wider than the column a line can get before it is broken, for text that should not be broken
 *   isCell     true in tables and on slides
 */
export function layOutParagraph(paragraph, width, context) {
  const { lines, indents, rtl } = breakText(paragraph, width, context);
  setBoxes(lines, paragraph, width, indents, rtl);
  keepTogether(lines, paragraph, context.isCell);
  const { styleId, contextual, before, after, pageBreakBefore } = paragraph;
  const { heading, bookmarks, floats } = paragraph;
  const [first, last] = [lines[0], lines.at(-1)];
  if (heading || bookmarks || floats)
    first.marks = { heading, title: titleOf(paragraph), bookmarks, floats };
  Object.assign(first, { before: before || 0, styleId, contextual, breakBefore: pageBreakBefore });
  Object.assign(last, { after: after || 0, styleId, contextual });
  return lines;
}
