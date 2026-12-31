'use strict';
// Word to plain text, Markdown or HTML.
const DC = window.DC;
const O = (DC.office ||= {});

const WRITERS = { txt: 'toText', md: 'toMarkdown', html: 'toHtml' };
const hasPicture = section => section.blocks.some(block => (block.runs || []).some(run => run.img));

async function convert(file, format, ctx, many) {
  await O.step(ctx, 0.2, 'Reading the document…');
  const E = await O.engine();
  const model = await O.read(file);
  const heads = E.headsIntoText(model);
  const text = await O.guard(file, async () => E[WRITERS[format]](model));
  if (!text.replace(/<[^>]*>/g, '').trim()) throw new DC.UserError(`"${file.name}" has no text.`);
  const isPlain = format === 'txt';
  const skipped = isPlain ? ['metafiles', 'images'] : [];
  O.notes(ctx, file, model.warnings, { to: format, flow: true, many }, skipped);
  O.noteHeads(ctx, file, heads, many);
  if (isPlain && model.sections.some(hasPicture))
    O.note(ctx, file, 'Pictures were left out, because plain text cannot hold them.', many);
  return O.out(`${file.stem}.${format}`, text, format);
}

DC.tool({
  id: 'word-to-text',
  name: 'Word to text',
  icon: 'file-type',
  desc: 'Turn DOCX files into plain text, Markdown or HTML',
  keywords: 'docx txt html md markdown extract',
  action: 'Convert',
  accept: ['docx'],
  options: [
    {
      id: 'format',
      type: 'seg',
      label: 'Format',
      def: 'txt',
      choices: [
        ['txt', 'TXT'],
        ['md', 'Markdown'],
        ['html', 'HTML'],
      ],
      help: 'TXT is only the words. Markdown and HTML also keep headings, lists, tables, links and pictures.',
    },
  ],
  run: (files, options, ctx) =>
    O.each(files, ctx, (file, fileCtx, many) => convert(file, options.format, fileCtx, many)),
});
