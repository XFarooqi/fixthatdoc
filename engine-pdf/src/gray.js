// A document in shades of grey. Text stays text and lines stay lines: only the colours in the instructions, the pictures, the
// gradients and the comments are replaced. Pages with something whose shades are not known are named, so that the caller can
// turn just those into grey pictures.
import {
  inherited,
  N,
  nameOf,
  numbers,
  pageContent,
  PDFArray,
  PDFDict,
  PDFHexString,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
  streamBytes,
} from './doc.js';
import { pdfFunction, Unsupported } from './functions.js';
import { grayContent, SHADED_PATTERN } from './gray-content.js';
import { grayPicture } from './gray-pictures.js';
import { graySpace, shadeOf, written } from './gray-spaces.js';
import { readInlinePicture, writeInlinePicture } from './inline-picture.js';

const STEPS_OF_A_GRADIENT = 256;
const DEEPEST = 32; // form fields below other form fields
const STENCIL = 2; // a pattern without colours of its own
/** In this kind of gradient the colour depends on two numbers (ISO 32000-1, table 78). */
const AREA = 1;

const isDrawing = object => object instanceof PDFStream;

/** Colours are mixed in a space that a file can choose. Greys that are mixed as inks would get another shade. */
function removeMixingSpace(dict) {
  const group = dict.lookup(N('Group'));
  if (group instanceof PDFDict) group.delete(N('CS'));
}

class GrayDocument {
  constructor(document, qpdf) {
    this.document = document;
    this.context = document.context;
    this.qpdf = qpdf;
    this.errors = new Map(); // what was converted already -> null, or why that was not possible
    this.pictures = 0;
  }

  /**
   * Converts an entry of a list or a dictionary once, because pages share fonts, forms and pictures. What failed fails for
   * every page that uses it.
   */
  once(entry, convert) {
    if (!this.errors.has(entry)) {
      this.errors.set(entry, null); // before the work: a form can contain itself
      try {
        convert();
      } catch (error) {
        this.errors.set(entry, error);
      }
    }
    const error = this.errors.get(entry);
    if (error) throw error;
  }

  /** The grey instructions of a page or a form. What they use from the resources is converted on the way. */
  instructions(bytes, resources) {
    const grayPictureBetween = part => {
      const picture = readInlinePicture(this.context, part, resources);
      const gray = grayPicture(this.context, this.qpdf, picture);
      if (!gray) return null;
      this.pictures++;
      return writeInlinePicture(this.context, gray);
    };
    const content = grayContent(bytes, resources, grayPictureBetween);
    if (content.hasShadedPattern)
      resources
        .lookup(N('ColorSpace'))
        .set(N(SHADED_PATTERN), this.context.obj(['Pattern', 'DeviceGray']));
    for (const [kind, names] of Object.entries(content.used)) {
      const list = resources?.lookup(N(kind));
      if (!(list instanceof PDFDict)) continue;
      for (const name of names) {
        const entry = list.get(N(name));
        const object = list.lookup(N(name));
        if (object instanceof PDFDict || isDrawing(object))
          this.once(entry, () => this.resource(kind, object, entry, resources));
      }
    }
    return content.bytes;
  }

  resource(kind, object, entry, resources) {
    if (kind === 'ExtGState') this.font(object.lookup(N('Font'))?.lookup?.(0), resources);
    else if (kind === 'Font') this.font(object, resources);
    else if (kind === 'Pattern') this.pattern(object, entry, resources);
    else if (kind === 'Shading') this.gradient(object);
    else if (nameOf(object.dict?.lookup(N('Subtype'))) === 'Image') this.picture(object, entry);
    else this.drawing(object, entry, resources);
  }

  picture(picture, ref) {
    const gray = grayPicture(this.context, this.qpdf, picture);
    if (!gray) return;
    this.context.assign(ref, gray);
    this.pictures++;
  }

  /** A form, a pattern, a letter that is a drawing, or the look of a comment. */
  drawing(stream, ref, resourcesAround) {
    const bytes = streamBytes(stream);
    if (!bytes) throw new Unsupported('unreadable drawing');
    const gray = this.instructions(bytes, stream.dict.lookup(N('Resources')) ?? resourcesAround);
    removeMixingSpace(stream.dict);
    if (gray === bytes) return;
    const dict = stream.dict.clone(this.context);
    for (const key of ['Filter', 'DecodeParms', 'Length']) dict.delete(N(key));
    this.context.assign(ref, PDFRawStream.of(dict, gray));
  }

  pattern(pattern, ref, resources) {
    const entry = pattern.get?.(N('Shading'));
    if (entry) this.once(entry, () => this.gradient(pattern.lookup(N('Shading'))));
    else if (pattern.dict?.lookup(N('PaintType'))?.asNumber?.() !== STENCIL)
      this.drawing(pattern, ref, resources);
  }

  /** The letters of a "Type 3" font are drawings and can have colours of their own. */
  font(font, resourcesAround) {
    if (!(font instanceof PDFDict) || nameOf(font.lookup(N('Subtype'))) !== 'Type3') return;
    const letters = font.lookup(N('CharProcs'));
    const resources = font.lookup(N('Resources')) ?? resourcesAround;
    for (const [name, entry] of letters.entries())
      if (entry instanceof PDFRef)
        this.once(entry, () => this.drawing(letters.lookup(name), entry, resources));
  }

