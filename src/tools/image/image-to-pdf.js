'use strict';
// Images to PDF: every picture becomes a page.
const DC = window.DC;
const { el } = DC;
const I = (DC.img ||= {});

const SCREEN_DPI = 96;
const LEAST_DPI = 90; // cameras write 72 when they mean nothing
const LONGEST_PAGE = 5000; // mm. PDF programs refuse pages that are much longer
const SHORTEST_PAGE = 1.1; // mm. They also refuse pages below 3 points, which are 1.06 mm
const LEAST_ROOM = 10; // mm between the margins
const WHOLE = { x: 0, y: 0, w: 1, h: 1 };

const MOST_PREVIEWS = 40;
const PREVIEW_SIDE = 150; // pixels
const SHARPER = 2; // for screens with small pixels

/** A page as large as its picture. */
function pageAround(width, height, dpi) {
  const dots = dpi >= LEAST_DPI ? dpi : SCREEN_DPI;
  const longest = Math.max(width, height) / I.pixelsPerMm(dots);
  const scale = Math.min(1, LONGEST_PAGE / longest) / I.pixelsPerMm(dots);
  const [w, h] = [width * scale, height * scale];
  const mm = [w, h].map(side => Math.max(side, SHORTEST_PAGE));
  return { mm, x: (mm[0] - w) / 2, y: (mm[1] - h) / 2, w, h };
}

/**
 * The size of the page and where the picture is on it, in millimetres. crop: the part of the picture that is seen, as
 * fractions. width and height: pixels of the upright picture.
 */
function placeOnPage(width, height, dpi, { size, orient, margin: wanted, fit }) {
  if (size === 'original') return pageAround(width, height, dpi);
  const isWide = orient === 'landscape' || (orient === 'auto' && width > height);
  const mm = isWide ? I.turned(I.PAPER[size]) : I.PAPER[size];
  const margin = Math.min(wanted, (mm[0] - LEAST_ROOM) / 2);
  const [roomWide, roomHigh] = mm.map(side => side - 2 * margin);
  const isFilled = fit === 'fill';
  const scale = (isFilled ? Math.max : Math.min)(roomWide / width, roomHigh / height);
  const [w, h] = [width * scale, height * scale];
  if (!isFilled) return { mm, x: (mm[0] - w) / 2, y: (mm[1] - h) / 2, w, h };
  const [seenWide, seenHigh] = [roomWide / w, roomHigh / h];
  const crop = { x: (1 - seenWide) / 2, y: (1 - seenHigh) / 2, w: seenWide, h: seenHigh };
  return { mm, x: margin, y: margin, w: roomWide, h: roomHigh, crop };
}

const hasPaper = ({ size }) => size !== 'original';

/* ---------- preview ---------- */

function drawPage(picture, { mm, x, y, w, h, crop = WHOLE }) {
  const scale = (PREVIEW_SIDE / Math.max(...mm)) * SHARPER;
  const page = I.canvas(mm[0] * scale, mm[1] * scale);
  const pen = page.getContext('2d');
  const { width, height } = picture;
  pen.fillStyle = '#fff';
  pen.fillRect(0, 0, page.width, page.height);
  pen.imageSmoothingQuality = 'high';
  const from = [crop.x * width, crop.y * height, crop.w * width, crop.h * height];
  pen.drawImage(picture, ...from, x * scale, y * scale, w * scale, h * scale);
  return page;
}

function showPage({ node, file, preview }, options) {
  const { canvas, width, height, pages } = preview;
  const place = placeOnPage(width, height, null, options);
  node.replaceChildren(
    el('div', { class: 'pic' }, drawPage(canvas, place)),
    el('div', {}, `${I.inMm(...place.mm)} mm`),
    pages > 1 ? el('div', {}, `and ${pages - 1} more from ${file.name}`) : '',
  );
}

/** The pages on paper. A page that is only as large as its picture looks like the list of files, so it is not shown. */
async function view(host, files, api) {
  const list = el('div', { class: 'pages' });
  const part = el('div', { hidden: true }, el('h2', {}, 'Preview'), list);
  host.append(part);
  if (files.length > MOST_PREVIEWS) {
    const text = `Showing the first ${MOST_PREVIEWS} of ${files.length} images.`;
    part.append(el('p', { class: 'lead' }, text));
  }
  let cards = [];
  let isLoaded = false;
  const load = async () => {
    isLoaded = true;
    for (const [index, file] of files.slice(0, MOST_PREVIEWS).entries()) {
      if (index && !api.alive()) return;
      const node = el('div', { class: 'pg' }, 'Page ' + (index + 1));
      list.append(node);
      try {
        const card = { node, file, preview: await I.shrink(file, 400) };
        cards.push(card);
        showPage(card, api.opts);
      } catch (error) {
        node.textContent = `${file.name} has no preview: ${error.message}`;
      }
    }
  };
  const show = () => {
    part.hidden = !hasPaper(api.opts);
    if (part.hidden) return;
    if (!isLoaded) load();
    for (const card of cards) showPage(card, api.opts);
  };
  api.onOpts(show);
  show();
  return {
    destroy() {
      cards = [];
    },
  };
}

