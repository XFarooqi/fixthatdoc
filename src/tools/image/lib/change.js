'use strict';
// Changing picture files: the work that all these tools have in common, from opening a file to saving its result.
const DC = window.DC;
const I = (DC.img ||= {});

/** The question in which format to save. Most tools that change pictures ask it. */
I.FORMAT = {
  id: 'format',
  type: 'select',
  label: 'Save as',
  def: 'same',
  choices: [
    ['same', 'Same as the original'],
    ['jpeg', 'JPG'],
    ['png', 'PNG'],
    ['webp', 'WebP'],
  ],
};

const WORK_SHARE = 0.7; // of the progress bar. The rest is for packing the result.

/**
 * Runs work(picture, opened) on every frame or page of a file and saves what it returns. work may use up the picture
 * that it gets. suffix: what is added to the name of the file. save: options for I.writer. open: options for I.open.
 */
I.change = async (file, ctx, { suffix, save = {}, open = {} }, work) => {
  const opened = await I.open(file, ctx, { move: true, pages: true, ...open });
  const writer = I.writer(opened, save, ctx, suffix);
  const { count } = opened;
  const unit = opened.moving ? 'frame' : 'page';
  let number = 0;
  for await (const picture of opened.pictures()) {
    const { delay, dpi } = picture;
    number++;
    if (count > 1)
      ctx.progress(((number - 1) / count) * WORK_SHARE, `${unit} ${number} of ${count}`);
    const changed = await work(picture, opened);
    await writer.add({ ...changed, delay, dpi });
    await ctx.tick();
  }
  ctx.progress(WORK_SHARE, 'saving');
  return writer.finish();
};

/* ---------- boxes on pictures ---------- */

/** A box, given as fractions of the picture, in whole pixels. It never leaves the picture and is never empty. */
I.boxInPixels = (box, { width, height }) => {
  const x = Math.round(DC.clamp(box.x, 0, 1) * width);
  const y = Math.round(DC.clamp(box.y, 0, 1) * height);
  return {
    x: Math.min(x, width - 1),
    y: Math.min(y, height - 1),
    w: Math.max(1, Math.min(width - x, Math.round(box.w * width))),
    h: Math.max(1, Math.min(height - y, Math.round(box.h * height))),
  };
};

const CLOSE_TO_AN_EDGE = 0.01; // pixels. Fractions are rounded, so an exact edge can be missed by a little.

/** The same for hiding something: every pixel that the box touches belongs to it, also when it is only a part. */
I.touchedPixels = (box, { width, height }) => {
  const first = (start, size) => DC.clamp(Math.floor(start * size + CLOSE_TO_AN_EDGE), 0, size - 1);
  const end = (stop, size, after) =>
    DC.clamp(Math.ceil(stop * size - CLOSE_TO_AN_EDGE), after + 1, size);
  const x = first(box.x, width);
  const y = first(box.y, height);
  return { x, y, w: end(box.x + box.w, width, x) - x, h: end(box.y + box.h, height, y) - y };
};

/** The boxes on the picture with this number. Without an editor there may be no number, which means the first one. */
I.boxesOn = (boxes, index) => (boxes || []).filter(({ file = 0 }) => file === index);
