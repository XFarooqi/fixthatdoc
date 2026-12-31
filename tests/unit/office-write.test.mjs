// Results that are text: nothing of a document may be missing in them, and no label or number may change.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { headsIntoText } from '../../engine-office/src/flow-heads.js';
import { toDocx, toHtml, toMarkdown, toText, toXlsx } from '../../engine-office/src/writers.js';

const documentOf = (...blocks) => ({ sections: [{ page: {}, blocks }], warnings: [] });
const paragraph = (text, more) => ({ t: 'p', runs: [{ x: text }], ...more });
const item = (label, text, level = 0, value = 1) =>
  paragraph(text, { list: { text: label, value, level, fmt: 'decimal' } });
const table = (...rows) => ({
  t: 'table',
  rows: rows.map(cells => ({
    cells: cells.map(cell => ({ blocks: typeof cell === 'string' ? [paragraph(cell)] : cell })),
  })),
});
const CLAUSES = documentOf(
  item('1.', 'Definitions'),
  item('1.1', 'The seller', 1),
  item('(a)', 'a branch', 2),
  item('2.', 'Payment', 0, 2),
  item('Article I.', 'General'),
);

test('keeps the labels of clauses', () => {
  assert.equal(
    toText(CLAUSES),
    '1. Definitions\n  1.1 The seller\n    (a) a branch\n2. Payment\nArticle I. General\n',
  );
  assert.equal(
    toMarkdown(CLAUSES),
    '1. Definitions\n\n1.1 The seller\n\n(a) a branch\n\n2. Payment\n\nArticle I. General\n',
  );
  const html = toHtml(CLAUSES, { full: false });
  assert.match(html, /<ol><li>Definitions<ul style="list-style:none"><li>1\.1 The seller/);
  assert.match(html, /<li>\(a\) a branch/);
  assert.match(html, /<li>Payment<\/li><\/ol>/);
  assert.match(html, /<li>Article I\. General/);
});

test('goes on with a number after an interruption', () => {
  const model = documentOf(item('1.', 'One'), paragraph('Between'), item('5.', 'Five', 0, 5));
  assert.equal(toMarkdown(model), '1. One\n\nBetween\n\n5. Five\n');
  assert.match(toHtml(model, { full: false }), /<ol start="5"><li>Five/);
});

test('keeps tables inside tables and the labels in cells', () => {
  const deepest = table(['deepest']);
  const inner = table(['1', '250', [paragraph('left'), deepest]]);
  const model = documentOf(table([[item('7)', 'Rice', 0, 7)], [inner]]));
  assert.equal(toText(model), '7) Rice\t1 | 250 | left deepest\n');
  assert.match(toMarkdown(model), /^\| 7\) Rice \| 1 \\\| 250 \\\| left deepest \|/);
});

test('keeps raised digits apart from the number before them', () => {
  const runs = [{ x: 'Rs. 500' }, { x: '1', sup: true }];
  const model = documentOf({ t: 'p', runs });
  assert.equal(toText(model), 'Rs. 500¹\n');
  assert.equal(toMarkdown(model), 'Rs. 500¹\n');
});

/** As much of SheetJS as the writer needs. The file is the workbook itself. */
function fakeSheetJs() {
  const written = {};
  const utils = {
    book_new: () => ({}),
    book_append_sheet: (book, sheet, name) => (written[name] = sheet),
    encode_cell: ({ r, c }) => String.fromCharCode(65 + c) + (r + 1),
    encode_range: () => '',
    aoa_to_sheet: rows => rows,
  };
  return { utils, written, write: () => new ArrayBuffer(0) };
}
function sheetsOf(model, options) {
  const X = fakeSheetJs();
  toXlsx(X, model, options);
  return X.written;
}

test('puts numbers into Excel and says which amounts stayed text', () => {
  const model = documentOf(
    table(['5,000.00', '- 1,250.00'], ['300.00 Cr', '20.00¹'], ['1.2.3', '05/06/2026']),
  );
  const cells = sheetsOf(model)['Table 1'];
  assert.deepEqual([cells.A1.v, cells.B1.v], [5000, -1250]);
  assert.deepEqual([cells.A2.v, cells.B2.v, cells.B3.v], ['300.00 Cr', '20.00¹', '05/06/2026']);
  assert.deepEqual(model.warnings, [{ c: 'textnumbers', n: 2, names: ['300.00 Cr', '20.00¹'] }]);
});

