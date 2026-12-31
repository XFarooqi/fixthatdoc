// Formulas for spot colours. Each line is a formula, what goes in and what comes out.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { postscript } from '../../engine-pdf/src/postscript.js';

const FORMULAS = [
  ['{ add }', [2, 3], [5]],
  ['{ sub 2 div }', [9, 4], [2.5]],
  ['{ 0.5 mul neg abs }', [-3], [1.5]],
  ['{ idiv }', [-7, 2], [-3]],
  ['{ mod }', [-7, 3], [-1]],
  ['{ 2 exp sqrt }', [3], [3]],
  ['{ ln exch log }', [100, 1], [0, 2]],
  ['{ sin exch cos }', [60, 30], [0.5, 0.5]],
  ['{ atan }', [-1, 0], [270]],
  ['{ ceiling }', [-1.5], [-1]],
  ['{ floor }', [-1.5], [-2]],
  ['{ round }', [-1.5], [-1]],
  ['{ truncate }', [-1.5], [-1]],
  ['{ cvi 1 bitshift }', [3.9], [6]],
  ['{ -1 bitshift }', [6], [3]],
  ['{ dup }', [1], [1, 1]],
  ['{ exch }', [1, 2], [2, 1]],
  ['{ pop }', [1, 2], [1]],
  ['{ 1 index }', [7, 8], [7, 8, 7]],
  ['{ 2 copy }', [7, 8], [7, 8, 7, 8]],
  ['{ 3 1 roll }', [1, 2, 3], [3, 1, 2]],
  ['{ 3 -1 roll }', [1, 2, 3], [2, 3, 1]],
  ['{ 3 7 roll }', [1, 2, 3], [3, 1, 2]],
  ['{ 0.5 gt { 1 } { 0 } ifelse }', [0.6], [1]],
  ['{ 0.5 gt { 1 } { 0 } ifelse }', [0.4], [0]],
  ['{ dup 1 gt { pop 1 } if }', [4], [1]],
  ['{ 1 eq 2 2 eq and { 5 } { 6 } ifelse }', [1], [5]],
  ['{ 6 and }', [3], [2]],
  ['{ not }', [0], [-1]],
  ['{ % a remark\n 2 mul}', [2], [4]],
];

for (const [formula, inputs, expected] of FORMULAS)
  test(`${formula} of ${inputs}`, () => {
    const results = postscript(formula)(inputs);
    assert.equal(results.length, expected.length);
    for (const [i, result] of results.entries()) assert.ok(Math.abs(result - expected[i]) < 1e-9);
  });

test('a formula with an unknown word is refused', () => {
  assert.throws(() => postscript('{ 1 add quit }'), /quit/);
});

test('a formula cannot fill the memory', () => {
  const doubled = '{' + ' dup 2 copy 4 copy 8 copy 16 copy 32 copy 64 copy'.repeat(20) + ' }';
  assert.throws(() => postscript(doubled)([1]), /too many/);
});
