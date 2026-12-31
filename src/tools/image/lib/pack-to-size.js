'use strict';
// Compress image, "To a size": finds the best looking file below a limit.
const DC = window.DC;
const I = (DC.img ||= {});

const POOR_QUALITY = 35;
const WITHOUT_LOSS = 'no quality loss';

async function gifToSize({ limit, options, opened, pictures, ctx }) {
  const repeat = I.gifRepeat(opened.loop);
  const settings = { maxBytes: limit, allowShrink: options.shrink, repeat };
  const result = await I.finalJob('target.fitGif', [pictures, settings], ctx);
  const { bytes, met, width, height, colors } = result;
  const how = colors ? colors + ' colours' : 'same colours';
  return { bytes, kind: 'gif', isMet: met, how, width, height };
}

/** A lower quality first, then fewer pixels. */
async function animationToSize({ limit, options, opened, pictures, ctx }) {
  const LOWEST = 40;
  const steps = [85, 70, 55, LOWEST].map(quality => ({ quality, scale: 1 }));
  if (options.shrink)
    for (let count = 1; count <= 4; count++) steps.push({ quality: LOWEST, scale: 0.8 ** count });
  let result = null;
  for (const { quality, scale } of steps) {
    const { width, height } = I.scaled(pictures[0], scale);
    const frames = scale === 1 ? pictures : [];
    if (scale < 1)
      for (const picture of pictures) {
        const smaller = await I.job('resize', [picture, width, height], ctx);
        frames.push({ ...smaller, delay: picture.delay });
      }
    const settings = { quality, loop: opened.loop };
    const bytes = await I.job('codecs.webpFrames', [frames, settings], ctx);
    const isMet = bytes.length <= limit;
    result = { bytes, kind: 'webp', isMet, how: 'quality ' + quality, width, height };
    if (isMet) break;
  }
  return result;
}

async function pngToSize({ limit, options, opened, pictures, ctx }) {
  const settings = { maxBytes: limit, allowShrink: options.shrink, dpi: opened.dpi };
  const result = await I.finalJob('target.fitPng', [pictures[0], settings], ctx);
  const { bytes, met, width, height, colors } = result;
  const how = colors ? colors + ' colours' : WITHOUT_LOSS;
  return { bytes, kind: 'png', isMet: met, how, width, height };
}

/** As JPG or WebP. The data of a JPG file is used again when it still has the same pixels. */
async function photoToSize(job) {
  const { to, kind, limit, bytes, options, opened, pictures, isResized, ctx } = job;
  const isWebp = to === 'webp';
  const picture = isWebp ? pictures[0] : await I.flatten(pictures[0], '#ffffff', ctx);
  const original = kind === 'jpeg' && !isWebp && !isResized ? bytes : null;
  const settings = {
    maxBytes: limit,
    allowShrink: options.shrink,
    dpi: opened.dpi || undefined,
    webp: isWebp,
  };
  const result = await I.finalJob('target.fitJpeg', [picture, original, settings], ctx);
  const { met, width, height, lossless, quality } = result;
  return {
    bytes: result.bytes,
    kind: isWebp ? 'webp' : 'jpeg',
    isMet: met,
    isPoor: quality < POOR_QUALITY,
    how: lossless ? WITHOUT_LOSS : 'quality ' + quality,
    width,
    height,
  };
}

function wayFor({ to, opened }) {
  if (opened.moving) return to === 'gif' ? gifToSize : animationToSize;
  return ['png', 'bmp', 'gif'].includes(to) ? pngToSize : photoToSize;
}

/**
 * job: { limit (bytes), to (the wanted kind), kind and bytes of the file, options, opened, pictures, isResized, ctx }, see
 * compress-image.js. -> { bytes, kind, isMet, isPoor, how, width, height }. The pictures are empty afterwards.
 */
I.packToSize = job => wayFor(job)(job);
