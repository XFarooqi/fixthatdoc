// Where the pictures of a document are drawn, and how large. A photo with 4000 pixels that is printed as small as a stamp can be
// made smaller without a visible difference.
import {
  inherited,
  N,
  nameOf,
  numbers,
  pageContent,
  PDFDict,
  PDFRef,
  PDFStream,
  streamBytes,
} from './doc.js';
import { mul, scan } from './content.js';

const DEEPEST = 12; // forms inside of forms
const MOST_FORMS = 100_000; // drawn in the whole document. A few damaged ones can draw each other endlessly often

const isMatrix = list => list.length === 6 && list.every(Number.isFinite);

class Places {
  constructor(document) {
    this.document = document;
    this.places = new Map(); // tag of a picture -> { ref, width, height, cover, isMask, hasMatte }
    this.fixed = new Set(); // tags of pictures that are also drawn where nobody measured them
    this.measured = new Set(); // resources of pages and forms
    this.forms = 0;
  }

  page({ node }) {
    const unit = node.lookup(N('UserUnit'))?.asNumber?.() ?? 1;
    const box = numbers(inherited(node, 'CropBox') ?? inherited(node, 'MediaBox'));
    const [left, bottom, right, top] = box;
    this.pageArea = Math.abs((right - left) * (top - bottom)) * unit ** 2 || 1;
    this.content(pageContent(node), inherited(node, 'Resources'), [unit, 0, 0, unit, 0, 0], []);
  }

  /** `around` has the tags of the forms that the content belongs to. */
  content(bytes, resources, matrix, around) {
    if (!(resources instanceof PDFDict)) return;
    this.measured.add(resources);
    if (!bytes || around.length > DEEPEST || this.forms > MOST_FORMS) {
      this.fix(resources);
      return;
    }
    const objects = resources.lookup(N('XObject'));
    if (!(objects instanceof PDFDict)) return;
    const saved = [];
    let current = matrix;
    for (const [operator, operands] of scan(bytes)) {
      if (operator === 'q') saved.push(current);
      else if (operator === 'Q') current = saved.pop() ?? current;
      else if (operator === 'cm') {
        const change = operands.slice(-6);
        if (isMatrix(change)) current = mul(change, current);
      } else if (operator === 'Do') {
        const name = N(String(operands.at(-1) ?? '').slice(1));
        const ref = objects.get(name);
        const object = objects.lookup(name);
        if (!(object instanceof PDFStream) || !(ref instanceof PDFRef)) continue;
        if (nameOf(object.dict.lookup(N('Subtype'))) === 'Image') this.picture(ref, current);
        else if (!around.includes(ref.tag))
          this.form(object, resources, current, [...around, ref.tag]);
      }
    }
  }

  form(form, resourcesAround, matrix, around) {
    this.forms++;
    const own = numbers(form.dict.lookup(N('Matrix')));
    this.content(
      streamBytes(form),
      form.dict.lookup(N('Resources')) ?? resourcesAround,
      isMatrix(own) ? mul(own, matrix) : matrix,
      around,
    );
  }

  /** Pictures are drawn into a square of 1 x 1, so the matrix tells their size. The largest place counts. */
  picture(ref, [a, b, c, d]) {
    const place = this.places.get(ref.tag) ?? { ref, width: 0, height: 0, cover: 0 };
    const [width, height] = [Math.hypot(a, b), Math.hypot(c, d)];
    place.width = Math.max(place.width, width);
    place.height = Math.max(place.height, height);
    place.cover = Math.max(place.cover, (width * height) / this.pageArea);
    this.places.set(ref.tag, place);
  }

  /** Marks all pictures of some resources, because it is not known how large they are drawn. */
  fix(resources) {
    const objects = resources.lookup(N('XObject'));
    if (!(objects instanceof PDFDict)) return;
    for (const ref of objects.values()) if (ref instanceof PDFRef) this.fixed.add(ref.tag);
  }

  /** Patterns, letters that are drawings, comments and masks draw pictures as well. */
  others() {
    for (const [, object] of this.document.context.enumerateIndirectObjects()) {
      const dict = object instanceof PDFStream ? object.dict : object;
      const resources =
        dict instanceof PDFDict && dict.get(N('Resources')) && dict.lookup(N('Resources'));
      if (resources instanceof PDFDict && !this.measured.has(resources)) this.fix(resources);
    }
  }

  /** The transparency of a picture is a picture of its own and is drawn at the same size. */
  masks() {
    const { context } = this.document;
    for (const place of [...this.places.values()])
      for (const key of ['SMask', 'Mask']) {
        const ref = context.lookup(place.ref).dict.get(N(key));
        if (!(ref instanceof PDFRef)) continue;
        const mask = this.places.get(ref.tag) ?? { ref, width: 0, height: 0, cover: 0 };
        mask.width = Math.max(mask.width, place.width);
        mask.height = Math.max(mask.height, place.height);
        mask.isMask = true;
        mask.hasMatte = Boolean(context.lookup(ref)?.dict?.get(N('Matte')));
        if (mask.hasMatte) place.hasMatte = true;
        this.places.set(ref.tag, mask);
        if (this.fixed.has(place.ref.tag)) this.fixed.add(ref.tag);
      }
  }
}

/**
 * Returns [{ ref, width, height, cover, isFixed, isMask, hasMatte }]: for each picture its largest size in points, the largest part of a
 * page that it covers, whether it has to keep its pixels because it is also drawn in a size that is not known, whether it is the
 * transparency of another picture, and whether its colours are mixed with a background already (/Matte).
 */
export function picturePlaces(document) {
  const places = new Places(document);
  for (const page of document.getPages()) places.page(page);
  places.others();
  places.masks();
  return [...places.places.values()].map(place => ({
    ...place,
    isFixed: places.fixed.has(place.ref.tag) || !(place.width > 0 && place.height > 0),
  }));
}
