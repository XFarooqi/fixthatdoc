// Pieces that stand below each other: lines of text, rows of a table, rules. Every piece has
//   height            in points
//   draw(display, x, y)  adds what it shows to a display list, with its top left corner at (x, y)
//   before, after     the space it wants above and below
//   keepWithNext      true when it has to stay on one page with the piece after it
//   shrink(room)      makes it fit into `room` points, for a piece that is higher than a page. Not every piece can do that.
// The fields that only matter where a page ends are explained in layout-pages.js.

/** The space between two pieces. Paragraphs of the same style can ask for none between them. */
export function gap(upper, lower) {
  if (upper.contextual && lower.contextual && upper.styleId === lower.styleId) return 0;
  return Math.max(0, upper.after || 0, lower.before || 0);
}

export function stackHeight(pieces) {
  let height = 0;
  pieces.forEach((piece, index) => {
    height += piece.height + (index ? gap(pieces[index - 1], piece) : 0);
  });
  return height;
}

export function drawStack(pieces, display, x, top) {
  let y = top;
  pieces.forEach((piece, index) => {
    if (index) y += gap(pieces[index - 1], piece);
    piece.draw(display, x, y);
    y += piece.height;
  });
}
