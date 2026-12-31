import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadCore } from './core.mjs';

const DC = loadCore();
const echo = async files => files.map(file => ({ name: file.name, blob: file.file }));
const text = (name, content = 'x') => new File([content], name);

DC.tool({ id: 'one', name: 'One', accept: ['txt'], max: 1, run: echo });
DC.tool({ id: 'two', name: 'Two', accept: ['txt'], min: 2, run: echo });
DC.tool({ id: 'none', name: 'None', accept: ['txt'], run: async () => [] });
DC.tool({
  id: 'empty',
  name: 'Empty',
  accept: ['txt'],
  run: async () => [{ name: 'a', blob: new Blob([]) }],
});

test('a tool only gets files it can read', async () => {
  const [result] = await DC.run('one', [text('a.txt')]);
  assert.equal(result.name, 'a.txt');
  await assert.rejects(DC.run('one', [text('a.csv')]), /not a file this tool can read/);
  await assert.rejects(DC.run('one', [text('a.txt', '')]), /"a.txt" is empty/);
  await assert.rejects(DC.run('one', [text('a.txt'), text('b.txt')]), /takes 1 file at a time/);
  await assert.rejects(DC.run('two', [text('a.txt')]), /Add at least 2 files/);
});

test('no result and empty results are errors, not success', async () => {
  await assert.rejects(DC.run('none', [text('a.txt')]), /returned no result/);
  await assert.rejects(DC.run('empty', [text('a.txt')]), /came out empty/);
});

test('mistakes in a declaration show at once', () => {
  assert.throws(() => DC.tool({ id: 'one' }), /Two tools are called one/);
  assert.throws(() => DC.tool({ id: 'x', options: [{ id: 'a', type: 'slider' }] }), /slider/);
});

test('numbers outside their limits are reported', () => {
  const check = (option, value) =>
    DC.checkOptions(
      { options: [{ id: 'n', type: 'number', label: 'Width', ...option }] },
      { n: value },
    );
  check({ min: 1, max: 5 }, 5);
  check({ optional: true }, null);
  check({ min: 1, show: () => false }, 0);
  assert.throws(() => check({ min: 1, max: 5 }, 6), /"Width" must be between 1 and 5/);
  assert.throws(() => check({ min: 1 }, 0), /"Width" must be at least 1/);
  assert.throws(() => check({ max: 5 }, 6), /"Width" can be 5 at most/);
  assert.throws(() => check({}, null), /Enter a value for "Width"/);
  assert.throws(() => check({}, NaN), /Enter a number for "Width"/);
});

test('Stop ends a run at the next step', async () => {
  const ctx = DC.makeCtx();
  await ctx.tick();
  ctx.cancel();
  await assert.rejects(ctx.tick(), { name: 'Cancelled' });
});
