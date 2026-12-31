'use strict';
// Crop image: cuts out one part. A JPG file is cut without decoding it, when its blocks of 8 or 16 pixels allow that.
const DC = window.DC;
const I = (DC.img ||= {});

const SHAPES = [
  ['free', 'Any shape'],
  ['orig', 'Same as the picture'],
  ['1:1', 'Square 1:1'],
  ['4:3', '4:3'],
  ['3:4', '3:4'],
  ['3:2', '3:2'],
  ['2:3', '2:3'],
  ['16:9', '16:9'],
  ['9:16', '9:16'],
  ['35:45', '35:45 (passport)'],
  ['1.586:1', 'ID card'],
];

/** Width / height of the part to keep, or null when it can have any shape. */
function shapeOf(aspect, { width, height }) {
  if (aspect === 'free') return null;
  if (aspect === 'orig') return width / height;
  const [across, down] = aspect.split(':').map(Number);
  return across / down;
}

/** The box for a picture on which nobody has drawn one. */
const usualBox = (aspect, { width, height }) =>
  DC.Stage.fit(width, height, shapeOf(aspect, { width, height }));

/** The part of a JPG file, or null when it cannot be cut without saving the picture again. */
async function cutWithoutLoss(bytes, header, box, shape, ctx) {
  if (!I.isCommonJpeg(header)) return null;
  const { coef, jpg } = await I.engine();
  const crop = coef.snapCrop(jpg.info(bytes), I.boxInPixels(box, header), shape);
  return crop && I.transformJpeg(bytes, { crop, keepMeta: true }, ctx);
}

/** The result without loss, or null. The user is told why the picture has to be saved again. */
async function cropJpeg(file, { aspect }, chosen, ctx) {
  const bytes = await file.bytes();
  await I.checkComplete(file, bytes, ctx);
  const header = await I.headerOf(file, bytes);
  // A picture whose dots are not square has another shape in its file than on the screen.
  if (!header || header.dpiX !== header.dpiY) return null;
  const box = chosen || usualBox(aspect, header);
  const cut = await cutWithoutLoss(bytes, header, box, shapeOf(aspect, header), ctx);
  if (!cut) {
    ctx.note(
      `"${file.name}" cannot be cut to this shape without saving it again, so it was saved at high quality.`,
    );
    return null;
  }
  return {
    name: file.stem + '-cropped.jpg',
    blob: DC.blob(await I.dropGps(cut.bytes, 'jpeg', ctx), 'jpeg'),
    note: `${cut.width} x ${cut.height} pixels, no quality loss`,
  };
}

/** box: the part that the user has chosen, if any. */
async function crop(file, options, box, ctx) {
  const { aspect, lossless, format } = options;
  if (!box && aspect === 'free') {
    ctx.note(
      `"${file.name}" is not in the result, because nobody has chosen which part of it to keep. ` +
        'Go to it with the arrows above the picture, or choose a shape for all pictures.',
    );
    return [];
  }
  const cut = lossless && file.kind === 'jpeg' && (await cropJpeg(file, options, box, ctx));
  if (cut) return cut;
  const settings = { suffix: '-cropped', save: { format: lossless ? 'same' : format } };
  return I.change(file, ctx, settings, picture => {
    const { x, y, w, h } = I.boxInPixels(box || usualBox(aspect, picture), picture);
    return I.finalJob('ops.crop', [picture, x, y, w, h], ctx);
  });
}

const view = (host, files, api) =>
  I.cropEditor(host, files, api, {
    key: () => api.opts.aspect,
    shape: picture => shapeOf(api.opts.aspect, picture),
    start: { withShape: 1, free: 0.9 },
    text: ({ w, h }, { width, height }) =>
      `Drag the box or its corners. Keeping ${I.dimensions(w * width, h * height)} ` +
      `of ${I.dimensions(width, height)}.`,
  });

DC.tool({
  id: 'crop-image',
  name: 'Crop image',
  icon: 'crop',
  desc: 'Cut out the part you want, by hand or to a fixed shape',
  keywords: 'cut trim square aspect ratio photo',
  accept: ['image'],
  action: 'Crop',
  options: [
    { id: 'aspect', type: 'select', label: 'Shape', def: 'free', choices: SHAPES },
    {
      id: 'lossless',
      type: 'check',
      label: 'Cut JPG files without any quality loss',
      def: true,
      help: 'The edges may move by up to 8 pixels. Turn this off for an exact cut, which saves the picture again.',
    },
    { ...I.FORMAT, show: options => !options.lossless },
  ],
  view,
  // rect: the same part of every picture. rects: a part of each, from the editor.
  run(files, options, ctx) {
    const { aspect, rect, rects } = options;
    if (aspect === 'free' && !rect && !rects?.length)
      throw new DC.UserError('Draw the part to keep, or choose a shape.');
    return I.each(files, ctx, (file, index, fileCtx) =>
      crop(file, options, I.boxesOn(rects, index)[0] || rect, fileCtx),
    );
  },
});
