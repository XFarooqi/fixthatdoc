'use strict';
// Plain text and Markdown to PDF.
const DC = window.DC;
const O = (DC.office ||= {});

const isPlain = options => options.as !== 'md';

async function convert(file, options, ctx, many) {
  await O.step(ctx, 0.1, 'Reading the text…');
  const kind = options.as === 'auto' ? file.kind : options.as;
  const page = O.pageFrom(options);
  const { size, font } = options;
  const model = await O.read(O.readAs(file, kind), { page, size, font });
  if (kind === 'txt') Object.assign(model.sections[0].page, page);
  if (!O.hasContent(model)) throw new DC.UserError(`"${file.name}" has no text.`);
  return O.toPdf(model, file, ctx, { urdu: options.urdu }, { many });
}

DC.tool({
  id: 'text-to-pdf',
  name: 'Text to PDF',
  icon: 'file-type',
  desc: 'Turn TXT or Markdown files, or pasted text, into PDF',
  keywords: 'txt md markdown notes convert arabic urdu paste',
  action: 'Convert to PDF',
  accept: ['txt', 'md'],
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
        ['txt', 'Plain text'],
        ['md', 'Markdown'],
      ],
      help: 'Automatic follows the file type. Pasted text is plain text.',
      more: true,
    },
    {
      id: 'font',
      type: 'select',
      label: 'Font',
      def: 'Calibri',
      choices: [
        ['Calibri', 'Like Calibri'],
        ['Arial', 'Like Arial'],
        ['Times New Roman', 'Like Times New Roman'],
        ['Courier New', 'Fixed width'],
      ],
      show: isPlain,
    },
    {
      id: 'size',
      type: 'number',
      label: 'Text size (points)',
      def: 11,
      min: 6,
      max: 48,
      step: 0.5,
      show: isPlain,
    },
    ...O.pageOptions(),
    O.urduLetters(),
  ],
  run(files, options, ctx) {
    const input = O.input(files, options.text, 'txt', 'text', 'a text file');
    return O.each(input, ctx, (file, fileCtx, many) => convert(file, options, fileCtx, many));
  },
});
