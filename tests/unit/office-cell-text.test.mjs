import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { plainValue, shownCell, shownText } from '../../engine-office/src/cell-text.js';

/** SheetJS as it is built into the app. */
function sheetjs() {
  const page = {};
  page.window = page.self = page.globalThis = page;
  const file = new URL('../../vendor/office/sheetjs.js', import.meta.url);
  vm.runInNewContext(readFileSync(file, 'utf8'), Object.assign(page, { TextDecoder, TextEncoder }));
  return page.XLSX;
}

const { SSF } = sheetjs();
const cell = (value, format = 'General') => {
  let w;
  try {
    w = SSF.format(format, value);
  } catch {
    // SheetJS leaves the text out when it does not know a format.
  }
  return { t: 'n', v: value, z: format, w };
};
const shows = (value, format, text) =>
  assert.equal(shownCell(SSF, cell(value, format)).text, text, `${value} in ${format}`);

const LAKH = '[>=10000000]##\\,##\\,##\\,##0;[>=100000]##\\,##\\,##0;##,##0';

test('long numbers are written in full', () => {
  shows(3520212345671, 'General', '3520212345671');
  shows(-3520212345671, 'General', '-3520212345671');
  shows(923001234567, '@', '923001234567');
  shows(123456789012.34, 'General', '123456789012.34');
  shows(3520212345671, '"ID "General', 'ID 3520212345671');
  shows(1234.5, 'General', '1234.5');
  shows(1.5e21, 'General', '1.5E+21');
});

test('formats with conditions keep the minus sign, as in Excel', () => {
  shows(-5000, LAKH, '-5,000');
  shows(-1250000, LAKH, '-1,250,000');
  shows(1250000, LAKH, '12,50,000');
  shows(12500000, LAKH, '1,25,00,000');
  shows(-5000, '[>=1000000]0.0,,"M";[>=1000]0.0,"K";0', '-5000');
  shows(-5, '[<=100]0.0;0', '-5.0');
});

test('a section for negative numbers shows its own sign', () => {
  const negativeLakh = '[<=-10000000]-##\\,##\\,##\\,##0;[<=-100000]-##\\,##\\,##0;##,##0';
  shows(-12500000, negativeLakh, '-1,25,00,000');
  shows(-1250000, negativeLakh, '-12,50,000');
  shows(-5000, negativeLakh, '-5,000');
  shows(-5000, '[<0](#,##0);#,##0', '(5,000)');
  shows(-26, '[Red][<-25]General;[Blue][>25]General;[Green]General', '26');
  shows(-1, '[Red][<-25]General;[Blue][>25]General;[Green]General', '-1');
});

test('no minus sign is added to positive numbers', () => {
  shows(5000, '#,##0;[<0]-#,##0', '5,000');
  shows(5000, '[>=100000]##\\,##\\,##0;-#,##0;#,##0', '5,000');
  shows(-5000, '[>=100000]##\\,##\\,##0;-#,##0;#,##0', '-5,000');
});

test('signs after the number and spaces of accounting formats', () => {
  shows(-5, '#,##0;#,##0-', '5-');
  shows(-1234.5, '_("$"* #,##0.00_);_("$"* \\(#,##0.00\\);_("$"* "-"??_);_(@_)', '$(1,234.50)');
  shows(1234.5, '_(* #,##0.00_);_(* \\(#,##0.00\\);_(* "-"??_);_(@_)', '1,234.50');
});

test('dates that look different on each computer are written clearly', () => {
  const day = shownCell(SSF, cell(46178, 'm/d/yy'));
  assert.deepEqual(day, { text: '05-Jun-2026', warning: 'computerdates' });
  assert.equal(shownCell(SSF, cell(46178.6042, 'm/d/yy h:mm')).text, '05-Jun-2026 14:30');
  shows(46178, 'dd/mm/yyyy', '05/06/2026');
  assert.equal(shownCell(SSF, cell(44716, 'm/d/yy'), { date1904: true }).text, '05-Jun-2026');
});

