'use strict';
// Plain text, Markdown or HTML to Word.
const DC = window.DC;
const O = (DC.office ||= {});
/** An inch, in points. */
const MARGIN = 72;

async function convert(file, options, ctx, many) {
  await O.step(ctx, 0.2, 'Reading the text…');
  const E = await O.engine();
  const kind = options.as === 'auto' ? file.kind : options.as;
  const paper = O.PAPER[options.paper] ?? O.PAPER.a4;
  const page = { ...paper, mt: MARGIN, mr: MARGIN, mb: MARGIN, ml: MARGIN };
  const model = await O.read(O.readAs(file, kind), { page });
  if (kind === 'txt') Object.assign(model.sections[0].page, page);
  if (!O.hasContent(model)) throw new DC.UserError(O.whyEmpty(file, model));
  await O.step(ctx, 0.6, 'Writing the Word file…');
  const docx = await O.docx();
  const bytes = await O.guard(file, () => E.toDocx(docx, model, { toPng: O.toPng }));
  O.notes(ctx, file, model.warnings, { to: 'docx', many });
  return O.out(`${file.stem}.docx`, bytes, 'docx');
}

DC.tool({
  id: 'text-to-word',
  name: 'Text to Word',
  icon: 'file-text',
  desc: 'Turn Markdown, HTML or plain text into a DOCX file',
  keywords: 'md markdown html txt docx paste arabic urdu',
  action: 'Convert to Word',
  accept: ['md', 'html', 'txt'],
  min: 0,
  options: [
    {
      id: 'text',
      type: 'textarea',
      paste: true,
      label: 'Or paste text here',
      def: '',
      rows: 12,
    },
    {
      id: 'as',
      type: 'seg',
      label: 'Read as',
      def: 'auto',
      choices: [
        ['auto', 'Automatic'],
        ['txt', 'Plain'],
        ['md', 'Markdown'],
        ['html', 'HTML'],
      ],
      help: 'Automatic follows the file type. Pasted text is read as Markdown.',
      more: true,
    },
    O.paper(),
  ],
  run(files, options, ctx) {
    const input = O.input(files, options.text, 'md', 'text', 'a text file');
    return O.each(input, ctx, (file, fileCtx, many) => convert(file, options, fileCtx, many));
  },
});
