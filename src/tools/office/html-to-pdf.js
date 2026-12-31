'use strict';
// Saved web pages and pasted HTML to PDF.
const DC = window.DC;
const O = (DC.office ||= {});

async function convert(file, options, ctx, many) {
  await O.step(ctx, 0.1, 'Reading the page…');
  const model = await O.read(file, { page: O.pageFrom(options) });
  if (!O.hasContent(model)) throw new DC.UserError(O.whyEmpty(file, model));
  return O.toPdf(model, file, ctx, { urdu: options.urdu }, { many });
}

DC.tool({
  id: 'html-to-pdf',
  name: 'HTML to PDF',
  icon: 'file-code',
  desc: 'Turn saved web pages or pasted HTML into PDF',
  keywords: 'web page website code convert',
  long: 'Turns an HTML file, or HTML you paste, into PDF. Scripts never run and nothing is loaded from the web, so pictures and styles must be inside the file.',
  action: 'Convert to PDF',
  accept: ['html'],
  min: 0,
  options: [
    {
      id: 'html',
      type: 'textarea',
      paste: true,
      label: 'Or paste HTML here',
      def: '',
      rows: 12,
      placeholder: '<h1>Title</h1>',
    },
    ...O.pageOptions(),
    O.urduLetters(),
  ],
  run(files, options, ctx) {
    const input = O.input(files, options.html, 'html', 'page', 'an HTML file');
    return O.each(input, ctx, (file, fileCtx, many) => convert(file, options, fileCtx, many));
  },
});
