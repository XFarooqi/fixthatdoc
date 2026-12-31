'use strict';
// Resize image: another size in pixels, or only another print size.
const DC = window.DC;
const I = (DC.img ||= {});

const MOST_PIXELS = 2e8; // of a result
const WITHOUT_RESOLUTION = ['webp', 'gif', 'avif'];

const whole = value => Math.max(1, Math.round(value));

/** The size that a picture gets: { width, height }. */
function newSize({ mode, percent, side, w, h, fit }, { width, height }) {
  if (mode === 'dpi') return { width, height };
  if (mode === 'percent')
    return { width: whole((width * percent) / 100), height: whole((height * percent) / 100) };
  if (mode === 'side') return I.scaled({ width, height }, side / Math.max(width, height));
  if (!w && !h) throw new DC.UserError('Enter a width, a height, or both.');
  if (!h) return { width: Math.round(w), height: whole((height * w) / width) };
  if (!w) return { width: whole((width * h) / height), height: Math.round(h) };
  if (fit === 'inside') return I.scaled({ width, height }, Math.min(w / width, h / height));
  return { width: Math.round(w), height: Math.round(h) };
}

/** How a picture of another shape gets into its new size. */
const framing = ({ mode, w, h, fit }) =>
  mode === 'px' && w && h && fit !== 'inside' ? fit : 'stretch';

/* ---------- running ---------- */

function refuseTooLarge({ width, height }) {
  if (width * height > MOST_PIXELS)
    throw new DC.UserError(
      `That would be ${width} x ${height} pixels, which is too large for a browser. Choose a smaller size.`,
    );
}

async function resize(file, options, ctx) {
  const mode = framing(options);
  const isDrawn = file.kind === 'svg'; // it has no pixels, so every size is as sharp as the others
  const drawnSize = isDrawn && newSize(options, await I.size(file));
  if (isDrawn) refuseTooLarge(drawnSize);
  const open = isDrawn ? await I.drawnFor(file, drawnSize, mode) : {};
  const settings = { suffix: '-resized', save: { format: options.format }, open };
  let isEnlarged = false;
  const results = await I.change(file, ctx, settings, async picture => {
    const { width, height } = drawnSize || newSize(options, picture);
    refuseTooLarge({ width, height });
    if (width === picture.width && height === picture.height) return picture;
    if (!isDrawn && (width > picture.width || height > picture.height)) isEnlarged = true;
    if (mode === 'stretch') return I.finalJob('resize', [picture, width, height], ctx);
    const frame = { mode, bg: I.rgba(options.bg) };
    return I.finalJob('ops.frame', [picture, width, height, frame], ctx);
  });
  if (isEnlarged)
    ctx.note('Enlarging adds pixels, not detail. The picture will look softer, not sharper.');
  return results;
}

/** What to write into a file whose dots are not square: the finer direction gets the wanted number. */
const inShape = (dpi, { dpiX, dpiY }) => {
  if (dpiX === dpiY) return dpi;
  return [dpiX, dpiY].map(dots => Math.round((dots * dpi) / Math.max(dpiX, dpiY)));
};

/** Changes only the print size that is stored in the file. */
async function changeResolution(file, wanted, ctx) {
  const { name, stem, kind } = file;
  const suffix = `-${Math.round(wanted)}dpi`;
  if (WITHOUT_RESOLUTION.includes(kind))
    throw new DC.UserError(
      `"${name}": ${I.LABEL[kind]} files cannot store a print resolution. Convert it to JPG or PNG first.`,
    );
  if (['jpeg', 'png'].includes(kind)) {
    const original = await file.bytes();
    await I.checkComplete(file, original, ctx);
    const engine = await I.engine();
    const reader = kind === 'jpeg' ? 'jpg' : 'png';
    const dpi = inShape(wanted, I.resolution(engine[reader].info(original).dpi));
    const bytes = await I.job(
      reader + '.rewrite',
      [await I.dropGps(original, kind, ctx), { dpi }],
      ctx,
    );
    const written = [dpi].flat().map(Math.round).join(' x ');
    return {
      name: stem + suffix + '.' + DC.ext(kind),
      blob: DC.blob(bytes, kind),
      note: written + ' DPI, picture data unchanged',
    };
  }
  const opened = await I.open(file, ctx, { pages: true, square: false });
  const writer = I.writer(opened, { dpi: wanted }, ctx, suffix);
  for await (const { data, width, height, ...known } of opened.pictures())
    await writer.add({ data, width, height, dpi: inShape(wanted, known) });
  return writer.finish();
}

