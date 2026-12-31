// Type 3 fonts: every letter is a small drawing of its own, with the same instructions as a page. Reads what a
// code shows, and builds the entries of a new font.
import { N, PDFDict, PDFRawStream, PDFStream, numbers, streamBytes } from './doc.js';
import { operands, replaceParts, scan, source, strings } from './content.js';
import { canShape, newBox } from './font-box.js';
import { CannotRebuild, latin } from './font-bytes.js';
import {
  arrayOf,
  dictIn,
  newDescriptor,
  newToUnicode,
  numberIn,
  toUnicodeOf,
} from './font-dict.js';
import { Encoding, isPublicName, meaningOf } from './font-encoding.js';

/** Which instruction uses a name of which part of the resources. */
const USES = {
  Do: 'XObject',
  Tf: 'Font',
  gs: 'ExtGState',
  cs: 'ColorSpace',
  CS: 'ColorSpace',
  scn: 'Pattern',
  SCN: 'Pattern',
  sh: 'Shading',
  BDC: 'Properties',
  DP: 'Properties',
};
const SHOWS = ['Tj', 'TJ', "'", '"'];
const SPACE = 32; // the only code that becomes wider with the spaces

export class DrawnFont {
  size = 1;

  constructor(dict) {
    this.dict = dict;
    this.drawings = dictIn(dict, 'CharProcs');
    if (!this.drawings) throw new CannotRebuild();
    this.encoding = new Encoding(dict.lookup(N('Encoding')));
    this.toUnicode = toUnicodeOf(dict);
    this.widths = numbers(dict.lookup(N('Widths')));
    this.first = numberIn(dict, 'FirstChar', 0);
    this.resources = dictIn(dict, 'Resources');
  }

  codesIn = bytes => Array.from(bytes);
  bytesOf = codes => Uint8Array.from(codes);
  isSpace = code => code === SPACE;
  canRenumber = () => true;

  /** The drawing of a letter, or null. */
  drawingOf(code) {
    const name = this.encoding.nameOf(code);
    const drawing = name === undefined ? null : this.drawings.lookup(N(name));
    return drawing instanceof PDFStream ? drawing : null;
  }

  nameOf = code => this.encoding.nameOf(code);

  meaningOf(code) {
    const name = this.nameOf(code);
    return this.toUnicode?.(code) ?? (name ? meaningOf(name) : null);
  }

  letter(code) {
    const name = this.encoding.nameOf(code);
    const text = this.toUnicode?.(code) ?? null;
    const meaning = this.meaningOf(code);
    const width = this.widths[code - this.first];
    const glyph = this.drawingOf(code);
    const shape = glyph ? shapeOf(glyph, this.resources) : '';
    return { code, name, text, meaning, width: Number.isFinite(width) ? width : 0, glyph, shape };
  }

  /**
   * The entries of the new dictionary, see SimpleFont.rebuilt(). changed: Map of drawing -> its new instructions,
   * for drawings that show text in fonts with new numbers.
   */
  rebuilt(letters, { isRenumbered, name, changed }) {
    const { dict } = this;
    const { context } = dict;
    const codes = letters.map(({ to }) => to);
    const [first, last] = [codes[0], codes[codes.length - 1]];
    const widths = Array(last - first + 1).fill(0);
    for (const { to, width } of letters) widths[to - first] = width;
    const names = this.#newNames(letters, isRenumbered);
    const kept = [...new Set(letters.map(({ glyph }) => glyph).filter(Boolean))];
    const contents = kept.map(glyph => changed.get(glyph) ?? streamBytes(glyph));
    const { resources, texts } = this.#newResources(contents, isRenumbered);
    const drawings = context.obj({});
    kept.forEach((glyph, i) => {
      const stream = context.register(PDFRawStream.of(context.obj({}), texts[i]));
      letters.forEach((letter, k) => {
        if (letter.glyph === glyph) drawings.set(N(names[k]), stream);
      });
    });
    return {
      Subtype: N('Type3'),
      FontBBox: context.obj(this.#newBox(kept)),
      FontMatrix: dict.get(N('FontMatrix')),
      CharProcs: context.register(drawings),
      Encoding: this.#newEncoding(codes, names),
      FirstChar: context.obj(first),
      LastChar: context.obj(last),
      Widths: context.register(arrayOf(context, widths)),
      Resources: resources,
      FontDescriptor:
        dictIn(dict, 'FontDescriptor') &&
        newDescriptor(dictIn(dict, 'FontDescriptor'), { name, entries: {} }),
      ToUnicode: newToUnicode(
        context,
        letters.map(({ to, text }) => [to, text]),
        this.size,
      ),
    };
  }

  /** Names that everybody knows stay. Others may be numbers in the order of the text. */
  #newNames(letters, isRenumbered) {
    const names = letters.map(({ name, text }, i) =>
      name && (!isRenumbered || isPublicName(name, text)) ? name : 'glyph.' + (i + 1),
    );
    // Two letters can only share a name when they share the drawing.
    return names.map((name, i) => {
      const other = letters[names.indexOf(name)];
      return other.glyph === letters[i].glyph ? name : 'glyph.' + (i + 1);
    });
  }

