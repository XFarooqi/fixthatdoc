// Headers and footers: which one a page shows, how much room it takes from the text, and drawing it.
import { layOutBlocks } from './layout-flow.js';
import { LEAST_TEXT, overhangOf } from './layout-paper.js';
import { drawStack, gap, stackHeight } from './layout-stack.js';

/** The space between the header or the footer and the text. */
const SPACE = 4;

function choose(heads, { section, number, isFirst }) {
  if (!heads) return null;
  if (isFirst && section.titlePg) return heads.first || null;
  return (number % 2 === 0 && heads.even) || heads.default || null;
}

/** The pieces that fit into `room` points, from the top. One that is higher than that gets smaller, for example a picture. */
function takeFitting(pieces, room) {
  const taken = [];
  let height = 0;
  for (const piece of pieces) {
    const space = taken.length ? gap(taken.at(-1), piece) : 0;
    const left = room - height - space;
    if (piece.height > room) piece.shrink?.(left);
    if (piece.height > left) break;
    taken.push(piece);
    height += space + piece.height;
  }
  return taken;
}

/** Lays out the header and the footer of a page, and says between which heights its text stands: { top, bottom }. */
export async function layOutHeads(page, context) {
  const { paper, section } = page;
  const { h, ml, mr } = paper;
  const inside = {
    ...context,
    fieldText: run => context.fields.textOf(run, page),
    overhang: overhangOf(paper),
    // Tables are measured anew for every page, because the numbers in them differ.
    measured: new WeakMap(),
  };
  const piecesOf = async blocks => (blocks ? layOutBlocks(blocks, paper.w - ml - mr, inside) : []);
  const header = await piecesOf(choose(section.header, page));
  const footer = await piecesOf(choose(section.footer, page));
  const reach = (pieces, distance) => (pieces.length ? distance + stackHeight(pieces) + SPACE : 0);
  const above = reach(header, paper.hd);
  const below = reach(footer, paper.fd);

  // When there is too little room for the text, both get half of the rest, or one of them more if the other one does not need it.
  const most = h * (1 - LEAST_TEXT);
  const mostAbove = Math.max(most / 2, most - below);
  const mostBelow = Math.max(most / 2, most - above);
  const heads = { header, footer, isCut: false };
  if (above > mostAbove) heads.header = takeFitting(header, mostAbove - paper.hd - SPACE);
  if (below > mostBelow) heads.footer = takeFitting(footer, mostBelow - paper.fd - SPACE);
  heads.isCut = heads.header.length + heads.footer.length < header.length + footer.length;
  const top = paper.hasFixedTop ? 0 : Math.min(above, mostAbove);
  const bottom = paper.hasFixedBottom ? 0 : Math.min(below, mostBelow);
  heads.top = Math.max(paper.mt, top);
  heads.bottom = h - Math.max(paper.mb, bottom);
  return heads;
}

/** Adds the header and the footer. The header comes first, so that text which reaches into it stays readable. */
export function drawHeads(page) {
  const { paper, heads } = page;
  const display = [];
  drawStack(heads.header, display, paper.ml, paper.hd);
  page.items = display.concat(page.items);
  const footerTop = paper.h - paper.fd - stackHeight(heads.footer);
  drawStack(heads.footer, page.items, paper.ml, footerTop);
}
