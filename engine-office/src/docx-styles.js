// The styles of a Word file. A style says only what makes it different from the one it is based on.
import { over } from './docx-looks.js';
import { at, kid, kids, path } from './xmlzip.js';

const STANDARD_SIZE = 10; // points, when the file does not say more
const HEADING_NAME = /^(?:heading|titre|überschrift|título|عنوان)\s*(\d)/i;
const DEEPEST_HEADING = 6;

export class Styles {
  /** part: the element with all styles. looks: a LookReader. */
  constructor(part, looks) {
    this.byId = new Map();
    this.textLooks = new Map();
    for (const element of kids(part, 'style')) this.add(element, looks);
    const defaults = kid(part, 'docDefaults');
    this.standardText = looks.text(path(defaults, 'rPrDefault', 'rPr'));
    this.standardText.size ||= STANDARD_SIZE;
    this.standardParagraph = looks.paragraph(path(defaults, 'pPrDefault', 'pPr'));
  }

  add(element, looks) {
    const id = at(element, 'w:styleId');
    const type = at(element, 'w:type');
    this.byId.set(id, {
      id,
      name: at(kid(element, 'name'), 'w:val') || id,
      basedOn: at(kid(element, 'basedOn'), 'w:val'),
      paragraph: looks.paragraph(kid(element, 'pPr')),
      text: looks.text(kid(element, 'rPr')),
      element,
    });
    if (!/^(1|true|on)$/i.test(at(element, 'w:default') ?? '')) return;
    if (type === 'paragraph') this.standardParagraphId = id;
    if (type === 'table') this.standardTableId ??= id;
  }

  nameOf(id) {
    return this.byId.get(id)?.name;
  }

  /** A style and everything it is based on, the most general one first. */
  chain(id) {
    const found = new Set();
    for (let style = this.byId.get(id); style && !found.has(style);) {
      found.add(style);
      style = this.byId.get(style.basedOn);
    }
    return [...found].reverse();
  }

  /** The look of text with this style. */
  textLook(id) {
    if (!this.textLooks.has(id))
      this.textLooks.set(
        id,
        this.chain(id).reduce((look, style) => over(look, style.text), {}),
      );
    return this.textLooks.get(id);
  }

  /** 1 for the largest heading, 0 for a paragraph that is none. outline: the level that its look names, from 0. */
  headingLevel(id, outline) {
    for (const { name } of this.chain(id).reverse()) {
      const level = HEADING_NAME.exec(name)?.[1];
      if (level) return Number(level);
      if (/^title$/i.test(name)) return 1;
    }
    return outline >= 0 && outline < DEEPEST_HEADING ? outline + 1 : 0;
  }
}
