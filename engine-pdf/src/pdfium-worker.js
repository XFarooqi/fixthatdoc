// PDFium (BSD/Apache, @embedpdf/pdfium MIT) reads pages for the redaction: where every letter stands, what is
// still there afterwards, and whether the rest of the page still looks the same. It never writes a file.
// Loaded only when needed.
import { init } from '@embedpdf/pdfium';
import { grown } from './boxes.js';
import { finder, leftoverFinder } from './match.js';
import { PageReader, TEXT, boxesOf, objectsOn } from './page-letters.js';
import { serve } from './serve.js';

let pdfium;
let memory;

const allocate = size => memory.wasmExports.malloc(size);
const free = pointer => memory.wasmExports.free(pointer);

function open(bytes) {
  const pointer = allocate(bytes.length);
  memory.HEAPU8.set(bytes, pointer);
  const handle = pdfium.FPDF_LoadMemDocument(pointer, bytes.length, '');
  if (!handle) {
    free(pointer);
    throw Object.assign(new Error('PDFium error ' + pdfium.FPDF_GetLastError()), {
      name: 'Damaged',
    });
  }
  return {
    handle,
    count: pdfium.FPDF_GetPageCount(handle),
    /** Lends a page to a function and closes it again. */
    withPage(index, use) {
      const page = pdfium.FPDF_LoadPage(handle, index);
      if (!page)
        throw Object.assign(new Error('page ' + (index + 1) + ' is damaged'), { name: 'Damaged' });
      try {
        return use(page);
      } finally {
        pdfium.FPDF_ClosePage(page);
      }
    },
    close() {
      pdfium.FPDF_CloseDocument(handle);
      free(pointer);
    },
  };
}

function withFile(bytes, use) {
  const file = open(bytes);
  try {
    return use(file);
  } finally {
    file.close();
  }
}

const ops = {
  async init({ wasm }) {
    pdfium = await init({ wasmBinary: wasm, printErr: text => console.debug(text) });
    pdfium.PDFiumExt_Init();
    memory = pdfium.pdfium;
    return true;
  },

  /**
   * Every place of some words. words: [{ text, matchCase, whole }].
   * hits: [{ page, rects }], one box for each line of a match. empty: pages without any letters, probably scans.
   * unknown: pages with letters whose meaning the file does not tell.
   */
  find({ bytes, words }, tell) {
    const finders = words.map(({ text, ...options }) => finder(text, options));
    const result = { hits: [], matches: 0, empty: [], unknown: [] };
    withFile(bytes, file => {
      for (let page = 0; page < file.count; page++) {
        const reader = file.withPage(page, handle => new PageReader(pdfium, handle));
        const matches = finders.flatMap(find => reader.search(find));
        const rects = matches.flatMap(({ letters }) => boxesOf(letters));
        if (rects.length) result.hits.push({ page, rects });
        result.matches += matches.length;
        if (!reader.glyphs.some(({ text }) => text.trim())) result.empty.push(page);
        if (reader.hasUnknownText) result.unknown.push(page);
        tell((page + 1) / file.count);
      }
    });
    return result;
  },

  /**
   * What the engine needs to cut pages. marks: [{ page, rects }].
   * letters: six numbers for each letter, its origin (x, y) and the box of its ink. texts: what is under the boxes.
   * touched: letters that a box covers only partly.
   */
  letters({ bytes, marks }) {
    return withFile(bytes, file =>
      marks.map(({ page, rects }) => {
        const reader = file.withPage(page, handle => new PageReader(pdfium, handle));
        const letters = reader.glyphs.filter(({ isAdded }) => !isAdded);
        return {
          page,
          letters: Float64Array.from(letters.flatMap(({ origin, box }) => [...origin, ...box])),
          texts: reader.textsUnder(rects),
          touched: reader.lettersTouched(rects),
          hasUnknownText: reader.hasUnknownText,
        };
      }),
    );
  },

  /**
   * Compares the pages before and after the cut. pages: [{ page, rects, gone }]; gone are the boxes of all that
   * was taken out. Returns the pages with letters left under a box, and the pages that look different elsewhere or
   * do not show their boxes. The boxes are drawn last, so without them the page was not drawn to its end.
   */
  compare({ before, after, pages }, tell) {
    const result = { left: [], changed: [] };
    withFile(before, old =>
      withFile(after, now => {
        pages.forEach(({ page, rects, gone }, done) => {
          const reader = now.withPage(page, handle => new PageReader(pdfium, handle));
          if (reader.lettersUnder(rects).length) result.left.push(page);
          const places = [...rects, ...gone];
          const pictures = [old, now].map(file =>
            file.withPage(page, handle => draw(handle, places)),
          );
          const isBlack = now.withPage(page, handle => showsBoxes(handle, pictures[1], rects));
          if (!isBlack || differs(...pictures)) result.changed.push(page);
          tell((done + 1) / pages.length);
        });
      }),
    );
    return result;
  },

  /** Which of some pages have text that nobody can see. */
  unseen({ bytes, pages }, tell) {
    return withFile(bytes, file =>
      pages.filter((page, done) => {
        const isFound = file.withPage(page, hasUnseenText);
        tell((done + 1) / pages.length);
        return isFound;
      }),
    );
  },

  /** Where a removed text still stands on the pages. needles: see leftoverFinder. Returns [{ page, texts }]. */
  leftovers({ bytes, needles }, tell) {
    const find = leftoverFinder(needles, { onlyNames: true });
    const hits = [];
    withFile(bytes, file => {
      for (let page = 0; page < file.count; page++) {
        const reader = file.withPage(page, handle => new PageReader(pdfium, handle));
        const texts = reader.search(find).map(({ text }) => text.replace(/\s+/g, ' ').trim());
        if (texts.length) hits.push({ page, texts: [...new Set(texts)] });
        tell((page + 1) / file.count);
      }
    });
    return hits;
  },

  /** How often some words stand on each page. keys: see singleWords. Returns a Map from page to count for each. */
  count({ bytes, keys }, tell) {
    const counts = new Map(keys.map(key => [key, new Map()]));
    withFile(bytes, file => {
      for (let page = 0; page < file.count; page++) {
        const reader = file.withPage(page, handle => new PageReader(pdfium, handle));
        for (const [key, count] of reader.countWords()) counts.get(key)?.set(page, count);
        tell((page + 1) / file.count);
      }
    });
    return keys.map(key => counts.get(key));
  },

  /** The samples of pictures that qpdf cannot unpack. Each page of the file holds one picture. */
  samples({ bytes }) {
    return withFile(bytes, file =>
      Array.from({ length: file.count }, (_, page) => file.withPage(page, samplesOn)),
    );
  },
};

