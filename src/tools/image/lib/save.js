'use strict';
// Writing picture files. What a format cannot hold is told to the user, and the place where a photo was taken never
// gets into a result.
const DC = window.DC;
const I = (DC.img ||= {});

/** The kind of the result when the user wants "the same as the original". This app cannot write HEIC, AVIF and SVG. */
I.SAME = {
  jpeg: 'jpeg',
  png: 'png',
  webp: 'webp',
  gif: 'gif',
  bmp: 'bmp',
  tiff: 'tiff',
  heic: 'jpeg',
  avif: 'jpeg',
  svg: 'png',
  ico: 'png',
};

const LONGEST_SIDE = { webp: 16383, jpeg: 65535, gif: 65535 };
const LOSSLESS_SOURCES = ['png', 'gif', 'bmp', 'tiff', 'svg', 'ico'];
const ICON_SIZES = [16, 32, 48, 256];
const GPS_GONE = 'The GPS location was removed from the result. Date and camera details were kept.';

/** The name for a file that is passed on as it is. A wrong ending is corrected, because many websites check it. */
I.keptName = ({ name, stem, kind }) => {
  const others = { jpeg: ['jpeg'], tiff: ['tiff'], heic: ['heif'] }[kind] || [];
  const ending = /\.([^.]+)$/.exec(name)?.[1].toLowerCase();
  return [DC.ext(kind), ...others].includes(ending) ? name : stem + '.' + DC.ext(kind);
};

/* ---------- one file ---------- */

/** Is more than one percent of the picture neither clear nor solid? */
function hasSoftAreas({ data }) {
  let count = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] > 40 && data[i] < 215) count++;
  return count > data.length / 400;
}

/** The same picture without transparency, on a background such as "#ffffff". */
I.flatten = async (picture, background, ctx) => {
  if (!I.hasAlpha(picture)) return picture;
  if (ctx) {
    const color = /^#?f{6}$/i.test(background) ? 'white' : 'the chosen colour';
    ctx.note(`Transparent areas were filled with ${color}, because JPG has no transparency.`);
  }
  return I.finalJob('ops.flatten', [picture, I.rgb(background)], ctx);
};

const ENCODERS = {
  async jpeg([picture], { quality = 90, dpi, background }, ctx) {
    const flat = await I.flatten(picture, background, ctx);
    return I.finalJob('codecs.jpeg', [flat, { quality, dpi: dpi || 72 }], ctx);
  },
  png: ([picture], { dpi }, ctx) => I.finalJob('codecs.pngLossless', [picture, { dpi }], ctx),
  webp: (pictures, { quality = 85, lossless, loop }, ctx) =>
    I.finalJob('codecs.webpFrames', [pictures, { quality, lossless, loop }], ctx),
  gif(pictures, { loop }, ctx) {
    if (ctx && pictures.some(hasSoftAreas))
      ctx.note(
        'GIF cannot store half-transparent areas, so they became solid. WebP and PNG keep them.',
      );
    return I.finalJob('codecs.gif', [pictures, { repeat: I.gifRepeat(loop) }], ctx);
  },
  bmp: ([picture], { dpi }, ctx) => I.finalJob('codecs.bmp', [picture, { dpi: dpi || 96 }], ctx),
  tiff: (pictures, { dpi }, ctx) => I.finalJob('codecs.tiff', [pictures, { dpi: dpi || 72 }], ctx),
  ico: ([picture], { sizes = ICON_SIZES }, ctx) => I.finalJob('icon', [picture, sizes], ctx),
};

/** loop says how often an animation plays, 0 is for ever. A GIF file counts how often it starts again. */
I.gifRepeat = loop => (loop === 1 ? -1 : loop);

/**
 * One file with one or more pictures, as bytes. The pictures cannot be used afterwards.
 * options: { quality, dpi, background, lossless, loop, sizes }. Not all of them mean something for every kind.
 */
I.encodePictures = async (pictures, kind, options = {}, ctx) => {
  const { quality, background = '#ffffff', lossless = false, loop = 0, ...others } = options;
  const [{ width, height }] = pictures;
  const most = LONGEST_SIDE[kind];
  if (Math.max(width, height) > most)
    throw new DC.UserError(
      `${I.LABEL[kind]} pictures can be at most ${most} pixels on a side. This one is ${width} x ${height}.`,
    );
  if (!ENCODERS[kind])
    throw new DC.UserError(
      `This app cannot write ${I.LABEL[kind] || kind} files. Choose JPG, PNG or WebP.`,
    );
  const settings = {
    ...others,
    quality: quality == null ? undefined : Math.round(DC.clamp(quality, 1, 100)),
    background,
    lossless,
    loop,
  };
  return ENCODERS[kind](pictures, settings, ctx);
};

/** For the other modules: a canvas as a file. quality is from 0 to 1 or from 1 to 100, because both are in use. */
I.encode = async (canvas, kind, { quality, ...options } = {}) => {
  const isFraction = quality != null && quality <= 1;
  const settings = { ...options, quality: isFraction ? quality * 100 : quality };
  return DC.blob(await I.encodePictures([await I.fromCanvas(canvas)], kind, settings), kind);
};

/* ---------- date, camera and place ---------- */

/**
 * Puts the date and camera details of an opened photo into a JPG result: size and dpi are those of the result. Other
 * results stay as they are, and the user is told.
 */
I.addDetails = async (bytes, kind, opened, { width, height, dpi }, ctx) => {
  const { exif, gps } = opened;
  if (!exif) return bytes;
  if (kind !== 'jpeg') {
    await I.noteLostDetails(kind, opened, ctx);
    return bytes;
  }
  if (gps) ctx.note(GPS_GONE, 'fact');
  const engine = await I.engine();
  return engine.jpg.withExif(bytes, exif, { width, height, dpi });
};

