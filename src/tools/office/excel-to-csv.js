'use strict';
// Excel to CSV, JSON or HTML.
const DC = window.DC;
const O = (DC.office ||= {});
/** A browser still opens a page with this many rows. */
const MOST_HTML_ROWS = 100000;
const SEPARATORS = { comma: ',', semicolon: ';', tab: '\t', pipe: '|' };

const sameName = (a, b) => a.toLowerCase() === b.toLowerCase();

/** The sheets with the names that the user typed. The whole text can be one name with a comma in it. */
function sheetsByName(file, all, typed) {
  const whole = all.filter(name => sameName(name, typed.trim()));
  if (whole.length) return whole;
  const wanted = typed
    .split(/[,،]/)
    .map(name => name.trim())
    .filter(Boolean);
  const unknown = wanted.filter(name => !all.some(sheet => sameName(sheet, name)));
  if (unknown.length)
    throw new DC.UserError(
      `"${file.name}" has no sheet called ${unknown.join(', ')}. Its sheets are ${all.join(', ')}.`,
    );
  return all.filter(sheet => wanted.some(name => sameName(sheet, name)));
}

function chosenSheets(file, { names, hidden }, options, note) {
  if (options.sheets === 'named') return sheetsByName(file, names, options.names);
  if (options.sheets !== 'first') return names;
  const first = names.find(name => !hidden.includes(name)) ?? names[0];
  if (names.length > 1)
    note(`Only the sheet ${first} was saved, as chosen. The file has ${names.length} sheets.`);
  return [first];
}

/** One file for each sheet. */
function csvFiles(E, file, sheets, options) {
  const separator = SEPARATORS[options.delimiter] || ',';
  const ending = separator === '\t' ? '.tsv' : '.csv';
  // This mark makes Excel read the file as UTF-8.
  const mark = options.bom ? '\ufeff' : '';
  return sheets.map(({ name, rows, isOneOfMany }) => {
    const fileName = file.stem + (isOneOfMany ? ' - ' + name : '') + ending;
    const text = mark + E.rowsToCsv(rows, separator);
    return O.out(fileName, text, 'csv', DC.plural(rows.length, 'row'));
  });
}

/** One file. With several sheets, it has a list of records for each. */
function jsonFile(E, file, sheets, note) {
  const lists = sheets.map(({ name, rows }) => {
    const { list, header, skipped } = E.rowsToRecords(rows);
    if (skipped)
      note(
        `Sheet ${name}: row ${header + 1} was used for the names. The rows above it were left out.`,
      );
    return [name, list];
  });
  const content = lists.length === 1 ? lists[0][1] : Object.fromEntries(lists);
  const rowCount = sheets.reduce((sum, { rows }) => sum + rows.length, 0);
  const text = JSON.stringify(content, null, 2);
  return O.out(file.stem + '.json', text, 'json', DC.plural(rowCount, 'row'));
}

const escaped = text =>
  text.replace(
    /[&<>"]/g,
    char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char],
  );

/** One page with a table for each sheet. */
function htmlFile(E, file, sections) {
  const tables = sections.map(section => {
    const table = E.toHtml({ meta: {}, sections: [section] }, { full: false });
    return `<h2>${escaped(section.sheet)}</h2>\n${table}`;
  });
  const page = E.toHtml({ meta: { title: file.stem }, sections: [{ blocks: [] }] });
  const text = page.replace('</body>', () => tables.join('\n') + '</body>');
  return O.out(file.stem + '.html', text, 'html', DC.plural(sections.length, 'sheet'));
}

function checkContent(file, names, filled, info, note) {
  if (!filled.length) {
    const where = names.length < info.names.length ? ' in the chosen sheets' : '';
    throw new DC.UserError(`"${file.name}" has no cells with content${where}.`);
  }
  const empty = names.filter(name => !filled.includes(name));
  if (empty.length) note(`Empty sheets were skipped: ${empty.join(', ')}.`);
}

