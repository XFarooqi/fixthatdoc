'use strict';
// Small copies of pictures for the screen, and the sizes of pictures. Where a browser can draw a file, it makes the
// copy, because it needs less time and memory for that than the engine.
const DC = window.DC;
const I = (DC.img ||= {});

const DRAWN_BY_BROWSERS = new Set(['jpeg', 'png', 'webp', 'avif', 'gif', 'bmp', 'ico']);
const PREVIEW_SIZE = 1400; // pixels on the longer side
const THUMBNAIL_SIZE = 120;
const MOST_PREVIEWS = 6; // each one takes about 6 MB

/** The file with the type that its content has, because many files have a wrong ending. */
const blobOf = source => new Blob([source.file], { type: DC.MIME[source.kind] });

/** Width and height of a picture as the browser shows it. The pixels are not decoded for this. */
async function shownSize(blob) {
  const url = URL.createObjectURL(blob);
  const image = new Image();
  try {
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error('The browser cannot read this picture'));
      image.src = url;
    });
    return { width: image.naturalWidth, height: image.naturalHeight };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * A copy of the wanted size, made by the browser. Drawing an <img> would be simpler, but the browser then keeps all of
 * its pixels, 48 MB for a photo of 12 megapixels. A bitmap gives them back when it is closed.
 */
async function drawnByBrowser(blob, { width, height }) {
  const bitmap = await createImageBitmap(blob, {
    resizeWidth: width,
    resizeHeight: height,
    resizeQuality: 'high',
  });
  const canvas = I.copyCanvas(bitmap, width, height); // some browsers ignore the size above
  bitmap.close();
  return canvas;
}

/** The size of a picture that the browser can draw. Null when the engine has to open it. */
async function sizeForBrowser(source) {
  if (!DRAWN_BY_BROWSERS.has(source.kind)) return null;
  const header = await I.headerOf(source);
  // Safari shows a PNG file that asks to be turned as it is, other browsers turn it. The engine always does.
  if (source.kind === 'png' && header?.orientation > 1) return null;
  try {
    const { width, height } = await shownSize(blobOf(source));
    return I.squareSize({ width, height, dpiX: header?.dpiX, dpiY: header?.dpiY });
  } catch {
    return null; // the engine reads some files that a browser refuses, and knows what to say about the others
  }
}

/** An SVG has no pixels, so it is drawn at the wanted size, also when that is larger than its own. */
async function shrinkSvg(source, most) {
  const engine = await I.engine();
  let size;
  try {
    size = engine.dec.svgSize(await source.bytes());
  } catch {
    throw I.unreadable(source);
  }
  const { width } = I.scaled(size, most / Math.max(size.width, size.height));
  const { pics } = await I.open(source, null, { quiet: true, svgWidth: width });
  return { canvas: I.toCanvas(pics[0]), ...size, isVector: true };
}

async function shrink(source, most) {
  const known = await sizeForBrowser(source);
  if (known)
    try {
      const canvas = await drawnByBrowser(blobOf(source), I.within(known, most));
      return { canvas, width: known.width, height: known.height };
    } catch {
      // too large or damaged: the engine tries it
    }
  if (source.kind === 'svg') return shrinkSvg(source, most);
  const { pics, count } = await I.open(source, null, { quiet: true });
  const [full] = pics;
  const { width, height } = full;
  const small = I.within(full, most);
  const isSmaller = small.width < width || small.height < height;
  const picture = isSmaller ? await I.finalJob('resize', [full, small.width, small.height]) : full;
  return { canvas: I.toCanvas(picture), width, height, pages: count };
}

const sizes = new WeakMap(); // DC.Src -> { width, height }, for I.size()

/**
 * A copy of the upright picture that fits into most x most pixels: { canvas, width, height, pages, isVector }, where
 * width and height are the full size, with square dots. pages: how many the file has, when the engine has opened it.
 */
I.shrink = async (source, most) => {
  const small = await shrink(source, most);
  sizes.set(source, { width: small.width, height: small.height });
  return small;
};

/** Width and height of the upright picture in a file. Refuses a file that cannot be opened. */
I.size = async source => {
  if (!sizes.has(source)) {
    const known = await sizeForBrowser(source);
    if (known) sizes.set(source, { width: known.width, height: known.height });
    else await I.shrink(source, THUMBNAIL_SIZE);
  }
  return sizes.get(source);
};

const previews = new Map(); // DC.Src -> promise of a preview, the one used last at the end

/** A copy of a picture for the screen. It is shared, so do not draw on its canvas. */
I.preview = source => {
  const preview = previews.get(source) || I.shrink(source, PREVIEW_SIZE);
  previews.delete(source);
  previews.set(source, preview);
  preview.catch(() => previews.delete(source));
  if (previews.size > MOST_PREVIEWS) previews.delete(previews.keys().next().value);
  return preview;
};

/** The same with its pixels as `pixels`, for editors that work on them. They are read once. */
I.previewWithPixels = async source => {
  const preview = await I.preview(source);
  preview.pixels ||= await I.fromCanvas(preview.canvas);
  return preview;
};

let lastThumbnail = Promise.resolve();
const thumbnailForOthers = DC.thumb;

/** A small canvas for the file list. One is made at a time, so that long lists do not slow down the page. */
DC.thumb = async source => {
  if (!DC.IMAGES.includes(source.kind)) return thumbnailForOthers?.(source);
  const thumbnail = lastThumbnail.then(async () => {
    const { canvas } = await (previews.get(source) || I.shrink(source, THUMBNAIL_SIZE));
    const { width, height } = I.within(canvas, THUMBNAIL_SIZE);
    return I.copyCanvas(canvas, width, height);
  });
  lastThumbnail = thumbnail.catch(() => {});
  return thumbnail;
};
