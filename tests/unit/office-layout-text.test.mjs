import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  PAPER,
  find,
  itemsOf,
  linesOf,
  pagesOf,
  paragraph,
  picture,
  table,
} from './office-layout.mjs';

/** Paper of 140 x 140 points with margins of 20. */
const LEFT = PAPER.ml;
const RIGHT = PAPER.w - PAPER.mr;

const onePage = async (blocks, more) => {
  const pages = await pagesOf([blocks].flat(), more);
  assert.equal(pages.length, 1);
  return pages[0];
};
const textItems = page => itemsOf(page, 't').filter(({ t }) => t.text.trim());
const placesOf = page => textItems(page).map(({ x, t }) => [t.text, x]);
const isOnPaper = ({ x, y, t }) => x >= 0 && x + t.w <= PAPER.w && y > 0 && y < PAPER.h;

/* ---------- alignment and indents ---------- */

test('text begins at the side where its script begins', async () => {
  for (const [align, rtl, x] of [
    [undefined, false, LEFT],
    ['end', false, RIGHT - 10],
    ['center', false, 65],
    ['start', true, RIGHT - 10],
    ['left', true, LEFT],
    ['right', true, RIGHT - 10],
  ])
    assert.deepEqual(placesOf(await onePage(paragraph('ab', { align, rtl }))), [['ab', x]]);
});

test('the spaces of a justified line grow, except in the last line', async () => {
  const page = await onePage(paragraph('aaaaaaa bbbbbbb cc dddddd', { align: 'justify' }));
  assert.deepEqual(placesOf(page), [
    ['aaaaaaa', LEFT],
    ['bbbbbbb', LEFT + 35 + 5 + 5],
    ['cc', RIGHT - 10],
    ['dddddd', LEFT],
  ]);
});

test('indents move the text, from the right side when it runs from right to left', async () => {
  const indents = { indS: 20, indE: 10, first: -10 };
  const [first, , second] = placesOf(
    await onePage(paragraph('aaaaaaaaaa bbb cccccccccc', indents)),
  );
  assert.deepEqual([first[1], second[1]], [LEFT + 10, LEFT + 20]);
  const mirrored = placesOf(await onePage(paragraph('aaaa', { ...indents, rtl: true })));
  assert.deepEqual(mirrored, [['aaaa', RIGHT - 10 - 20]]);
});

test('indents that are wider than the column give way to the text', async () => {
  for (const indents of [
    { indS: 500 },
    { indE: 500 },
    { indS: 90, indE: 90 },
    { first: 500 },
    { indS: 500, list: { text: '1.' } },
  ]) {
    const page = await onePage(paragraph('word word', indents));
    assert.ok(textItems(page).every(isOnPaper), JSON.stringify(indents));
    assert.ok(
      textItems(page).some(({ t }) => t.text === 'word'),
      'words are not broken',
    );
  }
});

test('indents of a cell that is narrower than them give way as well', async () => {
  const cells = [[paragraph('ab', { indS: 72 })], 'cd'];
  const page = await onePage(table([cells], { cols: [30, 70] }));
  assert.ok(find(page, 'ab').x + 10 <= LEFT + 30);
});

test('a negative indent does not move the text off the paper', async () => {
  const page = await onePage([paragraph('ab', { indS: -500 }), paragraph('cd', { first: -500 })]);
  assert.ok(textItems(page).every(isOnPaper));
});

test('broken numbers in a file count as none', async () => {
  const broken = { indS: NaN, indE: NaN, first: NaN, before: NaN, after: NaN, line: { mult: NaN } };
  const page = await onePage([paragraph('ab', broken), paragraph([{ x: 'cd', size: NaN }])]);
  assert.deepEqual(placesOf(page), [
    ['ab', LEFT],
    ['cd', LEFT],
  ]);
  for (const { y } of textItems(page)) assert.ok(Number.isFinite(y));
});

test('sizes of zero and below get the usual size', async () => {
  const page = await onePage([0, -20].map(size => paragraph([{ x: 'ab', size }])));
  assert.deepEqual(
    textItems(page).map(({ t }) => t.size),
    [11, 11],
  );
});

