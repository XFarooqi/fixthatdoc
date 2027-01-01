'use strict';
// ID card to one page: front and back of a card on a single page, with a watermark that cannot simply be taken off.
const DC = window.DC;
const { el } = DC;
const I = (DC.img ||= {});
const ID = (DC.id ||= {});

const SIDES = ['Front', 'Back'];
const WHOLE = { x: 0, y: 0, w: 1, h: 1 };
const PREVIEW_WIDTH = 760; // pixels
const PRINT_DPI = 300;
const PAPER_DPI = 200; // of the watermark on the paper around the cards
const COARSE_DPI = 150; // a card below that looks soft
const LEAST_DOTS = 8; // for a millimetre of a card with a watermark, so that the text is sharp

const isWhole = ({ x, y, w, h }) => x < 0.002 && y < 0.002 && w > 0.996 && h > 0.996;

/* ---------- editor ---------- */

/** The part of a side that is kept. It belongs to the file, so it stays when front and back change places. */
const cropOf = file => file.cardCrop || WHOLE;

function drawPage(page, previews, crops, options) {
  const shapes = previews.map(({ width, height }, i) => [crops[i].w * width, crops[i].h * height]);
  const layout = ID.cardLayout(shapes, options);
  const scale = PREVIEW_WIDTH / layout.width;
  page.width = PREVIEW_WIDTH;
  page.height = Math.round(layout.height * scale);
  const pen = page.getContext('2d');
  pen.fillStyle = '#fff';
  pen.fillRect(0, 0, page.width, page.height);
  pen.scale(scale, scale);
  pen.imageSmoothingQuality = 'high';
  for (const [i, { canvas }] of previews.entries()) {
    const { x, y, w, h } = crops[i];
    const from = [x * canvas.width, y * canvas.height, w * canvas.width, h * canvas.height];
    const card = layout.cards[i];
    pen.drawImage(canvas, ...from, card.x, card.y, card.w, card.h);
  }
  if (options.mark && options.text.trim()) ID.paintMark(pen, layout, options);
}

async function view(host, files, api) {
  const previews = await Promise.all(files.map(I.preview));
  const page = el('canvas', { class: 'id-page', role: 'img', 'aria-label': 'Preview of the page' });
  const editors = el('div', { class: 'grid id-cards' });
  host.append(page, el('h2', {}, 'Crop to the card'), editors);
  const draw = () => drawPage(page, previews, files.map(cropOf), api.opts);

  const stages = files.map((file, i) => {
    const box = el('div', {}, el('b', {}, SIDES[i]));
    editors.append(box);
    const stage = new DC.Stage(box, {
      max: 1,
      draw: false,
      label: () => SIDES[i] + ' crop area',
      onchange([{ x, y, w, h }]) {
        file.cardCrop = { x, y, w, h };
        api.changed();
        draw();
      },
    });
    const { canvas, width, height } = previews[i];
    stage.setPicture(I.copyCanvas(canvas), width, height);
    stage.setItems([{ cls: 'crop', ...cropOf(file) }]);
    return stage;
  });
  draw();
  api.onOpts(draw);
  return {
    data: () => ({ crops: files.map(cropOf) }),
    destroy: () => stages.forEach(stage => stage.destroy()),
  };
}

/* ---------- reading the cards ---------- */

/** The part of a JPG without loss, or null when it does not allow that. */
async function cutJpeg({ jpeg, width, height }, crop, ctx) {
  const { coef, jpg } = await I.engine();
  const box = coef.snapCrop(jpg.info(jpeg), I.boxInPixels(crop, { width, height }));
  const cut = box && (await I.transformJpeg(jpeg, { crop: box, keepMeta: false }, ctx));
  return cut && { jpeg: cut.bytes, width: cut.width, height: cut.height };
}

/**
 * A side of the card: { jpeg or image, width, height }. What was cut off is not in the result any more. JPG data stay as
 * they are where that is possible. The size is the one with square dots, as a card from a fax machine looks on paper.
 */
