'use strict';
// Pages as pictures, for previews and for results.
const DC = window.DC;
const { el, UserError } = DC;
const P = (DC.pdf ||= {});

const IOS =
  /iP(hone|ad|od)/.test(navigator.userAgent) ||
  (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform));

const MAX_AREA = IOS ? 16e6 : 120e6;

/** Draw one page. { dpi } or { maxSide }. canvas.dpi tells the real value: very large pages are limited to what the device can draw.
 *  Pass signal for exports: Stop then works at once, drawing goes on when the tab is hidden, and the canvas is checked. */
P.canvas = async (doc, i, { dpi, maxSide, background = '#ffffff', signal, forms = true } = {}) => {
  if (signal) DC.checkCanvas();
  const { lib } = await P.pdfjs();
  const page = await P.getPage(doc, i);
  const v1 = page.getViewport({ scale: 1 });
  let s = maxSide ? maxSide / Math.max(v1.width, v1.height) : (dpi || 96) / 72;
  s = Math.min(
    s,
    14000 / Math.max(v1.width, v1.height),
    Math.sqrt(MAX_AREA / (v1.width * v1.height)),
  );
  const vp = page.getViewport({ scale: s });
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(vp.width));
  c.height = Math.max(1, Math.round(vp.height));
  // Not with { alpha: false }: browsers then smooth small text with coloured edges, which end up in the result.
  if (!c.getContext('2d') || (signal && !keepsPixels(c))) {
    P.free(c);
    throw new UserError(NO_MEMORY);
  }
  if (signal) P.steady.hold();
  try {
    const task = page.render({
      canvas: c,
      viewport: vp,
      background: background === 'transparent' ? 'rgba(0,0,0,0)' : background,
      annotationMode: forms ? lib.AnnotationMode.ENABLE : lib.AnnotationMode.DISABLE,
    });
    const stop = () => task.cancel();
    if (signal) {
      if (signal.aborted) stop();
      signal.addEventListener('abort', stop, { once: true });
    }
    try {
      await task.promise;
    } catch (e) {
      P.free(c);
      if (e.name === 'RenderingCancelledException') throw new DC.Cancelled();
      throw e;
    } finally {
      if (signal) signal.removeEventListener('abort', stop);
    }
  } finally {
    if (signal) P.steady.release();
  }
  c.dpi = s * 72;
  page.cleanup();
  return c;
};

const NO_MEMORY =
  'Your device has no memory left for a picture of this size. Close other tabs, or choose a lower resolution where there is a choice.';

/** Browsers do not say when a canvas is too large for them: it takes every drawing and stays empty. */
function keepsPixels(canvas) {
  const context = canvas.getContext('2d');
  const corner = [canvas.width - 1, canvas.height - 1, 1, 1];
  context.fillRect(...corner);
  // Read through a second one: a canvas that is read more than once gets slower in some browsers.
  const reader = el('canvas', { width: 1, height: 1 }).getContext('2d');
  reader.drawImage(canvas, ...corner, 0, 0, 1, 1);
  context.clearRect(...corner);
  return reader.getImageData(0, 0, 1, 1).data[3] > 0;
}

/** A canvas as JPEG bytes. A few browsers cannot write JPEG; there the image engine does it, which takes longer. */
P.jpeg = async (canvas, quality = 0.8) => {
  let blob;
  try {
    blob = await DC.canvasBlob(canvas, 'jpeg', quality);
  } catch (error) {
    if (!(error instanceof UserError)) throw error;
    blob = await DC.img.encode(canvas, 'jpeg', { quality: quality * 100, background: '#ffffff' });
  }
  return new Uint8Array(await blob.arrayBuffer());
};

/**
 * Turn these pages into pictures of themselves. Links stay; text, vectors and form fields on them are gone.
 * boxes: [{ page, x, y, w, h }], fractions of the page as it is shown. They are black in the picture. Returns new bytes.
 */
P.rasterise = async (
  bytes,
  pages,
  { dpi = 200, quality = 0.82, gray = false, boxes = [] } = {},
  ctx,
  tell = () => {},
) => {
  const doc = await P.view(bytes);
  const items = [];
  let low = 0;
  try {
    for (const i of pages) {
      const c = await P.canvas(doc, i, { dpi, signal: ctx.signal });
      if (c.dpi < dpi * 0.98) low = low ? Math.min(low, c.dpi) : c.dpi;
      if (gray) grey(c);
      for (const box of boxes) if (box.page === i) blacken(c, box);
      items.push({ page: i, w: c.width, h: c.height, jpeg: await P.jpeg(c, quality) });
      P.free(c);
      tell(items.length / pages.length);
      await ctx.tick();
    }
  } finally {
    P.close(doc);
  }
  if (low)
    ctx.note(
      `Some pages are too large for ${dpi} dpi on this device and were drawn at ${Math.round(
        low,
      )} dpi.`,
    );
  return (
    await P.engine(
      'edit',
      { bytes, steps: [{ op: 'picture', items }] },
      null,
      P.job(
        ctx,
        items.map(p => p.jpeg),
      ),
    )
  ).bytes;
};

/**
 * A redacted page must not depend on what its own instructions do to the canvas, so the box is written into the pixels
 * and looked at again. putImageData() ignores every setting that may be left from drawing the page.
 */
function blacken(canvas, { page, x, y, w, h }) {
  const left = Math.max(0, Math.floor(x * canvas.width));
  const top = Math.max(0, Math.floor(y * canvas.height));
  const width = Math.min(canvas.width, Math.ceil((x + w) * canvas.width)) - left;
  const height = Math.min(canvas.height, Math.ceil((y + h) * canvas.height)) - top;
  if (width <= 0 || height <= 0) return;
  const pen = canvas.getContext('2d');
  const black = pen.createImageData(width, height);
  new Uint32Array(black.data.buffer).fill(0xff000000); // red, green and blue are 0
  pen.putImageData(black, left, top);
  const seen = new Uint32Array(pen.getImageData(left, top, width, height).data.buffer);
  if (seen.every(pixel => pixel === 0xff000000)) return;
  P.free(canvas);
  throw new UserError(
    `A box could not be drawn on page ${
      page + 1
    }, so no file was made. Close other tabs and programs, and try again.`,
  );
}

/** For previews, which can do without. What ends up in a file calls DC.checkCanvas() itself and stops there. */
P.canReadPixels = () => {
  try {
    DC.checkCanvas();
    return true;
  } catch {
    return false;
  }
};

function grey(c) {
  const g = c.getContext('2d');
  const m = g.getImageData(0, 0, c.width, c.height);
  const d = m.data;
  for (let i = 0; i < d.length; i += 4)
    d[i] = d[i + 1] = d[i + 2] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  g.putImageData(m, 0, 0);
}

P.free = c => {
  if (c && c.getContext) c.width = c.height = 0;
}; // Safari frees canvas memory only this way

P.turned = (c, deg) => {
  deg = ((deg % 360) + 360) % 360;
  if (!deg) return c;
  const s = deg % 180;
  const r = el('canvas', { width: s ? c.height : c.width, height: s ? c.width : c.height });
  const g = r.getContext('2d');
  g.translate(r.width / 2, r.height / 2);
  g.rotate((deg * Math.PI) / 180);
  g.drawImage(c, -c.width / 2, -c.height / 2);
  P.free(c);
  return r;
};
