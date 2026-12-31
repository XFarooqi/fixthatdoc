// Takes the pictures out of a PDF. Plain JPEG files leave byte for byte. Everything else goes onto a page of its own in a
// second document, which pdf.js then draws at the exact size of the picture. So masks, fax scans, JPEG 2000 and all colour
// spaces come out right.
import { scan } from './content.js';
import { Copier } from './copier.js';
import {
  inherited,
  N,
  nameOf,
  pageContent,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFRawStream,
  PDFRef,
  PDFStream,
  streamBytes,
} from './doc.js';
import { readInlinePicture } from './inline-picture.js';
import { jpegInfo } from './jpeg-info.js';
import { stream } from './overlay.js';
import { filtersOf } from './picture-samples.js';

const DEEPEST = 12; // forms inside of forms
const PLAIN_COLOURS = new Set(['CalGray', 'CalRGB', 'DeviceGray', 'DeviceRGB', 'ICCBased']);

const PROFILE_TAG = new TextEncoder().encode('ICC_PROFILE\0');
const MOST_IN_SEGMENT = 65_000; // bytes of a profile
const LARGEST_PROFILE = 1_200_000;
const [APP0, APP2, START_OF_DATA] = [0xe0, 0xe2, 0xda];

const lengthAt = (jpeg, at) => (jpeg[at] << 8) | jpeg[at + 1];

function hasProfile(jpeg) {
  for (let at = 2; at + 4 < jpeg.length && jpeg[at] === 0xff; at += 2 + lengthAt(jpeg, at + 2)) {
    if (jpeg[at + 1] === APP2) return true;
    if (jpeg[at + 1] === START_OF_DATA) return false;
  }
  return false;
}

/** A PDF keeps the colour profile next to a JPEG. This puts it back inside. */
function withProfile(jpeg, profile) {
  if (!profile || profile.length > LARGEST_PROFILE || hasProfile(jpeg)) return jpeg;
  const start = jpeg[2] === 0xff && jpeg[3] === APP0 ? 4 + lengthAt(jpeg, 4) : 2;
  const count = Math.ceil(profile.length / MOST_IN_SEGMENT);
  const parts = [jpeg.subarray(0, start)];
  for (let i = 0; i < count; i++) {
    const data = profile.subarray(i * MOST_IN_SEGMENT, (i + 1) * MOST_IN_SEGMENT);
    const length = 2 + PROFILE_TAG.length + 2 + data.length;
    parts.push([0xff, APP2, length >> 8, length & 255, ...PROFILE_TAG, i + 1, count], data);
  }
  parts.push(jpeg.subarray(start));
  const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    result.set(part, at);
    at += part.length;
  }
  return result;
}

/** The data of a picture as a JPEG file, or null when a JPEG alone would not look like the picture on the page. */
function plainJpeg(picture) {
  const { dict, contents } = picture;
  if (!(picture instanceof PDFRawStream)) return null;
  if (filtersOf(dict).join() !== 'DCTDecode') return null;
  if (['SMask', 'Mask', 'Decode'].some(key => dict.get(N(key)))) return null;
  if (![1, 3].includes(jpegInfo(contents)?.comps)) return null;
  const space = dict.lookup(N('ColorSpace'));
  const parts = space instanceof PDFArray ? space : null;
  const name = nameOf(space) || nameOf(parts?.lookup(0));
  if (!PLAIN_COLOURS.has(name)) return null;
  return withProfile(contents, name === 'ICCBased' && parts ? streamBytes(parts.lookup(1)) : null);
}

/** Looks for pictures in everything that is drawn on some pages. */
class PictureFinder {
  constructor(document, sheet, smallest) {
    this.context = document.context;
    this.sheet = sheet;
    this.copier = new Copier(document, sheet);
    this.smallest = smallest;
    this.seen = new Set();
    this.list = [];
    this.small = 0;
    this.sheets = 0;
  }