async function readCard(file, crop, ctx) {
  const { value: part } = await I.partsForPdf(file, ctx).next();
  const { jpeg, pages, dpi, dpiX, dpiY } = part;
  if (pages > 1) ctx.note(`"${file.name}" has ${pages} pages. Only the first was used.`);
  if (jpeg && isWhole(crop)) {
    const { width, height } = I.squareSize(part);
    return { jpeg, width, height };
  }
  const cut = jpeg && dpiX === dpiY && (await cutJpeg(part, crop, ctx));
  if (cut) return cut;
  const picture = jpeg
    ? (await I.open(file, ctx, { quiet: true })).pics[0]
    : await I.withSquareDots({ ...part.image, dpi, dpiX, dpiY }, ctx);
  if (isWhole(crop)) return { image: picture, width: picture.width, height: picture.height };
  const region = I.boxInPixels(crop, picture);
  const { w: width, h: height } = region;
  const image = await I.finalJob('resize', [picture, width, height, { region }], ctx);
  if (!jpeg) return { image, width, height };
  const bytes = await I.finalJob('codecs.jpeg', [image, { quality: 95 }], ctx);
  return { jpeg: bytes, width, height };
}

/** The pixels of a card. I.open also reads the rare JPG files that only the browser can decode, such as those in CMYK. */
async function pixelsOf({ image, jpeg }, ctx) {
  if (image) return image;
  const { pics } = await I.open(new File([jpeg], 'card.jpg'), ctx, { quiet: true });
  return pics[0];
}

/* ---------- the results ---------- */

/** Says once which sides have too few pixels for their size on the page, and what helps. */
function noteCoarse(cards, layout, { card }, ctx) {
  const dpiOf = ({ width }, index) => (width / layout.cards[index].w) * 25.4;
  const coarse = SIDES.filter((_, index) => dpiOf(cards[index], index) < COARSE_DPI);
  if (!coarse.length) return;
  const isBoth = coarse.length > 1;
  const which = isBoth ? 'Both pictures are' : `The ${coarse[0].toLowerCase()} is`;
  const larger = isBoth ? 'larger photos' : 'a larger photo';
  const advice = card === 'real' ? `Use ${larger}.` : `Choose "Real size" or ${larger}.`;
  ctx.note(`${which} small for this size and may look soft in print. ${advice}`);
}

/** The page as one picture. */
async function asPicture(cards, layout, options, ctx) {
  const { ops } = await I.engine();
  const width = I.mmToPixels(layout.width, PRINT_DPI);
  const height = I.mmToPixels(layout.height, PRINT_DPI);
  const dots = I.pixelsPerMm(PRINT_DPI);
  let page = { data: new Uint8ClampedArray(width * height * 4).fill(255), width, height };
  for (const [i, card] of cards.entries()) {
    const { x, y, w, h } = layout.cards[i];
    const size = [Math.round(w * dots), Math.round(h * dots)];
    const picture = await I.finalJob('resize', [await pixelsOf(card, ctx), ...size], ctx);
    ops.composite(page, picture, x * dots, y * dots);
    await ctx.tick();
  }
  if (options.mark) {
    const paint = pen => {
      pen.scale(dots, dots);
      ID.paintMark(pen, layout, options);
    };
    page = await I.drawOver(page, paint, ctx);
  }
  const bytes = await I.finalJob('codecs.jpeg', [page, { quality: 93, dpi: PRINT_DPI }], ctx);
  const note = `${width} x ${height} pixels, ${PRINT_DPI} dpi`;
  return { name: 'id-card.jpg', blob: DC.blob(bytes, 'jpeg'), note };
}

/** The card with the watermark as a part of its pixels. */
async function markedCard(card, place, layout, options, ctx) {
  let picture = await pixelsOf(card, ctx);
  const larger = Math.min(4, Math.ceil(LEAST_DOTS / (picture.width / place.w)));
  if (larger > 1) {
    const size = [picture.width * larger, picture.height * larger];
    picture = await I.finalJob('resize', [picture, ...size], ctx);
  }
  const paint = (pen, width, height) => {
    pen.scale(width / place.w, height / place.h);
    pen.translate(-place.x, -place.y);
    ID.paintMark(pen, layout, options);
  };
  picture = await I.drawOver(picture, paint, ctx);
  if (!card.jpeg) return { image: picture };
  return { jpeg: await I.finalJob('codecs.jpeg', [picture, { quality: 94 }], ctx) };
}

/** The watermark on the paper around the cards. */
async function markedPaper(layout, options) {
  const { width: w, height: h, cards } = layout;
  const dots = I.pixelsPerMm(PAPER_DPI);
  const canvas = I.canvas(w * dots, h * dots);
  const pen = canvas.getContext('2d');
  pen.scale(dots, dots);
  ID.paintMark(pen, layout, options);
  for (const card of cards) pen.clearRect(card.x, card.y, card.w, card.h);
  const image = await I.fromCanvas(canvas);
  I.free(canvas);
  return { image, x: 0, y: 0, w, h };
}

