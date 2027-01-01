'use strict';
// Blur or cover parts: hides faces, numbers or text in a picture.
const DC = window.DC;
const { el } = DC;
const I = (DC.img ||= {});

const USUAL_POWER = 30; // the strength at which the sizes below are meant

/** Follows the size of the area, but in a small area of a large picture it must not be too little to hide something. */
const sizeFor = ({ w, h }, { width, height }, share) =>
  Math.max(Math.min(w, h) * share, Math.min(width, height) * 0.008);

/** Each way to hide something: the function of the engine and its arguments. */
const WAYS = {
  solid: (area, picture, { color }) => ['ops.redact', [picture, area, I.rgb(color)]],
  pixel(area, picture, { power }) {
    const block = (sizeFor(area, picture, 0.06) * power) / USUAL_POWER;
    return ['ops.pixelate', [picture, Math.max(4, Math.round(block)), area]];
  },
  blur(area, picture, { power }) {
    const radius = (sizeFor(area, picture, 0.07) * power) / USUAL_POWER;
    return ['ops.blur', [picture, Math.max(3, radius), area]];
  },
};

/** job: I.finalJob when nobody needs the picture afterwards. */
async function hide(picture, boxes, options, ctx, job = I.job) {
  let result = picture;
  for (const box of boxes) {
    const [work, args] = WAYS[options.how](I.touchedPixels(box, result), result, options);
    result = await job(work, args, ctx);
  }
  return result;
}

async function view(host, files, api) {
  const add = async () => {
    await editor.ready();
    if (!editor.picture) return;
    const step = (editor.list.length % 6) * 0.04; // so that a new box does not cover the last one
    editor.stage.add({ x: 0.35 + step, y: 0.4 + step, w: 0.3, h: 0.12, cls: 'im-free' });
  };
  host.append(el('div', { class: 'im-bar' }, I.button('Add a box', 'plus', add)));
  const editor = new I.BoxEditor(host, files, api, {
    isLive: true,
    stage: { label: (_, index) => 'Hidden area ' + (index + 1) },
    async base({ canvas, pixels }, list) {
      return list.length ? I.toCanvas(await hide(pixels, list, api.opts)) : canvas;
    },
    caption: list =>
      list.length
        ? DC.plural(list.length, 'area') + ' hidden in this picture.'
        : 'Drag over the picture to draw a box, or press "Add a box".',
    onchange(list) {
      for (const box of list) box.cls = 'im-free';
    },
  });
  await editor.ready();
  return {
    data: async () => ({ rects: await editor.rects() }),
    destroy: () => editor.destroy(),
  };
}

DC.tool({
  id: 'blur-image',
  name: 'Blur or cover parts',
  icon: 'eye-off',
  desc: 'Hide faces, number plates or text in a picture',
  keywords: 'hide censor pixelate mosaic face redact number plate black box privacy',
  long: 'Draw a box over everything that should be hidden.',
  accept: ['image'],
  action: 'Hide these areas',
  options: [
    {
      id: 'how',
      type: 'seg',
      label: 'How',
      def: 'solid',
      choices: [
        ['solid', 'Solid colour'],
        ['pixel', 'Pixelate'],
        ['blur', 'Blur'],
      ],
      help: 'Use a solid colour for text and numbers. Blurred or pixelated text can sometimes be worked out again.',
    },
    {
      id: 'color',
      type: 'color',
      label: 'Colour',
      def: '#000000',
      show: options => options.how === 'solid',
    },
    {
      id: 'power',
      type: 'range',
      label: 'Strength',
      def: 50,
      min: 10,
      max: 100,
      show: options => options.how !== 'solid',
    },
    { ...I.FORMAT, more: true },
  ],
  view,
  // rects: the boxes from the editor, [{ file, x, y, w, h }] with the number of the picture.
  run(files, options, ctx) {
    if (!options.rects?.length) throw new DC.UserError('Draw a box over the part to hide.');
    const settings = { suffix: '-hidden', save: { format: options.format } };
    return I.each(files, ctx, (file, index, fileCtx) => {
      const boxes = I.boxesOn(options.rects, index);
      if (!boxes.length) {
        fileCtx.note(`"${file.name}" has no box and is not in the result.`);
        return [];
      }
      return I.change(file, fileCtx, settings, picture =>
        hide(picture, boxes, options, fileCtx, I.finalJob),
      );
    });
  },
});
