'use strict';
// Reading picture files. A picture is { data, width, height } with RGBA in data, upright and in sRGB. What a file
// loses on its way into a picture is told to the user, so nothing here may change a picture without a note.
const DC = window.DC;
const I = (DC.img ||= {});

I.LABEL = {
  jpeg: 'JPG',
  png: 'PNG',
  webp: 'WebP',
  avif: 'AVIF',
  gif: 'GIF',
  bmp: 'BMP',
  svg: 'SVG',
  ico: 'ICO',
  heic: 'HEIC',
  tiff: 'TIFF',
};

const READ_BY_ENGINE = new Set(['jpeg', 'png', 'heic', 'tiff']);

I.source = async file => (file instanceof DC.Src ? file : DC.Src.from(file));

I.isMemoryError = error => /memory|allocation|array length|OOM/i.test(error.message);

/** What to tell the user about a picture that could not be opened. */
I.unreadable = ({ name, kind }, error) => {
  const [, reason] = /^Unsupported: (.*)/.exec(error?.message) || [];
  if (reason)
    return new DC.UserError(
      `"${name}" is a ${I.LABEL[kind]} file with ${reason}, which this app cannot read. ` +
        'Save it as JPG or PNG in the program it came from.',
    );
  const hint =
    kind === 'avif'
      ? 'The file may be damaged, or this browser is too old for AVIF pictures.'
      : 'The file may be damaged or incomplete.';
  return new DC.UserError(`"${name}" could not be read. ${hint}`);
};

/**
 * A picture file that was cut off still opens, with an empty or grey rest. This tells the user, and refuses a
 * file without any picture data. Returns whether the file is complete.
 */
I.checkComplete = async (source, bytes, ctx) => {
  const engine = await I.engine();
  const health = engine.health(bytes, source.kind);
  if (health === 'empty') throw I.unreadable(source);
  if (health === 'cut' && ctx)
    ctx.note(
      `"${source.name}" is incomplete: the end of the file is missing, ` +
        'so part of the picture may be empty, grey or blurred.',
    );
  return health === 'ok';
};

/**
 * The upright picture in a file, in sRGB, with what the engine knows about it. page: which one of a TIFF file.
 * svgWidth, svgHeight: how large an SVG is drawn.
 */
async function decodeFile(source, bytes, ctx, { page, svgWidth, svgHeight } = {}) {
  const { kind } = source;
  let problem = null;
  if (READ_BY_ENGINE.has(kind))
    try {
      return await I.job('decode', [bytes, { page }], ctx);
    } catch (error) {
      if (error instanceof DC.Cancelled || I.isMemoryError(error)) throw error;
      problem = error;
    }
  try {
    if (kind === 'tiff') throw problem; // no browser reads it
    DC.checkCanvas();
    const engine = await I.engine();
    const picture = await engine.decode(bytes, { engine: 'native', svgWidth, svgHeight });
    // The browser shows what is left of a damaged file. The engine refuses it.
    const isStrict = ['jpeg', 'png'].includes(kind);
    const isDamaged = isStrict && problem.message !== engine.dec.NEEDS_PAGE;
    return { ...picture, isDamaged };
  } catch (error) {
    if (error instanceof DC.UserError || I.isMemoryError(error)) throw error;
    throw I.unreadable(source, error);
  }
}

const isBlank = ({ data }) => {
  for (let i = 3; i < data.length; i += 4) if (data[i]) return false;
  return true;
};

/* ---------- animations ---------- */

const CAN_MOVE = new Set(['gif', 'webp', 'png']);

const isAnimated = (engine, bytes, kind) => {
  if (!CAN_MOVE.has(kind)) return false;
  try {
    return engine[kind].info(bytes).animated;
  } catch {
    return false; // damaged: reported when the picture is read
  }
};

/** All frames of an animation, or null when they cannot be read one by one. */
async function framesOf(source, bytes, ctx) {
  try {
    if (source.kind !== 'webp') return await I.job('frames', [bytes], ctx);
    DC.checkCanvas();
    const engine = await I.engine();
    return await engine.frames(bytes);
  } catch (error) {
    if (error instanceof DC.Cancelled || error instanceof DC.UserError) throw error;
    if (/too long/i.test(error.message) || I.isMemoryError(error))
      throw new DC.UserError(
        `"${source.name}" is too long or too large an animation for this device.`,
      );
    return null;
  }
}

/* ---------- opening ---------- */

/** Gives decoded pictures one after the other and forgets them, so that a finished one takes no memory. */
async function* handOut(opened) {
  const { pics } = opened;
  opened.pics = null;
  while (pics.length) yield pics.shift();
}

const withPictures = (opened, pics) =>
  Object.assign(opened, {
    pics,
    count: pics.length,
    width: pics[0].width,
    height: pics[0].height,
    pictures: () => handOut(opened),
  });

/** Gives a picture square dots and tells the user, unless its original dots are wanted. */
async function shaped(picture, ctx, { square, say }) {
  const { dpiX, dpiY } = picture;
  if (!square || dpiX === dpiY) return picture;
  say(
    `it has ${dpiX} x ${dpiY} dots per inch, as faxes do. ` +
      'It was enlarged in one direction, so that it has its right shape on every screen.',
  );
  return I.withSquareDots(picture, ctx);
}

