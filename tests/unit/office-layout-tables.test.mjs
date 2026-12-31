import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  PAPER,
  find,
  itemsOf,
  linesOf,
  layOut,
  pagesOf,
  paragraph,
  picture,
  table,
} from './office-layout.mjs';

const LEFT = PAPER.ml;
const RIGHT = PAPER.w - PAPER.mr;
const TOP = PAPER.mt;
const BOTTOM = PAPER.h - PAPER.mb;

const texts = pages => pages.map(page => linesOf(page).join(' / '));
const lines = (name, count) => Array.from({ length: count }, (_, index) => paragraph(name + index));
/** Every text of the document, however many pages it takes. */
const allTexts = pages => pages.flatMap(page => itemsOf(page, 't').map(({ t }) => t.text));
const isOnPaper = page =>
  itemsOf(page, 't').every(({ x, y, t }) => x >= 0 && x + t.w <= PAPER.w && y > 0 && y <= BOTTOM);
/** Cells with a shade show where they stand. */
const shaded = (blocks, more) => ({ blocks: [blocks].flat(), shade: 'EEEEEE', ...more });
const boxesOf = page =>
  itemsOf(page, 'rect').map(({ x, y, w, h }) => [x, y, w, Math.round(h * 10) / 10]);

/* ---------- columns ---------- */

test('columns are as wide as the document says, or as wide as their text needs', async () => {
  const cells = [shaded(paragraph('ab')), shaded(paragraph('abcd'))];
  const [given] = await pagesOf([table([cells], { cols: [30, 50] })]);
  assert.deepEqual(boxesOf(given), [
    [LEFT, TOP, 30, 10.2],
    [LEFT + 30, TOP, 50, 10.2],
  ]);
  const [measured] = await pagesOf([table([cells])]);
  assert.deepEqual(boxesOf(measured), [
    [LEFT, TOP, 11, 10.2],
    [LEFT + 11, TOP, 21, 10.2],
  ]);
});

test('a table that is wider than the text is made to fit', async () => {
  const cells = [shaded(paragraph('ab')), shaded(paragraph('cd'))];
  const [page] = await pagesOf([table([cells], { cols: [300, 100] })]);
  assert.deepEqual(
    boxesOf(page).map(([x, , w]) => [x, w]),
    [
      [LEFT, 75],
      [LEFT + 75, 25],
    ],
  );
});

test('the columns of a table from right to left are mirrored', async () => {
  const [page] = await pagesOf([table([['ab', 'cd']], { cols: [30, 50], rtl: true })]);
  assert.deepEqual([find(page, 'ab').x, find(page, 'cd').x], [RIGHT - 30, RIGHT - 80]);
});

test('an indent does not push a table off the paper', async () => {
  for (const more of [{ indent: 500 }, { indent: -500 }, { indent: 500, rtl: true }])
    assert.ok(
      isOnPaper((await pagesOf([table([['abcdef', 'cd']], more)]))[0]),
      JSON.stringify(more),
    );
});

test('the first line indent and the number of a list count for the width of a column', async () => {
  const cell = [paragraph('abcd', { first: 20 }), paragraph('efgh', { list: { text: '10.' } })];
  const [page] = await pagesOf([table([[cell, 'ab']])]);
  assert.deepEqual(linesOf(page), ['abcdab', '10.efgh']);
});

test('merged cells that make a row longer than the first one do not break the table', async () => {
  const rows = [[{ blocks: [paragraph('ab')], rowspan: 2 }], ['cd', 'ef']];
  const [page] = await pagesOf([table(rows)]);
  const places = itemsOf(page, 't').map(({ x, t }) => [t.text, x]);
  assert.deepEqual(places, [
    ['ab', LEFT],
    ['cd', LEFT + 11],
    ['ef', LEFT + 22],
  ]);
});

