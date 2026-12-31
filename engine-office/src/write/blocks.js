// What all writers share: the blocks of a document in one row, the labels of lists and the content of tables as text.
import { plainText } from '../raised-text.js';

/** The part of a slide that counts as text or picture. A picture as wide as the slide is its ground. */
const blocksOfShape = ({ blocks, img, w, h }, page) => {
  if (blocks) return blocks;
  return img && w < page.w * 0.95 ? [{ t: 'p', runs: [{ img: { ...img, w, h } }] }] : [];
};

/** All blocks of a document. After each slide comes a line. */
export const blocksOf = ({ sections }) =>
  sections.flatMap(({ slide, shapes, page, blocks }) =>
    slide ? [...shapes.flatMap(shape => blocksOfShape(shape, page)), { t: 'hr' }] : blocks,
  );

export const textOfRuns = runs =>
  runs.map(run => (run.br ? '\n' : run.tab ? '\t' : plainText(run))).join('');

/** Only links that cannot run anything. */
export const isSafeLink = link => /^(https?|mailto|tel):/i.test(link || '');

/** Signs that only say "here begins an item". Others say more: a tick or an empty box. */
const PLAIN_BULLET = /^[•●◦○▪■‣⁃·∙*–-]?$/;

/**
 * How an item of a list is marked: { label, isPlainBullet }. The label is what the document shows. `isSign`: the bullet says
 * something, such as ● for the chosen one of several circles.
 */
export function markOf({ text, bullet, value, isSign }) {
  const label = text || (bullet ? '•' : `${value}.`);
  return { label, isPlainBullet: Boolean(bullet) && !isSign && PLAIN_BULLET.test(label) };
}

/** The place of every cell: [{ cell, row, column }]. A cell can reach over several rows and columns. */
export function placesOf({ rows }) {
  const places = [];
  const taken = rows.map(() => []); // by cells that begin further up
  rows.forEach(({ cells }, row) => {
    let column = 0;
    for (const cell of cells) {
      while (taken[row][column]) column++;
      places.push({ cell, row, column });
      const { colspan = 1, rowspan = 1 } = cell;
      for (let r = row; r < Math.min(row + rowspan, rows.length); r++)
        for (let c = column; c < column + colspan; c++) taken[r][c] = true;
      column += colspan;
    }
  });
  return places;
}

/** The texts of a table as rows of equal length. The text of a cell that reaches over others stands in the first of them. */
export function gridOf(table, textOfCell) {
  const texts = table.rows.map(() => []);
  let width = 0;
  for (const { cell, row, column } of placesOf(table)) {
    texts[row][column] = textOfCell(cell);
    width = Math.max(width, column + (cell.colspan || 1));
  }
  return texts.map(row => Array.from({ length: width }, (_, column) => row[column] ?? ''));
}

/**
 * The content of a cell as lines: one for each paragraph and one for each table inside it. `write` turns runs into text,
 * `bar` stands between the cells of an inner table and `rowEnd` between its rows. Two amounts side by side would otherwise
 * read like one.
 */
export function linesOfCell({ blocks }, { write = textOfRuns, bar = ' | ', rowEnd = '\n' } = {}) {
  const options = { write, bar, rowEnd };
  return blocks.flatMap(block => {
    if (block.runs) return [(block.list ? markOf(block.list).label + ' ' : '') + write(block.runs)];
    if (!block.rows) return [];
    const rows = gridOf(block, cell => linesOfCell(cell, options).join(' ').trim());
    return [rows.map(row => row.join(bar)).join(rowEnd)];
  });
}
