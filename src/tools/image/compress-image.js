'use strict';
// Compress image: a smaller file by quality, by a size in KB, or with exactly the same pixels.
const DC = window.DC;
const I = (DC.img ||= {});

const KB = 1000; // forms that mean 1024 accept this too, the other way round it may not be so
const HOLDS_BOTH_RESOLUTIONS = ['jpeg', 'png', 'tiff'];
const WITHOUT_LOSS = 'no quality loss'; // lib/pack-to-size.js says the same

/*
 * A job is what all the ways below work with:
 *   file, name (in quotes), bytes, kind, to (the kind of the result), options, limit (bytes), ctx
 *   opened, pictures (smaller already when the user wants that), isResized: once the file is decoded
 * A way returns { bytes, kind, how, width, height }, for a size in KB also { isMet, isPoor }. Or { same: reason } when the
 * file cannot be made smaller, with isFine when it is small enough, or { pages } when it becomes several files.
 */

const isTooLarge = ({ width, height }, { mode, side }) =>
  mode !== 'lossless' && side && Math.max(width, height) > side;

/** A picture that is longer than the user allows, made smaller. */
async function shrink(picture, options, ctx) {
  if (!isTooLarge(picture, options)) return picture;
  const { width, height } = I.within(picture, options.side);
  const { delay } = picture;
  return { ...(await I.finalJob('resize', [picture, width, height], ctx)), delay };
}

const sizeOf = ({ pictures: [{ width, height }] }) => ({ width, height });

/* ---------- the same pixels, packed tighter ---------- */

async function repackJpeg({ bytes, options: { meta }, ctx }) {
  const packed =
    (await I.transformJpeg(bytes, { keepMeta: meta }, ctx)) ||
    (await I.transformJpeg(bytes, { raw: true, keepMeta: true }, ctx));
  const smaller = packed ? packed.bytes : bytes;
  if (meta) return I.dropGps(smaller, 'jpeg', ctx);
  return I.dropGps(await I.job('jpg.rewrite', [smaller, { strip: true }], ctx), 'jpeg');
}

async function repackPng({ bytes, options: { meta }, ctx }) {
  const { png } = await I.engine();
  const clean = meta ? await I.dropGps(bytes, 'png', ctx) : png.rewrite(bytes, { strip: true });
  try {
    return await I.job('codecs.oxipng', [clean, 3], ctx);
  } catch (error) {
    if (error instanceof DC.Cancelled) throw error;
    return clean; // it takes no damaged files
  }
}

/** The original data of the picture in a smaller file. */
async function repack(job) {
  const { kind, bytes, options, ctx } = job;
  if (kind === 'jpeg') return repackJpeg(job);
  if (kind === 'png') return repackPng(job);
  if (options.meta) return I.dropGps(bytes, kind, ctx);
  const { meta } = await I.engine();
  return meta.strip(bytes, kind);
}

/** A TIFF file with the same pages. They keep all of their pixels, unless the user wants fewer. */
async function repackTiff({ name, opened, options, ctx }) {
  const isSmaller = isTooLarge(opened, options);
  if (opened.pages.some(page => page.bits > 8 || page.isCmyk || page.isYcbcr))
    return {
      same: `${name} has more colour information than this app can write, so it was left as it was.`,
    };
  if (!isSmaller && opened.pages.some(page => page.isJpeg))
    return {
      same: `${name} already holds JPG data inside. Choose JPG as the format to make it smaller.`,
    };
  const pages = [];
  for await (const picture of opened.pictures()) {
    const dpi = I.dotsOf(picture);
    const page = await shrink(picture, options, ctx);
    pages.push(await I.finalJob('codecs.tiffPage', [{ ...page, dpi }], ctx));
  }
  const [{ width, height }] = pages;
  const settings = { dpi: I.dotsOf(opened) || 72 };
  const bytes = await I.finalJob('codecs.tiff', [pages, settings], ctx);
  if (options.meta) await I.noteLostDetails('tiff', opened, ctx);
  return { bytes, kind: 'tiff', how: WITHOUT_LOSS, width, height };
}

