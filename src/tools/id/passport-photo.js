'use strict';
// Passport photo: cuts a photo to an exact size in millimetres.
const DC = window.DC;
const { el } = DC;
const I = (DC.img ||= {});
const ID = (DC.id ||= {});

const WHITE = [255, 255, 255];
const PREVIEW_SIDE = 400; // pixels
const LEAST_BACKGROUND = 0.05; // of the picture, else there was hardly any plain background
const POOR_QUALITY = 60;
const CLEARLY_LESS = 0.97; // fewer pixels than that, and the photo looks soft

/** Whether a part of a photo with this width is too small for a result with that one. */
const isTooSmall = (part, wanted) => part < wanted * CLEARLY_LESS;

const pixelSize = (size, dpi) => size.map(side => I.mmToPixels(side, dpi));

/** The part of the photo that the preview shows, as it will look. */
async function drawResult(canvas, picture, { x, y, w, h }, size, { white }) {
  const scale = Math.min(1, PREVIEW_SIDE / Math.max(...size));
  [canvas.width, canvas.height] = size.map(side => Math.round(side * scale));
  const pen = canvas.getContext('2d');
  pen.imageSmoothingQuality = 'high';
  const { width, height } = picture;
  const from = [x * width, y * height, w * width, h * height];
  pen.drawImage(picture, ...from, 0, 0, canvas.width, canvas.height);
  if (!white) return;
  const { ops } = await I.engine();
  const pixels = await I.fromCanvas(canvas);
  const { data } = ops.removePlainBackground(pixels, { replace: WHITE });
  pen.putImageData(new ImageData(data, pixels.width, pixels.height), 0, 0);
}

async function view(host, [file], api) {
  const { canvas: picture, width, height } = await I.preview(file);
  const { opts } = api;
  let lockedShape = opts.w / opts.h;

  const stage = new DC.Stage(host, {
    max: 1,
    draw: false,
    label: () => 'Photo frame',
    content: () => el('span', { class: 'id-head' }), // where the head should be
    onchange() {
      api.changed();
      update();
    },
  });
  const result = el('canvas', { class: 'id-result' });
  const text = el('p', { class: 'lead' });
  host.append(el('h2', {}, 'Preview'), result, text);

  const update = I.oneAtATime(async () => {
    const [frame] = stage.items;
    const size = ID.photoSize(opts);
    if (!frame || !ID.isPossible(size)) return;
    const pixels = pixelSize(size, opts.dpi);
    await drawResult(result, picture, frame, pixels, opts);
    text.textContent =
      `${I.inMm(...size)} mm, ${pixels.join(' x ')} pixels. ` +
      (isTooSmall(frame.w * width, pixels[0])
        ? 'The part in the frame has too few pixels for that and will look soft. Use a larger photo or a wider frame.'
        : 'Your photo has enough pixels for that.');
  });
  const placeFrame = () => {
    const size = ID.photoSize(opts);
    if (!ID.isPossible(size)) return;
    const shape = size[0] / size[1];
    stage.setAspect(shape);
    stage.setItems([{ cls: 'crop', ...DC.Stage.fit(width, height, shape, 0.85) }]);
    update();
  };
  const oneDigit = length => Number(I.inMm(length));
  const followLock = changed => {
    if (!opts.lock || !(opts[changed] > 0) || !(lockedShape > 0)) return;
    if (changed === 'w') api.set('h', oneDigit(opts.w / lockedShape));
    else api.set('w', oneDigit(opts.h * lockedShape));
  };
  const showPreset = () => {
    const [w, h] = ID.photoSize(opts);
    api.set('w', oneDigit(w));
    api.set('h', oneDigit(h));
    lockedShape = w / h; // "Lock the shape" keeps the shape that is on show
  };

  stage.setPicture(I.copyCanvas(picture), width, height);
  placeFrame();
  api.onOpts(id => {
    if (id === 'lock') {
      lockedShape = opts.w / opts.h;
      return;
    }
    if (id === 'w' || id === 'h') followLock(id);
    if (id === 'preset' && opts.preset !== 'custom') showPreset();
    if (['preset', 'w', 'h'].includes(id)) placeFrame();
    else update();
  });
  return {
    data() {
      const [{ x, y, w, h }] = stage.items;
      return { rect: { x, y, w, h } };
    },
    destroy: () => stage.destroy(),
  };
}

/** The frame in pixels of the photo, cut to exactly the shape of the result. Rounding must never stretch a face. */
function exactPart(frame, picture, [width, height]) {
  const { x, y, w, h } = I.boxInPixels(frame, picture);
  if (w / h > width / height) {
    const narrower = Math.max(1, Math.round((h * width) / height));
    return { x: x + ((w - narrower) >> 1), y, w: narrower, h };
  }
  const lower = Math.max(1, Math.round((w * height) / width));
  return { x, y: y + ((h - lower) >> 1), w, h: lower };
}