/** This app cannot write date and camera details into other files than JPG. */
I.noteLostDetails = async (kind, { exif, gps }, ctx) => {
  if (!exif) return;
  const engine = await I.engine();
  if ('Taken' in engine.meta.readExif(exif))
    ctx.note(
      `The ${gps ? 'GPS location, ' : ''}date and camera details of the photo are not stored in ` +
        `${I.LABEL[kind]} results.${gps ? '' : ' JPG keeps them.'}`,
      'fact',
    );
};

/** For results that reuse the original file data: everything stays except the place where the photo was taken. */
I.dropGps = async (bytes, kind, ctx) => {
  const engine = await I.engine();
  let result;
  try {
    result = engine.meta.dropLocation(bytes, kind);
  } catch {
    throw new DC.UserError(
      'Its details, such as the GPS location, could not be read. The file may be damaged or incomplete.',
    );
  }
  const { removed, all } = result;
  const alsoGone = `In ${I.LABEL[kind]} files this also removes the date and camera details.`;
  if (removed && ctx)
    ctx.note(all ? 'The GPS location was removed from the result. ' + alsoGone : GPS_GONE, 'fact');
  return result.bytes;
};

/* ---------- everything that was in one source file ---------- */

/** Quality for saving an edited photo again: never below what the source had, within sense. */
const keptQuality = ({ quality }) => (quality ? DC.clamp(quality, 88, 95) : 92);

/** What a result says about its picture: size, and how many frames, pages or icon sizes are in the file. */
function describeResult(kind, pictures, { sizes = ICON_SIZES }, isAnimation) {
  if (kind === 'ico') return 'icon sizes ' + sizes.join(', ');
  const [{ width, height }] = pictures;
  const size = width + ' x ' + height + ' pixels';
  if (pictures.length < 2) return size;
  return size + ', ' + pictures.length + (isAnimation ? ' frames' : ' pages');
}

/** Saves the pictures of one source file, one after the other. See I.writer. */
class Writer {
  constructor(opened, options, ctx, suffix) {
    Object.assign(this, { opened, options, ctx, suffix });
    this.kind = null; // known with the first picture
    this.waiting = []; // pictures that go into one file
    this.results = [];
  }

  get isOneFile() {
    return this.opened.moving ? ['gif', 'webp'].includes(this.kind) : this.kind === 'tiff';
  }

  /** Decides about the format and tells the user what it cannot do. */
  start(first) {
    const { opened, options, ctx } = this;
    const isSame = !options.format || options.format === 'same';
    this.kind = isSame ? I.SAME[opened.kind] : options.format;
    if (isSame && this.kind === 'jpeg' && opened.kind !== 'jpeg' && I.hasAlpha(first))
      this.kind = 'png';
    this.dpi = options.dpi || first.dpi || opened.dpi;
    if (opened.moving && !this.isOneFile)
      ctx.note(
        `"${opened.src.name}": ${I.LABEL[this.kind]} cannot move, so only the first frame was saved. ` +
          'Choose GIF or WebP to keep the animation.',
      );
    if (isSame && this.kind !== opened.kind)
      ctx.note(
        `${I.LABEL[opened.kind]} cannot be saved again here, so the result is ` +
          (this.kind === 'jpeg' ? 'a high quality JPG.' : 'a PNG.'),
        'fact',
      );
  }

  async add(picture) {
    const isFirst = !this.kind;
    if (isFirst) this.start(picture);
    if (!this.isOneFile) {
      if (isFirst || !this.opened.moving) await this.write([picture]);
    } else if (this.kind === 'tiff')
      this.waiting.push(
        await I.finalJob('codecs.tiffPage', [{ ...picture, dpi: I.dotsOf(picture) }], this.ctx),
      );
    else this.waiting.push(picture);
  }

  async finish() {
    if (this.waiting.length) await this.write(this.waiting);
    return this.results;
  }

  get name() {
    const { opened, results, suffix, kind } = this;
    const isNumbered = opened.count > 1 && !opened.moving && !this.isOneFile;
    const number = String(results.length + 1).padStart(String(opened.count).length, '0');
    return opened.src.stem + suffix + (isNumbered ? '-' + number : '') + '.' + DC.ext(kind);
  }

  get encoding() {
    const { opened, options, kind } = this;
    const usual = { jpeg: keptQuality(opened), webp: 90 }[kind];
    const wasLossless = opened.lossless || LOSSLESS_SOURCES.includes(opened.kind);
    return {
      quality: options.quality ?? usual,
      lossless: options.lossless ?? (kind === 'webp' && wasLossless),
      background: options.background,
      loop: opened.loop,
      sizes: options.sizes,
    };
  }

  async write(pictures) {
    const { opened, options, ctx, kind } = this;
    const [first] = pictures;
    const { width, height } = first;
    const note = describeResult(kind, pictures, options, opened.moving);
    const settings = { ...this.encoding, dpi: I.dotsOf(first) || this.dpi };
    const bytes = await I.encodePictures(pictures, kind, settings, ctx);
    const facts = { width, height, dpi: this.dpi };
    const complete = await I.addDetails(bytes, kind, opened, facts, ctx);
    this.results.push({ name: this.name, blob: DC.blob(complete, kind), note, width, height });
    await ctx.tick();
  }
}

/**
 * Saves the edited pictures of one source file. An animation or a multi-page file stays one file when the format
 * can hold it. options: { format, quality, background, lossless, dpi, sizes }.
 *   const writer = I.writer(opened, options, ctx, '-resized');
 *   await writer.add(picture); // for every picture. It cannot be used afterwards. Its own resolution goes first.
 *   return writer.finish(); // the results
 */
I.writer = (opened, options, ctx, suffix = '') => new Writer(opened, options, ctx, suffix);