test('a cell can claim more columns than there are, up to any number', async () => {
  const wide = { blocks: [paragraph('ab')], colspan: 1e9 };
  const [page] = await pagesOf([table([[wide], ['cd', 'ef']])]);
  assert.deepEqual([find(page, 'cd').x, find(page, 'ef').x], [LEFT, LEFT + 11]);
  const rows = [[{ ...wide, rowspan: 1e9 }], ['cd'], ['ef']];
  assert.deepEqual(allTexts(await pagesOf([table(rows)])), ['ab', 'cd', 'ef']);
});

test('cells that would lie on top of each other stand side by side', async () => {
  const tall = { blocks: [paragraph('tall')], rowspan: 2 };
  const [page] = await pagesOf([
    table([['a', tall], [{ blocks: [paragraph('wide')], colspan: 2 }]], { cols: [30, 30] }),
  ]);
  assert.deepEqual([find(page, 'tall').x, find(page, 'wide').x], [LEFT + 30, LEFT]);
});

/* ---------- rows ---------- */

test('a row is as high as its highest cell, and merged cells make the last of their rows higher', async () => {
  const merged = shaded(lines('m', 4), { rowspan: 2 });
  const [page] = await pagesOf([table([[merged, 'ab'], ['cd'], ['ef', 'gh']])]);
  assert.deepEqual(linesOf(page), ['m0ab', 'm1cd', 'm2', 'm3', 'efgh']);
  assert.deepEqual(
    boxesOf(page).map(([, y, , h]) => [y, h]),
    [
      [TOP, 10.2],
      [TOP + 10, 30.2],
    ],
  );
});

test('cells stand at the top, in the middle or at the bottom of their row, also merged ones', async () => {
  const cell = valign => ({ blocks: [paragraph(valign)], valign, rowspan: 2 });
  const rows = [[cell('top'), cell('middle'), cell('bottom'), [...lines('a', 3)]], [lines('b', 2)]];
  const [page] = await pagesOf([table(rows)]);
  assert.deepEqual(
    ['top', 'middle', 'bottom'].map(text => find(page, text).y - TOP - 8),
    [0, 20, 40],
  );
});

test('a row with a fixed height cuts off what does not fit, and the user is told', async () => {
  const rows = [{ cells: [lines('a', 3)], exactH: 15 }, ['b']];
  const { pages, warnings } = await layOut([{ page: PAPER, blocks: [table(rows)] }]);
  assert.equal(find(pages[0], 'b').y, TOP + 15 + 8);
  const [clip] = itemsOf(pages[0], 'clip');
  assert.deepEqual([clip.y, clip.h], [TOP, 15]);
  assert.deepEqual(warnings, ['cutrows']);
});

test('a merged cell in rows with a fixed height is cut off at the end of its last row', async () => {
  const merged = { blocks: lines('m', 3), rowspan: 2 };
  const rows = [
    { cells: [merged, 'a'], exactH: 15 },
    { cells: ['b'], exactH: 15 },
  ];
  const [page] = await pagesOf([table(rows)]);
  assert.equal(Math.max(...itemsOf(page, 'clip').map(({ h }) => h)), 30);
});

test('a line stands below the table, even when a merged cell claims rows that do not exist', async () => {
  const line = { w: 1, color: '000000' };
  const borders = { t: line, b: line, l: line, r: line };
  const [page] = await pagesOf([table([[{ blocks: [paragraph('ab')], rowspan: 5 }]], { borders })]);
  const across = itemsOf(page, 'rect').filter(({ w, h }) => w > h);
  assert.deepEqual(
    across.map(({ y }) => y).sort((a, b) => a - b),
    [TOP - 0.5, TOP + 9.5],
  );
});

/* ---------- page breaks ---------- */

test('a row that does not fit goes on on the next page, below the repeated head', async () => {
  const rows = [
    { cells: ['Head'], header: true },
    ...Array.from({ length: 12 }, (_, index) => ['row' + index]),
  ];
  const pages = await pagesOf([table(rows)]);
  assert.deepEqual(
    pages.map(page => linesOf(page).slice(0, 2)),
    [
      ['Head', 'row0'],
      ['Head', 'row9'],
    ],
  );
});