/* ---------- lists and tabs ---------- */

test('the number of a list item stands in the hanging indent', async () => {
  const item = (text, more) => paragraph('ab', { indS: 30, first: -20, list: { text, ...more } });
  assert.deepEqual(placesOf(await onePage(item('1.'))), [
    ['1.', LEFT + 10],
    ['ab', LEFT + 30],
  ]);
  // A long number moves the text of the first line.
  assert.deepEqual(placesOf(await onePage(item('1.1.1.', { gap: 5 }))), [
    ['1.1.1.', LEFT + 10],
    ['ab', LEFT + 10 + 30 + 5],
  ]);
});

test('text at a tab in the margin stays on the paper', async () => {
  const tabs = [{ pos: 125, align: 'right' }];
  const page = await onePage(paragraph(['ab', { tab: 1 }, 'cd'], { tabs }));
  assert.ok(textItems(page).every(isOnPaper));
});

test('the dots of a tab that ends beyond its cell do not cover the next cell', async () => {
  const cell = [paragraph([{ tab: 1 }, 'ab'], { tabs: [{ pos: 95, leader: '.' }] })];
  const page = await onePage(table([[cell, 'cd']], { cols: [30, 70] }));
  const [dots] = textItems(page).filter(({ t }) => t.text.startsWith('.'));
  assert.ok(dots.x >= LEFT && dots.x + dots.t.w <= LEFT + 30);
});

test('the dots of a table of contents fill the gap and stand below each other', async () => {
  const entry = (title, number) =>
    paragraph([title, { tab: 1 }, number], { tabs: [{ pos: 100, align: 'right', leader: '·' }] });
  const page = await onePage([entry('ab', '1'), entry('abc', '10')]);
  const [first, second] = textItems(page).filter(({ t }) => t.text.startsWith('·'));
  const endOf = ({ x, t }) => x + t.w;
  // A dot takes 2 points. The gaps go from 30 to 115 and from 35 to 110.
  assert.deepEqual([first.x, endOf(first)], [30, 114]);
  assert.deepEqual([second.x, endOf(second)], [36, 110]);
});

/* ---------- heights ---------- */

const heightOf = async more => {
  const page = await onePage([paragraph('ab', more), paragraph('cd')]);
  return find(page, 'cd').y - find(page, 'ab').y;
};

test('line spacing: a multiple, at least, exactly', async () => {
  assert.equal(await heightOf({}), 10);
  assert.equal(await heightOf({ line: { mult: 1.5 } }), 10);
  assert.equal(await heightOf({ line: { atLeast: 15 } }), 10);
  assert.equal(await heightOf({ line: { exact: 5 } }), 9);
  const page = await onePage(paragraph('ab', { line: { mult: 2 } }));
  assert.equal(find(page, 'ab').y, PAPER.mt + 18);
});

test('a line spacing of zero or below is ignored', async () => {
  for (const line of [{ mult: 0 }, { mult: -1 }, { exact: 0 }, { exact: -5 }, { atLeast: -5 }])
    assert.equal(await heightOf({ line }), 10, JSON.stringify(line));
});

test('a line spacing that is larger than the page keeps the text on the paper', async () => {
  const pages = await pagesOf([paragraph('ab', { line: { atLeast: 5000 } }), paragraph('cd')]);
  assert.deepEqual(pages.map(linesOf), [['ab'], ['cd']]);
  assert.ok(pages.flatMap(textItems).every(isOnPaper));
});

test('text that is higher than the page gets smaller', async () => {
  const page = await onePage(paragraph([{ x: 'a', size: 180 }]));
  const [{ x, y, t }] = textItems(page);
  assert.ok(x + t.w <= PAPER.w && y <= PAPER.h - PAPER.mb && t.size <= 100);
});

