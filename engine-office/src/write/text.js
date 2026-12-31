// Document -> plain text.
import { blocksOf, gridOf, linesOfCell, markOf, textOfRuns } from './blocks.js';

const PAGE_END = '\f';

const textOfCell = cell => linesOfCell(cell, { rowEnd: ' / ' }).join(' ').replace(/\s+/g, ' ');

/** One line for each row, with a tab between the cells. */
const textOfTable = table =>
  gridOf(table, textOfCell)
    .map(row => row.join('\t'))
    .join('\n');

function textOfBlock(block) {
  switch (block.t) {
    case 'p': {
      const { list, runs } = block;
      const mark = list ? '  '.repeat(list.level || 0) + markOf(list).label + ' ' : '';
      return mark + textOfRuns(runs);
    }
    case 'table':
      return block.box ? textOfBlocks(block.rows[0].cells[0].blocks) : textOfTable(block);
    case 'hr':
      return '----------';
    default:
      return block.t === 'pagebreak' ? PAGE_END : '';
  }
}

const textOfBlocks = blocks =>
  blocks
    .map(textOfBlock)
    .join('\n')
    .replace(/\n?\f\n?/g, '\n\n');

export const toText = model => textOfBlocks(blocksOf(model)).replace(/\u00a0/g, ' ') + '\n';
