// Spreadsheets, CSV and JSON files in which numbers, dates and hidden parts once came out wrong. samples/sheets.py makes them,
// and checks/sheets.py knows what Excel shows for them.
const cases = [];
export default cases;

const toCsv = (name, file, options, expected) =>
  cases.push({ name, tool: 'excel-to-csv', files: ['sheets/' + file], options, ...expected });
const toPdf = (name, file, options, expected) =>
  cases.push({ name, tool: 'excel-to-pdf', files: ['sheets/' + file], options, ...expected });
const toExcel = (name, files, options, expected) =>
  cases.push({
    name,
    tool: 'csv-to-excel',
    files: files.map(file => 'sheets/' + file),
    options,
    ...expected,
  });

/* The same sheet as CSV, as a web page and on paper. */
const SHOWN = {
  minus: {},
  own_condition: {},
  without_quotes: {},
  long_numbers: {},
  dates: {
    notes: [
      /look different on each computer/,
      /Islamic calendar/,
      /1 cell holds a value that Excel does not show.*Sheet!G2/,
    ],
  },
  days_from_1904: {},
  merged: {},
  ticks: {},
  large_size: { never: [/missing/] },
  far_colour: { never: [/missing/] },
};
for (const [name, expected] of Object.entries(SHOWN)) {
  toCsv(`Excel ${name} as CSV`, `${name}.xlsx`, {}, expected);
  toCsv(`Excel ${name} as HTML`, `${name}.xlsx`, { format: 'html' }, expected);
  toPdf(`Excel ${name} as PDF`, `${name}.xlsx`, {}, expected);
}
for (const name of ['dates', 'days_from_1904'])
  toCsv(`Excel ${name} as plain values`, `${name}.xlsx`, { values: 'plain' }, { silent: true });

/* Hidden rows, columns and sheets, and print areas. */
const HIDDEN_ROWS_LEFT_OUT = [/hidden in Excel were left out \(sheet Salary\)/];
const HIDDEN_ROWS_INCLUDED = [/hidden in Excel are included \(sheet Salary\)/];
const HIDDEN_SHEET = {
  notes: [/The hidden sheet Secret was included/, /Empty sheets were skipped: Empty\./],
  never: [/print area/, /Secret was left out/],
};
const ON_PAPER = [/The hidden sheet Secret was left out/, /Only the print area.*\(sheet Areas\)/];
cases.find(({ name }) => name === 'Excel merged as CSV').notes = HIDDEN_ROWS_INCLUDED;
cases.find(({ name }) => name === 'Excel merged as HTML').notes = HIDDEN_ROWS_LEFT_OUT;
cases.find(({ name }) => name === 'Excel merged as PDF').notes = HIDDEN_ROWS_LEFT_OUT;
toCsv('Excel areas as CSV', 'areas.xlsx', {}, { ...HIDDEN_SHEET, count: 3 });
toCsv('Excel areas as JSON', 'areas.xlsx', { format: 'json' }, HIDDEN_SHEET);
toCsv('Excel areas as HTML', 'areas.xlsx', { format: 'html' }, HIDDEN_SHEET);
toPdf('Excel areas as PDF', 'areas.xlsx', {}, { notes: ON_PAPER });
toPdf(
  'Excel areas, only the first sheet as PDF',
  'areas.xlsx',
  { sheets: 'first' },
  { notes: [/Only the sheet Areas was converted, as chosen\. The file has 4 sheets/] },
);

/* A stray value in the last cell of a sheet. */
const ROW_IS_MISSING = { notes: [/1 row is missing/] };
toPdf('Excel far_text as PDF', 'far_text.xlsx', {}, ROW_IS_MISSING);
toCsv('Excel far_text as HTML', 'far_text.xlsx', { format: 'html' }, ROW_IS_MISSING);
toCsv(
  'Excel far_text as CSV',
  'far_text.xlsx',
  {},
  { error: /reaches as far as cell Sheet!XFD1048576.*Press Ctrl\+End/ },
);

/* What is not in a cell, or cannot be shown. */
toPdf(
  'Excel left_out as PDF',
  'left_out.xlsx',
  {},
  {
    notes: [
      /1 chart left out \(sheet Sales\)/,
      /1 formula has no saved result/,
      /1 picture on sheet Sales/,
      /Comments in sheet Sales/,
      /conditional formatting/,
      /headers and footers set in Excel/,
    ],
  },
);
toCsv('Excel left_out, one sheet by name with semicolons', 'left_out.xlsx', {
  values: 'plain',
  sheets: 'named',
  names: 'sales',
  delimiter: 'semicolon',
  bom: false,
});
toCsv(
  'Excel left_out, a sheet that is not there',
  'left_out.xlsx',
  { sheets: 'named', names: 'Nope' },
  { error: /no sheet called Nope\. Its sheets are Sales, اردو/ },
);
toCsv('Excel left_out as records', 'left_out.xlsx', { format: 'json', values: 'plain' });

/* Files of Excel 97 to 2003 and of LibreOffice. */
for (const kind of ['xls', 'ods']) {
  for (const name of ['minus', 'long_numbers', 'days_from_1904', 'merged', 'ticks']) {
    toCsv(`old format ${name}.${kind} as CSV`, `${name}.${kind}`);
    toPdf(`old format ${name}.${kind} as PDF`, `${name}.${kind}`);
  }
  toPdf(`old format areas.${kind} as PDF`, `areas.${kind}`, {}, { notes: ON_PAPER });
}
for (const kind of ['xlsx', 'xls', 'ods'])
  toCsv(
    `old format objects.${kind} as CSV`,
    `objects.${kind}`,
    {},
    {
      notes: [
        /^1 chart left out \(sheet Bill\)/,
        /^Comments in sheet Bill were left out/,
        /^2 text boxes on the sheets were left out: "Bank: 0012", "Pay before 15 June"\.$/,
        /^1 drawn shape .* was left out \(sheet Bill\)/,
      ],
    },
  );

/* From data to Excel: a value either becomes a number that shows as it was written, or it stays text. */
toExcel(
  'data pakistan.csv',
  ['pakistan.csv'],
  {},
  {
    notes: [
      /^3 dates \(1\/2\/26, 3\/4\/26, 5\/6\/26\) stayed text/,
      /^1 amount \(5,000\.00 Cr\) stayed text/,
    ],
  },
);
toExcel('data comma.csv', ['comma.csv'], {}, { silent: true });
toExcel('data no_heading.csv', ['no_heading.csv'], { header: false }, { silent: true });
toExcel(
  'data unclear.csv',
  ['unclear.csv'],
  {},
  { notes: [/^2 numbers \(1,234, 2\.000\) stayed text/] },
);
toExcel('data cards.json', ['cards.json'], {}, { silent: true });
toExcel('data lines.json', ['lines.json'], {}, { silent: true });
toExcel('data quotes.csv', ['quotes.csv'], {}, { notes: [/^1 date \(05\/06\/2026\) stayed text/] });
toExcel('data open_quote.csv', ['open_quote.csv'], {}, { notes: [/never closed/] });
toExcel(
  'data arabic_windows.csv',
  ['arabic_windows.csv'],
  {},
  { notes: [/read as Arabic \(Windows\)/] },
);
toExcel(
  'data french_windows.csv',
  ['french_windows.csv'],
  {},
  { notes: [/read as Western European/] },
);
toExcel('data in one workbook', ['comma.csv', 'arabic_windows.csv'], { join: true });