async function asPdf(cards, layout, options, ctx) {
  const items = options.mark ? [await markedPaper(layout, options)] : [];
  for (const [i, card] of cards.entries()) {
    const place = layout.cards[i];
    if (options.mark) ctx.progress(0.5 + i * 0.2, 'Adding the watermark');
    const picture = options.mark
      ? await markedCard(card, place, layout, options, ctx)
      : { jpeg: card.jpeg, image: card.image };
    items.push({ ...picture, ...place });
  }
  ctx.progress(0.95, 'Writing PDF');
  const sizes = new Set(layout.cards.map(({ w, h }) => `${I.inMm(w, h)} mm`)); // often only one
  return {
    name: 'id-card.pdf',
    blob: await I.writePdf([{ mm: [layout.width, layout.height], items }], ctx),
    note: '1 page, cards at ' + [...sizes].join(' and '),
  };
}

async function run(files, options, ctx) {
  const { mark, text, crops = [], format } = options;
  if (mark && !text.trim())
    throw new DC.UserError('Type the watermark text, or switch the watermark off.');
  const cards = [];
  for (const [i, file] of files.entries()) {
    ctx.progress(i * 0.25, 'Reading the ' + SIDES[i].toLowerCase());
    await ctx.tick();
    cards.push(await readCard(file, crops[i] || WHOLE, ctx));
  }
  const shapes = cards.map(({ width, height }) => [width, height]);
  const layout = ID.cardLayout(shapes, options);
  noteCoarse(cards, layout, options, ctx);
  const write = format === 'jpeg' ? asPicture : asPdf;
  return [await write(cards, layout, options, ctx)];
}

const hasMark = ({ mark }) => mark;

DC.tool({
  id: 'id-card-merge',
  name: 'ID card to one page',
  icon: 'id-card',
  desc: 'CNIC front and back on a single page, with optional watermark',
  keywords: 'cnic merger nic emirates iqama id card front back copy bank watermark merge',
  action: 'Create page',
  long: 'Add the front, then the back. Crop each card if the photo shows more than the card.',
  accept: ['image'],
  min: 2,
  max: 2,
  order: true,
  roles: SIDES,
  options: [
    {
      id: 'layout',
      type: 'seg',
      label: 'Arrangement',
      def: 'vertical',
      choices: [
        ['vertical', 'One above the other'],
        ['horizontal', 'Side by side'],
      ],
    },
    {
      id: 'page',
      type: 'seg',
      label: 'Page size',
      def: 'a4',
      choices: I.paperChoices(['a4', 'letter', 'legal']),
    },
    {
      id: 'card',
      type: 'seg',
      label: 'Card size',
      def: 'fit',
      choices: [
        ['fit', 'Fill the page'],
        ['real', 'Real size'],
        ['large', '1.5 times'],
      ],
      help: 'Real size prints as 85.6 x 54 mm, like the card itself.',
    },
    {
      id: 'format',
      type: 'seg',
      label: 'Save as',
      def: 'pdf',
      choices: [
        ['pdf', 'PDF'],
        ['jpeg', 'JPG'],
      ],
    },
    {
      id: 'mark',
      type: 'check',
      label: 'Add a watermark',
      def: false,
      help: 'It becomes part of the pictures and cannot simply be taken off.',
    },
    {
      id: 'text',
      type: 'text',
      label: 'Watermark text',
      def: 'COPY',
      show: hasMark,
      required: true,
    },
    {
      id: 'size',
      type: 'range',
      label: 'Text size',
      def: 48,
      min: 4,
      max: 120,
      unit: ' mm',
      show: hasMark,
    },
    {
      id: 'opacity',
      type: 'range',
      label: 'Opacity',
      def: 30,
      min: 5,
      max: 100,
      unit: '%',
      show: hasMark,
    },
    {
      id: 'angle',
      type: 'range',
      label: 'Rotation',
      def: -45,
      min: -90,
      max: 90,
      unit: '°',
      show: hasMark,
    },
    { id: 'color', type: 'color', label: 'Colour', def: '#ff0000', show: hasMark },
    {
      id: 'pattern',
      type: 'seg',
      label: 'Pattern',
      def: 'single',
      choices: [
        ['single', 'Single'],
        ['tile', 'Tiled'],
      ],
      show: hasMark,
    },
    {
      id: 'pos',
      type: 'pos9',
      label: 'Position',
      def: 'center',
      show: ({ mark, pattern }) => mark && pattern === 'single',
    },
  ],
  view,
  run, // crops: the part of each side to keep, as fractions of the upright picture
});