/* ---------- the preview ---------- */

function describePrint({ dpi }, { width, height }) {
  const start = I.dimensions(width, height) + '. Printed at ';
  if (!dpi) return start + '? DPI';
  const centimetres = pixels => ((pixels / dpi) * 2.54).toFixed(1);
  return `${start}${dpi} DPI: ${centimetres(width)} x ${centimetres(height)} cm`;
}

const view = (host, files, api) =>
  I.livePreview(host, files, api, async file => {
    const preview = await I.preview(file);
    const options = api.opts;
    if (options.mode === 'dpi')
      return { canvas: preview.canvas, text: describePrint(options, preview) };
    const look = { mode: framing(options), background: options.bg };
    return I.previewOfSize(preview, newSize(options, preview), look);
  });

/* ---------- the tool ---------- */

const hasBothSides = options => options.mode === 'px' && !!options.w && !!options.h;

DC.tool({
  id: 'resize-image',
  name: 'Resize image',
  icon: 'scaling',
  desc: 'Change the size in pixels, percent or print resolution',
  keywords: 'scale smaller bigger dimensions width height pixels dpi shrink enlarge photo',
  accept: ['image'],
  action: 'Resize',
  options: [
    {
      id: 'mode',
      type: 'seg',
      label: 'Change by',
      def: 'px',
      choices: [
        ['px', 'Pixels'],
        ['percent', 'Percent'],
        ['side', 'Longest side'],
        ['dpi', 'Print DPI only'],
      ],
    },
    {
      id: 'w',
      type: 'number',
      label: 'Width in pixels',
      def: 1200,
      min: 1,
      max: 30000,
      step: 1,
      optional: true,
      show: options => options.mode === 'px',
    },
    {
      id: 'h',
      type: 'number',
      label: 'Height in pixels',
      def: null,
      min: 1,
      max: 30000,
      step: 1,
      optional: true,
      show: options => options.mode === 'px',
      help: 'Leave one of the two empty to keep the shape.',
    },
    {
      id: 'fit',
      type: 'select',
      label: 'If the shape is different',
      def: 'inside',
      choices: [
        ['inside', 'Fit inside, keep the shape'],
        ['cover', 'Fill exactly, cut off the overflow'],
        ['pad', 'Fill exactly, add a border'],
        ['stretch', 'Stretch'],
      ],
      show: hasBothSides,
    },
    {
      id: 'bg',
      type: 'color',
      label: 'Border colour',
      def: '#ffffff',
      show: options => hasBothSides(options) && options.fit === 'pad',
    },
    {
      id: 'percent',
      type: 'range',
      label: 'Percent of the original',
      def: 50,
      min: 5,
      max: 400,
      step: 5,
      unit: '%',
      show: options => options.mode === 'percent',
    },
    {
      id: 'side',
      type: 'number',
      label: 'Longest side in pixels',
      def: 1600,
      min: 1,
      max: 30000,
      step: 1,
      show: options => options.mode === 'side',
    },
    {
      id: 'dpi',
      type: 'number',
      label: 'Print resolution (DPI)',
      def: 300,
      min: 10,
      max: 4800,
      step: 1,
      show: options => options.mode === 'dpi',
      help: 'Only the print size stored in the file changes. No pixel is touched.',
    },
    { ...I.FORMAT, show: options => options.mode !== 'dpi' },
  ],
  view,
  run: (files, options, ctx) =>
    I.each(files, ctx, (file, _, fileCtx) =>
      options.mode === 'dpi'
        ? changeResolution(file, options.dpi, fileCtx)
        : resize(file, options, fileCtx),
    ),
});