  /** `node` is the dictionary of a page, `page` its number. */
  findOnPage(node, page) {
    const resources = inherited(node, 'Resources');
    this.find(resources, page, 0);
    this.findInline(pageContent(node, { isTolerant: true }), resources, page);
    const annotations = node.lookup(N('Annots'));
    if (!(annotations instanceof PDFArray)) return;
    for (let i = 0; i < annotations.size(); i++) {
      const look = annotations.lookup(i)?.lookup?.(N('AP'))?.lookup?.(N('N'));
      if (look instanceof PDFStream) this.findInForm(look, page, 1);
    }
  }

  find(resources, page, depth) {
    if (depth > DEEPEST || !(resources instanceof PDFDict)) return;
    for (const kind of ['XObject', 'Pattern']) {
      const entries = resources.lookup(N(kind));
      if (!(entries instanceof PDFDict)) continue;
      for (const ref of entries.values()) {
        if (!(ref instanceof PDFRef) || this.seen.has(ref.tag)) continue;
        this.seen.add(ref.tag);
        const object = this.context.lookup(ref);
        if (!(object instanceof PDFStream)) continue;
        if (nameOf(object.dict.lookup(N('Subtype'))) === 'Image') this.add(ref, object, page);
        else this.findInForm(object, page, depth + 1);
      }
    }
  }

  findInForm(form, page, depth) {
    const resources = form.dict.lookup(N('Resources'));
    this.find(resources, page, depth);
    this.findInline(streamBytes(form), resources, page);
  }

  /** Small pictures can stand between the drawing instructions. */
  findInline(instructions, resources, page) {
    if (!instructions) return;
    for (const [operator, , start, end] of scan(instructions)) {
      if (operator !== 'BI') continue;
      const picture = readInlinePicture(this.context, instructions.subarray(start, end), resources);
      picture.dict.set(N('Subtype'), N('Image'));
      this.add(this.context.register(picture), picture, page);
    }
  }

  add(ref, picture, page) {
    const { dict } = picture;
    const [w, h] = ['Width', 'Height'].map(key => dict.lookup(N(key))?.asNumber?.() || 0);
    if (Math.min(w, h) < this.smallest) {
      this.small++;
      return;
    }
    const jpeg = plainJpeg(picture);
    if (jpeg) {
      this.list.push({ page, w, h, jpeg });
      return;
    }
    this.drawOnSheet(ref, dict, w, h);
    const isMasked = dict.get(N('SMask')) || dict.get(N('Mask'));
    const photo = filtersOf(dict).at(-1) === 'DCTDecode' && !isMasked;
    this.list.push({ page, w, h, sheet: this.sheets++, photo });
  }

  drawOnSheet(ref, dict, w, h) {
    const { node } = this.sheet.addPage([w, h]);
    const resources = this.sheet.context.obj({ XObject: { I: this.copier.copy(ref) } });
    const paint = dict.lookup(N('ImageMask'))?.asBoolean?.() ? '0 g ' : ''; // a stencil has no colour of its own
    node.set(N('Resources'), resources);
    node.set(N('Contents'), stream(this.sheet, `${paint}q ${w} 0 0 ${h} 0 0 cm /I Do Q`));
  }
}

/**
 * Returns { list, sheet, small }. Each picture in the list is { page, w, h } with either `jpeg`, a finished file, or `sheet`,
 * its page in the document `sheet`, and `photo`. small: how many were left out because a side is shorter than `min` pixels.
 */
export async function pictures(document, { pages, min = 32 } = {}) {
  const sheet = await PDFDocument.create({ updateMetadata: false });
  const finder = new PictureFinder(document, sheet, min);
  const all = document.getPages();
  for (const page of pages || all.keys()) finder.findOnPage(all[page].node, page);
  const { list, sheets, small } = finder;
  return { list, sheet: sheets ? sheet : null, small };
}
