'use strict';
// Photo print sheet: many copies of a photo on paper.
const DC = window.DC;
const { el } = DC;
const I = (DC.img ||= {});
const ID = (DC.id ||= {});

const DPI = 300;
const MARGIN = 3; // mm around all photos
const SHEETS = {
  '4x6': [152.4, 101.6],
  '5x7': [177.8, 127],
  a4: I.PAPER.a4,
  letter: I.PAPER.letter,
};
const PAPER = { '4x6': '4 x 6 inch paper', '5x7': '5 x 7 inch paper', a4: 'A4', letter: 'Letter' };
const PREVIEW_SIDE = 900; // pixels

/** How many photos fit on a sheet of this shape. */
function countOn([W, H], [width, height], gap) {
  const fitting = (room, side) =>
    Math.max(0, Math.floor((room - 2 * MARGIN + gap) / (side + gap) + 1e-9));
  const cols = fitting(W, width);
  const rows = fitting(H, height);
  return { W, H, cols, rows, n: cols * rows };
}

/**
 * { W, H, cols, rows, n, pos }: the size of the sheet, how many photos fit on it, and the left top corner of each. The
 * sheet is turned when more of them fit that way.
 */
function layoutFor(photo, { sheet, gap }) {
  const usual = countOn(SHEETS[sheet], photo, gap);
  const turned = countOn(I.turned(SHEETS[sheet]), photo, gap);
  const layout = turned.n > usual.n ? turned : usual;
  const { W, H, cols, rows, n } = layout;
  const left = (W - cols * (photo[0] + gap) + gap) / 2;
  const top = (H - rows * (photo[1] + gap) + gap) / 2;
  const pos = Array.from({ length: n }, (_, index) => [
    left + (index % cols) * (photo[0] + gap),
    top + Math.floor(index / cols) * (photo[1] + gap),
  ]);
  return { ...layout, pos };
}

async function view(host, [file], api) {
  const { canvas: picture, width, height } = await I.preview(file);
  const sheet = el('canvas', {
    class: 'id-page id-sheet',
    role: 'img',
    'aria-label': 'Preview of the sheet',
  });
  const text = el('p', { class: 'lead' });
  host.append(sheet, text);

  const draw = () => {
    const { opts } = api;
    const photo = ID.photoSize(opts);
    if (!ID.isPossible(photo)) return;
    const { W, H, n, pos } = layoutFor(photo, opts);
    const scale = PREVIEW_SIDE / Math.max(W, H);
    [sheet.width, sheet.height] = [W * scale, H * scale];
    const pen = sheet.getContext('2d');
    pen.fillStyle = '#fff';
    pen.fillRect(0, 0, sheet.width, sheet.height);
    pen.strokeStyle = '#aaa';
    const part = DC.Stage.fit(width, height, photo[0] / photo[1]);
    const across = [part.x, part.w].map(side => side * picture.width);
    const down = [part.y, part.h].map(side => side * picture.height);
    const from = [across[0], down[0], across[1], down[1]];
    for (const place of pos.slice(0, opts.copies || n)) {
      const box = [...place, ...photo].map(length => length * scale);
      pen.drawImage(picture, ...from, ...box);
      if (opts.lines) pen.strokeRect(...box);
    }
    text.textContent = n
      ? DC.plural(n, 'photo') + ' fit on one sheet.'
      : 'A photo of this size does not fit on this paper.';
  };
  draw();
  api.onOpts(draw);
}

/** The middle of the photo in the wanted shape and resolution. */
async function cutToShape(picture, photo, ctx) {
  const [width, height] = photo.map(side => I.mmToPixels(side, DPI));
  const part = DC.Stage.fit(picture.width, picture.height, width / height);
  const region = I.boxInPixels(part, picture);
  if (Math.min(part.w, part.h) < 0.985)
    ctx.note(
      'Your photo has a different shape, so its edges were cut off evenly. Use Passport photo first to choose the part you want.',
    );
  if (region.w < width * 0.97)
    ctx.note('Your photo has too few pixels for this size and may look soft in print.');
  const cut = await I.finalJob('resize', [picture, width, height, { region }], ctx);
  return I.hasAlpha(cut) ? I.finalJob('ops.flatten', [cut, [255, 255, 255]], ctx) : cut;
}

/** The four sides of a photo as lines from one point to another. */
function outline([left, top], [width, height]) {
  const [right, bottom] = [left + width, top + height];
  return [
    [left, top, right, top],
    [right, top, right, bottom],
    [right, bottom, left, bottom],
    [left, bottom, left, top],
  ];
}

