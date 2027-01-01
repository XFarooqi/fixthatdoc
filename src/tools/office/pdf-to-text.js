'use strict';
// PDF to text, Markdown or HTML.
const DC = window.DC;
const O = (DC.office ||= {});

async function convert(file, options, ctx, many) {
  const { format } = options;
  const isPlain = format === 'txt';
  const engine = await O.engine();
  const model = await O.readPdf(file, options, ctx, { pageBreaks: isPlain, images: !isPlain });
  await O.step(ctx, 0.9, 'Writing the text…');
  const heads = engine.headsIntoText(model);
  const write = { txt: engine.toText, md: engine.toMarkdown, html: engine.toHtml }[format];
  const text = write(model);
  const expected = isPlain ? ['vector', 'images'] : []; // nobody looks for pictures in a text file
  O.notes(ctx, file, model.warnings, { to: format, flow: true, many }, expected);
  O.noteHeads(ctx, file, heads, many);
  return O.out(`${file.stem}.${format}`, text, format);
}

DC.tool({
  id: 'pdf-to-text',
  name: 'PDF to text',
  icon: 'text',
  desc: 'Get the text of a PDF as TXT, Markdown or HTML',
  keywords: 'txt md markdown html extract copy words',
  action: 'Get the text',
  accept: ['pdf'],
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
      help: 'Markdown and HTML keep headings, lists, tables and pictures. TXT is only the words.',
    },
    DC.pagesOption,
  ],
  run: (files, options, ctx) =>
    O.each(files, ctx, (file, fileCtx, many) => convert(file, options, fileCtx, many)),
});