/* ---------- by quality ---------- */

/** A PNG with all colours, or with 256 when nobody would see the difference at this quality. */
async function asPng(job) {
  const { name, kind, options, opened, pictures, isResized, ctx } = job;
  const [picture] = pictures;
  const size = sizeOf(job);
  const isByQuality = options.mode === 'quality';
  const hasAlpha = I.hasAlpha(picture);
  const settings = { dpi: I.dotsOf(opened) };
  const choices = await I.finalJob('codecs.pngChoices', [picture, settings], ctx);
  const leastLikeness = 38 - (100 - options.quality) * 0.12; // decibels (PSNR)
  const isAlike = choices.exact || choices.psnr >= leastLikeness;
  const isReduced = isByQuality && choices.small && isAlike;
  if (kind === 'bmp') ctx.note('BMP has no compression, so the result is a PNG.', 'fact');
  const reduced = { kind: 'png', how: 'reduced to 256 colours', ...size };
  if (isReduced && !choices.exact) return withDetails(job, { bytes: choices.small, ...reduced });

  let bytes = isReduced ? choices.small : choices.lossless;
  let isOriginal = false; // its details are still there
  if (kind === 'png' && !isResized && !isReduced) {
    const packed = await repack(job);
    if (packed.length < bytes.length || opened.bits > 8) {
      bytes = packed;
      isOriginal = true;
    }
  }
  if (isByQuality && !isReduced && bytes.length > size.width * size.height * 0.6 && !hasAlpha)
    job.advise(`${name} is a photo in PNG format. JPG or WebP would make it much smaller.`);
  const result = { bytes, kind: 'png', how: WITHOUT_LOSS, ...size };
  return isOriginal ? result : withDetails(job, result);
}

/** Puts the details of the photo into a new file, or tells the user that they are missing there. */
async function withDetails({ options, opened, ctx }, result) {
  if (!options.meta) return result;
  const { width, height } = result;
  const facts = { width, height, dpi: I.dotsOf(opened) };
  const bytes = await I.addDetails(result.bytes, result.kind, opened, facts, ctx);
  return { ...result, bytes };
}

/** How many colours a GIF gets. More of them need a pattern of dots less. */
function gifSettings(quality) {
  if (quality >= 80) return { colors: 256, dither: 0.4 };
  return quality >= 60 ? { colors: 128, dither: 0.4 } : { colors: 64, dither: 0 };
}

async function asGif(job) {
  const { options, opened, pictures, ctx } = job;
  const size = sizeOf(job);
  const isLossless = options.mode === 'lossless';
  const repeat = I.gifRepeat(opened.loop);
  const reduced = opened.moving && !isLossless ? gifSettings(options.quality) : {};
  const settings = opened.moving || isLossless ? { repeat, ...reduced } : {};
  const { bytes, exact } = await I.finalJob('codecs.gifBest', [pictures, settings], ctx);
  if (isLossless && !exact)
    return { same: `${job.name} cannot be packed tighter without changing colours.` };
  return {
    bytes,
    kind: 'gif',
    how: exact ? WITHOUT_LOSS : (reduced.colors || 256) + ' colours',
    ...(isLossless ? {} : size),
  };
}

async function asWebp(job) {
  const { options, opened, pictures, ctx } = job;
  const { quality } = options;
  const { loop } = opened;
  if (options.mode === 'lossless') {
    const how = WITHOUT_LOSS;
    if (!opened.lossless) return { bytes: await repack(job), kind: 'webp', how };
    const size = sizeOf(job);
    const settings = { lossless: true, loop };
    const bytes = await I.finalJob('codecs.webpFrames', [pictures, settings], ctx);
    const { width, height, ...result } = await withDetails(job, {
      bytes,
      kind: 'webp',
      how,
      ...size,
    });
    return result;
  }
  const size = sizeOf(job);
  const bytes = await I.finalJob('codecs.webpFrames', [pictures, { quality, loop }], ctx);
  return withDetails(job, { bytes, kind: 'webp', how: 'quality ' + quality, ...size });
}

