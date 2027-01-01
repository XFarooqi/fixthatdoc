'use strict';
// Split GIF into pictures: the frames of an animation as single files.
const DC = window.DC;
const { el } = DC;
const I = (DC.img ||= {});

const MOST_SHOWN = 200; // frames in the editor
const THUMBNAIL = 180; // pixels

async function openAnimation(file, ctx, options) {
  const opened = await I.open(file, ctx, { move: true, ...options });
  if (!opened.moving)
    throw new DC.UserError(`"${file.name}" is a still picture. There is nothing to split.`);
  return opened;
}

/** The numbers of the frames to save, in the order of the animation and each one once. */
function chosenFrames(count, { frames, step }) {
  const all = Array.from({ length: count }, (_, index) => index);
  return frames
    ? all.filter(index => frames.includes(index))
    : all.filter(index => index % Math.max(1, Math.round(step)) === 0);
}

async function splitAnimation([file], options, ctx) {
  const { format } = options;
  const { pics } = await openAnimation(file, ctx);
  const chosen = chosenFrames(pics.length, options);
  if (!chosen.length) throw new DC.UserError('Choose at least one frame.');
  const digits = String(pics.length).length;
  const results = [];
  for (const index of chosen) {
    const done = results.length;
    ctx.progress(done / chosen.length, `Frame ${done + 1} of ${chosen.length}`);
    const { delay } = pics[index];
    const bytes = await I.encodePictures([pics[index]], format, { quality: 92 }, ctx);
    const number = String(index + 1).padStart(digits, '0');
    results.push({
      name: `${file.stem}-${number}.${DC.ext(format)}`,
      blob: DC.blob(bytes, format),
      note: `shown for ${delay / 1000} seconds`,
    });
    await ctx.tick();
  }
  return results;
}

function thumbnailOf(frame) {
  const full = I.toCanvas(frame);
  const { width, height } = I.within(frame, THUMBNAIL);
  const small = I.copyCanvas(full, width, height);
  I.free(full);
  return small;
}

async function view(host, files, api) {
  const { pics } = await openAnimation(files[0], null, { quiet: true });
  const count = pics.length;
  const chosen = new Set();
  const without = index => [...chosen].filter(other => other !== index);
  let isOwnChoice = false; // the user has chosen single frames, so "Frames to save" does not count
  const caption = I.caption();
  const cards = pics.slice(0, MOST_SHOWN).map((frame, index) =>
    el(
      'button',
      {
        type: 'button',
        class: 'pg',
        'aria-label': 'Frame ' + (index + 1),
        onclick: () => choose(chosen.has(index) ? without(index) : [...chosen, index]),
      },
      el('span', { class: 'pic' }, thumbnailOf(frame)),
      el('span', {}, `Frame ${index + 1}`),
    ),
  );
  const mark = frames => {
    chosen.clear();
    for (const index of frames) chosen.add(index);
    for (const [index, card] of cards.entries()) {
      card.classList.toggle('sel', chosen.has(index));
      card.setAttribute('aria-pressed', String(chosen.has(index)));
    }
    caption.textContent = `${chosen.size} of ${count} frames will be saved.`;
    api.changed();
  };
  const choose = frames => {
    isOwnChoice = true;
    mark(frames);
  };
  const followStep = () => {
    isOwnChoice = false;
    mark(chosenFrames(count, { step: api.opts.step || 1 }));
  };
  const all = I.button('All', null, followStep);
  const none = I.button('None', null, () => choose([]));
  host.append(
    el('div', { class: 'im-bar' }, all, none),
    el('div', { class: 'pages' }, cards),
    caption,
  );
  if (count > MOST_SHOWN)
    host.append(el('p', { class: 'im-cap' }, `Showing the first ${MOST_SHOWN} frames.`));
  api.onOpts(id => {
    if (id === 'step') followStep();
  });
  followStep();
  return { data: () => (isOwnChoice ? { frames: [...chosen] } : {}) };
}

DC.tool({
  id: 'split-gif',
  name: 'Split GIF into pictures',
  icon: 'film',
  desc: 'Save the frames of an animated GIF, WebP or PNG as single pictures',
  keywords: 'extract frames animation to png jpg images',
  accept: ['gif', 'webp', 'png'],
  max: 1,
  action: 'Get frames',
  options: [
    {
      id: 'format',
      type: 'seg',
      label: 'Save as',
      def: 'png',
      choices: [
        ['png', 'PNG'],
        ['jpeg', 'JPG'],
      ],
    },
    {
      id: 'step',
      type: 'select',
      label: 'Frames to save',
      def: 1,
      choices: [
        [1, 'Every frame'],
        [2, 'Every 2nd frame'],
        [3, 'Every 3rd frame'],
        [4, 'Every 4th frame'],
        [5, 'Every 5th frame'],
        [10, 'Every 10th frame'],
        [20, 'Every 20th frame'],
        [50, 'Every 50th frame'],
      ],
      help: 'Or click single frames.',
    },
  ],
  view,
  // frames: the numbers of the frames that the user has chosen, from 0.
  run: splitAnimation,
});
