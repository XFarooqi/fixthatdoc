// Results without pages (text, Markdown, HTML, sheets) have no page header. Dropping it would lose a letterhead or an
// account number, repeating it would break sentences. So each header comes once at the start, each footer once at the end.

const PAGE_WORDS = /page|pg|of|no|صفح\p{L}*|نمبر|از|من/giu;

/** A number that depends on the pages. PAGEREF, the page of another place, is part of the text. */
const isPageNumber = run => ['PAGE', 'NUMPAGES', 'SECTIONPAGES'].includes(run.field);

/** Pieces of a line that are set apart by tabs, such as a title on the left and the page number on the right. */
function pieces(runs) {
  const list = [[]];
  for (const run of runs) {
    if (run.tab) list.push([]);
    else list[list.length - 1].push(run);
  }
  return list;
}

function withoutPageNumbers(blocks) {
  return blocks.flatMap(block => {
    if (block.rows) {
      const rows = block.rows.map(row => ({
        ...row,
        cells: row.cells.map(cell => ({ ...cell, blocks: withoutPageNumbers(cell.blocks) })),
      }));
      return [{ ...block, rows }];
    }
    if (!block.runs?.some(isPageNumber)) return [block];
    const kept = pieces(block.runs)
      .map(piece => {
        if (!piece.some(isPageNumber)) return piece;
        const rest = piece.filter(run => !isPageNumber(run));
        const words = rest.map(run => run.x || '').join('');
        return /\p{L}/u.test(words.replace(PAGE_WORDS, '')) ? rest : [];
      })
      .filter(piece => piece.length);
    const runs = kept.flatMap((piece, i) => (i ? [{ tab: 1 }, ...piece] : piece));
    return runs.length ? [{ ...block, runs }] : [];
  });
}

const hasPageNumber = blocks =>
  blocks.some(
    block =>
      block.runs?.some(isPageNumber) ||
      block.rows?.some(row => row.cells.some(cell => hasPageNumber(cell.blocks))),
  );
const hasContent = block => block.rows || block.runs?.some(run => run.img || run.x?.trim());

/** Moves the headers and footers of a model into its text. Returns what the user should be told. */
export function headsIntoText(model) {
  const found = { header: [], footer: [] };
  const seen = new Set();
  let numbers = false;
  for (const section of model.sections)
    for (const zone of ['header', 'footer']) {
      for (const kind of section.titlePg ? ['first', 'default', 'even'] : ['default', 'even']) {
        const blocks = section[zone]?.[kind] || [];
        numbers ||= hasPageNumber(blocks);
        for (const block of withoutPageNumbers(blocks).filter(hasContent)) {
          const same = zone + JSON.stringify(block.runs?.map(run => run.x) || block.rows);
          if (!seen.has(same)) found[zone].push(block);
          seen.add(same);
        }
      }
      section[zone] = {};
    }
  if (model.sections.length) {
    model.sections[0].blocks.unshift(...found.header);
    model.sections[model.sections.length - 1].blocks.push(...found.footer);
  }
  return { heads: found.header.length + found.footer.length > 0, numbers };
}
