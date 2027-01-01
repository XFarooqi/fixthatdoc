'use strict';
// PDF to PowerPoint: a slide for each page, with its text in boxes over a picture of everything else.
const DC = window.DC;
const O = (DC.office ||= {});

const sizeOf = ({ w, h }) => `${Math.round(w)}x${Math.round(h)}`;

async function convert(file, options, ctx, many) {
  const engine = await O.engine();
  const model = await O.readPdf(file, options, ctx, { background: true, images: false });
  await O.step(ctx, 0.85, 'Writing the slides…');
  const bytes = await O.guard(file, async () =>
    engine.toPptx(await O.pptx(), model, { toPng: O.toPng }),
  );
  const note = text => O.note(ctx, file, text, many, 'fact');
  const saidBelow = ['scantext', 'vector'];
  O.notes(ctx, file, model.warnings, { to: 'pptx', backdrop: true, many }, saidBelow);
  O.noteScans(ctx, file, model, 'slide', many);
  if (new Set(model.pages.map(sizeOf)).size > 1)
    note(
      'The pages have different sizes, but all slides of a presentation share one size. Smaller pages leave an empty margin.',
    );
  const scans = model.pages.filter(({ isReadScan }) => isReadScan).length; // their pictures are on slides of their own
  if (scans < model.count)
    note(
      'Only the text can be edited. Pictures, lines and charts are one background picture on each slide.',
    );
  return O.out(file.stem + '.pptx', bytes, 'pptx', DC.plural(model.count + scans, 'slide'));
}

DC.tool({
  id: 'pdf-to-powerpoint',
  name: 'PDF to PowerPoint',
  icon: 'presentation',
  desc: 'Turn PDF pages into slides with editable text',
  keywords: 'pptx ppt slides deck convert',
  long: 'Every page becomes a slide with text that you can edit, over a picture of everything else.',
  action: 'Convert to PowerPoint',
  accept: ['pdf'],
  options: [DC.pagesOption],
  run: (files, options, ctx) =>
    O.each(files, ctx, (file, fileCtx, many) => convert(file, options, fileCtx, many)),
});
