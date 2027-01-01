'use strict';
// PDF to Word: paragraphs, lists, tables and pictures that can be edited.
const DC = window.DC;
const O = (DC.office ||= {});

async function convert(file, options, ctx, many) {
  const engine = await O.engine();
  const model = await O.readPdf(file, options, ctx, { pageBreaks: options.breaks, float: true });
  await O.step(ctx, 0.85, 'Writing the Word file…');
  const bytes = await O.guard(file, async () =>
    engine.toDocx(await O.docx(), model, { toPng: O.toPng }),
  );
  O.notes(ctx, file, model.warnings, { to: 'docx', many }, ['scantext']);
  O.noteScans(ctx, file, model, 'page', many);
  return O.out(file.stem + '.docx', bytes, 'docx');
}

DC.tool({
  id: 'pdf-to-word',
  name: 'PDF to Word',
  icon: 'file-text',
  desc: 'Turn a PDF into an editable DOCX file',
  keywords: 'docx doc convert edit arabic urdu',
  long: 'Rebuilds paragraphs, headings, lists, tables and pictures as an editable Word file. A PDF does not store its layout as paragraphs, so check the result against the original.',
  action: 'Convert to Word',
  accept: ['pdf'],
  options: [
    DC.pagesOption,
    { id: 'breaks', type: 'check', label: 'Start each page on a new page', def: true },
  ],
  run: (files, options, ctx) =>
    O.each(files, ctx, (file, fileCtx, many) => convert(file, options, fileCtx, many)),
});
