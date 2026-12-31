// Fills pages with pieces, from top to bottom. Besides the fields that layout-stack.js explains, a piece can have
//   breakBefore, breakAfter  it begins a new page, or whatever follows it does
//   split(room, isPage)      divides it: [what fits into `room` points, the rest], or null when that is not possible.
//                            isPage: there is no more room than this on any page
//   isWhole                  should only be divided when it is higher than a page
//   headRows                 pieces that are repeated above it when it begins a page: the head of a table
import { gap, stackHeight } from './layout-stack.js';

/** Rounding errors of the heights must not start a new page. */
const TOLERANCE = 0.5;
/** Below this height the rest of a page is not worth dividing a row for. */
const LEAST_ROOM = 40;
/** The head of a table is repeated when it takes no more than this part of a page. Otherwise the rows would not get anywhere. */
const HIGHEST_HEAD = 0.5;

class PageFiller {
  constructor(startPage) {
    this.startPage = startPage;
    this.pages = 0;
  }

  async nextPage() {
    this.page = await this.startPage();
    this.pages++;
    this.y = this.page.top;
    this.last = null; // the piece above
    this.mustBreak = false;
  }

  get pageHeight() {
    return this.page.bottom - this.page.top;
  }

  /** The rows that are repeated above a piece when it begins a page. */
  repeatedRows({ headRows = [] }) {
    return stackHeight(headRows) <= this.pageHeight * HIGHEST_HEAD ? headRows : [];
  }

  /** The height that a piece can have when it begins a page. */
  roomFor(piece) {
    return this.pageHeight - stackHeight(this.repeatedRows(piece));
  }

  overflows(height) {
    return this.y + height > this.page.bottom + TOLERANCE;
  }

  /**
   * The space above a piece. At the top of a page there is none, except on the first page of a section, as long as the piece still
   * fits below it.
   */
  spaceAbove(piece) {
    if (this.last) return gap(this.last, piece);
    if (this.pages > 1) return 0;
    return Math.max(0, Math.min(piece.before || 0, this.pageHeight - piece.height));
  }

  place(piece) {
    this.y += this.spaceAbove(piece);
    piece.draw(this.page.display, this.page.x, this.y);
    this.y += piece.height;
    this.last = piece;
  }

  /** Begins a page in the middle of a table or a text. */
  async continueOnNextPage(piece) {
    await this.nextPage();
    for (const row of this.repeatedRows(piece)) this.place(row);
  }

  async add(pieces, pause) {
    for (let index = 0; index < pieces.length; index++) {
      const piece = pieces[index];
      if (piece.breakAfter) {
        // Two breaks in a row leave an empty page, for example the back of a cover.
        if (this.mustBreak) await this.nextPage();
        this.mustBreak = true;
        continue;
      }
      if (this.mustBreak || (piece.breakBefore && this.last)) await this.nextPage();
      const rest = await this.fit(piece, this.chainHeight(pieces, index));
      if (rest) {
        pieces[index] = rest;
        index--;
      }
      await pause();
    }
  }

  /** A piece together with those that have to stay with it. */
  chainHeight(pieces, first) {
    let height = 0;
    let above = this.last;
    let index = first;
    for (; index < pieces.length; index++) {
      const piece = pieces[index];
      const next = pieces[index + 1];
      height += piece.height + (above ? gap(above, piece) : 0);
      above = piece;
      if (!piece.keepWithNext || next?.breakBefore || next?.breakAfter) break;
      if (height > this.pageHeight) break;
    }
    return { height, fitsOnPage: height <= this.pageHeight, isSingle: index === first };
  }

  /** Puts a piece on this page or the next one. Returns what is left when it had to be divided. */
  async fit(piece, chain) {
    const space = this.last ? gap(this.last, piece) : 0;
    const chainOverflows = this.last && this.overflows(chain.height);
    // A chain that is higher than a page is divided somewhere anyway. Then only the piece itself counts.
    if (
      chainOverflows &&
      (this.overflows(space + piece.height) || chain.fitsOnPage || chain.isSingle)
    ) {
      const rest = await this.divide(piece, this.page.bottom - this.y - space);
      if (rest) return rest;
      await this.continueOnNextPage(piece);
    }
    if (this.overflows(piece.height)) {
      const room = this.page.bottom - this.y;
      const rest = await this.splitAt(piece, room, true);
      if (rest) return rest;
      piece.shrink?.(room);
    }
    this.place(piece);
    return null;
  }

  /** Divides a high row, or any row when it would leave much of the page empty. */
  async divide(piece, room) {
    const { pageHeight } = this;
    const isWorthIt = piece.height > pageHeight * 0.5 || room > pageHeight * 0.35;
    return room > LEAST_ROOM && isWorthIt ? this.splitAt(piece, room, false) : null;
  }

  async splitAt(piece, room, isPage) {
    // At the top of a page a piece that does not fit has to be divided, whatever it wants.
    const mayWait = piece.isWhole && !isPage && piece.height <= this.roomFor(piece);
    const halves = mayWait ? null : piece.split?.(room, isPage);
    if (!halves) return null;
    const [upper, lower] = halves;
    this.place(upper);
    await this.continueOnNextPage(piece);
    lower.headRows = piece.headRows;
    return lower;
  }
}

/**
 * Puts the pieces on pages. startPage opens a page and resolves with { display, x, top, bottom }, the place for its text. There is
 * always at least one page, and a page break at the end leaves an empty one.
 */
export async function fillPages(pieces, startPage, pause) {
  const filler = new PageFiller(startPage);
  await filler.nextPage();
  await filler.add(pieces, pause);
  if (filler.mustBreak) await filler.nextPage();
}