test('leaves a number as text when it has two meanings', () => {
  const model = documentOf(table(['Weight', '1.250']));
  assert.equal(sheetsOf(model)['Table 1'].B1.v, '1.250');
  assert.deepEqual(model.warnings, [{ c: 'unclearnumbers', n: 1, names: ['1.250'] }]);
});

/** A table on a page, with columns at the places `edges`. */
const tableOnPage = (index, edges, ...rows) => ({
  ...table(...rows),
  columns: edges.slice(1).map((x1, i) => ({ x0: edges[i], x1 })),
  page: { index, height: 842 },
  _y0: 60,
});
const COLUMNS = [50, 200, 300];
const FIRST = tableOnPage(0, COLUMNS, ['Item', 'Debit'], ['Rent', '500.00']);

test('joins a table that goes on over the page', () => {
  const next = tableOnPage(1, COLUMNS, ['Food', '20.00']);
  const sheets = sheetsOf(documentOf(FIRST, next));
  assert.deepEqual(Object.keys(sheets), ['Table 1']);
  assert.deepEqual([sheets['Table 1'].A3.v, sheets['Table 1'].B3.v], ['Food', 20]);
});

test('does not put the rows of another table below the headings of the first', () => {
  const otherPlaces = tableOnPage(1, [50, 90, 180], ['Food', '20.00']);
  const otherHeadings = tableOnPage(1, COLUMNS, ['Item', 'Credit'], ['Food', '20.00']);
  const samePage = tableOnPage(0, COLUMNS, ['Item', 'Debit'], ['Food', '20.00']);
  for (const other of [otherPlaces, otherHeadings, samePage])
    assert.equal(Object.keys(sheetsOf(documentOf(FIRST, other))).length, 2);
});

test('leaves out the number of pages of a section, but not the page of a reference', () => {
  const footer = {
    t: 'p',
    runs: [{ x: 'Report, page ' }, { x: '1', field: 'PAGE' }, { x: ' of ' }].concat(
      { x: '9', field: 'SECTIONPAGES' },
      { tab: 1 },
      { x: 'see page ' },
      { x: '5', field: 'PAGEREF' },
    ),
  };
  const model = documentOf(paragraph('Text'));
  model.sections[0].footer = { default: [footer] };
  headsIntoText(model);
  assert.equal(toText(model), 'Text\nReport, page  of \tsee page 5\n');
});

/** As much of docx as a paragraph with a picture needs. */
class Part {
  constructor(options) {
    Object.assign(this, options);
  }
}
const fakeDocx = {
  TextRun: Part,
  ImageRun: Part,
  Paragraph: Part,
  Document: Part,
  PageNumber: {},
  Packer: { toBlob: async () => new Blob([]) },
};
const withPicture = () =>
  documentOf({
    t: 'p',
    runs: [{ img: { data: new Uint8Array(1), mime: 'image/webp', w: 9, h: 9 } }],
  });

test('says that a picture is missing in the Word file', async () => {
  const model = withPicture();
  await toDocx(fakeDocx, model, { toPng: () => Promise.reject(new Error('damaged')) });
  assert.deepEqual(model.warnings, [{ c: 'images', n: 1, names: [] }]);
});

test('passes on an error that tells the user what to do', async () => {
  const advice = Object.assign(new Error('Use a normal window.'), { name: 'UserError' });
  const writing = toDocx(fakeDocx, withPicture(), { toPng: () => Promise.reject(advice) });
  await assert.rejects(writing, advice);
});

test('writes no character into Word that XML forbids', async () => {
  const model = documentOf({ t: 'p', runs: [{ x: 'Te\u0001xt', font: 'Bad\u0001"<Font&' }] });
  model.meta = { title: 'A\u0001 & B', author: 'C\ufffe' };
  let options;
  class Document {
    constructor(given) {
      options = given;
    }
  }
  await toDocx({ ...fakeDocx, Document }, model);
  assert.deepEqual([options.title, options.creator], ['A & B', 'C']);
  const [{ children }] = options.sections[0].children;
  assert.deepEqual([children[0].text, children[0].font.ascii], ['Text', 'BadFont']);
});
