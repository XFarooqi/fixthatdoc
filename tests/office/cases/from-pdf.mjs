// From PDF to Word, Excel, PowerPoint and text. checks/from-pdf.py knows what a person reads on the pages.
// More of this, without a browser, is in tests/unit/office-pdf-*.test.mjs.
const cases = [];
export default cases;

const run = (name, target, file, expected = {}, options = {}) =>
  cases.push({ name, tool: 'pdf-to-' + target, files: [file + '.pdf'], options, ...expected });

/* Letters whose font says only partly, wrongly or not at all which characters they are (samples/unreadable_letters.py). */
const letters = (name, expected) =>
  run('letters: ' + name, 'text', 'unreadable_letters/' + name, expected);
letters('same_code', { silent: true });
letters('hidden_text', { silent: true });
letters('space_missing', { silent: true });
letters('one_missing', {
  notes: [/^2 characters on page 1 could not be read.* marked with ▯/],
});
letters('second_page', { notes: [/^The letters on page 2 are only shapes/] });
letters('unicode', { notes: [/^The PDF does not say which characters are on page 1\./] });
letters('bitmap', { notes: [/^The PDF does not say which characters are on page 1\./] });
run('letters: no_table', 'word', 'unreadable_letters/no_table', {
  error: /does not say which characters they are\. Use Image to text/,
});

/* Page heads with other numbers on each page, and tables without lines (samples/plain_pdfs.py). */
const plain = (name, target, file, expected) => run(name, target, 'plain_pdfs/' + file, expected);
const COMPLETE = { never: [/did not reach/] };
plain('invoices to Word', 'word', 'invoices', COMPLETE);
plain('invoices to Excel', 'excel', 'invoices', { notes: [/only once/] });
plain('invoices to text', 'text', 'invoices', { notes: [/only once/] });
plain('invoices to PowerPoint', 'powerpoint', 'invoices', { never: [/only once/] });
plain('page numbers to Word', 'word', 'page_numbers', { never: [/Page numbers/] });
plain('page numbers to text', 'text', 'page_numbers', { notes: [/Page numbers were left out/] });
plain('bank statement to Excel', 'excel', 'statement', COMPLETE);
plain('salary slip to Excel', 'excel', 'salary', COMPLETE);
plain('tight columns to text', 'text', 'tight', COMPLETE);
plain('wide letters to text', 'text', 'wide_letters', COMPLETE);
plain('narrow column to text', 'text', 'narrow', COMPLETE);

/* What LibreOffice has printed (samples/letters.py). */
const REPORT = 'letters/report';
const URDU = 'letters/urdu_and_arabic';
run('report to Word', 'word', REPORT);
run('report to Excel', 'excel', REPORT, { notes: [/Compare the totals/] });
run('report to PowerPoint', 'powerpoint', REPORT);
run('report to Markdown', 'text', REPORT, {}, { format: 'md' });
run('first page of the report to Word', 'word', REPORT, {}, { pages: '1' });
run('missing page of the report', 'word', REPORT, { error: /does not exist/ }, { pages: '99' });
run('Urdu to Word', 'word', URDU, { never: [/could not be read/] });
run('Urdu to text', 'text', URDU, { never: [/could not be read/] });

/* Scans, and files with a password. */
run('scan to Word', 'word', 'scans/clockwise', { error: /is a scan/ });
run('scan to Excel', 'excel', 'scans/clockwise', { error: /is a scan/ });
run('locked file without the password', 'word', 'refused/locked', { error: /locked/ });
run('locked file with the password', 'text', 'refused/locked', { passwords: ['secret'] });
