'use strict';
// CSV and JSON to Excel.
const DC = window.DC;
const O = (DC.office ||= {});
const SEPARATORS = { comma: ',', semicolon: ';', tab: '\t', pipe: '|' };

/** Says when the rows look as if the file was cut in the wrong places. */
function checkRows(rows, text, note) {
  const widest = rows.slice(0, 200).reduce((most, row) => Math.max(most, row.length), 0);
  if (widest === 1 && text.trim().includes('\n'))
    note('Only one column was found. If that is wrong, choose the separator yourself.');
  const count = rows[0]?.length ?? 0;
  const odd = rows.filter(row => row.length !== count && row.some(field => field.trim())).length;
  if (odd && count > 1)
    note(
      `${DC.plural(odd, 'row')} ${odd === 1 ? 'has' : 'have'} a different number of columns than the first row. Check them.`,
    );
}

async function readSheets(E, file, options, ctx, many) {
  const text = await O.text(file);
  const warnings = O.textWarnings(file);
  let sheets;
  if (file.kind === 'json') sheets = E.jsonToRows(text);
  else {
    const { rows, separator, badQuotes } = E.parseCsv(text, SEPARATORS[options.delimiter]);
    if (badQuotes) warnings.push({ c: 'quotes', n: 1, names: [] });
    checkRows(rows, text, message => O.note(ctx, file, message, many));
    sheets = [{ name: file.stem, rows, separator }];
  }
  O.notes(ctx, file, warnings, { many });
  if (!sheets.some(({ rows }) => rows.length))
    throw new DC.UserError(`"${file.name}" has no rows.`);
  return sheets;
}

async function writeWorkbook(E, file, name, sheets, options, ctx, many) {
  const { bytes, warnings } = E.rowsToXlsx(await O.sheetjs(), sheets, options);
  O.notes(ctx, file, warnings, { to: 'xlsx', many });
  const rowCount = sheets.reduce((sum, { rows }) => sum + rows.length, 0);
  const size = `${DC.plural(sheets.length, 'sheet')}, ${DC.plural(rowCount, 'row')}`;
  return O.out(name + '.xlsx', bytes, 'xlsx', size);
}

DC.tool({
  id: 'csv-to-excel',
  name: 'CSV to Excel',
  icon: 'table-2',
  desc: 'Turn CSV or JSON data into an XLSX file',
  keywords: 'csv tsv json xlsx import data arabic urdu',
  action: 'Convert to Excel',
  long: 'Makes a proper Excel file from CSV, TSV or JSON. Leading zeros, ID numbers and phone numbers stay exactly as they are, and Arabic and Urdu stay readable.',
  accept: ['csv', 'json', 'txt'],
  options: [
    {
      id: 'delimiter',
      type: 'select',
      label: 'Separator',
      def: 'auto',
      choices: [
        ['auto', 'Find it automatically'],
        ['comma', 'Comma'],
        ['semicolon', 'Semicolon'],
        ['tab', 'Tab'],
        ['pipe', 'Vertical bar'],
      ],
    },
    { id: 'header', type: 'check', label: 'The first row holds the column names', def: true },
    {
      id: 'detect',
      type: 'check',
      label: 'Turn numbers and dates into real ones',
      def: true,
      help: 'Values with leading zeros, more than 15 digits or a plus sign always stay text. So do dates when the file does not show which part is the day.',
    },
    {
      id: 'join',
      type: 'check',
      label: 'Put all files into one workbook',
      def: false,
      help: 'One sheet per file.',
    },
  ],
  async run(files, options, ctx) {
    const E = await O.engine();
    const many = files.length > 1;
    const read = [];
    for (const [index, file] of files.entries()) {
      await O.step(ctx, index / files.length, `Reading ${file.name}…`);
      const sheets = await O.guard(file, () => readSheets(E, file, options, ctx, many));
      read.push({ file, sheets });
    }
    const write = (file, name, sheets, isOneOfMany) =>
      O.guard(file, () => writeWorkbook(E, file, name, sheets, options, ctx, isOneOfMany));
    if (options.join && many)
      return [
        await write(
          files[0],
          'workbook',
          read.flatMap(({ sheets }) => sheets),
          false,
        ),
      ];
    const results = [];
    for (const { file, sheets } of read) {
      results.push(await write(file, file.stem, sheets, many));
      await ctx.tick();
    }
    return results;
  },
});
