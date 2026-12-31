import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  documentOf,
  FIRST_OWN_OBJECT,
  pdfFile,
  stream,
  textOfPdf,
  write,
} from './office-pdf-files.mjs';

const read = (content, options) => textOfPdf(pdfFile(content, options));
const nothingToReport = text => ({ text, warnings: [] });

test('text that cuts out a picture, and what follows it, is not lost', async () => {
  const title = write('Annual report 2026', 72, 700, { size: 30, before: '7 Tr' });
  const page =
    write('Before 100', 72, 760) +
    `q ${title} 72 690 400 40 re f Q\n` +
    write('After 200', 72, 640);
  assert.deepEqual(await read(page), nothingToReport('Before 100\nAnnual report 2026\nAfter 200'));
});

/** The pieces of text of a page as [text, letter size, is it bold]. */
async function looks(content, options) {
  const { sections } = await documentOf(pdfFile(content, options));
  const runs = sections.flatMap(({ blocks }) => blocks.flatMap(block => block.runs ?? []));
  return runs.filter(run => run.x).map(run => [run.x, run.size, Boolean(run.b)]);
}

test('the look of a text comes back after Q', async () => {
  const [size, before] = [24, '1 0 0 rg 9 Tc 5 Tw 50 Tz 4 Ts'];
  const other = write('Other', 72, 700, { font: 'F2', size, before });
  const page = `${write('First 1', 72, 760)} q ${other} Q BT 72 640 Td (Second 2) Tj 90 0 Td (Third 3) Tj ET`;
  assert.deepEqual((await looks(page)).slice(-2), [
    ['Second 2', 12, false],
    ['Third 3', 12, false],
  ]);
});

test('the values of a form stand beside their labels', async () => {
  const values = ['Zara Malik', '35202-1234567-1', '12,500.00', '12,500.00'];
  const labels = ['Name', 'CNIC', 'Amount', 'Tax'];
  const top = row => 700 - 40 * row;
  const look = value =>
    stream(
      `/Tx BMC q ${write(value, 2, 5, { size: 11 })} Q EMC`,
      '/Type /XObject /Subtype /Form /BBox [0 0 200 20] /Resources << /Font << /F1 4 0 R >> >>',
    );
  const field = (value, row) =>
    `<< /Type /Annot /Subtype /Widget /FT /Tx /F 4 /T (field${row}) /V (${value})` +
    ` /Rect [200 ${top(row) - 5} 400 ${top(row) + 15}] /AP << /N ${FIRST_OWN_OBJECT + row} 0 R >> >>`;
  const page = labels.map((label, row) => write(label, 72, top(row), { size: 11 })).join('');
  const options = { page: `/Annots [${values.map(field).join('')}]`, objects: values.map(look) };
  const { text } = await read('q 0.5 0 0 0.5 0 0 cm Q ' + page, options);
  assert.deepEqual(
    text.split('\n').filter(Boolean),
    labels.map((label, row) => label + '\t' + values[row]),
  );
});

test('a negative font size in a turned matrix is upright text', async () => {
  const upright = 'BT /F1 -12 Tf -1 0 0 -1 72 760 Tm (Total 12,500.00) Tj ET ';
  assert.deepEqual(await read(upright), nothingToReport('Total 12,500.00'));
});

test('a font can come from a graphics state', async () => {
  const page = write('First 1', 72, 760) + '/G0 gs BT 72 700 Td (22,500.00) Tj ET';
  const resources = '/ExtGState << /G0 << /Type /ExtGState /Font [5 0 R 14] >> >>';
  assert.deepEqual(await looks(page, { resources }), [
    ['First 1', 12, false],
    ['22,500.00', 14, true],
  ]);
});

/** A Type 3 font in which every letter is a box. A letter is `unit` high in the unit of the font, and 0.6 of that wide. */
function boxFont(unit) {
  const codes = Array.from({ length: 95 }, (_, i) => 32 + i);
  const box = stream(`${0.6 * unit} 0 0 0 ${0.5 * unit} ${unit} d1 0 0 ${0.5 * unit} ${unit} re f`);
  const letters = codes.map(code => `/a${code} ${FIRST_OWN_OBJECT + 1} 0 R`).join(' ');
  const names = codes.map(code => `/a${code}`).join(' ');
  const hex = code => code.toString(16).padStart(2, '0');
  const table = codes.map(code => `<${hex(code)}> <00${hex(code)}>`).join('\n');
  const characters =
    'begincmap 1 begincodespacerange <00> <FF> endcodespacerange\n' +
    `95 beginbfchar\n${table}\nendbfchar endcmap`;
  const font =
    `<< /Type /Font /Subtype /Type3 /FontBBox [0 0 ${unit} ${unit}]` +
    ` /FontMatrix [${1 / unit} 0 0 ${1 / unit} 0 0] /CharProcs << ${letters} >>` +
    ` /Encoding << /Differences [32 ${names}] >> /FirstChar 32 /LastChar 126` +
    ` /Widths [${codes.map(() => 0.6 * unit).join(' ')}] /ToUnicode ${FIRST_OWN_OBJECT + 2} 0 R >>`;
  return { fonts: `/T3 ${FIRST_OWN_OBJECT} 0 R`, objects: [font, box, stream(characters)] };
}

for (const unit of [1, 100, 1000])
  test(`letters keep together in a font with ${unit} units`, async () => {
    const [font, size] = ['T3', 10];
    const page =
      write('Total 1,100.00', 72, 760, { font, size }) +
      write('2,200.00', 300, 760, { font, size });
    assert.deepEqual(await read(page, boxFont(unit)), nothingToReport('Total 1,100.00\t2,200.00'));
  });
