// A table that goes on over several pages of a PDF becomes one table again. When it is not certain that two tables belong
// together, they stay apart: rows below the headings of another table are worse than one more sheet.
import { gridOf, linesOfCell, textOfRuns } from './blocks.js';

const HAS_DIGIT = /\p{Nd}/u;
const PAGE_WORD = /^\W*(?:page|pg|صفح)/iu;
/** Points from the top of a page. Between them and the table is only room for the header of the page. */
const NEAR_TOP = 130;
/** What stands below this part of a page is its footer. */
const FOOTER = 0.85;

const textsOf = table => gridOf(table, cell => linesOfCell(cell).join('\n').trim());

/** Is the first row made of headings? Then it has no digits, although a column below it has. */
function hasHead([first, ...others]) {
  if (first.length < 2 || first.some(text => !text || HAS_DIGIT.test(text))) return false;
  return first.some((_, column) => {
    const texts = others.map(row => row[column]).filter(Boolean);
    return texts.filter(text => HAS_DIGIT.test(text)).length > texts.length / 2;
  });
}

/** Do two columns, each from x0 to x1, stand at the same place? Then the middle of the narrower one lies in the other. */
function isSamePlace(a, b) {
  const [narrow, wide] = a.x1 - a.x0 < b.x1 - b.x0 ? [a, b] : [b, a];
  const middle = (narrow.x0 + narrow.x1) / 2;
  return middle > wide.x0 && middle < wide.x1;
}

const hasSameColumns = (table, next) =>
  table.rtl === next.rtl &&
  table.columns.length === next.columns.length &&
  table.columns.every((column, i) => isSamePlace(column, next.columns[i]));

/** "Invoice No. 1001" as ["Invoice No. ", "1001"] */
const labelAndValue = text => /^([^\d:]*[^\d:\s][^\d:]*)([\d:].*)$/su.exec(text)?.slice(1) ?? [];

/** The same label at the same place with another value: this page is another invoice or another salary slip. */
const isOtherForm = (above, aboveNext) =>
  above.some(({ text, top }) => {
    const [label, value] = labelAndValue(text);
    if (!label || PAGE_WORD.test(label)) return false;
    return aboveNext.some(other => {
      const [otherLabel, otherValue] = labelAndValue(other.text);
      return Math.abs(other.top - top) < 3 && otherLabel === label && otherValue !== value;
    });
  });

/** The texts of the page above its table at `at`: [{ text, top }]. */
function textsAbove(blocks, at) {
  const { page } = blocks[at];
  return blocks
    .slice(0, at)
    .filter(block => block.page === page && block.runs)
    .map(block => ({ text: textOfRuns(block.runs).trim(), top: block._y0 }))
    .filter(({ text }) => text);
}

/** Does `next` go on with the table that ends with `part`? `between`: the blocks between them. */
function goesOn(part, next, between) {
  const { page } = part.table;
  const nextPage = next.table.page;
  if (!page || !nextPage || nextPage.index !== page.index + 1) return false;
  if (!hasSameColumns(part.table, next.table)) return false;
  if (next.repeatsHead) return !isOtherForm(part.above, next.above);
  if (hasHead(next.texts)) return false;
  const isText = ({ runs }) => runs && textOfRuns(runs).trim();
  const isCutOff = between.some(
    block => isText(block) && block.page === page && block._y0 < page.height * FOOTER,
  );
  return !isCutOff && (!next.above.length || next.table._y0 < NEAR_TOP);
}

/** The tables among the blocks of a document. Tables that belong together are one, with a repeated head only once. */
export function joinedTables(blocks) {
  const tables = [];
  let last; // the part that was added last
  let head; // the first row of the table that it belongs to
  blocks.forEach((table, at) => {
    if (table.t !== 'table' || table.box) return;
    const texts = textsOf(table);
    const repeatsHead = !texts[0].some(text => HAS_DIGIT.test(text)) && texts[0].join('|') === head;
    const part = { table, at, texts, repeatsHead, above: textsAbove(blocks, at) };
    if (last && goesOn(last, part, blocks.slice(last.at + 1, at))) {
      for (const row of table.rows.slice(repeatsHead ? 1 : 0)) tables.at(-1).rows.push(row);
    } else {
      tables.push({ ...table, rows: [...table.rows] });
      head = texts[0].join('|');
    }
    last = part;
  });
  return tables;
}
