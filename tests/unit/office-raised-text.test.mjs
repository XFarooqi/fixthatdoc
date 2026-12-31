import assert from 'node:assert/strict';
import { test } from 'node:test';
import { plainText } from '../../engine-office/src/raised-text.js';

const raised = text => plainText({ x: text, sup: true });
const lowered = text => plainText({ x: text, sub: true });

test('a power or the mark of a footnote never becomes part of the number before it', () => {
  assert.equal('5 × 10' + raised('6'), '5 × 10⁶');
  assert.equal('10' + raised('-3') + ' mm', '10⁻³ mm');
  assert.equal('Rs. 500' + raised('1'), 'Rs. 500¹');
  assert.equal('Rs. 500' + raised('1, 2'), 'Rs. 500¹, ²');
  assert.equal('٥٠٠' + raised('١'), '٥٠٠^١');
});

test('letters stay readable', () => {
  assert.equal('1' + raised('st'), '1st');
  assert.equal('Brand' + raised('TM'), 'BrandTM');
  assert.equal('x' + raised('2n'), 'x²ⁿ');
  assert.equal('5' + raised('a'), '5a');
});

test('lowered digits have signs too', () => {
  assert.equal('H' + lowered('2') + 'O', 'H₂O');
  assert.equal('x' + lowered('i+1'), 'xᵢ₊₁');
  assert.equal('K' + lowered('b'), 'Kb');
  assert.equal('V' + lowered('max'), 'Vmax');
});

test('normal text is not changed', () => {
  assert.equal(plainText({ x: '10-3 (n+1)' }), '10-3 (n+1)');
  assert.equal(plainText({}), '');
});
