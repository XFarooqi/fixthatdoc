'use strict';
// Canvases, and drawing on pictures. A canvas is only used where the browser has to draw or read something,
// because it damages half-transparent pixels and has a limited size.
const DC = window.DC;
const I = (DC.img ||= {});

// Drawing on a picture goes through canvases of this size at most. Firefox 115 has none that are wider than 32767.
const MOST_PIXELS = 4e6;
const MOST_WIDTH = 16384;
const LOWEST_BAND = 64;

/** A new canvas. Browsers can only draw one that has at least one pixel. */
I.canvas = (width, height) => {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
};

/** The size times `scale` in whole pixels, of which there is one at least. */
I.scaled = ({ width, height }, scale) => ({
  width: Math.max(1, Math.round(width * scale)),
  height: Math.max(1, Math.round(height * scale)),
});

/** The size of something after it was made to fit into most x most pixels. It is never enlarged. */
I.within = (size, most) => I.scaled(size, Math.min(1, most / Math.max(size.width, size.height)));

/** Gives the memory of a canvas back now. Safari has little for all of them together. */
I.free = canvas => {
  if (canvas?.getContext) canvas.width = canvas.height = 0;
};

/** A new canvas with the content of another one, at another size if one is given. */
I.copyCanvas = (source, width = source.width, height = source.height) => {
  const canvas = I.canvas(width, height);
  const pen = canvas.getContext('2d');
  pen.imageSmoothingQuality = 'high';
  pen.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
};

/** The number of the first pixel that is not clear, or -1. */
const firstVisible = data => {
  for (let i = 3; i < data.length; i += 4) if (data[i]) return (i - 3) / 4;
  return -1;
};

/** A picture on a canvas of its own. A browser may leave one that is too large for the device empty, without a word. */
I.toCanvas = ({ data, width, height }) => {
  const canvas = I.canvas(width, height);
  const pen = canvas.getContext('2d');
  const visible = firstVisible(data);
  const [x, y] = [visible % width, Math.floor(visible / width)];
  let isDrawn = false;
  try {
    pen.putImageData(new ImageData(data, width, height), 0, 0);
    isDrawn = visible < 0 || pen.getImageData(x, y, 1, 1).data[3] > 0;
  } catch {
    // too large for this device
  }
  if (isDrawn) return canvas;
  I.free(canvas);
  throw new DC.UserError(
    `This picture is too large for your device to draw (${width} x ${height} pixels). ` +
      'Make it smaller first with Resize image.',
  );
};

I.fromCanvas = async canvas => {
  DC.checkCanvas();
  const engine = await I.engine();
  return engine.dec.readPixels(canvas, canvas.width, canvas.height);
};

/**
 * Draws on a picture, part by part, and returns the same picture. paint(pen, width, height) is called for every
 * part. Only the drawing goes through a canvas, so the photo itself keeps every bit and any size works.
 */
I.drawOver = async (picture, paint, ctx) => {
  DC.checkCanvas();
  const { ops } = await I.engine();
  const { width, height } = picture;
  const partWidth = Math.min(width, MOST_WIDTH);
  const partHeight = Math.min(height, Math.max(LOWEST_BAND, Math.floor(MOST_PIXELS / partWidth)));
  const part = I.canvas(partWidth, partHeight);
  const pen = part.getContext('2d', { willReadFrequently: true });
  try {
    for (let y = 0; y < height; y += partHeight) {
      for (let x = 0; x < width; x += partWidth) {
        pen.setTransform(1, 0, 0, 1, 0, 0);
        pen.clearRect(0, 0, partWidth, partHeight);
        pen.save();
        pen.translate(-x, -y);
        paint(pen, width, height);
        pen.restore();
        const [wide, high] = [Math.min(partWidth, width - x), Math.min(partHeight, height - y)];
        ops.composite(picture, pen.getImageData(0, 0, wide, high), x, y);
      }
      await ctx?.tick();
    }
  } finally {
    I.free(part);
  }
  return picture;
};

/** "#ff8000" as [red, green, blue]. */
I.rgb = color => {
  const [, ...parts] = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color || '') || [];
  if (!parts.length) throw new DC.UserError(`"${color}" is not a colour.`);
  return parts.map(part => parseInt(part, 16));
};

/** The same for a border or a background that nothing shows through: [red, green, blue, 255]. */
I.rgba = color => [...I.rgb(color), 255];

I.hasAlpha = ({ data }) => {
  for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return true;
  return false;
};
