// Files that are locked, damaged, of another format, hostile or far too large. Each of them has to end in time: with a result
// from which everything active is gone, or with a sentence that tells the user what to do. samples/refused.py makes them.
const cases = [];
export default cases;

const run = (name, tool, file, expected = {}) =>
  cases.push({ name, tool, files: ['refused/' + file], ...expected });

const LOCKED = { error: /protected with a password/ };
const DAMAGED = { error: /damaged|cannot read|not a file/ };
const OTHER_FORMAT = { error: /cannot be read here/ };
const ENORMOUS = { error: /unpacks to an enormous size/ };
/** A browser can also find enough memory, or give up earlier. */
const IN_TIME = { mayRefuse: /./ };

/* Locked. */
run('locked Word file', 'word-to-pdf', 'locked.docx', LOCKED);
run('locked presentation', 'powerpoint-to-pdf', 'locked.pptx', LOCKED);
for (const file of ['locked.xlsx', 'locked.xls', 'locked.ods', 'locked_as_a_whole.ods']) {
  run(`${file} to PDF`, 'excel-to-pdf', file, LOCKED);
  run(`${file} to CSV`, 'excel-to-csv', file, LOCKED);
}

/* Damaged, or another format. */
run('half a Word file', 'word-to-pdf', 'half.docx', DAMAGED);
run('text with the name of a Word file', 'word-to-pdf', 'text_only.docx', DAMAGED);
for (const name of ['noise', 'half', 'endless'])
  run(`${name}.xls`, 'excel-to-csv', name + '.xls', DAMAGED);
run('old Word file', 'word-to-pdf', 'letter.doc', OTHER_FORMAT);
run('OpenDocument text', 'word-to-pdf', 'letter.odt', OTHER_FORMAT);
run('old presentation', 'powerpoint-to-pdf', 'deck.ppt', OTHER_FORMAT);

/* Files that try to do something. */
run('evil Word file to PDF', 'word-to-pdf', 'evil.docx');
for (const format of ['html', 'md'])
  cases.push({
    name: `evil Word file to ${format}`,
    tool: 'word-to-text',
    files: ['refused/evil.docx'],
    options: { format },
  });
run('evil page to PDF', 'html-to-pdf', 'evil.html');
run('evil page to Word', 'text-to-word', 'evil.html');
run('evil Markdown to PDF', 'text-to-pdf', 'evil.md');
run('evil Markdown to Word', 'text-to-word', 'evil.md');

/* Small files that become enormous. */
run('large text', 'word-to-pdf', 'large_text.docx', ENORMOUS);
run('many large parts', 'word-to-text', 'many_parts.docx', ENORMOUS);
run('many files', 'word-to-text', 'many_files.docx', ENORMOUS);
run('part that is larger than it says', 'word-to-text', 'small_by_its_own_words.docx', DAMAGED);
run('words made of words', 'word-to-text', 'laughs.docx', DAMAGED);
run('large sheet', 'excel-to-pdf', 'large_sheet.xlsx', ENORMOUS);
run('many large parts of a workbook', 'excel-to-csv', 'many_parts.xlsx', ENORMOUS);
run('huge picture to text', 'image-to-text', 'huge_picture.png', { error: /could not be read/ });
run('huge picture in a letter', 'word-to-pdf', 'huge_picture.docx', IN_TIME);

/* Parts in parts in parts. */
run('deep tables in Word', 'word-to-pdf', 'deep.docx', IN_TIME);
run('deep tables on a page', 'html-to-pdf', 'deep.html', IN_TIME);
run('deep lists on a page', 'text-to-word', 'deep_lists.html', IN_TIME);
run('deep quotes in Markdown', 'text-to-pdf', 'deep.md', IN_TIME);
run('deep lists in Markdown', 'text-to-word', 'deep_lists.md', IN_TIME);
run('deep JSON', 'csv-to-excel', 'deep.json', IN_TIME);

/* More than there is room for. */
run('too many rows', 'csv-to-excel', 'too_many_rows.csv', { error: /more rows or columns than/ });
run('too many rows on paper', 'excel-to-pdf', 'too_many_rows.csv', { notes: [/rows are missing/] });
run('too many columns', 'csv-to-excel', 'too_many_columns.csv', {
  error: /more rows or columns than/,
});
run('one long line', 'text-to-pdf', 'one_long_line.txt', IN_TIME);
