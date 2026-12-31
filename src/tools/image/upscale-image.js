'use strict';
// Enlarge image: two to four times as many pixels.
const DC = window.DC;
const I = (DC.img ||= {});

const MOST_PIXELS = 1.2e8; // of a result

const multiplied = ({ width, height }, factor) => ({
  width: width * factor,
  height: height * factor,
});

async function enlarge(file, { factor, sharp, art, format }, ctx) {
  const refuseTooLarge = ({ width, height }) => {
    if (width * height > MOST_PIXELS)
      throw new DC.UserError(
        `"${file.name}" would become ${width} x ${height} pixels, which is too large for a browser. ` +
          'Choose a smaller factor.',
      );
  };
  let open = {};
  if (file.kind === 'svg') {
    const drawn = multiplied(await I.size(file), factor);
    refuseTooLarge(drawn);
    open = await I.drawnFor(file, drawn, 'stretch');
  }
  const settings = { suffix: `-${factor}x`, save: { format }, open };
  return I.change(file, ctx, settings, async (picture, { vector }) => {
    if (vector) return picture; // it was drawn at its final size, as sharp as it can be
    const { width, height } = multiplied(picture, factor);
    refuseTooLarge({ width, height });
    const kernel = art ? 'nearest' : 'lanczos3';
    const larger = await I.finalJob('resize', [picture, width, height, { kernel }], ctx);
    if (!sharp || art) return larger;
    return I.finalJob('ops.sharpen', [larger, sharp / 60, factor > 2 ? 2 : 1], ctx);
  });
}

DC.tool({
  id: 'upscale-image',
  name: 'Enlarge image',
  icon: 'image-upscale',
  desc: 'Two to four times more pixels with smooth edges. Adds no real detail',
  keywords: 'upscale bigger increase resolution hd 4k enhance',
  long: 'Useful when a form or printer asks for more pixels. The picture gets larger and cleaner than with a simple stretch, but detail that is not in the original cannot be brought back.',
  accept: ['image'],
  action: 'Enlarge',
  options: [
    {
      id: 'factor',
      type: 'seg',
      label: 'Size',
      def: 2,
      choices: [
        [2, '2 times'],
        [3, '3 times'],
        [4, '4 times'],
      ],
    },
    { id: 'sharp', type: 'range', label: 'Sharpen edges', def: 30, min: 0, max: 100 },
    { id: 'art', type: 'check', label: 'Pixel art: keep hard square pixels', def: false },
    I.FORMAT,
  ],
  view: (host, files, api) =>
    I.livePreview(host, files, api, async file => {
      const preview = await I.preview(file);
      return I.previewOfSize(preview, multiplied(preview, api.opts.factor));
    }),
  async run(files, options, ctx) {
    const results = await I.each(files, ctx, (file, _, fileCtx) => enlarge(file, options, fileCtx));
    if (files.some(({ kind }) => kind !== 'svg'))
      ctx.note('The result has more pixels but no added detail.');
    return results;
  },
});