test('a picture that is wider or higher than the page gets smaller and keeps its shape', async () => {
  for (const [w, h] of [
    [200, 100],
    [50, 400],
    [4000, 4000],
  ]) {
    const [image] = itemsOf(await onePage(paragraph([picture(w, h)])), 'img');
    assert.ok(image.x >= LEFT && image.x + image.w <= RIGHT + 0.01, `${w} x ${h}`);
    assert.ok(image.y >= PAPER.mt && image.y + image.h <= PAPER.h - PAPER.mb + 0.01, `${w} x ${h}`);
    assert.ok(Math.abs(image.w / image.h - w / h) < 0.001);
  }
});

test('a fixed line height does not let a picture cover the text above it', async () => {
  const page = await onePage([
    paragraph('ab'),
    paragraph([picture(20, 50)], { line: { exact: 10 } }),
  ]);
  assert.ok(itemsOf(page, 'img')[0].y >= find(page, 'ab').y);
});

/* ---------- headings, shading, floating pictures ---------- */

test('the bookmark of a heading has its number, and spaces where tabs and line breaks are', async () => {
  const runs = ['Terms', { tab: 1 }, 'of', { br: 'line' }, 'use'];
  const page = await onePage(paragraph(runs, { heading: 1, list: { text: '2.1' } }));
  assert.equal(itemsOf(page, 'anchor')[0].title, '2.1 Terms of use');
  const bullet = await onePage(
    paragraph('Note', { heading: 1, list: { text: '•', bullet: true } }),
  );
  assert.equal(itemsOf(bullet, 'anchor')[0].title, 'Note');
});

test('a heading without text is no bookmark', async () => {
  const page = await onePage([paragraph(' ', { heading: 1 }), paragraph('ab')]);
  assert.deepEqual(itemsOf(page, 'anchor'), []);
});

test('the shading of a paragraph covers its text', async () => {
  const [rect] = itemsOf(await onePage(paragraph('ab', { shade: 'EEEEEE', indS: 10 })), 'rect');
  assert.deepEqual([rect.x, rect.w], [LEFT + 10, 90]);
});

test('a picture beside the last lines of a page moves up, so that all of it can be seen', async () => {
  const float = { ...picture(30, 60), w: 30, h: 60, relX: 'column', relY: 'paragraph' };
  const lines = Array.from({ length: 9 }, () => paragraph('ab'));
  const page = await onePage([...lines, paragraph('cd', { floats: [float] })]);
  const [image] = itemsOf(page, 'img');
  assert.deepEqual([image.x, image.y + image.h], [LEFT, PAPER.h]);
});

test('a floating picture that lies beside the paper is moved onto it', async () => {
  const float = { ...picture(30, 30), w: 30, h: 30, relX: 'page', relY: 'page', x: 900, y: -90 };
  const [image] = itemsOf(await onePage(paragraph('ab', { floats: [float] })), 'img');
  assert.deepEqual([image.x, image.y], [PAPER.w - 30, 0]);
});

/* ---------- paper ---------- */

test('sizes of the paper that make no sense are replaced', async () => {
  const sizes = [
    undefined,
    {},
    { w: 0, h: 0 },
    { w: -5, h: NaN },
    { w: 1e9, h: 1e9 },
    { ...PAPER, ml: 900, mr: 900, mt: 900, mb: 900 },
    { ...PAPER, ml: NaN, mt: undefined },
  ];
  for (const page of sizes) {
    const [first, ...others] = await pagesOf([paragraph('ab')], { page });
    assert.equal(others.length, 0);
    assert.ok(first.w >= 3 && first.w <= 14400 && first.h >= 3 && first.h <= 14400);
    const { x, y } = find(first, 'ab');
    assert.ok(x >= 0 && x + 10 <= first.w && y > 0 && y <= first.h, JSON.stringify(page));
  }
});

test('a negative margin at the top is fixed: a high header does not move the text', async () => {
  const header = { default: [1, 2, 3].map(number => paragraph('head' + number)) };
  const page = await onePage(paragraph('ab'), { header, page: { ...PAPER, mt: -20 } });
  assert.equal(find(page, 'ab').y, 28);
});
