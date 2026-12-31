'use strict';
// Makes scanned PDFs and photos searchable: puts the recognised text invisibly behind the picture of each page.
const DC = window.DC;
const O = DC.office;
const UserError = DC.UserError;

const A4_HEIGHT = 841.9; // points
const POINTS_PER_INCH = 72;

async function hasText(view, index) {
  const page = await view.getPage(index + 1);
  const { items } = await page.getTextContent();
  const letters = items.reduce((sum, { str = '' }) => sum + str.trim().length, 0);
  page.cleanup();
  return letters > 2;
}

/** The pages without a text. Those with one stay as they are, and the user is told. */
async function pagesToRead(view, file, options, ctx, many) {
  const chosen = O.chosenPages(options.pages, view.numPages);
  const finished = [];
  for (const index of chosen) {
    if (await hasText(view, index)) finished.push(index);
    await ctx.tick();
  }
  if (finished.length === chosen.length)
    throw new UserError(
      `"${file.name}" already has text on ${chosen.length === 1 ? 'this page' : 'all of these pages'}. There is nothing to recognise.`,
    );
  if (finished.length) {
    const stay = finished.length === 1 ? 'was left as it is' : 'were left as they are';
    O.note(ctx, file, `${DC.pdf.pageText(finished)} already had text and ${stay}.`, many);
  }
  return chosen.filter(index => !finished.includes(index));
}

/** What O.addTextLayer needs for a page. toPdf: a point of the picture that was read -> a point of the page. */
async function layerOfPdfPage({ no, lines, map }, view, doc) {
  const viewport = (await view.getPage(no)).getViewport({ scale: 1 });
  const toPdf = (x, y) => {
    const [across, down] = map(x, y);
    return viewport.convertToPdfPoint(across * viewport.width, down * viewport.height);
  };
  return { page: doc.getPage(no - 1), lines, toPdf };
}

async function readPdf(reader, file, options, ctx, many) {
  const bytes = await DC.pdf.openToChange(file, ctx);
  const view = await DC.pdf.view(bytes);
  try {
    const indexes = await pagesToRead(view, file, options, ctx, many);
    const { PDFDocument } = await DC.pdf.lib();
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    const results = await O.readPdfPages(reader, view, indexes, ctx);
    const layers = await Promise.all(results.map(result => layerOfPdfPage(result, view, doc)));
    return { doc, results, layers };
  } finally {
    DC.pdf.close(view);
  }
}

/** A page as large as the picture is on paper, or as A4 when the picture does not tell. */
async function addPicturePage(doc, part, ctx) {
  const bytes = part.bytes ?? (await DC.img.finalJob('png.encode', [part.image], ctx));
  const picture = part.kind === 'png' ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
  const square = DC.img.squareSize(part); // the dots of a fax are not
  const isKnown = square.dpi >= POINTS_PER_INCH;
  const scale = isKnown
    ? POINTS_PER_INCH / square.dpi
    : A4_HEIGHT / Math.max(square.width, square.height);
  const width = square.width * scale;
  const height = square.height * scale;
  const page = doc.addPage([width, height]);
  page.drawImage(picture, { x: 0, y: 0, width, height });
  return page;
}

function layerOfPicture({ lines, map }, page) {
  const { width, height } = page.getSize();
  const toPdf = (x, y) => {
    const [across, down] = map(x, y);
    return [across * width, height - down * height];
  };
  return { page, lines, toPdf };
}

async function readPicture(reader, file, ctx) {
  ctx.progress(0.03, 'Opening the picture…');
  const { PDFDocument } = await DC.pdf.lib();
  const doc = await PDFDocument.create({ updateMetadata: false });
  const pages = [];
  const results = await O.readPicturePages(reader, file, ctx, async part => {
    pages.push(await addPicturePage(doc, part, ctx));
  });
  const layers = results.map((result, index) => layerOfPicture(result, pages[index]));
  return { doc, results, layers };
}

/** The font of the invisible text, and what makes it smaller. */
async function layerFont() {
  const shaper = await DC.text.shaper({});
  await shaper.load('sans', 'r');
  const { subset } = await DC.text.env();
  return { font: shaper.font('sans', {}), subset };
}

/** Pages that lie on their side are shown upright. Their picture stays as it is. */
async function turnUpright(layers, results) {
  const { degrees } = await DC.pdf.lib();
  for (const [index, { page }] of layers.entries()) {
    const { turned } = results[index];
    if (turned) page.setRotation(degrees((page.getRotation().angle + 90 * turned) % 360));
  }
}

async function makeSearchable(reader, file, options, ctx, many) {
  const { doc, results, layers } =
    file.kind === 'pdf'
      ? await readPdf(reader, file, options, ctx, many)
      : await readPicture(reader, file, ctx);
  if (!results.some(({ words }) => words.length)) throw O.noTextIn(file);
  await reader.E.addTextLayer(await DC.pdf.lib(), doc, layers, await layerFont());
  if (options.upright) await turnUpright(layers, results);
  const bytes = await doc.save({ updateFieldAppearances: false });
  const told = { ...options, hasText: options.txt };
  const { bad, extra } = O.ocrNotes(ctx, file, told, results, many);
  const note = [`${DC.plural(results.length, 'page')} read`, bad].filter(Boolean).join(', ');
  const files = [DC.pdf.out(`${file.stem}-searchable`, bytes, note)];
  if (options.txt) files.push(O.out(`${file.stem}.txt`, O.textOfPages(results), 'txt', bad));
  if (extra) files.push(extra);
  return files;
}

DC.tool({
  id: 'ocr-pdf',
  name: 'OCR PDF',
  icon: 'scan-text',
  desc: 'Make scanned PDFs and photos searchable',
  keywords: 'ocr scan searchable recognise recognize text arabic urdu copy',
  action: 'Make searchable',
  long: 'Reads scanned pages and puts the text invisibly behind them, so you can search and copy it. The page pictures are not touched. It works on this device and reads printed text, not handwriting.',
  accept: ['pdf', 'image'],
  options: [
    ...O.ocrOptions,
    {
      id: 'upright',
      type: 'check',
      label: 'Turn pages upright that lie on their side',
      def: true,
      help: 'Also pages that are upside down. The pictures stay as they are, only the way they are shown changes.',
    },
    { id: 'txt', type: 'check', label: 'Also save the text as TXT', def: false },
  ],
  view: O.languagePicker,
  async run(files, options, ctx) {
    const reader = await O.startOcr(options, ctx);
    try {
      return await O.each(files, ctx, (file, part, many) =>
        makeSearchable(reader, file, options, part, many),
      );
    } finally {
      reader.close();
    }
  },
});