/* ---------- pictures of pages ---------- */

const LONGEST_SIDE = 1200; // pixels
const BGRX = 3; // PDFium's name for four bytes a pixel
const TOLERANCE = 48; // of 255. JPEG pictures that were packed again differ a little
const FORGIVEN = 12; // pixels

/** Width and height of the picture of a page. */
function pictureSize(page) {
  const size = [pdfium.FPDF_GetPageWidthF(page), pdfium.FPDF_GetPageHeightF(page)];
  const scale = LONGEST_SIDE / Math.max(...size);
  return size.map(length => Math.max(1, Math.round(length * scale)));
}

/** Draws a page without comments. */
function pictureOf(page) {
  const [width, height] = pictureSize(page);
  const pointer = allocate(width * height * 4);
  const bitmap = pdfium.FPDFBitmap_CreateEx(width, height, BGRX, pointer, width * 4);
  pdfium.FPDFBitmap_FillRect(bitmap, 0, 0, width, height, 0xffffffff);
  pdfium.FPDF_RenderPageBitmap(bitmap, page, 0, 0, width, height, 0, 0);
  const pixels = memory.HEAPU8.slice(pointer, pointer + width * height * 4);
  pdfium.FPDFBitmap_Destroy(bitmap);
  free(pointer);
  return { width, height, pixels };
}

/** The same. ignored: 1 for every pixel in some places, which may differ. */
function draw(page, places) {
  const { width, height, pixels } = pictureOf(page);
  const ignored = new Uint8Array(width * height);
  for (const place of places) {
    const [left, top, right, bottom] = onPicture(page, width, height, grown(place, 1));
    for (let y = Math.max(0, top - 2); y < Math.min(height, bottom + 2); y++)
      ignored.fill(1, y * width + Math.max(0, left - 2), y * width + Math.min(width, right + 2));
  }
  return { width, height, pixels, ignored };
}