test('the head of a table does not stay alone at the end of a page', async () => {
  const rows = [{ cells: ['Head'], header: true }, ['row0'], ['row1']];
  const pages = await pagesOf([...lines('a', 9), table(rows)]);
  assert.deepEqual(linesOf(pages[1]), ['Head', 'row0', 'row1']);
});

test('the head does not stay alone before a row that is higher than the rest of the page', async () => {
  const rows = [
    { cells: ['Head'], header: true },
    { cells: [lines('b', 8)], cantSplit: true },
  ];
  const pages = await pagesOf([...lines('a', 5), table(rows)]);
  assert.deepEqual(texts(pages)[0], 'a0 / a1 / a2 / a3 / a4');
  assert.equal(linesOf(pages[1])[0], 'Head');
});

test('a row that is higher than a page is divided, also when it should stay whole', async () => {
  for (const more of [{}, { cantSplit: true }, { minH: 5000 }]) {
    const rows = [{ cells: [lines('a', 25)], ...more }, ['b']];
    const pages = await pagesOf([table(rows)]);
    assert.deepEqual(allTexts(pages), [...Array.from({ length: 25 }, (_, i) => 'a' + i), 'b']);
    assert.ok(pages.every(isOnPaper), JSON.stringify(more));
  }
});

test('merged cells that are higher than a page go on on the next one', async () => {
  const merged = { blocks: lines('m', 25), rowspan: 3 };
  const pages = await pagesOf([table([[merged, 'a'], ['b'], ['c'], ['d', 'e']])]);
  assert.deepEqual(
    allTexts(pages).sort(),
    [...allTexts(await pagesOf(lines('m', 25))), ...'abcde'].sort(),
  );
  assert.ok(pages.every(isOnPaper));
});

test('a head that is higher than half of the page is not repeated', async () => {
  const rows = [{ cells: [lines('Head', 6)], header: true }, ...lines('r', 12).map(row => [[row]])];
  const pages = await pagesOf([table(rows)]);
  assert.equal(allTexts(pages).filter(text => text === 'Head0').length, 1);
  assert.equal(pages.length, 2);
});

test('a repeated head shows all of its text, even if the first one had to be divided', async () => {
  const nested = table([[lines('n', 2)]]);
  const rows = [{ cells: [[nested]], header: true }, ...lines('r', 20).map(row => [[row]])];
  const pages = await pagesOf([...lines('a', 9), table(rows)]);
  for (const page of pages.slice(1)) assert.deepEqual(linesOf(page).slice(0, 2), ['n0', 'n1']);
});

test('a picture in a cell is not higher than the page', async () => {
  const [page] = await pagesOf([table([[[paragraph([picture(50, 900)])]]])]);
  const [image] = itemsOf(page, 'img');
  assert.ok(image.y >= TOP && image.y + image.h <= BOTTOM + 0.01);
});

test('the space around a table also counts when its first or last row is divided', async () => {
  const tall = table([[lines('a', 12)]], { before: 10, after: 10 });
  const pages = await pagesOf([paragraph('x'), tall, paragraph('y')]);
  assert.equal(find(pages[0], 'a0').y, TOP + 10 + 10 + 8);
  const last = pages.at(-1);
  assert.equal(find(last, 'y').y - find(last, 'a11').y, 20);
});

test('tables inside tables are divided as well', async () => {
  const inner = table(lines('n', 25).map(row => [[row]]));
  const pages = await pagesOf([table([[[inner], 'b']])]);
  assert.equal(new Set(allTexts(pages)).size, 26);
  assert.ok(pages.every(isOnPaper));
});

test('a table without rows, and rows without cells, are nothing special', async () => {
  const pages = await pagesOf([table([]), table([[]]), table([[], ['ab']]), paragraph('cd')]);
  assert.deepEqual(allTexts(pages), ['ab', 'cd']);
});

test('a table with very many rows does not overflow the stack', async () => {
  const merged = { blocks: [paragraph('m')], rowspan: 65534 };
  const rows = Array.from({ length: 30000 }, (_, index) => (index ? ['r'] : [merged, 'r']));
  const pages = await pagesOf([table(rows)]);
  assert.equal(allTexts(pages).filter(text => text === 'r').length, 30000);
});
