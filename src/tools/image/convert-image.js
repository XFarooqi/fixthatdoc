'use strict';
// Convert image: any picture as JPG, PNG, WebP, GIF, BMP, TIFF or icon.
const DC = window.DC;
const I = (DC.img ||= {});

const KEEPS_FEW_COLORS = ['gif', 'svg', 'ico']; // sources that rarely lose something as a GIF
const NEVER_CLEAR = ['jpeg', 'heic']; // sources without transparent areas. A rare HEIC that has some is named in a note.

/** The result for a file that already has the wanted type. */
async function unchanged(file, ctx) {
  const bytes = await file.bytes();
  await I.checkComplete(file, bytes, ctx);
  await I.size(file); // refuses a file that cannot be opened
  const name = I.keptName(file);
  const what = name === file.name ? 'picture not changed' : 'only the name was corrected';
  return {
    name,
    blob: DC.blob(await I.dropGps(bytes, file.kind, ctx), file.kind),
    note: `already a ${I.LABEL[file.kind]}, ${what}`,
  };
}

function openSource(file, { to, svg }, ctx) {
  const settings = {
    move: ['gif', 'webp'].includes(to),
    pages: true,
    square: to !== 'tiff', // programs that show TIFF files know about faxes, most others do not
    svgWidth: file.kind === 'svg' && svg ? svg : undefined,
  };
  return I.open(file, ctx, settings);
}

async function convert(file, options, ctx) {
  const { to, quality, lossless, bg } = options;
  if (file.kind === to) return unchanged(file, ctx);
  const opened = await openSource(file, options, ctx);
  ctx.progress(0.5, 'saving');
  if (to === 'gif' && !KEEPS_FEW_COLORS.includes(file.kind))
    ctx.note('GIF holds at most 256 colours per frame, so photos lose colour detail.', 'fact');
  const save = {
    format: to,
    quality,
    lossless: to === 'webp' ? lossless : undefined,
    background: bg,
  };
  const writer = I.writer(opened, save, ctx);
  for await (const picture of opened.pictures()) await writer.add(picture);
  return writer.finish();
}

/** The pages of a file for a TIFF file, each packed at once, because a long scan does not fit into the memory. */
async function pagesOf(file, options, ctx) {
  const opened = await openSource(file, options, ctx);
  const pages = [];
  for await (const { data, width, height, ...known } of opened.pictures()) {
    const page = { data, width, height, dpi: I.dotsOf(known) || opened.dpi };
    pages.push(await I.finalJob('codecs.tiffPage', [page], ctx));
  }
  await I.noteLostDetails('tiff', opened, ctx);
  return pages;
}

async function joinPages(files, options, ctx) {
  const work = (file, _, fileCtx) => pagesOf(file, options, fileCtx);
  const pages = await I.each(files, ctx, work);
  const bytes = await I.finalJob('codecs.tiff', [pages], ctx);
  return [
    { name: 'pictures.tif', blob: DC.blob(bytes, 'tiff'), note: DC.plural(pages.length, 'page') },
  ];
}

DC.tool({
  id: 'convert-image',
  name: 'Convert image',
  icon: 'refresh-cw',
  desc: 'HEIC, PNG, WebP, AVIF, SVG, TIFF, GIF, BMP and ICO to JPG, PNG, WebP and more',
  keywords:
    'heic to jpg png to jpg webp to png svg to png jpg to png avif jfif tiff bmp ico favicon icon change format iphone photo',
  accept: ['image'],
  action: 'Convert',
  options: [
    {
      id: 'to',
      type: 'select',
      label: 'Convert to',
      def: 'jpeg',
      choices: [
        ['jpeg', 'JPG'],
        ['png', 'PNG'],
        ['webp', 'WebP'],
        ['gif', 'GIF'],
        ['bmp', 'BMP'],
        ['tiff', 'TIFF'],
        ['ico', 'ICO (icon, 16 to 256 pixels)'],
      ],
    },
    {
      id: 'lossless',
      type: 'check',
      label: 'No quality loss',
      def: false,
      show: options => options.to === 'webp',
    },
    {
      id: 'quality',
      type: 'range',
      label: 'Quality',
      def: 90,
      min: 30,
      max: 100,
      show: ({ to, lossless }) => to === 'jpeg' || (to === 'webp' && !lossless),
    },
    {
      id: 'bg',
      type: 'color',
      label: 'Colour behind transparent areas',
      def: '#ffffff',
      show: ({ to }, files) =>
        to === 'jpeg' && files.some(({ kind }) => !NEVER_CLEAR.includes(kind)),
    },
    {
      id: 'svg',
      type: 'number',
      label: 'Width in pixels, for SVG files',
      def: null,
      min: 1,
      max: 16000,
      step: 1,
      optional: true,
      show: (_, files) => files.some(({ kind }) => kind === 'svg'),
      help: 'Leave empty to keep the size written in the file.',
    },
    {
      id: 'one',
      type: 'check',
      label: 'Put all pictures into one TIFF, one per page',
      def: false,
      show: ({ to }, files) => to === 'tiff' && files.length > 1,
    },
  ],
  run(files, options, ctx) {
    if (options.to === 'tiff' && options.one && files.length > 1)
      return joinPages(files, options, ctx);
    return I.each(files, ctx, (file, _, fileCtx) => convert(file, options, fileCtx));
  },
});
