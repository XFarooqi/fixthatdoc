'use strict';
// Reading a PDF for the tools that turn it into an Office file or into text.
const DC = window.DC;
const O = (DC.office ||= {});

const OPENED = 0.05; // of the progress bar
const READ = 0.7;

O.pagesOption = {
  id: 'pages',
  type: 'text',
  label: 'Pages',
  def: '',
  placeholder: 'all, or 1-3, 5',
  optional: true,
  help: 'Leave empty for all pages.',
};

/** Why a whole file can be without text, by the code that the reader gives for a page. */
const NO_TEXT = {
  scan: 'is a scan: its pages are pictures without text. Run OCR PDF first, then convert that result.',
  notext: 'has no text on these pages.',
  nocodes:
    'shows letters, but does not say which characters they are. Use Image to text instead, which reads the picture of each page.',
};

/** Refuses a file without any usable text, because the result would be empty or only pictures. */
function checkText({ name }, { warnings }, pageCount) {
  const without = warnings.filter(({ c }) => NO_TEXT[c]);
  if (without.reduce((sum, { n }) => sum + n, 0) < pageCount) return;
  const [main] = without.sort((a, b) => b.n - a.n);
  throw new DC.UserError(`"${name}" ${NO_TEXT[main.c]}`);
}

/** The chosen pages of a PDF as a document of the engine. options: see readPdf in engine-office. count: how many pages. */
O.readPdf = async (file, { pages: wanted }, ctx, options = {}) => {
  const engine = await O.engine();
  const bytes = await DC.pdf.open(file, ctx);
  ctx.progress(OPENED, 'Reading the pages…');
  // fontInfo: the real names of the fonts and the codes of the letters, for bold, italic and damaged text.
  const pdf = await DC.pdf.view(bytes, { own: true, fontInfo: true });
  try {
    const pages = [...new Set(DC.parsePages(wanted, pdf.numPages))]
      .sort((a, b) => a - b)
      .map(index => index + 1);
    if (!pages.length) throw new DC.UserError(`No pages match "${wanted}".`);
    const model = await O.guard(file, () =>
      engine.readPdf(window.pdfjsLib, pdf, {
        pages,
        checkCanvas: DC.checkCanvas,
        onProgress: (share, page) => O.step(ctx, OPENED + share * READ, `Reading page ${page}…`),
        ...options,
      }),
    );
    if (!options.background) checkText(file, model, pages.length);
    return Object.assign(model, { count: pages.length });
  } finally {
    DC.pdf.close(pdf);
  }
};

/** Tells about scans whose text is on one page of the result and whose picture is on the next. place: page or slide. */
O.noteScans = (ctx, file, { warnings }, place, many) => {
  const names = warnings.find(({ c }) => c === 'scantext')?.names;
  if (!names) return;
  const [scans, pictures] =
    names.length > 1
      ? [`Pages ${names.join(', ')} are scans`, `the pictures follow on ${place}s of their own`]
      : [`Page ${names[0]} is a scan`, `the picture follows on a ${place} of its own`];
  const text =
    `${scans} with a text layer. The text can be edited, and ${pictures}. ` +
    'A program recognised this text, so compare the numbers with the picture.';
  O.note(ctx, file, text, many);
};

/** Tells what engine.headsIntoText has done to the headers and footers of the pages. */
O.noteHeads = (ctx, file, { heads, numbers }, many) => {
  const sentences = [
    heads && 'Page headers and footers are in the result only once, at the start and at the end.',
    numbers && 'Page numbers were left out.',
  ].filter(Boolean);
  if (sentences.length) O.note(ctx, file, sentences.join(' '), many);
};
