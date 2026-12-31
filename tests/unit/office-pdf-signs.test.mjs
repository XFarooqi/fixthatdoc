// Signs in a PDF: ticks and boxes keep their meaning, and digits with private codes stay digits.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toMarkdown } from '../../engine-office/src/writers.js';
import {
  documentOf,
  FIRST_OWN_OBJECT,
  pdfFile,
  stream,
  textOfPdf,
  write,
} from './office-pdf-files.mjs';

const TOP = 700;
const STEP = 20;

const file = (content, font, ...objects) =>
  pdfFile(content, { fonts: `/F3 ${FIRST_OWN_OBJECT} 0 R`, objects: [font, ...objects] });
const inSignFont = (codes, x, y) => write(codes, x, y, { font: 'F3' });
const DINGBATS = '<< /Type /Font /Subtype /Type1 /BaseFont /ZapfDingbats >>';

/** Lines that begin with a sign, as [code in the font, text]. */
const lines = list =>
  list
    .map(
      ([code, text], i) => inSignFont(code, 72, TOP - i * STEP) + write(text, 90, TOP - i * STEP),
    )
    .join('');

/** A font inside the file with a table of characters, as [code, character]. */
function fontWithTable(name, characters) {
  const hex = (number, length) => number.toString(16).padStart(length, '0');
  const entries = characters.map(
    ([code, character]) => `<${hex(code, 2)}> <${hex(character.charCodeAt(0), 4)}>`,
  );
  const table =
    '/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /X def\n' +
    '1 begincodespacerange <00> <FF> endcodespacerange\n' +
    `${entries.length} beginbfchar\n${entries.join('\n')}\nendbfchar endcmap end end`;
  const widths = Array(224).fill(600).join(' ');
  const font =
    `<< /Type /Font /Subtype /TrueType /BaseFont /ABCDEF+${name} /FirstChar 32 /LastChar 255 ` +
    `/Widths [${widths}] /ToUnicode ${FIRST_OWN_OBJECT + 1} 0 R >>`;
  return [font, stream(table)];
}
const code = letter => letter.charCodeAt(0);

test('reads ticks and crosses as signs and not as digits', async () => {
  const data = file(
    lines([
      ['3', 'Rent paid'],
      ['8', 'Tax not paid'],
    ]),
    DINGBATS,
  );
  assert.deepEqual(await textOfPdf(data), { text: '✓ Rent paid\n✘ Tax not paid', warnings: [] });
});

test('keeps the tick of Wingdings, which a file only gives as a code', async () => {
  for (const tick of ['\uf0fc', '\u00fc']) {
    const font = fontWithTable('Wingdings-Regular', [[0xfc, tick]]);
    const data = file(lines([['\\374', 'Rent paid']]), ...font);
    assert.equal((await textOfPdf(data)).text, '✓ Rent paid');
  }
});

test('shows which of several circles is filled', async () => {
  const data = file(
    lines([
      ['m', 'Cash'],
      ['l', 'Cheque'],
      ['m', 'Card'],
    ]),
    DINGBATS,
  );
  assert.equal((await textOfPdf(data.slice())).text, '❍ Cash\n● Cheque\n❍ Card');
  assert.equal(toMarkdown(await documentOf(data)), '- ❍ Cash\n- ● Cheque\n- ❍ Card\n');
});

test('makes plain bullets the same as before', async () => {
  const data = file(
    lines([
      ['l', 'Rice'],
      ['l', 'Sugar'],
    ]),
    DINGBATS,
  );
  assert.equal((await textOfPdf(data)).text, '• Rice\n• Sugar');
});

test('keeps a cell that holds only a tick', async () => {
  const grid = [72, 180, 240].map(x => `${x} 715 m ${x} 675 l S\n`).join('');
  const across = [715, 695, 675].map(y => `72 ${y} m 240 ${y} l S\n`).join('');
  const texts = write('Name', 75, TOP) + write('Present', 183, TOP) + write('Ali', 75, 680);
  const data = file(texts + inSignFont('3', 200, 680) + grid + across, DINGBATS);
  const { sections } = await documentOf(data);
  const [paragraph] = sections[0].blocks[0].rows[1].cells[1].blocks;
  assert.equal(paragraph.list, undefined);
  assert.equal(paragraph.runs[0].x, '✓');
});

test('reads old-style digits, which have private codes', async () => {
  const names = ['zero', 'one', 'two', 'three', 'four', 'five'].map(name => `/${name}oldstyle`);
  const font =
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica ' +
    `/Encoding << /BaseEncoding /WinAnsiEncoding /Differences [48 ${names.join(' ')}] >> >>`;
  const { text } = await textOfPdf(file(inSignFont('Total 1,250.00', 72, TOP), font));
  assert.equal(text, 'Total 1,250.00');
});

test('reads letters whose table only gives codes, and says that they are a guess', async () => {
  const text = 'Total amount 1,250.00 paid by cheque';
  const table = [...new Set(text)].map(letter => [
    code(letter),
    String.fromCharCode(0xf000 + code(letter)),
  ]);
  const data = file(inSignFont(text, 72, TOP), ...fontWithTable('Garamond', table));
  assert.deepEqual(await textOfPdf(data), { text, warnings: ['guessed'] });
});

test('marks digits that only one company knows', async t => {
  // Whether a glyph has lines is measured in a canvas, which Node does not have.
  const measured = { actualBoundingBoxAscent: 70, actualBoundingBoxDescent: 0 };
  const createElement = () => ({ getContext: () => ({ measureText: () => measured }) });
  globalThis.document = { createElement };
  t.after(() => delete globalThis.document);
  const table = [
    [code('1'), '\ue101'],
    [code('2'), '\ue102'],
  ];
  const data = file(
    write('Total Rs.', 72, TOP) + inSignFont('12', 130, TOP),
    ...fontWithTable('BankSans', table),
  );
  assert.deepEqual(await textOfPdf(data), { text: 'Total Rs. ▯▯', warnings: ['unknown'] });
});
