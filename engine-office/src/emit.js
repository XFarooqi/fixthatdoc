// Writes pages that are laid out as a PDF.
import { PageContent } from './emit-content.js';
import { PdfFont } from './emit-font.js';
import { addOutline, linksOf } from './emit-links.js';
import { Pictures } from './emit-pictures.js';
import { Opacities } from './emit-values.js';
import { Warn } from './warn.js';

export { PdfFont, slant, tj } from './emit-font.js';
export { f2, rgb } from './emit-values.js';

const PROGRAM = 'FixThatDoc';
/** The tag of a language, such as en or ar-SA, see BCP 47. It goes into the file as it is, so nothing else is taken. */
const LANGUAGE = /^[a-z]{2,3}(-[a-z0-9]{1,8})*$/i;

/** The fonts of a PDF. When a font has no more numbers for new glyphs, the text goes on with another copy of it. */
class Fonts {
  constructor() {
    this.all = [];
    this.current = new Map();
  }

  /** A font of the PDF for a face of the text engine, with room for so many glyphs. */
  fontFor(face, count) {
    const current = this.current.get(face.id);
    if (current?.hasRoomFor(count)) return current;
    const font = new PdfFont(face, 'F' + (this.all.length + 1));
    this.all.push(font);
    this.current.set(face.id, font);
    return font;
  }
}

/** The embedded pictures of a page, by picture. */
async function imagesOf(items, pictures) {
  const images = new Map();
  for (const { k: kind, img, t: token } of items) {
    const picture = kind === 'img' ? img : token?.raster;
    if (picture && !images.has(picture)) images.set(picture, await pictures.load(picture));
  }
  return images;
}

function resourcesOf({ usedFonts, used }) {
  const resources = {
    Font: Object.fromEntries([...usedFonts].map(({ res, ref }) => [res, ref])),
    XObject: Object.fromEntries(used.XObject),
  };
  if (used.ExtGState.size) resources.ExtGState = Object.fromEntries(used.ExtGState);
  return resources;
}

function describe(pdf, { title, author, lang }) {
  if (title) pdf.setTitle(title, { showInWindowTitleBar: true });
  if (author) pdf.setAuthor(author);
  if (LANGUAGE.test(lang ?? '')) pdf.setLanguage(lang);
  pdf.setProducer(PROGRAM);
  pdf.setCreator(PROGRAM);
}

/**
 * Resolves with { pdf: a document of pdf-lib, warnings }. tools:
 *   subset  makes a font smaller, see hb.js
 *   toPng   turns a picture that a PDF cannot hold into a PNG or a JPEG
 *   pause   a function to await often, which lets the page react from time to time
 */
export async function emitPdf(PDFLib, pages, meta, { subset, toPng, pause }) {
  const { PDFName } = PDFLib;
  const pdf = await PDFLib.PDFDocument.create();
  const { context } = pdf;
  const fonts = new Fonts();
  const pictures = new Pictures(pdf, toPng);
  const opacities = new Opacities(context);

  const written = [];
  const places = new Map();
  for (const page of pages) {
    const sheet = pdf.addPage([page.w, page.h]);
    const images = await imagesOf(page.items, pictures);
    const content = new PageContent(page, { fonts, images, opacities });
    written.push({ sheet, content });
    for (const [name, y] of content.places)
      if (!places.has(name)) places.set(name, { page: sheet.ref, y });
    await pause();
  }
  // The fonts come last, when all of their glyphs are known.
  for (const [index, font] of fonts.all.entries()) {
    font.embed(PDFLib, pdf, subset, index);
    await pause();
  }
  for (const { sheet, content } of written) {
    sheet.node.set(PDFName.of('Resources'), context.obj(resourcesOf(content)));
    const stream = context.register(context.flateStream(content.operators));
    sheet.node.set(PDFName.of('Contents'), stream);
    const links = linksOf(PDFLib, context, content, places);
    if (links.length) sheet.node.set(PDFName.of('Annots'), context.obj(links));
    await pause();
  }
  const headings = written.flatMap(({ sheet, content }) =>
    content.headings.map(heading => ({ ...heading, page: sheet.ref })),
  );
  addOutline(PDFLib, pdf, headings);
  describe(pdf, meta);
  return { pdf, warnings: new Warn().add('images', pictures.unreadable) };
}
