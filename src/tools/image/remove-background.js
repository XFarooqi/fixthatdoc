'use strict';
// Remove plain background: makes an even background transparent, or gives it another colour.
const DC = window.DC;
const I = (DC.img ||= {});

const MOST_PIXELS = 16e6; // the search needs several times the memory of the picture
const NOTHING_FOUND = 0.03; // a share of the picture
const PREVIEW_DELAY = 200; // milliseconds

const cutOut = (picture, { tolerance, out, color, bottom }, ctx, job = I.job) => {
  const sides = ['top', 'left', 'right'];
  const settings = {
    tolerance,
    replace: out === 'color' ? I.rgb(color) : null,
    seeds: bottom ? [...sides, 'bottom'] : sides,
  };
  return job('ops.removePlainBackground', [picture, settings], ctx);
};

/** Formats that can hold a transparent picture stay as they are. */
const clearFormat = kind => (['webp', 'gif'].includes(kind) ? kind : 'png');

async function removeBackground(file, options, ctx) {
  let share = 0;
  const save = {
    format: options.out === 'clear' ? clearFormat(file.kind) : 'same',
    lossless: file.kind === 'webp' ? true : undefined,
  };
  const settings = { suffix: '-no-background', save };
  const results = await I.change(file, ctx, settings, async original => {
    let picture = original;
    const pixels = original.width * original.height;
    if (pixels > MOST_PIXELS) {
      const { width, height } = I.scaled(original, Math.sqrt(MOST_PIXELS / pixels));
      picture = await I.finalJob('resize', [original, width, height], ctx);
      ctx.note(`"${file.name}" was reduced to 16 megapixels for this step.`);
    }
    const result = await cutOut(picture, options, ctx, I.finalJob);
    share = Math.max(share, result.backgroundShare);
    return result;
  });
  if (share < NOTHING_FOUND)
    throw new DC.UserError(
      `"${file.name}" has no plain background that reaches the edges, so nothing could be removed.`,
    );
  ctx.note(
    'This works for plain backgrounds only. Check the edges, above all hair and shadows, before you use the picture.',
  );
  return results;
}

const view = (host, files, api) =>
  I.livePreview(
    host,
    files,
    api,
    async file => {
      const { pixels } = await I.previewWithPixels(file);
      const result = await cutOut(pixels, api.opts);
      const share = result.backgroundShare;
      const text =
        share < NOTHING_FOUND
          ? 'No plain background found. Raise "How much may differ", or use another picture.'
          : Math.round(share * 100) + '% of the picture was recognised as background.';
      return { canvas: I.toCanvas(result), text };
    },
    { delay: PREVIEW_DELAY },
  );

DC.tool({
  id: 'remove-background',
  name: 'Remove plain background',
  icon: 'eraser',
  desc: 'Make an even, single-colour background transparent or change its colour',
  keywords: 'transparent cutout white background passport product logo png',
  long: 'Works on plain backgrounds such as a wall, a sheet of paper or a studio backdrop. It cannot separate a person from a busy scene.',
  accept: ['image'],
  action: 'Remove background',
  options: [
    {
      id: 'out',
      type: 'seg',
      label: 'New background',
      def: 'clear',
      choices: [
        ['clear', 'Transparent'],
        ['color', 'Colour'],
      ],
    },
    {
      id: 'color',
      type: 'color',
      label: 'Colour',
      def: '#ffffff',
      show: options => options.out === 'color',
    },
    {
      id: 'tolerance',
      type: 'range',
      label: 'How much may differ',
      def: 14,
      min: 3,
      max: 45,
      help: 'Raise it if parts of the background remain. Lower it if parts of the subject disappear.',
    },
    {
      id: 'bottom',
      type: 'check',
      label: 'The background also reaches the bottom edge',
      def: false,
      help: 'For products and logos. Leave it off for portraits.',
    },
  ],
  view,
  run: (files, options, ctx) =>
    I.each(files, ctx, (file, _, fileCtx) => removeBackground(file, options, fileCtx)),
});
