'use strict';
// Signatures, initials and dates: how they are kept, their shape, and how they look before they are on a page.
const DC = window.DC;
const { el, UserError } = DC;
const P = (DC.pdf ||= {});
const E = (DC.pdfEdit ||= {});

const INK = 110; // the least opacity (0 to 255) of a pixel that counts as ink
const MARGIN = 6; // pixels around the ink

/**
 * The signature and the initials stay in memory until the page is closed, so that several files can be signed in a row:
 * { how: 'draw' | 'type' | 'picture', item, aspect, options, strokes, file }, the last three to change it later.
 */
E.keptSignatures = { sign: null, initials: null };

/** Which of the date formats was used last. */
E.dateStyle = 3;

E.dateFormats = date => {
  const two = number => String(number).padStart(2, '0');
  const day = date.getDate();
  const year = date.getFullYear();
  const month = date.toLocaleString('en-GB', { month: 'long' });
  const [dd, mm] = [two(day), two(date.getMonth() + 1)];
  return [
    `${dd}/${mm}/${year}`,
    `${mm}/${dd}/${year}`,
    `${year}-${mm}-${dd}`,
    `${day} ${month} ${year}`,
    `${month} ${day}, ${year}`,
  ];
};

/** The rows and columns of a picture that have ink: { x, y, w, h } with a margin, or null. */
function inkBox({ data, width, height }) {
  const columns = new Uint32Array(width);
  const rows = new Uint32Array(height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if (data[(y * width + x) * 4 + 3] > INK) {
        columns[x]++;
        rows[y]++;
      }
  const span = counts => {
    const first = counts.findIndex(count => count > 1); // a single pixel is dirt
    let last = counts.length - 1;
    while (last > first && counts[last] <= 1) last--;
    const start = Math.max(0, first - MARGIN);
    return first < 0 ? null : [start, Math.min(counts.length, last + MARGIN + 1) - start];
  };
  const across = span(columns);
  const down = span(rows);
  return across && down && { x: across[0], w: across[1], y: down[0], h: down[1] };
}

/** Only the ink of a signature on paper, cut to its size. A picture that is see-through already is only cut. */
E.inkOnly = async file => {
  const { canvas, alpha } = await DC.img.decode(file, { max: 2000 });
  const pixels = await DC.img.fromCanvas(canvas);
  DC.img.free(canvas);
  const ink = alpha ? pixels : await DC.img.job('ops.inkToAlpha', [pixels]);
  const box = inkBox(ink);
  if (!box)
    throw new UserError(
      'No ink was found in this picture. Use a photo of a dark signature on light, plain paper.',
    );
  const { x, y, w, h } = box;
  const cut = await DC.img.job('ops.crop', [ink, x, y, w, h]);
  return { bytes: await DC.img.job('png.encode', [cut]), kind: 'png', width: w, height: h };
};

/** Width divided by height of a text that fills its box. */
E.textAspect = (text, { text: words, bold, italic }) => {
  const rows = String(words).split('\n');
  const sizes = rows.map(row => text.measure(row || ' ', { size: 100, bold, italic }));
  const largest = key => Math.max(...sizes.map(size => size[key]));
  const lineHeight = largest('ascent') + largest('descent');
  const height = lineHeight + Math.max(120, lineHeight) * (rows.length - 1);
  return Math.max(0.1, largest('width') / height);
};

/* ---------- previews ---------- */

E.inkPreview = (item, aspect) => {
  const svg = E.svgEl('svg', { viewBox: `0 0 ${100 * aspect} 100` });
  svg.append(...E.svgParts(E.shape(item, 100 * aspect, 100)));
  return svg;
};

E.picturePreview = ({ bytes, kind }) => {
  const url = URL.createObjectURL(new Blob([bytes], { type: `image/${kind}` }));
  return el('img', { src: url, alt: 'Your signature', onload: () => URL.revokeObjectURL(url) });
};

/** A typed signature as the PDF engine draws it. */
E.textPreview = async (item, height) => {
  const margin = 4;
  const overlay = await P.overlay();
  const text = await overlay.text();
  const width = height * E.textAspect(text, item);
  E.refuse(text.missing);
  const page = overlay.page(width + 2 * margin, height + 2 * margin);
  E.write(text, page, E.layout(text, item, width, height), margin, margin);
  const bytes = await overlay.bytes();
  E.refuse(text.missing); // some are only noticed when the fonts are put in
  const document = await P.view(bytes, { own: true });
  try {
    const maxSide = Math.min(1400, Math.max(width, height) * 2);
    return await P.canvas(document, 0, { maxSide, background: 'transparent' });
  } finally {
    P.close(document);
  }
};