async function convert(file, options, ctx, many) {
  const note = text => O.note(ctx, file, text, many);
  await O.step(ctx, 0.1, 'Reading the workbook…');
  const E = await O.engine();
  const X = await O.sheetjs();
  const bytes = await file.bytes();
  const workbook = E.readWorkbook(X, bytes);
  const info = E.bookInfo(workbook);
  const names = chosenSheets(file, info, options, note);
  const W = info.warnings;
  for (const name of info.hidden) if (names.includes(name)) W.add('hiddensheets', 1, name);
  const about = { to: options.format, sheet: true, many };

  if (options.format === 'html') {
    const maxRows = MOST_HTML_ROWS;
    const settings = { workbook, sheets: names, fit: 'none', printAreas: false, maxRows };
    const { sections, warnings } = E.readXlsx(X, bytes, settings);
    checkContent(
      file,
      names,
      sections.map(section => section.sheet),
      info,
      note,
    );
    O.notes(ctx, file, W.list(), { ...about, keepsHidden: true }, ['formulas', 'signs']);
    O.notes(ctx, file, warnings, { ...about, maxRows }, ['hiddensheets', 'sheetheader']);
    return htmlFile(E, file, sections);
  }

  E.warnOfExtras(workbook, W, { names });
  const shown = options.values !== 'plain';
  const isOneOfMany = names.length > 1;
  const sheets = names
    .map(name => ({ name, isOneOfMany, rows: E.sheetRows(X, workbook, name, { shown, W }) }))
    .filter(({ rows }) => rows.length);
  checkContent(
    file,
    names,
    sheets.map(({ name }) => name),
    info,
    note,
  );
  O.notes(ctx, file, W.list(), { ...about, keepsHidden: true });
  await O.step(ctx, 0.7, 'Writing…');
  return options.format === 'json'
    ? jsonFile(E, file, sheets, note)
    : csvFiles(E, file, sheets, options);
}

DC.tool({
  id: 'excel-to-csv',
  name: 'Excel to CSV',
  icon: 'sheet',
  desc: 'Turn Excel sheets into CSV, JSON or HTML',
  keywords: 'xlsx xls ods csv json html export data sheet',
  action: 'Convert',
  long: 'Saves the sheets of a workbook as CSV, JSON or an HTML table. Arabic and Urdu stay readable in Excel.',
  accept: ['xlsx', 'xls', 'ods'],
  options: [
    {
      id: 'format',
      type: 'seg',
      label: 'Format',
      def: 'csv',
      choices: [
        ['csv', 'CSV'],
        ['json', 'JSON'],
        ['html', 'HTML'],
      ],
    },
    {
      id: 'sheets',
      type: 'seg',
      label: 'Sheets',
      def: 'all',
      choices: [
        ['all', 'All'],
        ['first', 'First only'],
        ['named', 'By name'],
      ],
      help: 'CSV gets one file per sheet.',
    },
    {
      id: 'names',
      type: 'text',
      label: 'Sheet names',
      def: '',
      placeholder: 'Sales, Costs',
      required: true,
      show: options => options.sheets === 'named',
    },
    {
      id: 'values',
      type: 'seg',
      label: 'Numbers and dates',
      def: 'shown',
      choices: [
        ['shown', 'As shown in Excel'],
        ['plain', 'Plain values'],
      ],
      show: options => options.format !== 'html',
      help: 'Plain values write 1234.5 instead of 1,234.50 and dates as 2026-01-31.',
    },
    {
      id: 'delimiter',
      type: 'select',
      label: 'Separator',
      def: 'comma',
      choices: [
        ['comma', 'Comma'],
        ['semicolon', 'Semicolon'],
        ['tab', 'Tab'],
        ['pipe', 'Vertical bar'],
      ],
      show: options => options.format === 'csv',
    },
    {
      id: 'bom',
      type: 'check',
      label: 'Open correctly in Excel',
      def: true,
      show: options => options.format === 'csv',
      help: 'Adds a mark that makes Excel read Arabic and Urdu correctly. Turn it off if another program shows odd signs at the start.',
    },
  ],
  run: (files, options, ctx) =>
    O.each(files, ctx, (file, fileCtx, many) =>
      O.guard(file, () => convert(file, options, fileCtx, many)),
    ),
});