/** One PDF with all sheets. It holds the photo only once. */
async function asPdf(picture, photo, sheets, { W, H }, { lines }, ctx) {
  const jpeg = await I.job('codecs.jpeg', [picture, { quality: 95, dpi: DPI }], ctx);
  const [w, h] = photo;
  const pages = sheets.map(places => ({
    mm: [W, H],
    items: places.map(([x, y]) => ({ jpeg, x, y, w, h })),
    lines: lines ? places.flatMap(place => outline(place, photo)) : [],
  }));
  return I.writePdf(pages, ctx);
}

/** A JPG for each sheet. Full sheets are all the same, so they are made once. */
async function asPictures(picture, photo, sheets, layout, { lines, sheet: paper }, ctx) {
  const made = new Map(); // number of photos on a sheet -> its file
  const paint = async places => {
    const options = { photo, dpi: DPI, cutLines: lines };
    const sheet = await I.job(
      'ops.paintSheet',
      [picture, { ...layout, pos: places }, options],
      ctx,
    );
    const bytes = await I.finalJob('codecs.jpeg', [sheet, { quality: 95, dpi: DPI }], ctx);
    return DC.blob(bytes, 'jpeg');
  };
  const results = [];
  for (const [index, places] of sheets.entries()) {
    ctx.progress(index / sheets.length, `Sheet ${index + 1} of ${sheets.length}`);
    const photos = places.length;
    if (!made.has(photos)) made.set(photos, await paint(places));
    results.push({
      number: sheets.length > 1 ? '-' + (index + 1) : '',
      blob: made.get(photos),
      note: `${DC.plural(photos, 'photo')} on ${PAPER[paper]}`,
    });
    await ctx.tick();
  }
  return results;
}

async function run([file], options, ctx) {
  const { copies, format } = options;
  const photo = ID.photoSize(options);
  ID.checkSize(photo);
  const layout = layoutFor(photo, options);
  if (!layout.n)
    throw new DC.UserError(
      `A ${I.inMm(...photo)} mm photo does not fit on this paper. Choose larger paper.`,
    );
  if (copies != null && !Number.isInteger(copies))
    throw new DC.UserError('Copies must be a whole number.');

  const { pics, src } = await I.open(file, ctx);
  const picture = await cutToShape(pics[0], photo, ctx);
  const total = copies || layout.n;
  const sheets = Array.from({ length: Math.ceil(total / layout.n) }, (_, index) =>
    layout.pos.slice(0, total - index * layout.n),
  );
  const name = src.stem + '-sheet';
  ctx.note(
    'Print at 100% size, with "fit to page" switched off. Otherwise the photos get another size.',
    'fact',
  );
  if (format === 'pdf')
    return [
      {
        name: name + '.pdf',
        blob: await asPdf(picture, photo, sheets, layout, options, ctx),
        note: `${DC.plural(total, 'photo')}, ${DC.plural(sheets.length, 'page')} on ${PAPER[options.sheet]}`,
      },
    ];
  const results = await asPictures(picture, photo, sheets, layout, options, ctx);
  return results.map(({ number, ...result }) => ({ name: name + number + '.jpg', ...result }));
}

DC.tool({
  id: 'photo-sheet',
  name: 'Photo print sheet',
  icon: 'layout-grid',
  desc: 'Many copies of a passport photo on 4 x 6 inch, A4 or Letter',
  keywords: 'passport print sheet copies tile 4x6 a4 studio',
  action: 'Create sheet',
  accept: ['image'],
  max: 1,
  options: [
    ...ID.sizeOptions,
    {
      id: 'sheet',
      type: 'select',
      label: 'Paper',
      def: '4x6',
      choices: [
        ['4x6', '4 x 6 inch photo paper'],
        ['5x7', '5 x 7 inch photo paper'],
        ['a4', 'A4'],
        ['letter', 'Letter'],
      ],
    },
    {
      id: 'copies',
      type: 'number',
      label: 'Copies',
      def: null,
      min: 1,
      max: 500,
      step: 1,
      optional: true,
      help: 'Leave empty to fill the sheet.',
    },
    {
      id: 'gap',
      type: 'range',
      label: 'Space between photos',
      more: true,
      def: 2,
      min: 0,
      max: 10,
      unit: ' mm',
    },
    { id: 'lines', type: 'check', label: 'Thin cutting lines', def: true, more: true },
    {
      id: 'format',
      type: 'seg',
      label: 'Save as',
      def: 'jpeg',
      choices: [
        ['jpeg', 'JPG'],
        ['pdf', 'PDF'],
      ],
    },
  ],
  view,
  run,
});