  #newEncoding(codes, names) {
    const { context } = this.dict;
    const items = codes.flatMap((code, i) =>
      i && codes[i - 1] === code - 1 ? [N(names[i])] : [code, N(names[i])],
    );
    const encoding = context.obj({ Type: 'Encoding' });
    encoding.set(N('Differences'), arrayOf(context, items));
    return encoding;
  }

  /**
   * Coloured drawings do not say how large they are. Then the old box stays, if no letter that is gone can have
   * shaped it. Otherwise the new one is not known, and four zeros stand for that.
   */
  #newBox(kept) {
    const box = numbers(this.dict.lookup(N('FontBBox')));
    if (box.length !== 4) return [0, 0, 0, 0];
    const all = this.drawings.keys().map(key => this.drawings.lookup(key));
    const [before, after] = [all.map(boxOf), kept.map(boxOf)];
    if ([...before, ...after].every(Boolean)) return newBox(box, before, after);
    const gone = all.filter(drawing => !kept.includes(drawing));
    return gone.some(drawing => canShape(boxOf(drawing), box)) ? [0, 0, 0, 0] : box;
  }

  /**
   * Resources with only what the drawings use. Pictures are often called by numbers in the order of the text, so
   * they get new names when the codes do. texts: the drawings with these names.
   */
  #newResources(contents, isRenumbered) {
    if (!this.resources) return { resources: null, texts: contents };
    const { context } = this.dict;
    const used = new Map(); // "XObject /Im1" -> new name
    const texts = contents.map(bytes => {
      const changes = [];
      for (const [operator, args, start, end] of scan(bytes)) {
        const kind = USES[operator];
        const name = kind && args.findLast(value => typeof value === 'string' && value[0] === '/');
        if (!name) continue;
        const key = kind + ' ' + name;
        const isNew = isRenumbered && kind === 'XObject';
        if (!used.has(key))
          used.set(key, { kind, name, next: isNew ? '/X' + (used.size + 1) : name });
        const { next } = used.get(key);
        if (next !== name) changes.push({ start, end, text: source(next) + ' Do' });
      }
      return changes.length ? replaceParts(bytes, changes) : bytes;
    });
    const resources = context.obj({});
    for (const { kind, name, next } of used.values()) {
      const old = dictIn(this.resources, kind)?.get(N(name.slice(1)));
      if (!old) continue;
      if (!resources.get(N(kind))) resources.set(N(kind), context.obj({}));
      resources.lookup(N(kind)).set(N(next.slice(1)), old);
    }
    return { resources, texts };
  }
}

/** The box that a letter names at its beginning with d1, or null. */
function boxOf(drawing) {
  const bytes = drawing instanceof PDFStream ? streamBytes(drawing) : null;
  const [operator, args] = (bytes && scan(bytes).next().value) || [];
  return operator === 'd1' && args.length === 6 ? args.slice(2) : null;
}

/** The look of a drawing as a text. The strings in it are compared on their own, because their codes may change. */
function shapeOf(drawing, resources) {
  const bytes = streamBytes(drawing);
  if (!bytes) throw new CannotRebuild();
  const steps = [];
  for (const [operator, args, start, end] of scan(bytes)) {
    if (SHOWS.includes(operator)) {
      steps.push(args.length + ' ' + strings(bytes, start, end).length + operator);
      continue;
    }
    const name = operator === 'Do' ? args[args.length - 1] : null;
    const object = name && dictIn(resources, 'XObject')?.lookup(N(String(name).slice(1)));
    if (object instanceof PDFStream)
      steps.push(object.dict.toString() + latin(object.getContents()));
    else if (operator === 'BI') steps.push(latin(bytes.subarray(start, end)));
    else
      steps.push(
        operands(bytes, start, end)
          .map(value => writtenOut(value))
          .join(' ') + operator,
      );
  }
  return steps.join('\n');
}

const writtenOut = value => (value instanceof PDFDict ? value.toString() : source(value));
