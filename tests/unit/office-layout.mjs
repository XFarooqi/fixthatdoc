// What the tests of the page layout share: a stand-in for the text engine with letters that are easy to count, and short ways to
// write a document. With the size 10 every letter is 5 points wide, a middle dot 2, and every line 10 points high.
import { layOutPages } from '../../engine-office/src/layout.js';

const FONT = { id: 'plain-r', upem: 10, ascent: 8, descent: -2, lineGap: 0 };
const TAB_WIDTH = 36;
/** Like the real engine, a line can go on in the margin up to a tab stop that stands there. */
const TAB_IN_MARGIN = 60;
/** Rounding errors do not break a line. */
const TOLERANCE = 0.01;

const widthOf = (text, size) =>
  [...text].reduce((sum, letter) => sum + (letter === '·' ? size / 5 : size / 2), 0);

function tokensOf(run) {
  const { size } = run;
  if (run.img) return [{ kind: 'img', img: run.img, w: run.img.w, s: run, brk: true }];
  if (run.tab) return [{ kind: 'tab', w: 0, s: run, font: FONT, size }];
  if (run.br) return [{ kind: 'br', w: 0, s: run, font: FONT, size }];
  return (run.x.match(/ |[^ ]+/g) ?? []).map(text => ({
    kind: text === ' ' ? 'space' : 'word',
    text,
    w: widthOf(text, size),
    s: run,
    font: FONT,
    size,
    fs: size,
    level: 0,
  }));
}

/** Cuts a word that is wider than a line: [the letters that fit, the rest]. */
function cut(token, room) {
  const letterWidth = token.size / 2;
  const count = Math.max(1, Math.floor(room / letterWidth));
  return [token.text.slice(0, count), token.text.slice(count)].map(text => ({
    ...token,
    text,
    w: text.length * letterWidth,
  }));
}

export const engine = {
  font: () => FONT,
  tokenize: (runs, rtl) => ({ tokens: runs.flatMap(tokensOf), rtl: Boolean(rtl) }),
  reorder: (tokens, rtl) => (rtl ? [...tokens].reverse() : tokens),
  breakLines(tokens, widthAt, tabs, startAt) {
    const lines = [{ tokens: [], hard: false }];
    const queue = [...tokens];
    let x = 0;
    let inMargin = 0;
    const next = hard => {
      lines.at(-1).hard = hard;
      lines.push({ tokens: [], hard: false });
      x = 0;
      inMargin = 0;
    };
    const put = token => {
      lines.at(-1).tokens.push(token);
      x += token.w;
    };
    while (queue.length) {
      const token = queue.shift();
      const width = Math.max(widthAt(lines.length - 1), inMargin);
      const at = x + startAt(lines.length - 1);
      if (token.kind === 'br') {
        put(token);
        next(true);
      } else if (token.kind === 'tab') {
        const stop = tabs?.find(tab => tab.pos > at);
        const end = stop?.pos ?? (Math.floor(at / TAB_WIDTH) + 1) * TAB_WIDTH;
        const after = stop?.align === 'right' ? queue.reduce((sum, { w }) => sum + w, 0) : 0;
        const reach = end - startAt(lines.length - 1);
        if (stop && reach > width && reach < width + TAB_IN_MARGIN) inMargin = reach;
        put({ ...token, w: end - at - after, leader: stop?.leader });
      } else if (token.kind === 'space' || x + token.w <= width + TOLERANCE) put(token);
      else if (lines.at(-1).tokens.length) {
        next(false);
        queue.unshift(token);
      } else if (token.kind === 'img') {
        const scale = width / token.w;
        const { img } = token;
        put({ ...token, w: width, img: { ...img, w: width, h: img.h * scale } });
      } else {
        const [fitting, rest] = cut(token, width);
        put(fitting);
        next(false);
        queue.unshift(rest);
      }
    }
    lines.at(-1).hard = true;
    return lines;
  },
};

/** Paper with room for ten lines of twenty letters. */
export const PAPER = { w: 140, h: 140, mt: 20, mb: 20, ml: 20, mr: 20, hd: 5, fd: 5 };

/** A run for each text. Other runs are taken as they are. */
export const paragraph = (content = '', more = {}) => ({
  t: 'p',
  runs: [content]
    .flat()
    .map(run => (typeof run === 'string' ? { x: run } : run))
    .map(run => ({ size: 10, ...run })),
  ...more,
});

export const PAGE_BREAK = { br: 'page' };
export const picture = (w, h) => ({ img: { data: new Uint8Array(1), mime: 'image/png', w, h } });

/** A table without borders and without space inside its cells. A cell is a text, a list of blocks, or { blocks, … }. */
export const table = (rows, more = {}) => ({
  t: 'table',
  pad: { t: 0, r: 0, b: 0, l: 0 },
  rows: rows.map(row => {
    const { cells, ...settings } = Array.isArray(row) ? { cells: row } : row;
    const cellOf = cell => {
      if (typeof cell === 'string') return { blocks: [paragraph(cell)] };
      return Array.isArray(cell) ? { blocks: cell } : cell;
    };
    return { ...settings, cells: cells.map(cellOf) };
  }),
  ...more,
});

/** { pages, warnings: the codes of what the user has to know }. */
export async function layOut(sections) {
  const { pages, warnings } = await layOutPages({ sections }, engine, { pause: async () => {} });
  return { pages, warnings: warnings.list().map(({ c }) => c) };
}

/** The pages of a document with one section. */
export const pagesOf = async (blocks, more = {}) =>
  (await layOut([{ page: PAPER, blocks, ...more }])).pages;

const isText = item => item.k === 't';

/** The lines of a page as texts, from top to bottom. */
export function linesOf(page) {
  const lines = new Map();
  for (const { x, y, t } of page.items.filter(isText)) {
    const key = Math.round(y * 10);
    lines.set(key, [...(lines.get(key) ?? []), { x, text: t.text }]);
  }
  return [...lines]
    .sort(([a], [b]) => a - b)
    .map(([, parts]) =>
      parts
        .sort((a, b) => a.x - b.x)
        .map(({ text }) => text)
        .join('')
        .trim(),
    );
}

/** The items of one kind on a page. */
export const itemsOf = (page, kind) => page.items.filter(item => item.k === kind);

/** The first item with this text. */
export const find = (page, text) => page.items.find(item => isText(item) && item.t.text === text);