  /** The colours along a gradient come from a function. A table with the shades takes its place. */
  gradient(shading) {
    const dict = isDrawing(shading) ? shading.dict : shading;
    const formula = dict.lookup(N('Function'));
    const kind = dict.lookup(N('ShadingType'))?.asNumber?.();
    const space = graySpace(dict.lookup(N('ColorSpace')));
    if (!formula || kind === AREA || space.isPattern) throw new Unsupported('gradient');
    const colourAt = pdfFunction(formula);
    // Nets of triangles and patches have the range of the function behind those of the coordinates.
    const isNet = isDrawing(shading);
    const range = numbers(dict.lookup(N(isNet ? 'Decode' : 'Domain'))).slice(isNet ? -2 : 0);
    const [from, to] = range.length === 2 ? range : [0, 1];
    const shades = Uint8Array.from({ length: STEPS_OF_A_GRADIENT }, (_, step) => {
      const place = from + ((to - from) * step) / (STEPS_OF_A_GRADIENT - 1);
      return Math.round(255 * space.shade(colourAt([place])));
    });
    const settings = this.context.obj({
      FunctionType: 0,
      Domain: [from, to],
      Range: [0, 1],
      Size: [STEPS_OF_A_GRADIENT],
      BitsPerSample: 8,
    });
    dict.set(N('Function'), this.context.register(PDFRawStream.of(settings, shades)));
    dict.set(N('ColorSpace'), N('DeviceGray'));
    const behind = numbers(dict.lookup(N('Background')));
    if (behind.length) dict.set(N('Background'), this.context.obj([written(space.shade(behind))]));
  }

  /** Colours that stand as a list of numbers in a comment or a form field. */
  colourEntries(dict, keys) {
    if (!(dict instanceof PDFDict)) return;
    for (const key of keys) {
      const shade = shadeOf(numbers(dict.lookup(N(key))));
      if (shade !== undefined) dict.set(N(key), this.context.obj([written(shade)]));
    }
  }

  /** The drawings of a comment: one for each state, such as "on" and "off", in lists or alone. */
  looks(list, depth = 1) {
    for (const [name, entry] of list.entries()) {
      const look = list.lookup(name);
      if (isDrawing(look)) this.once(entry, () => this.drawing(look, entry));
      else if (look instanceof PDFDict && depth < 2) this.looks(look, depth + 1);
    }
  }

  comment(annotation) {
    this.colourEntries(annotation, ['C', 'IC']); // line, inside
    this.colourEntries(annotation.lookup(N('MK')), ['BC', 'BG']); // border and background of a form field
    const looks = annotation.lookup(N('AP'));
    if (looks instanceof PDFDict) this.looks(looks);
  }

  /** The colour of the text in a form field. Viewers use it when they draw the field again. */
  fieldText(field) {
    let dict = field;
    for (let depth = 0; dict instanceof PDFDict && depth < DEEPEST; depth++) {
      const text = dict.lookup(N('DA'));
      if (text instanceof PDFString || text instanceof PDFHexString) {
        const instructions = Uint8Array.from(text.asBytes());
        const { bytes } = grayContent(instructions, null, () => null);
        if (bytes !== instructions)
          dict.set(N('DA'), PDFString.of(String.fromCharCode(...bytes).trim()));
      }
      dict = dict.lookup(N('Parent'));
    }
  }

  page(leaf) {
    const list = leaf.lookup(N('Annots'));
    const entries = list instanceof PDFArray ? list.asArray().map((_, i) => list.lookup(i)) : [];
    const comments = entries.filter(entry => entry instanceof PDFDict);
    this.fieldText(this.document.catalog.lookup(N('AcroForm')));
    for (const comment of comments) {
      this.fieldText(comment);
      this.comment(comment);
    }
    if (!(inherited(leaf, 'Resources') instanceof PDFDict))
      leaf.set(N('Resources'), this.context.obj({}));
    const bytes = pageContent(leaf);
    if (!bytes) throw new Unsupported('unreadable drawing');
    const gray = this.instructions(bytes, inherited(leaf, 'Resources'));
    removeMixingSpace(leaf);
    leaf.delete(N('Thumb')); // a small picture of the page in its old colours
    if (gray !== bytes)
      leaf.set(N('Contents'), this.context.register(PDFRawStream.of(this.context.obj({}), gray)));
  }
}

/** Returns { bad, pictures }: the pages that could not be converted, with the reason, and how many pictures were changed. */
export async function grayscale(document, qpdf, tell = () => {}) {
  const gray = new GrayDocument(document, qpdf);
  const bad = new Map();
  const pages = document.getPages();
  for (const [index, { node }] of pages.entries()) {
    try {
      gray.page(node);
    } catch (error) {
      bad.set(index, error.message); // also when the file is damaged there
    }
    tell((index + 1) / pages.length);
  }
  return { bad, pictures: gray.pictures };
}
