// A paragraph of a Word file as a block of the model.
import { over, textRun } from './docx-looks.js';
import { readInline } from './docx-text.js';
import { kid } from './xmlzip.js';

const COPIED = [
  'align',
  'before',
  'after',
  'line',
  'indS',
  'indE',
  'first',
  'keepNext',
  'keepLines',
  'pageBreakBefore',
  'shade',
  'contextual',
];
const BOX_BORDER = { w: 0.5, color: 'A0A0A0' };
const DARK = 100; // of 255

/** Whether black letters could not be read on this colour. */
function isDark(color) {
  if (!color) return false;
  const [red, green, blue] = [0, 2, 4].map(place => parseInt(color.slice(place, place + 2), 16));
  return (red * 299 + green * 587 + blue * 114) / 1000 < DARK;
}

/** Each look can add tab stops and clear those of the looks below it. */
function tabStops(looks) {
  const stops = new Map();
  for (const stop of looks.flatMap(({ tabs = [] }) => tabs))
    if (stop.align === 'clear') stops.delete(stop.pos);
    else stops.set(stop.pos, stop);
  return [...stops.values()].sort((first, second) => first.pos - second.pos);
}

/** The list that a paragraph belongs to, and its level there: { id, index }. styles: the chain of its style. */
function listOf(own, styles, lists) {
  const named = [...styles.map(style => style.paragraph.list), own.list];
  const { id, level } = named.reduce(over, {});
  if (!id || id === '0') return undefined; // 0 takes a paragraph out of the list of its style
  // A list can have a level for each style. It counts more than the level that the style names.
  const styleId = styles.findLast(style => style.paragraph.list)?.id;
  const ofStyle = own.list?.level === undefined ? lists.levelOfStyle(id, styleId) : undefined;
  return { id, index: ofStyle ?? level ?? 0 };
}

/** The looks of a paragraph, the most general one first. That of its list stands right below the one that names the list. */
function layersOf(own, styles, list, { styles: { standardParagraph }, lists }, cell) {
  const layers = [
    standardParagraph,
    cell.paragraph ?? {},
    ...styles.map(style => style.paragraph),
    own,
  ];
  if (!list) return layers;
  const { indS, first, tabs } = lists.level(list.id, list.index)?.paragraph ?? {};
  layers.splice(
    layers.findLastIndex(look => look.list),
    0,
    { indS, first, tabs },
  );
  return layers;
}

/** What stands before a paragraph of a list. A level can have an indent and no number at all. */
function markerOf(list, base, lists) {
  const next = lists.next(list.id, list.index);
  if (!next?.text) return undefined;
  const { text, isBullet, value, level, look } = next;
  const style = textRun(over(base, { ...look, u: false }), text);
  delete style.x;
  const align = level.isRight ? 'right' : 'left';
  return { text, bullet: isBullet, level: list.index, value, style, align, gap: level.gap };
}

const boxAsTable = ({ blocks, w }) => ({
  t: 'table',
  cols: w ? [w] : undefined,
  full: !w,
  borders: { t: BOX_BORDER, b: BOX_BORDER, l: BOX_BORDER, r: BOX_BORDER },
  rows: [{ cells: [{ blocks }] }],
  textbox: true,
});

const isEmpty = ({ runs, floats, list, pageBreakBefore }) =>
  !floats && !list && !pageBreakBefore && !runs.some(run => run.x || run.img || run.br === 'page');

/**
 * Gives the blocks of a paragraph: itself, and a table for each text box in it.
 * joined: paragraphs before this one whose end was deleted, so that their text stands here
 * bookmarks: the names of bookmarks right before it.
 */
export function readParagraph(element, context, { joined = [], bookmarks = [] } = {}) {
  const { looks, styles, lists } = context.file;
  const cell = context.cell ?? {};
  const own = looks.paragraph(kid(element, 'pPr'));
  const styleId = own.styleId || styles.standardParagraphId;
  const chain = styles.chain(styleId);
  const list = listOf(own, chain, lists);
  const layers = layersOf(own, chain, list, context.file, cell);
  const look = layers.reduce(over, {});
  const base = over(over(styles.standardText, cell.text), styles.textLook(styleId));
  if (isDark(look.shade || cell.shade)) base.dark = true;
  const mark = over(base, own.mark);

  const line = {
    out: [],
    floats: [],
    boxes: [],
    base,
    context,
    fields: context.fields,
    bookmarks: [...bookmarks],
  };
  for (const paragraph of [...joined, element]) readInline(paragraph, line);

  const block = {
    t: 'p',
    runs: line.out,
    rtl: Boolean(look.rtl),
    styleId,
    styleName: styles.nameOf(styleId),
    heading: styles.headingLevel(styleId, look.outline),
    markSize: mark.size,
  };
  for (const name of COPIED) if (look[name] !== undefined) block[name] = look[name];
  const tabs = tabStops(layers);
  if (tabs.length) block.tabs = tabs;
  if (Object.values(look.borders ?? {}).some(Boolean)) block.borders = look.borders;
  if (line.bookmarks.length) block.bookmarks = line.bookmarks;
  if (line.floats.length) block.floats = line.floats;
  const marker = list && markerOf(list, mark, lists);
  if (marker) block.list = marker;

  const boxes = line.boxes.map(boxAsTable);
  return boxes.length && isEmpty(block) ? boxes : [block, ...boxes];
}