test('texts without quotes in a number format do not hide the value', () => {
  shows(46178, 'dd.mm.yyyy', '05.06.2026');
  shows(46178.6042, '[$-407]dd.mm.yyyy hh:mm;@', '05.06.2026 14:30');
  shows(46178, 'd. mmmm yyyy', '5. June 2026');
  shows(46178.6042, 'hh.mm', '14.30');
  shows(0.00053, 'mm:ss.0', '00:45.8');
  shows(46178.6042, 'dd.mm.yyyy hh:mm "Uhr" x[$', '05-Jun-2026 14:30');
  shows(125000, 'Rs. #,##0', 'Rs. 125,000');
  shows(-125000, 'AED #,##0.00', '-AED 125,000.00');
  shows(125000, '#,##0/-', '125,000/-');
  shows(0.175, '0.0 %', '17.5 %');
  shows(-0.175, '0.0\\ %', '-17.5 %');
  shows(1.5, '# ?/?', '1 1/2');
  shows(1234, '0.0E+00', '1.2E+03');
  assert.equal(plainValue(SSF, cell(125000, 'AED #,##0.00')), 125000);
  assert.equal(plainValue(SSF, cell(46178, 'dd.mm.yyyy')), '2026-06-05');
});

test('dates of the Islamic calendar are written in the common one', () => {
  for (const format of ['B2dd/mm/yyyy', '[$-2060401]dd/mm/yyyy', '[$-1170401]B2d/mm/yyyy'])
    assert.deepEqual(shownCell(SSF, cell(46178, format)), {
      text: '05-Jun-2026',
      warning: 'islamicdates',
    });
});

test('times can be negative and longer than a day', () => {
  shows(-0.5, 'h:mm', '-12:00');
  shows(2.0625, '[h]:mm', '49:30');
  shows(-5, 'dd/mm/yyyy', '-5');
});

test('a value that Excel hides is reported, a hidden zero is not', () => {
  assert.deepEqual(shownCell(SSF, cell(777, ';;;')).warning, 'hiddenvalues');
  assert.equal(shownCell(SSF, { t: 's', v: 'secret', w: '' }).warning, 'hiddenvalues');
  assert.equal(shownCell(SSF, cell(0, '#,##0;-#,##0;')).warning, undefined);
  assert.equal(shownCell(SSF, { t: 'z' }).warning, undefined);
});

test('colours of number formats', () => {
  assert.equal(shownCell(SSF, cell(-5, '#,##0;[Red]-#,##0')).color, 'FF0000');
  assert.equal(shownCell(SSF, cell(5, '#,##0;[Red]-#,##0')).color, undefined);
  assert.equal(shownCell(SSF, cell(5, '[Color 10]0')).color, '008000');
});

test('a minus sign replaces a colour in files without colours', () => {
  const text = (value, format) => shownText(SSF, cell(value, format)).text;
  assert.equal(text(-5000, '#,##0.00;[Red]#,##0.00'), '-5,000.00');
  assert.equal(text(-5000, '[Red][<0]#,##0;#,##0'), '-5,000');
  assert.equal(text(-5000, '#,##0;[Red]-#,##0'), '-5,000');
  assert.equal(text(-5000, '#,##0;[Red](#,##0)'), '(5,000)');
  assert.equal(text(-5000, '#,##0" Dr";[Red]#,##0" Cr"'), '5,000 Cr');
  assert.equal(text(-5000, '0;0'), '5000');
  assert.equal(text(5000, '#,##0.00;[Red]#,##0.00'), '5,000.00');
});

test('plain values', () => {
  const plain = (value, format, options) => plainValue(SSF, cell(value, format), options);
  assert.equal(plain(0.1 + 0.2, 'General'), 0.3);
  assert.equal(plain(3520212345671, 'General'), 3520212345671);
  assert.equal(plain(46178, 'dd/mm/yyyy'), '2026-06-05');
  assert.equal(plain(46178.6041666667, 'dd/mm/yyyy hh:mm'), '2026-06-05T14:30:00');
  assert.equal(plain(44716, 'dd/mm/yyyy', { date1904: true }), '2026-06-05');
  assert.equal(plain(2.0625, '[h]:mm'), '49:30:00');
  assert.equal(plain(0.378472222222222, 'h:mm AM/PM'), '09:05:00');
  assert.equal(plain(-0.5, '[h]:mm'), '-12:00:00');
  assert.equal(plain(5, '"day "0'), 5);
});