async function asJpeg(job) {
  const { name, kind, options, opened, pictures, isResized, ctx } = job;
  if (opened.moving) ctx.note(name + ': JPG cannot move, so only the first frame was saved.');
  const size = sizeOf(job);
  const isSamePicture = kind === 'jpeg' && !isResized;
  const known = isResized ? null : opened.quality;
  const quality = known ? Math.min(options.quality, known) : options.quality;
  const canBePackedOnly = isSamePicture && known && known <= options.quality + 2;
  let result = null;
  if (!canBePackedOnly) {
    const flat = await I.flatten(pictures[0], '#ffffff', ctx);
    const settings = { quality, dpi: I.dotsOf(opened) || 72, chroma444: quality >= 92 };
    const bytes = await I.finalJob('codecs.jpeg', [flat, settings], ctx);
    result = await withDetails(job, { bytes, kind: 'jpeg', how: 'quality ' + quality, ...size });
  }
  if (isSamePicture) {
    const bytes = await repack(job);
    if (!result || bytes.length < result.bytes.length * 1.03)
      return { bytes, kind: 'jpeg', how: WITHOUT_LOSS, ...size };
  }
  return result;
}

/** Every page of a TIFF file as a JPG or WebP file of its own. */
async function pagesAs(kind, { file, opened, options, ctx }) {
  const pages = [];
  for await (const picture of opened.pictures()) {
    const number = pages.length + 1;
    const dpi = I.dotsOf(picture) || opened.dpi;
    const page = await shrink(picture, options, ctx);
    const settings = { quality: options.quality, dpi };
    const bytes = await I.encodePictures([page], kind, settings, ctx);
    const name = `${file.stem}-${number}.${DC.ext(kind)}`;
    pages.push({ name, blob: DC.blob(bytes, kind), note: 'page ' + number });
    ctx.progress(number / opened.count, `page ${number} of ${opened.count}`);
    await ctx.tick();
  }
  if (options.meta) await I.noteLostDetails(kind, opened, ctx);
  return { pages, kind };
}

/* ---------- choosing a way ---------- */

/** What can be said or done without decoding the picture, or null. */
async function withoutDecoding(job) {
  const { file, name, kind, to, bytes, limit, options } = job;
  const { mode, side, kb } = options;
  if (kind === 'png' && to === 'png' && mode !== 'size') {
    const header = await I.headerOf(file, bytes);
    if (header?.animated)
      return {
        same: `${name} is an animated PNG and was left as it is. Convert it to WebP to make it smaller.`,
      };
  }
  if (mode === 'size' && bytes.length <= limit && to === kind && !side)
    return { same: `${name} is already under ${kb} KB, so it was left as it was.`, isFine: true };
  if (mode !== 'lossless') return null;
  if (['heic', 'avif'].includes(kind))
    return { same: `${name}: ${I.LABEL[kind]} cannot be made smaller without loss.` };
  if (['jpeg', 'png'].includes(kind)) return { bytes: await repack(job), kind, how: WITHOUT_LOSS };
  return null;
}

async function decode(job) {
  const { file, kind, to, options, ctx } = job;
  const opened = await I.open(file, ctx, {
    move: true,
    pages: true,
    quiet: kind === 'tiff' && to === 'tiff', // its pages are packed again, or it is left as it is
    square: options.mode === 'size' || !HOLDS_BOTH_RESOLUTIONS.includes(to),
  });
  return { ...job, opened };
}

async function withPictures(job) {
  const { opened, options, ctx } = job;
  const pictures = [];
  for await (const picture of opened.pictures()) pictures.push(await shrink(picture, options, ctx));
  return { ...job, pictures, isResized: pictures[0].width !== opened.width };
}

function wayByQuality({ kind, to, options }) {
  const isLossless = options.mode === 'lossless';
  if (['bmp', 'png'].includes(kind) && ['bmp', 'png'].includes(to)) return asPng;
  return { gif: asGif, webp: asWebp }[to] || (isLossless ? asPng : asJpeg);
}