/** The pages of a TIFF file are decoded when their turn comes, because a long scan does not fit into the memory. */
async function openTiff(opened, bytes, ctx, { pages, isComplete, square, say }) {
  const engine = await I.engine();
  let list;
  try {
    list = engine.tiff.listPages(bytes);
  } catch (error) {
    throw I.unreadable(opened.src, error);
  }
  const [{ width, height, dpi }] = list;
  const first = { width, height, ...I.resolution(dpi) };
  Object.assign(opened, square ? I.squareSize(first) : first);
  opened.bits = Math.max(...list.map(page => page.bits));
  opened.pages = list;
  if (opened.bits > 8) say(opened.bits + '-bit colour was reduced to 8-bit.');
  if (list.some(page => page.isCmyk))
    say('its printing colours (CMYK) were changed to screen colours, which can look different.');
  const read = async index => {
    const page = await decodeFile(opened.src, bytes, ctx, { page: index });
    const which = list.length > 1 ? 'page ' + (index + 1) : 'the file';
    if (page.isDamaged && isComplete)
      say(which + ' is damaged, so part of the picture may be missing.');
    const { data, width, height } = page;
    const picture = { data, width, height, ...I.resolution(list[index].dpi) };
    return shaped(picture, ctx, { square, say });
  };
  if (!pages) {
    if (list.length > 1) say('only the first of ' + list.length + ' pages was used.');
    return Object.assign(withPictures(opened, [await read(0)]), { count: list.length });
  }
  return Object.assign(opened, {
    count: list.length,
    async *pictures() {
      for (const index of list.keys()) yield read(index);
    },
  });
}

async function openStill(opened, bytes, ctx, { isComplete, square, say, ...size }) {
  const { src } = opened;
  const decoded = await decodeFile(src, bytes, ctx, size);
  if ((decoded.isDamaged || !isComplete) && isBlank(decoded)) throw I.unreadable(src);
  if (decoded.isDamaged && isComplete)
    say('the file is damaged, so part of the picture may be missing.');
  opened.quality = decoded.quality || null;
  opened.bits = decoded.bits || 8;
  opened.vector = !!decoded.vector;
  if (opened.bits > 8) say(opened.bits + '-bit colour was reduced to 8-bit.');
  const { data, width, height } = decoded;
  const stored = { data, width, height, ...I.resolution(decoded.dpi) };
  const picture = await shaped(stored, ctx, { square, say });
  const { dpi, dpiX, dpiY } = picture;
  return withPictures(Object.assign(opened, { dpi, dpiX, dpiY }), [picture]);
}

/**
 * Opens a picture for editing. move: keep every frame of an animation. pages: keep every page of a TIFF file.
 * square: false leaves the dots of a fax as they are, see resolution.js. svgWidth, svgHeight: how large an SVG is
 * drawn, in pixels. quiet: without notes. Returns what is known about the file: { src, kind, count, width, height, dpi,
 * dpiX, dpiY, quality, bits, loop, moving, exif, gps, vector, lossless, pages } and
 * pictures(): gives the pictures { data, width, height, delay, dpi, dpiX, dpiY } one after the other. They may be
 * used up.
 * pics: all of them at once. Missing with { pages: true } for TIFF files.
 */
I.open = async (file, ctx, options = {}) => {
  const { move = false, pages = false, square = true, svgWidth, svgHeight, quiet } = options;
  const src = await I.source(file);
  const { kind } = src;
  const bytes = await src.bytes();
  const engine = await I.engine();
  const say = text => {
    if (ctx && !quiet) ctx.note(`"${src.name}": ${text}`);
  };
  const isComplete = await I.checkComplete(src, bytes, quiet ? null : ctx);
  const exif = engine.meta.exifOf(bytes, kind);
  const opened = {
    src,
    kind,
    exif,
    gps: exif ? engine.meta.wipeGps(exif) : undefined, // the place never travels into a result unless a tool says so
    lossless: kind === 'webp' ? engine.webp.info(bytes).lossless : undefined,
    loop: 0,
    moving: false,
    dpi: null,
    dpiX: null,
    dpiY: null,
    quality: null,
    bits: 8,
  };
  if (kind === 'tiff') return openTiff(opened, bytes, ctx, { pages, isComplete, square, say });
  if (isAnimated(engine, bytes, kind)) {
    const animation = move ? await framesOf(src, bytes, ctx) : null;
    if (animation) {
      if (animation.isDamaged && isComplete)
        say('the file is damaged, so part of the animation may be missing.');
      Object.assign(opened, { moving: true, loop: animation.loop });
      return withPictures(opened, animation.frames);
    }
    say('only the first frame of the animation was used.');
  }
  return openStill(opened, bytes, ctx, { isComplete, square, say, svgWidth, svgHeight });
};

/** For the other modules: the first picture of a file on a canvas, at most `max` pixels wide and high. */
I.decode = async (file, { max, ctx } = {}) => {
  const { pics, dpi } = await I.open(file, ctx, { quiet: !ctx });
  let [picture] = pics;
  const alpha = I.hasAlpha(picture);
  if (max && Math.max(picture.width, picture.height) > max) {
    const { width, height } = I.within(picture, max);
    picture = await I.finalJob('resize', [picture, width, height], ctx);
  }
  const { width, height } = picture;
  return { canvas: I.toCanvas(picture), width, height, alpha, dpi };
};
