import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  PAGE_BREAK,
  PAPER,
  find,
  itemsOf,
  layOut,
  linesOf,
  pagesOf,
  paragraph,
  picture,
  table,
} from './office-layout.mjs';

const texts = pages => pages.map(page => linesOf(page).join(' / '));
const numbered = count => Array.from({ length: count }, (_, index) => paragraph('line' + index));
const float = (more = {}) => ({ ...picture(30, 30), w: 30, h: 30, relY: 'paragraph', ...more });

test('a page takes as many lines as fit', async () => {
  const pages = await pagesOf(numbered(25));
  assert.deepEqual(
    pages.map(page => linesOf(page).length),
    [10, 10, 5],
  );
});

test('an empty document is one empty page', async () => {
  assert.deepEqual(texts(await pagesOf([])), ['']);
  assert.deepEqual(texts((await layOut([])).pages), ['']);
});

test('no page ends after the first line of a paragraph, and none begins with its last line', async () => {
  const four = paragraph('aaaaaaaaaaaaaaa bbbbbbbbbbbbbbb ccccccccccccccc ddddddddddddddd');
  const [first] = await pagesOf([...numbered(9), four]);
  assert.equal(linesOf(first).at(-1), 'line8');
  const [second] = await pagesOf([...numbered(7), four]);
  assert.equal(linesOf(second).at(-1), 'bbbbbbbbbbbbbbb');
});

test('a heading stays with the paragraph after it', async () => {
  const pages = await pagesOf([
    ...numbered(9),
    paragraph('Heading', { keepNext: true }),
    paragraph('text'),
  ]);
  assert.deepEqual(linesOf(pages[1]), ['Heading', 'text']);
});

test('a page break before a paragraph also counts after empty paragraphs', async () => {
  const pages = await pagesOf([paragraph(), paragraph('next', { pageBreakBefore: true })]);
  assert.deepEqual(texts(pages), ['', 'next']);
});

test('a page break before the first paragraph does not leave an empty page', async () => {
  const pages = await pagesOf([paragraph('first', { pageBreakBefore: true })]);
  assert.deepEqual(texts(pages), ['first']);
});

test('a page break divides a paragraph', async () => {
  const pages = await pagesOf([
    paragraph(['one', PAGE_BREAK, 'two', PAGE_BREAK]),
    paragraph('three'),
  ]);
  assert.deepEqual(texts(pages), ['one', 'two', 'three']);
});

test('a page break at the end of the document leaves an empty page', async () => {
  assert.deepEqual(texts(await pagesOf([paragraph(['one', PAGE_BREAK])])), ['one', '']);
});

test('the number of a list item is not lost when its paragraph begins with a page break', async () => {
  const chapter = paragraph([PAGE_BREAK, 'Chapter'], { list: { text: '2.' }, heading: 1 });
  const pages = await pagesOf([paragraph('text'), chapter]);
  assert.deepEqual(texts(pages), ['text', '2.Chapter']);
  assert.equal(itemsOf(pages[1], 'anchor').length, 1);
});

test('a heading that a page break divides is one bookmark', async () => {
  const pages = await pagesOf([paragraph([PAGE_BREAK, 'one', PAGE_BREAK, 'two'], { heading: 1 })]);
  assert.equal(pages.flatMap(page => itemsOf(page, 'anchor')).length, 1);
});

test('a cover that only consists of a floating picture is printed once, before the page break', async () => {
  const cover = paragraph([PAGE_BREAK], { floats: [float()] });
  const pages = await pagesOf([cover, paragraph('text')]);
  assert.deepEqual(
    pages.map(page => itemsOf(page, 'img').length),
    [1, 0],
  );
  assert.deepEqual(texts(pages), ['', 'text']);
});

test('a floating picture is not repeated after a page break in its paragraph', async () => {
  const pages = await pagesOf([paragraph(['one', PAGE_BREAK, 'two'], { floats: [float()] })]);
  assert.deepEqual(
    pages.map(page => itemsOf(page, 'img').length),
    [1, 0],
  );
});

test('a large space above the first paragraph does not push it off the page', async () => {
  const pages = await pagesOf([paragraph('text', { before: 5000 })]);
  assert.equal(pages.length, 1);
  assert.ok(find(pages[0], 'text').y <= PAPER.h - PAPER.mb);
});

test('a large space between two paragraphs begins a new page', async () => {
  const pages = await pagesOf([paragraph('one', { after: 5000 }), paragraph('two')]);
  assert.deepEqual(texts(pages), ['one', 'two']);
});

/* ---------- headers and footers ---------- */

test('the header and the footer stand on every page, the first page can have its own', async () => {
  const heads = {
    header: { default: [paragraph('head')], first: [paragraph('title')] },
    footer: { default: [paragraph('foot')] },
    titlePg: true,
  };
  const pages = await pagesOf(
    [paragraph('one'), paragraph('two', { pageBreakBefore: true })],
    heads,
  );
  assert.deepEqual(texts(pages), ['title / one', 'head / two / foot']);
});

test('a high header moves the text down', async () => {
  const header = { default: [1, 2, 3, 4].map(number => paragraph('head' + number)) };
  const [page] = await pagesOf([paragraph('text')], { header });
  assert.ok(find(page, 'text').y > find(page, 'head4').y);
});

