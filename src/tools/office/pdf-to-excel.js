'use strict';
// PDF to Excel: every table on a sheet of its own.
const DC = window.DC;
const O = (DC.office ||= {});

/** What the user has to know about the tables, one sentence after the other. */
function notesOn({ tables, text }, mode) {
  if (!tables) return ['No table was found. The sheet holds the text, one paragraph per row.'];
  const leftOut = mode !== 'all' && text;
  return [
    leftOut && 'Text outside the tables was left out. Choose Tables and text to include it.',
    'Compare the totals and the number of rows with the PDF. Tables without lines are found by their spacing.',
  ].filter(Boolean);
}

async function convert(file, options, ctx, many) {
  const { mode } = options;
  const engine = await O.engine();
  const model = await O.readPdf(file, options, ctx, { images: false });
  await O.step(ctx, 0.85, 'Writing the Excel file…');
  const heads = engine.headsIntoText(model);
  const result = await O.guard(file, async () => engine.toXlsx(await O.sheetjs(), model, { mode }));
  const { bytes, tables } = result;
  if (!tables || mode === 'all') O.noteHeads(ctx, file, heads, many);
  O.notes(ctx, file, model.warnings, { to: 'xlsx', many }, ['vector']);
  for (const note of notesOn(result, mode)) O.note(ctx, file, note, many);
  const found = tables ? DC.plural(tables, 'table') : 'text only';
  return O.out(file.stem + '.xlsx', bytes, 'xlsx', found);
}

DC.tool({
  id: 'pdf-to-excel',
  name: 'PDF to Excel',
  icon: 'table',
  desc: 'Pull the tables of a PDF into an XLSX file',
  keywords: 'xlsx xls table spreadsheet extract data',
  long: 'Finds the tables in a PDF and puts each one on its own sheet, with numbers as numbers. Long numbers such as IDs stay text, so no digit is lost.',
  action: 'Convert to Excel',
  accept: ['pdf'],
  options: [
    DC.pagesOption,
    {
      id: 'mode',
      type: 'seg',
      label: 'Take',
      def: 'auto',
      choices: [
        ['auto', 'Tables'],
        ['all', 'Tables and text'],
      ],
    },
  ],
  run: (files, options, ctx) =>
    O.each(files, ctx, (file, fileCtx, many) => convert(file, options, fileCtx, many)),
});