async function squeeze(job) {
  const quick = await withoutDecoding(job);
  if (quick) return quick;
  const decoded = await decode(job);
  const { name, kind, to, options, opened } = decoded;
  const isBySize = options.mode === 'size';
  if (kind === 'tiff' && to === 'tiff' && !isBySize) return repackTiff(decoded);
  if (opened.count > 1 && !opened.moving) {
    if (isBySize)
      throw new DC.UserError(
        `${name} has ${opened.count} pages. Convert it to JPG first, then compress the pages.`,
      );
    return pagesAs(to, decoded);
  }
  const ready = await withPictures(decoded);
  return isBySize ? I.packToSize(ready) : wayByQuality(ready)(ready);
}

/* ---------- the result ---------- */

/** Why the original is better than the result, as { same, isFine }, or null. */
function reasonToKeep({ file, name, kind }, result) {
  if (result.same) return result;
  const label = I.LABEL[result.kind];
  if (result.pages) {
    const bytes = result.pages.reduce((sum, { blob }) => sum + blob.size, 0);
    if (bytes < file.size) return null;
    const same = `${name} is already smaller than its pages would be as ${label} files.`;
    return { same, isFine: true };
  }
  if (result.bytes.length < file.size) return null;
  const same =
    result.kind === kind
      ? `${name} is already as small as it gets with these settings.`
      : `${name} is already smaller than a ${label} with these settings would be, so it was not converted.`;
  return { same, isFine: true };
}

function noteLimit({ name, limit, options: { kb, shrink: canShrink } }, result, ctx) {
  if (!result.isMet || result.bytes.length > limit) {
    const pixels = canShrink ? '' : ' with all its pixels';
    const advice = canShrink ? '' : ' Allow fewer pixels to get there.';
    ctx.note(
      `${name} could not be brought under ${kb} KB${pixels}. ` +
        `The smallest usable result is ${DC.size(result.bytes.length)}.${advice}`,
    );
  } else if (result.isPoor)
    ctx.note(
      `${name} needed a very low quality to fit. A larger limit or fewer pixels would look better.`,
    );
}

/** isAlone: what was saved stands above the results already. */
function describe({ bytes, how, width, height }, file, isAlone) {
  const saved = Math.max(1, Math.round((1 - bytes.length / file.size) * 100));
  const size = width && `${width} x ${height} pixels`;
  return [!isAlone && `${saved}% smaller`, how, size].filter(Boolean).join(', ');
}

/** The results for one file. It is never larger than before. */
async function compress(file, options, ctx, isAlone = false) {
  const { kind } = file;
  const bytes = await file.bytes();
  await I.checkComplete(file, bytes, ctx);
  const notes = []; // about the new file. They would be wrong when the original is kept.
  const job = {
    file,
    name: `"${file.name}"`,
    bytes,
    kind,
    to: options.mode === 'lossless' || options.format === 'same' ? I.SAME[kind] : options.format,
    options,
    limit: Math.floor(options.kb * KB),
    ctx: Object.assign(Object.create(ctx), { note: (...note) => notes.push(note) }),
    advise: text => ctx.note(text, 'fact'),
  };
  const result = await squeeze(job);
  const reason = reasonToKeep(job, result);
  if (reason) {
    ctx.note(reason.same, reason.isFine && 'fact');
    const blob = DC.blob(await I.dropGps(await file.bytes(), kind, ctx), kind);
    return [{ name: I.keptName(file), blob, note: 'picture not changed' }];
  }
  for (const note of notes) ctx.note(...note);
  if (result.pages) return result.pages;
  if (options.mode === 'size') noteLimit(job, result, ctx);
  const isOtherKind = options.format === 'same' && result.kind !== kind && kind !== 'bmp';
  if (isOtherKind && I.SAME[kind] !== kind)
    ctx.note(
      `${I.LABEL[kind]} cannot be saved again here, so the result is a ${I.LABEL[result.kind]}.`,
    );
  return [
    {
      name: `${file.stem}-compressed.${DC.ext(result.kind)}`,
      blob: DC.blob(result.bytes, result.kind),
      note: describe(result, file, isAlone),
    },
  ];
}