test('a header that is higher than the page leaves room for the text and is reported', async () => {
  const header = { default: numbered(100) };
  const { pages, warnings } = await layOut([{ page: PAPER, blocks: numbered(6), header }]);
  assert.ok(pages.length <= 6);
  for (const page of pages)
    for (const { y } of itemsOf(page, 't')) assert.ok(y > 0 && y < PAPER.h, 'text at ' + y);
  assert.deepEqual(warnings, ['cuthead']);
});

/* ---------- numbers ---------- */

const onNewPage = (content, more) => paragraph(content, { pageBreakBefore: true, ...more });
const body = count => [
  paragraph('text'),
  ...Array.from({ length: count - 1 }, () => onNewPage('text')),
];
const PAGE = { field: 'PAGE', x: '9' };

test('page numbers begin where a section says, and go on after it', async () => {
  const footer = { default: [paragraph(['page ', PAGE])] };
  const section = (count, pageNumbers) => ({
    page: PAPER,
    blocks: body(count),
    footer,
    pageNumbers,
  });
  const { pages } = await layOut([
    section(2, { start: 5, format: 'lowerRoman' }),
    section(1),
    section(2, { start: 0 }),
    section(1, { format: 'upperRoman' }),
  ]);
  assert.deepEqual(
    pages.map(page => linesOf(page).at(-1)),
    ['page v', 'page vi', 'page 7', 'page 0', 'page 1', 'page II'],
  );
});

test('every field can have a format of its own', async () => {
  const footer = {
    default: [
      paragraph([
        { ...PAGE, format: 'upperRoman' },
        ' of ',
        { field: 'NUMPAGES', format: 'cardinalText' },
        ', ',
        { field: 'SECTIONPAGES' },
      ]),
    ],
  };
  const { pages } = await layOut([
    { page: PAPER, blocks: body(1) },
    { page: PAPER, blocks: body(2), footer, pageNumbers: { format: 'lowerLetter' } },
  ]);
  assert.deepEqual(
    pages.map(page => linesOf(page).at(-1)),
    ['text', 'II of Three, 2', 'III of Three, 2'],
  );
});

test('the header for even pages goes by the number of the page', async () => {
  const header = { default: [paragraph('odd')], even: [paragraph('even')] };
  const { pages } = await layOut([
    { page: PAPER, blocks: body(1), header },
    { page: PAPER, blocks: body(3), header, pageNumbers: { start: 1 } },
  ]);
  assert.deepEqual(
    pages.map(page => linesOf(page)[0]),
    ['odd', 'odd', 'even', 'odd'],
  );
});

test('the text itself can say how many pages there are, also in a table', async () => {
  const total = paragraph(['in all ', { field: 'NUMPAGES', x: '1' }]);
  const part = paragraph(['here ', { field: 'SECTIONPAGES', x: '1' }]);
  const { pages } = await layOut([
    { page: PAPER, blocks: [table([[[total]]]), part, ...body(3).slice(1)] },
    { page: PAPER, blocks: body(2) },
  ]);
  assert.deepEqual(linesOf(pages[0]), ['in all 5', 'here 3']);
});

test('a table of contents names the pages of this layout, not the saved ones', async () => {
  const entry = (target, x, more) =>
    paragraph([target + ' ', { field: 'PAGEREF', target, x, ...more }]);
  const scope = onNewPage('Scope', { bookmarks: ['scope'] });
  const payment = table([[[paragraph('Payment', { bookmarks: ['payment'] })]]]);
  const { pages } = await layOut([
    {
      page: PAPER,
      blocks: [
        entry('scope', '3'),
        entry('payment', '5'),
        entry('gone', '7'),
        entry('scope', '3', { format: 'upperRoman' }),
        scope,
      ],
      pageNumbers: { format: 'lowerRoman' },
    },
    { page: PAPER, blocks: [payment], pageNumbers: { start: 12, format: 'decimal' } },
  ]);
  assert.deepEqual(linesOf(pages[0]), ['scope ii', 'payment 12', 'gone 7', 'scope II']);
});

test('the numbers fit the pages, even when the right number moves its own target', async () => {
  // The saved number is so long that the first paragraph needs a second line. With the right one the target moves up a page.
  const entry = paragraph(['See ', { field: 'PAGEREF', target: 'here', x: '1'.repeat(18) }]);
  const pages = await pagesOf([
    entry,
    ...numbered(8),
    paragraph('target', { bookmarks: ['here'] }),
  ]);
  assert.equal(linesOf(pages[0]).at(-1), 'target');
  assert.equal(linesOf(pages[0])[0], 'See 1');
});

test('a corrected number stands in the middle of the place of the old one', async () => {
  const entry = paragraph([
    'See ',
    { field: 'PAGEREF', target: 'here', x: '1'.repeat(18), format: 'lowerRoman' },
  ]);
  const { pages } = await layOut([
    {
      page: PAPER,
      blocks: [entry, ...numbered(8), paragraph('target', { bookmarks: ['here'] })],
      pageNumbers: { start: 7 },
    },
  ]);
  // In the second round the text had "viii" in 20 points, from 40 to 60. The page is vii.
  const { x, w } = find(pages[0], 'vii');
  assert.deepEqual([x, w], [42.5, 15]);
});
