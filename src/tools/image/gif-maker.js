'use strict';
// GIF maker: one animation from pictures, or another speed for one that exists.
const DC = window.DC;
const { el, icon } = DC;
const I = (DC.img ||= {});

const MOST_BYTES = 9e8; // of the pixels of all frames
const CLEARLY_SMALLER = 0.6;
const PREVIEW_SIDE = 420;
const PREVIEW_DELAY = 250; // milliseconds
const SHORTEST_DELAY = 20; // milliseconds. A browser cannot show more pictures in a second.

/* ---------- the frames ---------- */

/** A picture in the size of the animation, which is that of the first picture. */
async function framed(picture, { width, height }, { fit, bg }, ctx) {
  if (picture.width === width && picture.height === height) return picture;
  const frame = { mode: fit, bg: I.rgba(bg) };
  return I.finalJob('ops.frame', [picture, width, height, frame], ctx);
}

/** All pictures in one size: [{ data, width, height, delay }]. delay is the time in the file, null for a still picture. */
async function readFrames(files, options, ctx, side = options.side) {
  const frames = [];
  let size = null;
  let isEnlarged = false;
  for (const [index, file] of files.entries()) {
    ctx.progress((index / files.length) * 0.7, `Reading picture ${index + 1} of ${files.length}`);
    const svgWidth = file.kind === 'svg' ? side : undefined;
    const opened = await I.open(file, ctx, { move: true, pages: true, svgWidth });
    size ||= I.within(opened, side);
    const { width, height } = size;
    for await (const picture of opened.pictures()) {
      if ((frames.length + 1) * width * height * 4 > MOST_BYTES)
        throw new DC.UserError(
          'That is too much for one animation. Use fewer pictures or a smaller size.',
        );
      if (picture.width < width * CLEARLY_SMALLER && picture.height < height * CLEARLY_SMALLER)
        isEnlarged = true;
      const delay = opened.moving ? picture.delay : null;
      const { data } = await framed(picture, size, options, ctx);
      frames.push({ data, width, height, delay });
      await ctx.tick();
    }
  }
  if (frames.length < 2) throw new DC.UserError('An animation needs at least two pictures.');
  if (isEnlarged)
    ctx.note('Some pictures are much smaller than the first one and were enlarged.', 'fact');
  return frames;
}

/** The frames in the order and with the times that the user has chosen. */
function timed(frames, { seconds, retime, bounce }) {
  const ms = Math.round(seconds * 1000);
  const forwards = frames.map(frame => ({
    ...frame,
    delay: retime ? ms : (frame.delay ?? ms),
  }));
  return bounce ? [...forwards, ...forwards.slice(1, -1).reverse()] : forwards;
}

const describe = frames => {
  const seconds = frames.reduce((sum, { delay }) => sum + delay, 0) / 1000;
  return `${frames.length} frames, ${seconds.toFixed(1)} seconds`;
};

async function makeAnimation(files, options, ctx) {
  const frames = timed(await readFrames(files, options, ctx), options);
  const [{ width, height }] = frames;
  const note = `${width} x ${height} pixels, ${describe(frames)}`; // the frames are empty afterwards
  ctx.progress(0.75, `Writing ${frames.length} frames`);
  const { format, loop } = options;
  const bytes =
    format === 'gif'
      ? await I.finalJob('codecs.gif', [frames, { repeat: loop ? 0 : -1 }], ctx)
      : await I.finalJob('codecs.webpFrames', [frames, { quality: 85, loop: loop ? 0 : 1 }], ctx);
  const name = files.length === 1 ? files[0].stem : 'animation';
  return [{ name: name + '.' + format, blob: DC.blob(bytes, format), note }];
}

/* ---------- the preview ---------- */

/** Shows frames one after the other: { root, button, show(frames), stop() }. */
function player() {
  const root = el('div', { class: 'stage' });
  let isPlaying = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  let frames = [];
  let index = 0;
  let timer = 0;
  let pen = null;
  const step = () => {
    clearTimeout(timer);
    if (!frames.length) return;
    const { image, delay } = frames[index % frames.length];
    pen.putImageData(image, 0, 0);
    if (!isPlaying) return;
    const next = () => {
      index++;
      step();
    };
    timer = setTimeout(next, Math.max(SHORTEST_DELAY, delay));
  };
  const label = () =>
    button.replaceChildren(icon(isPlaying ? 'pause' : 'play'), isPlaying ? 'Pause' : 'Play');
  const onclick = () => {
    isPlaying = !isPlaying;
    label();
    step();
  };
  const button = el('button', { type: 'button', class: 'btn alt sm im-play', onclick });
  label();
  return {
    root,
    button,
    show(list) {
      frames = list.map(({ data, width, height, delay }) => ({
        image: new ImageData(data, width, height),
        delay,
      }));
      index = 0;
      const [first] = list;
      const canvas = first ? I.canvas(first.width, first.height) : null;
      pen = canvas?.getContext('2d');
      root.replaceChildren(...(canvas ? [I.framed(canvas, 'Preview of the animation')] : []));
      step();
    },
    stop: () => clearTimeout(timer),
  };
}

