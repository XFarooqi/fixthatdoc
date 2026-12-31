'use strict';
// Draws the pages of a PDF or picture file for the recogniser and has them read, one after the other.
const DC = window.DC;
const O = (DC.office ||= {});

const GOOD_DPI = 300; // sharper pictures take longer and are not read better
const LARGEST = 5000; // pixels on the longer side
const MOST_DPI = 600;

/** How much a picture is enlarged or reduced. Small ones are mostly screenshots with small letters. */
function scaleFor({ width, height }) {
  const longer = Math.max(width, height);
  if (longer > LARGEST) return LARGEST / longer;
  if (longer < 1300) return 2.5;
  return longer < 2000 ? 1.6 : 1;
}

/** The picture engine reads damaged files that a browser refuses, as far as they go. */
async function decoded(bytes, file, ctx) {
  try {
    return await DC.img.job('decode', [bytes, {}], ctx);
  } catch (error) {
    if (error instanceof DC.Cancelled) throw error;
    throw DC.img.unreadable(file, error);
  }
}

/** Something that can be drawn. */
async function drawable({ bytes, kind, image }, file, ctx) {
  if (image) return DC.img.toCanvas(image);
  try {
    return await createImageBitmap(new Blob([bytes], { type: DC.MIME[kind] }));
  } catch {
    return DC.img.toCanvas(await decoded(bytes, file, ctx));
  }
}

/** A page of a picture file on white paper: { canvas, dpi }. The dots of a fax are not square, so it is stretched. */
async function drawPicture(part, file, ctx) {
  const picture = await drawable(part, file, ctx);
  const { width, height, dpi } = DC.img.squareSize(part);
  const scale = scaleFor({ width, height });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const pen = canvas.getContext('2d', { willReadFrequently: true });
  pen.fillStyle = '#fff';
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.imageSmoothingQuality = 'high';
  pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
  if (picture.close) picture.close();
  else DC.pdf.free(picture);
  const isKnown = dpi >= 150;
  return { canvas, dpi: isKnown ? Math.min(MOST_DPI, dpi * scale) : GOOD_DPI };
}

/** A page of a PDF file: { canvas, dpi }. A very large one is drawn with less than 300 dpi. */
async function drawPdfPage(view, index, { signal }) {
  const page = await view.getPage(index + 1);
  const { width, height } = page.getViewport({ scale: 1 });
  const dpi = Math.min(GOOD_DPI, (LARGEST * 72) / Math.max(width, height));
  const canvas = await DC.pdf.canvas(view, index, { dpi, signal });
  page.cleanup();
  return { canvas, dpi: canvas.dpi || dpi };
}

async function read(reader, { canvas, dpi }, tell) {
  try {
    return await O.readPage(reader, canvas, dpi, tell);
  } finally {
    DC.pdf.free(canvas);
  }
}

/** The indexes of the pages that the user has chosen, each once and in the order of the file. */
O.chosenPages = (choice, count) =>
  [...new Set(DC.parsePages(choice, count))].sort((first, second) => first - second);

/** Reads pages of a PDF file. Gives the results of O.readPage with `no`, the number of the page. */
O.readPdfPages = async (reader, view, indexes, ctx) => {
  const results = [];
  for (const [place, index] of indexes.entries()) {
    const label = `Reading page ${index + 1} of ${view.numPages}…`;
    const tell = share => ctx.progress((place + share) / indexes.length, label);
    tell(0);
    await ctx.tick();
    const result = await read(reader, await drawPdfPage(view, index, ctx), tell);
    results.push({ ...result, no: index + 1 });
  }
  return results;
};

/**
 * The same for all pages of a picture file. A scan as TIFF can have many, so only one of them is in the memory at a time.
 * `usePart` gets each page as DC.img.eachPdfPart gives it, once it is drawn.
 */
O.readPicturePages = async (reader, file, ctx, usePart = async () => {}) => {
  const results = [];
  for await (const part of DC.img.eachPdfPart(file, ctx, { raw: false })) {
    const no = results.length + 1;
    const label = part.pages > 1 ? `Reading page ${no} of ${part.pages}…` : 'Reading the text…';
    const tell = share => ctx.progress((no - 1 + share) / part.pages, label);
    tell(0);
    await ctx.tick();
    const drawn = await drawPicture(part, file, ctx);
    await usePart(part);
    results.push({ ...(await read(reader, drawn, tell)), no });
  }
  return results;
};

/** The text of all pages, with an empty line between them. */
O.textOfPages = results => results.map(({ text }) => text.trimEnd()).join('\n\n') + '\n';
