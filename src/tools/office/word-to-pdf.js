'use strict';
// Word to PDF. The text stays text: it can be searched and copied, also in Arabic and Urdu.
const DC = window.DC;
const O = (DC.office ||= {});

async function convert(file, { urdu }, ctx, many) {
  await O.step(ctx, 0.1, 'Reading the document…');
  const model = await O.read(file);
  return O.toPdf(model, file, ctx, { urdu }, { many });
}

DC.tool({
  id: 'word-to-pdf',
  name: 'Word to PDF',
  icon: 'file-text',
  desc: 'Turn DOCX files into PDF. Arabic and Urdu included',
  keywords: 'docx doc document convert arabic urdu',
  long: 'The text can still be searched and copied. Complicated layouts can differ from Word, so compare before you send the PDF.',
  action: 'Convert to PDF',
  accept: ['docx'],
  options: [O.urduLetters()],
  run: (files, options, ctx) =>
    O.each(files, ctx, (file, fileCtx, many) => convert(file, options, fileCtx, many)),
});
