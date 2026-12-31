'use strict';
// Pictures as other tools put them into a PDF file: with the original data of a JPG wherever a PDF can hold it.
const DC = window.DC;
const I = (DC.img ||= {});

const LOSSY = ['jpeg', 'heic', 'avif'];

/** An SVG is drawn finer than its size on the screen, but not larger. -> { svgWidth, dpi, dpiX, dpiY } */
async function svgForPrint(source) {
  const SCREEN_DPI = 96;
  const LONGER_SIDE = 3400; // A4 at 300 dpi
  const MOST_PIXELS = 40e6;
  const { width, height } = await I.size(source);
  const finer = Math.max(1, LONGER_SIDE / Math.max(width, height));
  const scale = Math.min(finer, Math.sqrt(MOST_PIXELS / (width * height)));
  const dpi = SCREEN_DPI * scale;
  return { svgWidth: Math.max(1, Math.round(width * scale)), dpi, dpiX: dpi, dpiY: dpi };
}

/** The original data of a JPEG file for a PDF, or null when a PDF cannot hold it. */
async function jpegForPdf(source, bytes, ctx, { raw }) {
  const header = await I.headerOf(source, bytes);
  if (!header) return null; // it is read through the browser
  const { width, height, orientation, dpi, dpiX, dpiY } = header;
  if (!I.isCommonJpeg(header) || !width || !height) return null;
  const part = { kind: 'jpeg', width, height, dpi, dpiX, dpiY, pages: 1 };
  if (raw || orientation === 1) return { ...part, bytes, orientation };
  const upright = await I.transformJpeg(bytes, {}, ctx);
  return upright && { ...part, bytes: upright.bytes, orientation: 1 };
}

/**
 * Gives one entry per page of the file: { kind, width, height, dpi, dpiX, dpiY, orientation, pages } with the
 * original JPEG data in bytes where a PDF can hold it, else a picture in image. raw keeps a sideways JPEG as it is
 * and tells its orientation. width, height, dpiX and dpiY are those of the upright page. A fax keeps its dots, so its
 * page has its right shape only when both dpiX and dpiY are used. pages: how many the file has.
 */
I.eachPdfPart = async function* (file, ctx, { raw = true } = {}) {
  const source = await I.source(file);
  if (source.kind === 'jpeg') {
    const bytes = await source.bytes();
    // Without its end, a JPG would be an empty page in some PDF readers. As a decoded picture it is not.
    const isComplete = await I.checkComplete(source, bytes, ctx);
    const part = isComplete && (await jpegForPdf(source, bytes, ctx, { raw }));
    if (part) {
      yield part;
      return;
    }
  }
  const { svgWidth, ...drawn } = source.kind === 'svg' ? await svgForPrint(source) : {};
  const opened = await I.open(source, ctx, { pages: true, square: false, svgWidth });
  const isLossy = LOSSY.includes(source.kind) || (source.kind === 'webp' && !opened.lossless);
  for await (const picture of opened.pictures()) {
    const { width, height } = picture;
    const { dpi, dpiX, dpiY } = [picture, opened].find(known => known.dpi) || drawn;
    const part = {
      width,
      height,
      dpi,
      dpiX,
      dpiY,
      orientation: 1,
      vector: opened.vector,
      pages: opened.count,
    };
    if (isLossy && !I.hasAlpha(picture)) {
      const bytes = await I.finalJob('codecs.jpeg', [picture, { quality: 95 }], ctx);
      yield { ...part, kind: 'jpeg', bytes, converted: source.kind };
    } else yield { ...part, kind: 'png', image: picture };
  }
};

/** The first page only, upright, as a complete JPEG or PNG file in bytes. */
I.forPdf = async (file, ctx) => {
  const parts = I.eachPdfPart(file, ctx, { raw: false });
  const { value } = await parts.next();
  const { image, ...part } = value;
  return { ...part, bytes: part.bytes || (await I.finalJob('png.encode', [image], ctx)) };
};

/**
 * The same for I.writePdf: each entry has a `jpeg` or an `image`. JPEG data goes in as it is, minus the details about the
 * camera and the place.
 */
I.partsForPdf = async function* (file, ctx) {
  const { jpg } = await I.engine();
  for await (const { bytes, ...part } of I.eachPdfPart(file, ctx))
    yield bytes ? { ...part, jpeg: jpg.rewrite(bytes, { strip: true }) } : part;
};

/**
 * pages: [{ mm: [width, height], items: [{ jpeg or image, x, y, w, h, crop? }], lines? }], in millimetres. The pictures
 * cannot be used afterwards.
 */
I.writePdf = async (pages, ctx) =>
  new Blob(await I.finalJob('pdf.build', [pages], ctx), { type: DC.MIME.pdf });
