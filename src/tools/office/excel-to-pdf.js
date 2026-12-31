'use strict';
// Excel, OpenDocument and CSV tables to PDF.
const DC = window.DC;
const O = (DC.office ||= {});

/** A CSV file says nothing about its page. A wide table gets the paper on its side. */
function usePaper(page, { w, h }) {
  const isWide = page.w > page.h;
  Object.assign(page, isWide ? { w: h, h: w } : { w, h });
}

function checkWorkbook(file, model, onlyFirst, note) {
  if (!O.hasContent(model)) throw new DC.UserError(`"${file.name}" has no cells with content.`);
  if (onlyFirst && model.sheetCount > 1)
    note(
      `Only the sheet ${model.sections[0].sheet} was converted, as chosen. The file has ${model.sheetCount} sheets.`,
    );
}

async function convert(file, options, ctx, many) {
  await O.step(ctx, 0.1, 'Reading the sheets…');
  const { fit, gridlines } = options;
  const paper = O.PAPER[options.paper] ?? O.PAPER.a4;
  const onlyFirst = options.sheets === 'first';
  const model = await O.read(file, { paper, fit, gridlines, onlyFirst });
  if (file.kind === 'csv') usePaper(model.sections[0].page, paper);
  else checkWorkbook(file, model, onlyFirst, text => O.note(ctx, file, text, many));
  return O.toPdf(model, file, ctx, {}, { many, sheet: true });
}

DC.tool({
  id: 'excel-to-pdf',
  name: 'Excel to PDF',
  icon: 'file-spreadsheet',
  desc: 'Turn XLSX, XLS, ODS and CSV files into PDF',
  keywords: 'xlsx xls ods csv spreadsheet sheet table convert',
  long: 'Prints every sheet of a workbook as clean pages. The saved results of formulas are used, nothing is calculated again.',
  action: 'Convert to PDF',
  accept: O.kinds(['xlsx', 'xls', 'ods', 'csv']),
  options: [
    O.paper(),
    {
      id: 'fit',
      type: 'seg',
      label: 'Wide sheets',
      def: 'auto',
      choices: [
        ['auto', 'Automatic'],
        ['width', 'One page wide'],
      ],
      help: 'Automatic makes a wide sheet smaller while it stays readable, and otherwise continues it on more pages.',
    },
    {
      id: 'sheets',
      type: 'seg',
      label: 'Sheets',
      def: 'all',
      choices: [
        ['all', 'All'],
        ['first', 'First only'],
      ],
    },
    { id: 'gridlines', type: 'check', label: 'Light grid lines', def: true },
  ],
  run: (files, options, ctx) =>
    O.each(files, ctx, (file, fileCtx, many) => convert(file, options, fileCtx, many)),
});
