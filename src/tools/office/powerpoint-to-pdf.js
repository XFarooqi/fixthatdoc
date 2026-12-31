'use strict';
// PowerPoint to PDF.
const DC = window.DC;
const O = (DC.office ||= {});

async function convert(file, { hidden }, ctx, many) {
  await O.step(ctx, 0.1, 'Reading the slides…');
  const model = await O.read(file, { hidden });
  if (!model.sections.length) throw new DC.UserError(`"${file.name}" has no visible slides.`);
  return O.toPdf(model, file, ctx, {}, { many });
}

DC.tool({
  id: 'powerpoint-to-pdf',
  name: 'PowerPoint to PDF',
  icon: 'presentation',
  desc: 'Turn PPTX files into PDF, one slide per page',
  keywords: 'pptx ppt slides deck convert',
  action: 'Convert to PDF',
  accept: ['pptx'],
  options: [{ id: 'hidden', type: 'check', label: 'Include hidden slides', def: false }],
  run: (files, options, ctx) =>
    O.each(files, ctx, (file, fileCtx, many) => convert(file, options, fileCtx, many)),
});
