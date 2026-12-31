'use strict';
// Photo for online forms: exactly the pixels and at most the file size that a form asks for.
const DC = window.DC;
const I = (DC.img ||= {});

const KB = 1000; // for limits from above. A form that counts with 1024 accepts the file too, the other way round it may not
const LARGER_KB = 1024; // for limits from below, for the same reason
const POOR_QUALITY = 35;
const SVG_TOLERANCE = 0.98; // an SVG is drawn for the wanted size, up to the rounding of its part

/** The limits in bytes: { most, least }. least is 0 when there is none. */
function limitsOf({ max, min }) {
  if (min && min >= max)
    throw new DC.UserError('The smallest size must be below the largest size.');
  const most = Math.floor(max * KB);
  const least = min ? Math.ceil(min * LARGER_KB) : 0;
  // Limits that are close to each other leave no room for the difference between the two kinds of KB.
  return { most, least: least < most ? least : min * KB };
}

const isWhole = ({ x, y, w, h }) => x <= 0 && y <= 0 && w >= 1 && h >= 1;

/**
 * The picture in its final size. isOriginal: it still has the pixels of the file, so the data of a JPG can be used again.
 * box: the part of the file to use, if any.
 */
async function preparePicture(file, box, options, ctx) {
  const { w: width, h: height, fit, bg, format } = options;
  const part = box && !isWhole(box) ? box : null;
  const open = await I.drawnFor(file, { width, height }, fit, part || { w: 1, h: 1 });
  const { pics, vector } = await I.open(file, ctx, open);
  let [picture] = pics;
  if (part) {
    const { x, y, w, h } = I.boxInPixels(part, picture);
    picture = await I.finalJob('ops.crop', [picture, x, y, w, h], ctx);
  }
  const share = Math.max(picture.width / width, picture.height / height);
  if (share < (vector ? SVG_TOLERANCE : 1))
    ctx.note(
      `"${file.name}" has only ${picture.width} x ${picture.height} pixels in the chosen part, ` +
        'so it was enlarged. That adds no detail.',
    );
  if (format === 'jpeg') picture = await I.flatten(picture, bg, ctx);
  const isFitting = picture.width === width && picture.height === height;
  if (!isFitting) {
    const frame = { mode: fit, bg: I.rgba(bg) };
    picture = await I.finalJob('ops.frame', [picture, width, height, frame], ctx);
  }
  return { picture, isOriginal: file.kind === 'jpeg' && !part && isFitting };
}

/** Tells the user when the file is not as it was asked for. */
function noteLimits(file, result, { w, h, max }, least, ctx) {
  const name = `"${file.name}"`;
  const { bytes, met, quality } = result;
  if (!met)
    ctx.note(
      `${name} cannot get under ${max} KB at ${w} x ${h} pixels. The smallest usable file has ` +
        `${DC.size(bytes.length)}. Ask for fewer pixels or a larger limit.`,
    );
  else if (quality < POOR_QUALITY)
    ctx.note(`${name} needed a very low quality to fit in ${max} KB at this many pixels.`);
  if (bytes.length < least)
    ctx.note(
      `${name} is below the smallest size you asked for. PNG files cannot be filled up; choose JPG.`,
    );
}

function describe({ lossless, quality, colors }) {
  if (quality && !lossless) return 'quality ' + quality;
  return colors ? colors + ' colours' : 'no quality loss';
}

async function makeFile(file, box, options, ctx) {
  const { w, h, dpi, format } = options;
  const { most, least } = limitsOf(options);
  const { picture, isOriginal } = await preparePicture(file, box, options, ctx);
  const limits = { maxBytes: most, allowShrink: false, dpi };
  const original = isOriginal ? await file.bytes() : null;
  const result =
    format === 'png'
      ? await I.finalJob('target.fitPng', [picture, limits], ctx)
      : await I.finalJob(
          'target.fitJpeg',
          [picture, original, { ...limits, minBytes: least }],
          ctx,
        );
  noteLimits(file, result, options, least, ctx);
  return {
    name: `${file.stem}-${w}x${h}.${DC.ext(format)}`,
    blob: DC.blob(result.bytes, format),
    note: `${w} x ${h} pixels, ${describe(result)}`,
  };
}

function view(host, files, api) {
  const options = api.opts;
  const isSized = () => options.w > 0 && options.h > 0;
  const shape = () => (options.fit === 'cover' && isSized() ? options.w / options.h : null);
  return I.cropEditor(host, files, api, {
    key: () => String(shape()),
    shape,
    start: { withShape: 1, free: 1 },
    text({ w, h }, { width, height, isVector }) {
      if (!isSized()) return 'Enter a width and a height.';
      const becomes = `The box becomes ${I.dimensions(options.w, options.h)}.`;
      const isEnlarged = w * width < options.w && h * height < options.h;
      return isEnlarged && !isVector
        ? becomes + ' It holds fewer pixels than that, so it will be enlarged.'
        : becomes;
    },
  });
}

DC.tool({
  id: 'target-image',
  name: 'Photo for online forms',
  forSize: true, // the result tells how much was saved
  exact: true,
  icon: 'target',
  desc: 'Exact width and height in pixels and a largest size in KB, as forms and portals demand',
  keywords:
    'exact kb pixels resize upload portal form visa job application signature 20kb 50kb 100kb limit dimensions',
  long: 'Give the numbers the form asks for. The result has exactly these pixels and stays under the size limit.',
  accept: ['image'],
  action: 'Make the file',
  options: [
    { id: 'w', type: 'number', label: 'Width in pixels', def: 350, min: 8, max: 10000, step: 1 },
    { id: 'h', type: 'number', label: 'Height in pixels', def: 450, min: 8, max: 10000, step: 1 },
    {
      id: 'max',
      type: 'number',
      label: 'Largest size in KB',
      def: 100,
      min: 1,
      max: 50000,
      step: 1,
    },
    {
      id: 'min',
      type: 'number',
      label: 'Smallest size in KB',
      def: null,
      min: 1,
      max: 50000,
      step: 1,
      optional: true,
      help: 'Only if the form has a lower limit too.',
    },
    {
      id: 'fit',
      type: 'seg',
      label: 'If the shape is different',
      def: 'cover',
      choices: [
        ['cover', 'Cut to shape'],
        ['pad', 'Add a border'],
      ],
    },
    {
      id: 'bg',
      type: 'color',
      label: 'Border colour',
      def: '#ffffff',
      show: options => options.fit === 'pad',
    },
    {
      id: 'format',
      type: 'seg',
      label: 'File type',
      def: 'jpeg',
      choices: [
        ['jpeg', 'JPG'],
        ['png', 'PNG'],
      ],
    },
    {
      id: 'dpi',
      type: 'number',
      label: 'DPI written in the file',
      def: 300,
      min: 10,
      max: 2400,
      step: 1,
    },
  ],
  view,
  // rect: the same part of every picture. rects: a part of each, from the editor.
  run(files, options, ctx) {
    const { rect, rects } = options;
    const whole = { ...options, w: Math.round(options.w), h: Math.round(options.h) };
    return I.each(files, ctx, (file, index, fileCtx) =>
      makeFile(file, I.boxesOn(rects, index)[0] || rect, whole, fileCtx),
    );
  },
});