function view(host, files, api) {
  const options = api.opts;
  const { root, button, show, stop } = player();
  const caption = I.caption('Loading preview…');
  let isClosed = false;
  let newest = 0;
  let reading = { key: null, ctx: null, frames: null }; // the pictures as they were read last

  /** The pictures are read again only when their size or shape changes. For many photos that takes a while. */
  const framesNow = () => {
    const key = [options.side, options.fit, options.bg].join();
    if (reading.key !== key) {
      reading.ctx?.cancel();
      const ctx = DC.makeCtx();
      const side = Math.min(options.side, PREVIEW_SIDE);
      reading = { key, ctx, frames: readFrames(files, options, ctx, side) };
    }
    return reading.frames;
  };
  const update = async () => {
    const request = ++newest;
    const isOutdated = () => isClosed || request !== newest;
    try {
      DC.checkOptions(DC.tools.get('gif-maker'), options);
      const frames = timed(await framesNow(), options);
      if (isOutdated()) return;
      show(frames);
      caption.textContent = describe(frames);
    } catch (error) {
      if (isOutdated() || error instanceof DC.Cancelled) return;
      show([]);
      caption.textContent = I.sentenceFor(error);
    }
  };

  host.append(el('div', { class: 'im-bar' }, button), root, caption);
  const later = I.debounce(update, PREVIEW_DELAY);
  api.onOpts(id => {
    if (!['loop', 'format'].includes(id)) later();
  });
  update();
  return {
    destroy() {
      isClosed = true;
      stop();
      later.stop();
      reading.ctx?.cancel();
    },
  };
}

/* ---------- the tool ---------- */

DC.tool({
  id: 'gif-maker',
  name: 'GIF maker',
  icon: 'clapperboard',
  desc: 'Turn pictures into an animated GIF or WebP, or change the speed of one',
  keywords: 'animation animated slideshow frames loop speed webp make gif from photos',
  accept: ['image'],
  min: 1,
  max: 400,
  order: true,
  sortNames: true,
  action: 'Create animation',
  options: [
    {
      id: 'seconds',
      type: 'number',
      label: 'Seconds per picture',
      def: 0.5,
      min: 0.02,
      max: 60,
      step: 0.01,
    },
    {
      id: 'retime',
      type: 'check',
      label: 'Change the speed of moving pictures too',
      def: true,
      // A single file has to be an animation, also as a PNG. With several, nearly every PNG is a still picture.
      show: (_, files) =>
        files.length === 1 || files.some(({ kind }) => ['gif', 'webp'].includes(kind)),
    },
    {
      id: 'side',
      type: 'number',
      label: 'Longest side in pixels',
      def: 600,
      min: 16,
      max: 3000,
      step: 1,
    },
    {
      id: 'fit',
      type: 'seg',
      label: 'Pictures of another shape',
      def: 'pad',
      choices: [
        ['pad', 'Show all, add a border'],
        ['cover', 'Fill, cut the overflow'],
      ],
      show: (_, files) => files.length > 1,
    },
    {
      id: 'bg',
      type: 'color',
      label: 'Border colour',
      def: '#ffffff',
      more: true,
      show: ({ fit }, files) => files.length > 1 && fit === 'pad',
    },
    { id: 'loop', type: 'check', label: 'Repeat forever', def: true },
    {
      id: 'bounce',
      type: 'check',
      label: 'Play forwards, then backwards',
      def: false,
      more: true,
    },
    {
      id: 'format',
      type: 'seg',
      label: 'Save as',
      def: 'gif',
      choices: [
        ['gif', 'GIF'],
        ['webp', 'WebP'],
      ],
      help: 'GIF opens everywhere. WebP is smaller and keeps all colours.',
    },
  ],
  view,
  run: makeAnimation,
});
