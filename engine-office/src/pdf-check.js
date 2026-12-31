// Counts the characters of a page before and after it is rebuilt. Rebuilding should lose none. If a rule has a gap after
// all, the user hears of it instead of getting a text that only looks complete.

/** Characters that carry meaning: accents and spaces do not count, a ligature counts as its letters. */
export function countCharacters(texts) {
  let count = 0;
  for (const text of texts) {
    count += [...text.normalize('NFKD').replace(/[\s\p{M}\p{Cf}]/gu, '')].length;
  }
  return count;
}

/** Every piece of text in the blocks of a document model, with list labels, tables and tables inside tables. */
export function* textsOf(blocks) {
  for (const block of blocks) {
    if (block.list) yield block.list.text || '';
    for (const run of block.runs || []) yield run.x || '';
    for (const row of block.rows || []) for (const cell of row.cells) yield* textsOf(cell.blocks);
  }
}