function onPicture(page, width, height, [x0, y0, x1, y1]) {
  const at = allocate(8);
  const points = [
    [x0, y0],
    [x1, y1],
  ].map(([x, y]) => {
    pdfium.FPDF_PageToDevice(page, 0, 0, width, height, 0, x, y, at, at + 4);
    return [memory.HEAP32[at >> 2], memory.HEAP32[(at >> 2) + 1]];
  });
  free(at);
  const [xs, ys] = [0, 1].map(i => points.map(point => point[i]));
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

const FEW = 3; // letters. A line through a single sign hides nothing worth a warning

/**
 * Has a page letters that nobody can see, such as the text layer of a scan? Most programs write them as invisible. Others
 * make them transparent or draw the picture of the page over them, as people do with a black bar over a name. Those
 * change nothing on the page, but in black and alone they can be seen. Letters that cannot be seen even then do not
 * count: PDFium may not have their font.
 */
function hasUnseenText(page) {
  const { glyphs } = new PageReader(pdfium, page);
  const letters = glyphs.filter(({ text, isAdded }) => !isAdded && /[\p{L}\p{N}]/u.test(text));
  const [width, height] = pictureSize(page);
  const placed = letters.map(({ box, isInvisible }) => {
    const [left, top, right, bottom] = onPicture(page, width, height, box);
    const across = [Math.max(0, left - 1), Math.min(width, right + 1)];
    return { isInvisible, across, down: [Math.max(0, top - 1), Math.min(height, bottom + 1)] };
  });
  const isOnPage = ({ across, down }) => across[0] < across[1] && down[0] < down[1];
  const invisible = placed.filter(letter => letter.isInvisible && isOnPage(letter)).length;
  if (invisible >= FEW) return true;
  if (placed.length < FEW) return false;

  const objects = objectsOn(pdfium, page);
  const pictureWith = isShown => {
    for (const { object, kind } of objects) pdfium.FPDFPageObj_SetIsActive(object, isShown(kind));
    return pictureOf(page);
  };
  const whole = pictureOf(page);
  const withoutText = pictureWith(kind => kind !== TEXT);
  for (const { object, kind } of objects) {
    if (kind !== TEXT) continue;
    pdfium.FPDFPageObj_SetFillColor(object, 0, 0, 0, 255);
    pdfium.FPDFPageObj_SetStrokeColor(object, 0, 0, 0, 255);
  }
  const onlyText = pictureWith(kind => kind === TEXT);
  const empty = pictureWith(() => false);
  const isCovered = letter =>
    !isDifferent(whole, withoutText, letter) && isDifferent(onlyText, empty, letter);
  return invisible + placed.filter(isCovered).length >= FEW;
}

/** Do two pictures of a page differ in a place? */
function isDifferent(one, other, { across, down }) {
  for (let y = down[0]; y < down[1]; y++)
    for (let at = (y * one.width + across[0]) * 4; at < (y * one.width + across[1]) * 4; at++)
      if (one.pixels[at] !== other.pixels[at]) return true;
  return false;
}

const DARK = 48; // of 255
const HALF_DARK = 160; // a box that is thinner than a pixel is only gray

/** Is every box black? The pixels at its edges can be gray. */
function showsBoxes(page, { width, height, pixels }, rects) {
  const isDark = (x, y, most) =>
    [0, 1, 2].every(color => pixels[(y * width + x) * 4 + color] <= most);
  const range = (from, to) => Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i);
  return rects.every(rect => {
    const [left, top, right, bottom] = onPicture(page, width, height, rect);
    const [x0, x1] = [Math.max(0, left), Math.min(width, right + 1)];
    const [y0, y1] = [Math.max(0, top), Math.min(height, bottom + 1)];
    const columns = range(x0 + 2, x1 - 2);
    const rows = range(y0 + 2, y1 - 2);
    if (columns.length && rows.length)
      return rows.every(y => columns.every(x => isDark(x, y, DARK)));
    const all = range(y0, y1).flatMap(y => range(x0, x1).map(x => [x, y]));
    return !all.length || all.some(([x, y]) => isDark(x, y, HALF_DARK));
  });
}

/**
 * A pixel counts as the same when its colour lies among those of its neighbours in the other picture, because
 * edges move by a fraction of a pixel when numbers are rounded.
 */
function differs(before, after) {
  const { width, height, ignored } = before;
  if (width !== after.width || height !== after.height) return true;
  let count = 0;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      if (ignored[y * width + x]) continue;
      const at = (y * width + x) * 4;
      for (let color = 0; color < 3; color++) {
        const value = after.pixels[at + color];
        if (value === before.pixels[at + color]) continue;
        const [least, most] = rangeAround(before, x, y, color);
        if (value >= least - TOLERANCE && value <= most + TOLERANCE) continue;
        count++;
        break;
      }
      if (count > FORGIVEN) return true;
    }
  return false;
}

function rangeAround({ width, height, pixels }, x, y, color) {
  let least = 255;
  let most = 0;
  for (let j = Math.max(0, y - 1); j <= Math.min(height - 1, y + 1); j++)
    for (let i = Math.max(0, x - 1); i <= Math.min(width - 1, x + 1); i++) {
      const value = pixels[(j * width + i) * 4 + color];
      least = Math.min(least, value);
      most = Math.max(most, value);
    }
  return [least, most];
}

const GRAY = 1; // PDFium's name for one byte a pixel; the others have blue, green, red and then something

function samplesOn(page) {
  const object = pdfium.FPDFPage_GetObject(page, 0);
  const bitmap = object && pdfium.FPDFImageObj_GetBitmap(object);
  if (!bitmap) return { failed: true };
  const [width, height, stride] = ['Width', 'Height', 'Stride'].map(name =>
    pdfium['FPDFBitmap_Get' + name](bitmap),
  );
  const format = pdfium.FPDFBitmap_GetFormat(bitmap);
  const step = { [GRAY]: 1, 2: 3 }[format] || 4;
  const comps = format === GRAY ? 1 : 3;
  const start = pdfium.FPDFBitmap_GetBuffer(bitmap);
  const data = new Uint8Array(width * height * comps);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      for (let color = 0; color < comps; color++)
        data[(y * width + x) * comps + color] =
          memory.HEAPU8[start + y * stride + x * step + (comps - 1 - color)];
  pdfium.FPDFBitmap_Destroy(bitmap);
  return { width, height, comps, data };
}

serve(ops);
