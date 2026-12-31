import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  dateOrderOf,
  kindOfText,
  numberStyleOf,
  typed,
} from '../../engine-office/src/typed-values.js';

const isNumber = (text, value, format, options) =>
  assert.deepEqual(typed(text, options), { t: 'n', v: value, z: format }, text);
const staysText = (text, options) =>
  assert.deepEqual(typed(text, options), { t: 's', v: text }, text);

test('numbers keep their value and their look', () => {
  isNumber('45', 45, '0');
  isNumber('-1234.50', -1234.5, '0.00');
  isNumber('1,234,567.5', 1234567.5, '#,##0.0');
  isNumber('12.5%', 0.125, '0.0%');
  isNumber('3520212345671', 3520212345671, '0');
});

test('lakhs and crores are numbers', () => {
  const format = '[>=10000000]##\\,##\\,##\\,##0;[>=100000]##\\,##\\,##0;#,##0';
  isNumber('12,50,000', 1250000, format);
  isNumber('1,25,00,000', 12500000, format);
  assert.equal(typed('Rs. 1,25,000.50/-').v, 125000.5);
  isNumber('-12,50,000', -1250000, '#,##0;-##\\,##\\,##0');
  isNumber('-1,25,00,000.00', -12500000, '#,##0.00;-##\\,##\\,##\\,##0.00');
  isNumber('(12,50,000)', -1250000, '#,##0;(##\\,##\\,##0)');
});

test('amounts as they are written in Pakistan', () => {
  isNumber('Rs. 5,000/-', 5000, '"Rs. "#,##0"/-"');
  isNumber('Rs.500', 500, '"Rs."0');
  isNumber('PKR 1,500', 1500, '"PKR "#,##0');
  isNumber('750/=', 750, '0"/="');
  isNumber('₨ 90', 90, '"₨ "0');
  isNumber('1,500 PKR', 1500, '#,##0" PKR"');
});

test('every way to write a negative amount', () => {
  isNumber('5,000.00-', -5000, '#,##0.00');
  isNumber('(1,250.00)', -1250, '#,##0.00;(#,##0.00)');
  isNumber('-Rs. 500', -500, '"Rs. "0');
  isNumber('Rs. -500', -500, '"Rs. "0');
  isNumber('−20.5', -20.5, '0.0');
});

test('codes, phone numbers and remarks stay as they are', () => {
  for (const text of [
    '0012',
    '03001234567',
    '+923001234567',
    '35202-1234567-1',
    '4532123456781234',
  ])
    staysText(text);
  for (const text of [
    '(5)',
    '2024-',
    '10-15',
    '12E4',
    '1.2.3',
    '192.168.100.200',
    '12,34',
    '-(5.0)-',
  ])
    staysText(text);
  staysText(' text ');
  staysText('0,125'); // 125 would be wrong
});

test('a comma before the decimals', () => {
  const options = { style: 'comma' };
  isNumber('1.234,56', 1234.56, '#,##0.00', options);
  isNumber('1,234', 1.234, '0.000', options);
  isNumber('2.000', 2000, '#,##0', options);
  isNumber('12,5%', 0.125, '0.0%', options);
});

test('the numbers of a file show its style', () => {
  assert.equal(numberStyleOf([['1.234,56', '1,234']], ';'), 'comma');
  assert.equal(numberStyleOf([['3,5', '1,234']], ';'), 'comma');
  assert.equal(numberStyleOf([['1,234.56', '1,234']], ';'), 'point');
  assert.equal(numberStyleOf([['1,234', '2.000']], ';'), 'unclear');
  assert.equal(numberStyleOf([['1,234', '2.000']], ','), 'point');
  assert.equal(numberStyleOf([['3,5', '1,234']], ','), 'unclear');
  assert.equal(numberStyleOf([['12,50,000', '3,5']], '\t'), 'point');
});

test('in an unclear file, only numbers with a single meaning are read', () => {
  const options = { style: 'unclear' };
  staysText('1,234', options);
  staysText('2.000', options);
  isNumber('12,50', 12.5, '0.00', options);
  isNumber('1,234,567', 1234567, '#,##0', options);
  isNumber('0,125', 0.125, '0.000', options);
});

test('dates become dates when the column shows the order', () => {
  assert.equal(dateOrderOf(['05/06/2026', '31/12/2026', '']), 'dmy');
  assert.equal(dateOrderOf(['05/06/2026', '12/31/2026']), 'mdy');
  assert.equal(dateOrderOf(['05/06/2026', '06/05/2026']), undefined);
  assert.equal(dateOrderOf(['31/12/2026', '12/31/2026']), undefined);
  isNumber('05/06/2026', 46178, 'dd\\/mm\\/yyyy', { dateOrder: 'dmy' });
  isNumber('6-5-2026', 46178, 'm\\-d\\-yyyy', { dateOrder: 'mdy' });
  isNumber('2026-06-05', 46178, 'yyyy-mm-dd');
});

test('unclear and impossible dates stay text', () => {
  staysText('05/06/2026');
  staysText('31/02/2026', { dateOrder: 'dmy' });
  staysText('31/12/26', { dateOrder: 'dmy' });
  staysText('2026-02-30');
});

test('values that stayed text against expectation are named', () => {
  assert.equal(kindOfText('05/06/2026', 'point'), 'date');
  assert.equal(kindOfText('1,234', 'unclear'), 'unclear');
  assert.equal(kindOfText('5,000.00 Cr', 'point'), 'number');
  assert.equal(kindOfText('12,34', 'point'), 'number');
  for (const text of ['Lahore', '0300-1234567', '0012', '(5)', '10-15', '4532 1234 5678 1234'])
    assert.equal(kindOfText(text, 'point'), undefined, text);
});