/* ---------- the PDF ---------- */

function noteConverted({ name }, kind, ctx) {
  const label = I.LABEL[kind];
  ctx.note(
    kind === 'jpeg'
      ? `"${name}" was stored again as a very high quality JPG, because a PDF cannot hold it as it is.`
      : `${label} pictures were stored as very high quality JPG, because a PDF cannot hold ${label}.`,
    'fact',
  );
}

/** The pages of one picture file. Pixels are packed at once, so that long lists fit into the memory. */
async function pagesFor(file, options, ctx) {
  const pages = [];
  for await (const part of I.partsForPdf(file, ctx)) {
    if (part.converted) noteConverted(file, part.converted, ctx);
    // A fax has more dots across than down. Its page gets the shape that it has on paper.
    const { width, height, dpi } = I.squareSize(part);
    const { mm, ...place } = placeOnPage(width, height, dpi, options);
    const picture = part.jpeg
      ? { jpeg: part.jpeg }
      : { image: await I.finalJob('pdf.packPicture', [part.image], ctx) };
    pages.push({ mm, items: [{ ...picture, ...place }] });
  }
  return pages;
}

async function run(files, options, ctx) {
  const READING = 0.8; // of the time
  const reading = Object.assign(Object.create(ctx), {
    progress: (part, text) => ctx.progress(part * READING, text),
  });
  const read = async (file, index, fileCtx) => ({
    name: file.stem,
    pages: await pagesFor(file, options, fileCtx),
  });
  const all = await I.each(files, reading, read, { skipBad: false });
  if (options.fit === 'fill' && hasPaper(options))
    ctx.note(
      'Edges outside the page are hidden, not deleted, so the full pictures are still inside the PDF.',
    );
  const isJoined = options.out === 'one' && files.length > 1;
  const documents = isJoined ? [{ name: 'images', pages: all.flatMap(({ pages }) => pages) }] : all;
  const results = [];
  for (const [index, { name, pages }] of documents.entries()) {
    ctx.progress(READING + (index / documents.length) * (1 - READING), 'Writing PDF');
    results.push({
      name: name + '.pdf',
      blob: await I.writePdf(pages, ctx),
      note: DC.plural(pages.length, 'page'),
    });
    await ctx.tick();
  }
  return results;
}

DC.tool({
  id: 'image-to-pdf',
  name: 'Images to PDF',
  icon: 'file-image',
  desc: 'JPG, PNG, HEIC, WebP, TIFF and more into one PDF',
  keywords: 'jpg to pdf photo picture scan png heic iphone converter',
  action: 'Create PDF',
  long: 'Photos keep their full quality. Drag the files to change the order of the pages.',
  accept: ['image'],
  max: 500,
  order: true,
  sortNames: true,
  options: [
    {
      id: 'size',
      type: 'select',
      label: 'Page size',
      def: 'original',
      choices: [
        ['original', 'Same as each image'],
        ...I.paperChoices(['a4', 'letter', 'legal', 'a3', 'a5']),
      ],
    },
    {
      id: 'orient',
      type: 'seg',
      label: 'Orientation',
      def: 'auto',
      choices: [
        ['auto', 'Auto'],
        ['portrait', 'Portrait'],
        ['landscape', 'Landscape'],
      ],
      show: hasPaper,
    },
    {
      id: 'margin',
      type: 'range',
      label: 'Margin',
      def: 10,
      min: 0,
      max: 50,
      unit: ' mm',
      show: hasPaper,
    },
    {
      id: 'fit',
      type: 'seg',
      label: 'Picture',
      def: 'fit',
      choices: [
        ['fit', 'Show all of it'],
        ['fill', 'Fill the page'],
      ],
      show: hasPaper,
      help: 'Fill the page cuts off the edges that do not fit.',
    },
    {
      id: 'out',
      type: 'seg',
      label: 'Save as',
      def: 'one',
      choices: [
        ['one', 'One PDF'],
        ['each', 'One PDF per image'],
      ],
    },
  ],
  view,
  run,
});
