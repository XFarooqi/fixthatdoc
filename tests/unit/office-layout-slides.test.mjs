import assert from 'node:assert/strict';
import { test } from 'node:test';
import { itemsOf, layOut, paragraph } from './office-layout.mjs';

const slide = async (...shapes) => {
  const { pages } = await layOut([{ slide: true, page: { w: 400, h: 300 }, shapes }]);
  return pages[0];
};
const BOX = { x: 100, y: 50, w: 100, h: 50, inset: [0, 0, 0, 0] };
const textOf = (blocks, more) => slide({ ...BOX, blocks: [blocks].flat(), ...more });
const placesOf = page => itemsOf(page, 't').map(({ x, t }) => [t.text, x]);

test('text stands at the top, in the middle or at the bottom of its box', async () => {
  for (const [anchor, y] of [
    ['t', 58],
    ['ctr', 78],
    ['b', 98],
  ]) {
    const page = await textOf(paragraph('ab'), { anchor });
    assert.equal(itemsOf(page, 't')[0].y, y, anchor);
  }
});

test('text that is not broken leaves its box on the side to which it runs', async () => {
  const text = 'a'.repeat(30); // 150 points in a box of 100
  for (const [more, x] of [
    [{}, 100],
    [{ align: 'right' }, 50],
    [{ align: 'center' }, 75],
    [{ rtl: true }, 50],
    [{ rtl: true, align: 'left' }, 100],
  ]) {
    const page = await textOf(paragraph(text, more), { nowrap: true });
    assert.deepEqual(placesOf(page), [[text, x]], JSON.stringify(more));
  }
});

test('every paragraph of a box without line breaks keeps its own alignment', async () => {
  const blocks = [
    paragraph('ab'),
    paragraph('cd', { align: 'center' }),
    paragraph('ef', { align: 'right' }),
  ];
  assert.deepEqual(placesOf(await textOf(blocks, { nowrap: true })), [
    ['ab', 100],
    ['cd', 145],
    ['ef', 190],
  ]);
});

test('text that is too long for its box gets smaller when the box asks for it', async () => {
  const blocks = Array.from({ length: 6 }, () => paragraph('ab', { list: { text: '•' } }));
  const page = await textOf(blocks, { shrink: true });
  const lowest = Math.max(...itemsOf(page, 't').map(({ y }) => y));
  assert.ok(lowest <= 101);
});

test('shapes without a width or a height, and shapes of any size, have an outline without broken numbers', async () => {
  const presets =
    'rect line roundRect round2SameRect ellipse donut triangle rtTriangle diamond hexagon octagon chevron homePlate rightArrow leftArrow upArrow downArrow leftRightArrow parallelogram trapezoid plus pentagon star5 can flowChartTerminator wedgeRoundRectCallout unknownShape';
  const line = { w: 1, color: '000000' };
  for (const geom of presets.split(' '))
    for (const [w, h] of [
      [0, 0],
      [0, 50],
      [50, 0],
      [1e7, 50],
    ])
      for (const adj of [undefined, 0, 1, 1e9]) {
        const page = await slide({ x: 10, y: 10, w, h, geom, adj, fill: 'FF0000', line });
        const numbers = page.items.flatMap(({ steps = [], x = 0, y = 0 }) => [
          x,
          y,
          ...steps.flatMap(([, ...rest]) => rest),
        ]);
        assert.ok(numbers.every(Number.isFinite), `${geom} ${w} x ${h}, ${adj}`);
      }
});