async function makeWhite(picture, ctx) {
  const options = { replace: WHITE };
  const result = await I.finalJob('ops.removePlainBackground', [picture, options], ctx);
  if (result.backgroundShare < LEAST_BACKGROUND)
    ctx.note('No plain background was found, so little or nothing was made white.');
  else
    ctx.note('The background was made white. Check the edges of the hair and shoulders.', 'fact');
  return result;
}

/** A JPEG file with at most this many kilobytes. */
async function packBelow(kilobytes, picture, dpi, ctx) {
  const { width, height } = picture;
  const limits = { maxBytes: kilobytes * 1000, dpi, width, height };
  const packed = await I.finalJob('target.fitJpeg', [picture, null, limits], ctx);
  if (!packed.met) {
    const least = Math.ceil(packed.size / 1000);
    throw new DC.UserError(
      `A ${width} x ${height} pixel photo cannot be made smaller than about ${least} KB. ` +
        `Raise the limit${dpi > 300 ? ' or choose 300 dpi' : ''}.`,
    );
  }
  if (packed.quality < POOR_QUALITY)
    ctx.note(
      `To stay under ${kilobytes} KB the picture was compressed strongly. Check that the face still looks clear.`,
    );
  return packed.bytes;
}

async function run([file], options, ctx) {
  const size = ID.photoSize(options);
  ID.checkSize(size);
  const { dpi, kb, rect, white } = options;
  const [width, height] = pixelSize(size, dpi);
  const { pics, src } = await I.open(file, ctx);
  const [photo] = pics;
  const frame = rect || DC.Stage.fit(photo.width, photo.height, size[0] / size[1]);
  const region = exactPart(frame, photo, [width, height]);
  if (isTooSmall(region.w, width))
    ctx.note(
      `The framed part of your photo is only ${region.w} x ${region.h} pixels, and ${width} x ${height} are needed. ` +
        'It was enlarged and may look soft. Use a larger photo or a wider frame.',
    );
  ctx.progress(0.4, 'Cropping');
  let picture = await I.finalJob('resize', [photo, width, height, { region }], ctx);
  // Before the background is looked for: under transparent areas are black pixels, and dark hair would count as one.
  if (I.hasAlpha(picture)) {
    picture = await I.finalJob('ops.flatten', [picture, WHITE], ctx);
    ctx.note('Transparent areas were filled with white.', 'fact');
  }
  if (white) picture = await makeWhite(picture, ctx);
  ctx.progress(0.7, 'Saving');
  const bytes = kb
    ? await packBelow(kb, picture, dpi, ctx)
    : await I.finalJob('codecs.jpeg', [picture, { quality: 95, dpi }], ctx);
  const limit = kb ? `, under ${kb} KB` : '';
  return [
    {
      name: `${src.stem}-${I.inMm(...size).replaceAll(' ', '')}mm.jpg`,
      blob: DC.blob(bytes, 'jpeg'),
      note: `${width} x ${height} pixels, prints at ${I.inMm(...size)} mm${limit}`,
    },
  ];
}

DC.tool({
  id: 'passport-photo',
  name: 'Passport photo',
  icon: 'user-square',
  desc: 'Crop to an exact passport or visa size, ready to print or upload',
  keywords: 'visa photo crop 35x45 2x2 cnic nadra size kb portal',
  action: 'Create photo',
  long: 'Check the rules of the office that asks for the photo.',
  tip: 'Place the frame so that the head fills the dashed oval.',
  accept: ['image'],
  max: 1,
  options: [
    ...ID.sizeOptions,
    {
      id: 'lock',
      type: 'check',
      label: 'Lock the shape',
      def: false,
      show: ({ preset }) => preset === 'custom',
      help: 'Changing one side also changes the other.',
    },
    {
      id: 'dpi',
      type: 'seg',
      label: 'Print resolution',
      def: 300,
      more: true,
      choices: [
        [300, '300 dpi'],
        [600, '600 dpi'],
      ],
    },
    {
      id: 'white',
      type: 'check',
      label: 'Make a plain background white',
      def: false,
      help: 'For a wall of one even colour.',
    },
    {
      id: 'kb',
      type: 'number',
      label: 'Largest file size in KB (optional)',
      def: null,
      min: 5,
      max: 20000,
      optional: true,
      help: 'For websites with a limit, for example 100.',
    },
  ],
  view,
  run, // rect: the frame, as fractions of the upright photo
});
