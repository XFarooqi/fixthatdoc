'use strict';
// Signature cleaner: takes the paper away from a photo of a signature.
const DC = window.DC;
const I = (DC.img ||= {});

const INK = { keep: undefined, black: [15, 15, 20], blue: [20, 45, 140] };
const VISIBLE = 40; // of 255
const PAPER = [255, 255, 255];
const PREVIEW_SIDE = 900; // pixels
const LONGEST_SIDE = 3000; // pixels of the result

/** How dark a dot has to be to count as ink, for the engine. */
const inkOptions = ({ clean, ink }) => {
  const share = DC.clamp(clean, 0, 100) / 100;
  return { low: 0.04 + share * 0.3, high: 0.5, color: INK[ink] };
};

/** Ink is looked for on paper, so a picture without a background gets one. */
const onPaper = (picture, ctx) =>
  I.hasAlpha(picture) ? I.finalJob('ops.flatten', [picture, PAPER], ctx) : picture;

/** The box around everything that can be seen, with a small margin. Null when there is nothing. */
function inkBox({ data, width, height }) {
  let [left, top, right, bottom] = [width, height, -1, -1];
  for (let y = 0, i = 3; y < height; y++) {
    for (let x = 0; x < width; x++, i += 4) {
      if (data[i] <= VISIBLE) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      bottom = y;
    }
  }
  if (right < 0) return null;
  const margin = Math.round(Math.max(width, height) * 0.01);
  const x = Math.max(0, left - margin);
  const y = Math.max(0, top - margin);
  const w = Math.min(width, right + margin + 1) - x;
  const h = Math.min(height, bottom + margin + 1) - y;
  return { x, y, w, h };
}

async function view(host, [file], api) {
  const { canvas } = await I.preview(file);
  const { width, height } = I.within(canvas, PREVIEW_SIDE);
  const small = I.copyCanvas(canvas, width, height);
  const photo = await onPaper(await I.fromCanvas(small));
  const result = I.canvas(width, height);
  const stage = new DC.Stage(host, { draw: false, max: 0 });
  stage.setPicture(result, width, height);
  const draw = I.oneAtATime(async () => {
    const { data } = await I.job('ops.inkToAlpha', [photo, inkOptions(api.opts)]);
    result.getContext('2d').putImageData(new ImageData(data, width, height), 0, 0);
  });
  draw();
  api.onOpts(draw);
  return { destroy: () => stage.destroy() };
}

async function run([file], options, ctx) {
  const { pics, src } = await I.open(file, ctx);
  let picture = await onPaper(pics[0], ctx);
  if (Math.max(picture.width, picture.height) > LONGEST_SIDE) {
    const { width, height } = I.within(picture, LONGEST_SIDE);
    picture = await I.finalJob('resize', [picture, width, height], ctx);
    ctx.note(
      `The photo was reduced to ${LONGEST_SIDE} pixels on its longer side, which is more than enough for a signature.`,
    );
  }
  ctx.progress(0.3, 'Removing the paper');
  picture = await I.finalJob('ops.inkToAlpha', [picture, inkOptions(options)], ctx);
  const region = inkBox(picture);
  if (!region)
    throw new DC.UserError(
      'No ink was found in this picture. Lower "Paper removal", or take a clearer photo.',
    );
  if (options.trim)
    picture = await I.finalJob('resize', [picture, region.w, region.h, { region }], ctx);
  const { width, height } = picture;
  return [
    {
      name: src.stem + '-signature.png',
      blob: DC.blob(await I.finalJob('codecs.pngLossless', [picture, {}], ctx), 'png'),
      note: `${width} x ${height} pixels, no background`,
    },
  ];
}

DC.tool({
  id: 'signature-cleaner',
  name: 'Signature cleaner',
  icon: 'signature',
  desc: 'Turn a photo of a signature into a clear PNG without the paper',
  keywords: 'sign transparent background ink stamp scan png',
  action: 'Clean signature',
  long: 'Take the photo straight from above, on plain white paper. The result can be placed on a document with Sign PDF.',
  accept: ['image'],
  max: 1,
  options: [
    {
      id: 'ink',
      type: 'seg',
      label: 'Ink colour',
      def: 'keep',
      choices: [
        ['keep', 'As it is'],
        ['black', 'Black'],
        ['blue', 'Blue'],
      ],
    },
    {
      id: 'clean',
      type: 'range',
      label: 'Paper removal',
      def: 30,
      min: 0,
      max: 100,
      unit: '%',
      help: 'Raise it when grey haze or paper lines remain. Lower it when thin strokes disappear.',
    },
    { id: 'trim', type: 'check', label: 'Cut away the empty edges', def: true },
  ],
  view,
  run,
});
