// Pictures of a page as files: those inside the PDF, and the page itself without its text.

/** pdf.js delivers fonts and pictures when it has them. What is broken never comes. */
const LONGEST_WAIT = 8000;
const LONGEST_DRAWING = 20000;

/** A font or picture of the page. pdf.js can hand out the list of operators before it has them. */
export function arrival(page, id) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(id + ' did not arrive')), LONGEST_WAIT);
    (id.startsWith('g_') ? page.commonObjs : page.objs).get(id, object => {
      clearTimeout(timer);
      resolve(object);
    });
  });
}

function newCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

/** Gives the memory back at once. Safari otherwise keeps it until it runs out. */
function release(canvas) {
  canvas.width = canvas.height = 0;
}

async function fileOf(canvas, mime, quality) {
  const blob = await new Promise(resolve => canvas.toBlob(resolve, mime, quality));
  if (!blob) throw new Error('no memory for this picture');
  // The browser gives PNG for every format it cannot write.
  return { data: new Uint8Array(await blob.arrayBuffer()), mime: blob.type || mime };
}

/** The pixels of a picture as pdf.js stores them, as red, green, blue and alpha. */
function pixelsOf({ data, kind, width, height }) {
  const pixels = new ImageData(width, height);
  const target = pixels.data;
  const isWithAlpha = kind === 3 || data.length === target.length;
  if (isWithAlpha) {
    target.set(data.subarray(0, target.length));
    return pixels;
  }
  if (kind === 1) {
    const whole = new Uint32Array(target.buffer);
    const rowLength = (width + 7) >> 3; // one bit for each pixel
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const isLight = (data[y * rowLength + (x >> 3)] >> (7 - (x & 7))) & 1;
        whole[y * width + x] = isLight ? 0xffffffff : 0xff000000;
      }
    return pixels;
  }
  for (let from = 0, at = 0; at < target.length; from += 3, at += 4) {
    target[at] = data[from];
    target[at + 1] = data[from + 1];
    target[at + 2] = data[from + 2];
    target[at + 3] = 255;
  }
  return pixels;
}

function drawn(image) {
  const canvas = newCanvas(image.width, image.height);
  const context = canvas.getContext('2d');
  if (image.bitmap) context.drawImage(image.bitmap, 0, 0);
  else context.putImageData(pixelsOf(image), 0, 0);
  return canvas;
}

/**
 * The canvas as the page shows it. `matrix` puts the picture on the page: pictures stand upside down in the units of a PDF, so
 * [w, 0, 0, -h] is the usual case. Only quarter turns and mirrors are done, because they change no pixel.
 */
function turned(canvas, [a, b, c, d]) {
  const isOnItsSide = Math.abs(b) > Math.abs(a);
  const { width, height } = canvas;
  // where the right and the lower edge of the picture point to: 1 is right or down, -1 is left or up
  const [across, down] = isOnItsSide
    ? [Math.sign(b), -Math.sign(c)]
    : [Math.sign(a), -Math.sign(d)];
  if (!isOnItsSide && across === 1 && down === 1) return canvas;
  const result = isOnItsSide ? newCanvas(height, width) : newCanvas(width, height);
  const context = result.getContext('2d');
  const startAcross = across < 0 ? width : 0;
  const startDown = down < 0 ? height : 0;
  if (isOnItsSide) context.setTransform(0, across, down, 0, startDown, startAcross);
  else context.setTransform(across, 0, 0, down, startAcross, startDown);
  context.drawImage(canvas, 0, 0);
  release(canvas);
  return result;
}

const ROWS_AT_ONCE = 512;

/** The alpha values of a picture, or null when no pixel lets the ground through. */
function alphaOf(canvas) {
  const { width, height } = canvas;
  const context = canvas.getContext('2d');
  let alpha = null;
  for (let top = 0; top < height; top += ROWS_AT_ONCE) {
    const rows = Math.min(ROWS_AT_ONCE, height - top);
    const { data } = context.getImageData(0, top, width, rows);
    for (let at = 3; at < data.length; at += 4) {
      if (!alpha && data[at] >= 250) continue;
      alpha ??= new Uint8Array(width * height).fill(255);
      alpha[top * width + (at >> 2)] = data[at];
    }
  }
  return alpha;
}

/** Below this number of pixels a PNG is small enough, and it keeps every pixel. */
const SMALL = 60000;

/**
 * A picture of the page as a file: { data, mime, isSolid }. isSolid(u, v) tells whether the picture hides what lies under the
 * point, with u and v from 0 to 1.
 */
export async function pictureFile(image, matrix) {
  if (!image?.width || !image.height) return null;
  const canvas = turned(drawn(image), matrix);
  const { width, height } = canvas;
  try {
    const alpha = alphaOf(canvas);
    const mime = alpha || width * height < SMALL ? 'image/png' : 'image/jpeg';
    const file = await fileOf(canvas, mime, 0.9);
    const index = (share, count) => Math.min(count - 1, Math.max(0, Math.floor(share * count)));
    const isSolid = (u, v) => !alpha || alpha[index(v, height) * width + index(u, width)] > 200;
    return { ...file, isSolid };
  } finally {
    release(canvas);
  }
}

const FEW_COLORS = 300;
const WHITE = 0xffffff;

/** What the canvas shows: is it empty paper, and does it have few colours, as drawings do? */
function lookOf(canvas) {
  const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
  const pixels = new Uint32Array(data.buffer);
  const isBlank = pixels.every(pixel => (pixel & WHITE) === WHITE);
  const colors = new Set();
  for (let at = 0; at < pixels.length && colors.size < FEW_COLORS; at += 5) colors.add(pixels[at]);
  return { isBlank, hasFewColors: colors.size < FEW_COLORS };
}

/** Draws the page without its text. False when that takes too long. */
async function drawWithoutText(pdfjs, page, canvas, viewport) {
  const { OPS } = pdfjs;
  const isText = new Set([
    OPS.showText,
    OPS.showSpacedText,
    OPS.nextLineShowText,
    OPS.nextLineSetSpacingShowText,
  ]);
  const known = await page.getOperatorList();
  let operators; // pdf.js draws from a list of its own, which can differ from the one above
  const operationsFilter = i => {
    operators ||=
      [...page._intentStates.values()].find(state => state.renderTasks?.size)?.operatorList ||
      known;
    return !isText.has(operators.fnArray[i]);
  };
  const task = page.render({ canvas, viewport, operationsFilter });
  let timer;
  const tooLate = new Promise(resolve => {
    timer = setTimeout(() => resolve(false), LONGEST_DRAWING);
  });
  const isDone = await Promise.race([task.promise.then(() => true), tooLate]);
  clearTimeout(timer);
  if (!isDone) {
    task.promise.catch(() => {}); // it reports that it was cancelled
    task.cancel();
  }
  return isDone;
}

/**
 * Everything on a page except its text, as a picture for the ground of a slide: { data, mime }. Null when there is nothing
 * else on the page, false when it could not be drawn in time. `rotation`: how the page is turned when it is read.
 */
export async function pageWithoutText(pdfjs, page, rotation) {
  const viewport = page.getViewport({ scale: 2, rotation });
  const canvas = newCanvas(viewport.width, viewport.height);
  try {
    if (!(await drawWithoutText(pdfjs, page, canvas, viewport))) return false;
    const { isBlank, hasFewColors } = lookOf(canvas);
    return isBlank ? null : await fileOf(canvas, hasFewColors ? 'image/png' : 'image/jpeg', 0.88);
  } finally {
    release(canvas);
  }
}