/* ---------- the preview: the real result for the picture on show ---------- */

const MOST_PREVIEW_PIXELS = 26e6; // larger files take too long for a preview
const MOST_PREVIEW_BYTES = 40e6;
const PREVIEW_SIZE = 1600;
const PREVIEW_DELAY = 350; // milliseconds
const SHOWN_BY_BROWSERS = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

function view(host, files, api) {
  let running = null; // the context of the newest preview
  const draw = async file => {
    running?.cancel();
    const ctx = DC.makeCtx();
    running = ctx;
    const { canvas, width, height } = await I.preview(file);
    if (width * height > MOST_PREVIEW_PIXELS || file.size > MOST_PREVIEW_BYTES) {
      const facts = `${I.dimensions(width, height)}, ${DC.size(file.size)}`;
      return { canvas, text: facts + '. Press "Compress" to see the new size.' };
    }
    DC.checkOptions(DC.tools.get('compress-image'), api.opts);
    const results = await compress(file, api.opts, ctx);
    const [{ blob, note }] = results;
    const bytes = results.reduce((sum, result) => sum + result.blob.size, 0);
    const text = `${DC.size(file.size)} becomes ${DC.size(bytes)} (${note})`;
    if (!SHOWN_BY_BROWSERS.includes(blob.type)) return { canvas: I.copyCanvas(canvas), text };
    const shown = await I.shrink(await DC.Src.from(blob), PREVIEW_SIZE);
    return { canvas: shown.canvas, text };
  };
  const preview = I.livePreview(host, files, api, draw, { delay: PREVIEW_DELAY });
  return {
    destroy() {
      running?.cancel();
      preview.destroy();
    },
  };
}

/* ---------- the tool ---------- */

const isLossy = options => options.mode !== 'lossless';
const isBySize = options => options.mode === 'size';

DC.tool({
  id: 'compress-image',
  name: 'Compress image',
  forSize: true, // the result tells how much was saved
  icon: 'minimize-2',
  desc: 'Smaller JPG, PNG, WebP and GIF files, by quality or to a size in KB',
  keywords: 'reduce size kb mb shrink optimise optimize smaller photo heic email upload',
  accept: ['jpeg', 'png', 'webp', 'gif', 'bmp', 'tiff', 'heic', 'avif'],
  action: 'Compress',
  options: [
    {
      id: 'mode',
      type: 'seg',
      label: 'How',
      def: 'quality',
      choices: [
        ['quality', 'By quality'],
        ['size', 'To a size'],
        ['lossless', 'No loss at all'],
      ],
    },
    {
      id: 'quality',
      type: 'range',
      label: 'Quality',
      def: 78,
      min: 30,
      max: 95,
      show: options => options.mode === 'quality',
      help: '75 to 85 looks like the original on a screen.',
    },
    {
      id: 'kb',
      type: 'number',
      label: 'Largest size in KB',
      def: 200,
      min: 3,
      max: 100000,
      step: 1,
      show: isBySize,
    },
    {
      id: 'shrink',
      type: 'check',
      label: 'Allow fewer pixels if needed',
      def: true,
      show: isBySize,
      help: 'Only when the quality would become poor. Camera details are left out.',
    },
    {
      id: 'format',
      type: 'select',
      label: 'Save as',
      def: 'same',
      choices: [
        ['same', 'Same as the original'],
        ['jpeg', 'JPG'],
        ['webp', 'WebP (smallest)'],
      ],
      show: isLossy,
    },
    {
      id: 'side',
      type: 'number',
      label: 'Longest side in pixels',
      def: null,
      min: 16,
      max: 20000,
      step: 1,
      optional: true,
      show: isLossy,
      help: 'Optional. 1920 is enough for a full screen.',
    },
    {
      id: 'meta',
      type: 'check',
      label: 'Keep date and camera details',
      def: true,
      show: options => !isBySize(options),
      help: 'The GPS location is always removed.',
    },
  ],
  view,
  run: (files, options, ctx) =>
    I.each(files, ctx, (file, _, fileCtx) => compress(file, options, fileCtx, files.length === 1)),
});
