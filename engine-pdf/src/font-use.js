// Follows drawing instructions and notes where text is shown in certain fonts. That is needed to know the letters
// that a font has to keep, and to change the texts when letters get new numbers.
import {
  N,
  PDFArray,
  PDFDict,
  PDFStream,
  inherited,
  nameOf,
  pageContent,
  streamBytes,
} from './doc.js';
import { scan, strings } from './content.js';
import { CannotRebuild } from './font-bytes.js';

const DEEPEST = 30; // forms inside forms
const START = { font: null, isSpaced: false }; // isSpaced: spaces are made wider or narrower
const TWO_WAYS = 'one drawing is used in two different ways';

/**
 * units: everything that was followed, by the page or stream that holds it:
 *   { bytes, pages, shows, choices }. The last two are Maps by position:
 *   shows    { font, texts, isSpaced, isBorrowed } for each instruction that shows text in a wanted font. texts:
 *            see strings(). isBorrowed: the font was chosen outside, or by a name that only the place outside knows
 *   choices  { start, end, font, isNeeded } for each instruction that chooses a wanted font. It is needed when
 *            something is shown after it
 * problems: wanted fonts that cannot be rebuilt because of the way they are used, with the reason
 */
export class FontUse {
  units = new Map();
  problems = new Map();
  #numbers = new Map(); // objects -> numbers, for the keys of contexts

  /**
   * isWanted(font): the text in it matters.
   * drawingOf(font, code): the drawing of a letter in a Type 3 font, or null.
   */
  constructor({ isWanted, drawingOf }) {
    this.isWanted = isWanted;
    this.drawingOf = drawingOf;
  }

  /** The drawing of a page. number: its place in the document, if it has one. */
  page(node, number = null) {
    this.#follow(node, () => pageContent(node), {
      page: number,
      resources: inherited(node, 'Resources'),
    });
  }

  /**
   * All looks of a comment or field, also those that are only seen while the mouse is on it. around: { page,
   * resources, outers }, where programs may search for names that the look does not explain.
   */
  comment(comment, around) {
    const looks = comment.lookup(N('AP'));
    const waiting = looks instanceof PDFDict ? looks.keys().map(key => looks.lookup(key)) : [];
    for (const look of waiting)
      if (look instanceof PDFStream) this.drawing(look, around);
      else if (look instanceof PDFDict) waiting.push(...look.keys().map(key => look.lookup(key)));
  }

  /** A form, a pattern or a drawn letter. Without resources of its own it uses those of the place that draws it. */
  drawing(stream, { resources = null, outers = [], ...context } = {}) {
    const own = stream.dict.lookup(N('Resources'));
    const isBorrowed = !(own instanceof PDFDict);
    this.#follow(stream, () => streamBytes(stream), {
      ...context,
      resources: isBorrowed ? resources : own,
      outers: [...new Set([...outers, resources])],
      isBorrowed,
    });
  }

  /** The same drawing can be used many times. It is followed once for each set of circumstances. */
  #follow(holder, read, options) {
    const context = {
      page: null,
      outers: [],
      state: START,
      depth: 0,
      isBorrowed: false,
      ...options,
    };
    const { page, resources, state, depth, outers } = context;
    if (depth > DEEPEST) throw new CannotRebuild('drawings are nested too deeply');
    if (!this.units.has(holder))
      this.units.set(holder, {
        bytes: read(),
        pages: new Set(),
        shows: new Map(),
        choices: new Map(),
        missing: new Set(), // names of fonts that its resources do not know
        contexts: new Map(),
      });
    const unit = this.units.get(holder);
    if (page !== null) unit.pages.add(page);
    const key = [this.#numberOf(resources), this.#numberOf(state.font), state.isSpaced].join(' ');
    if (!unit.contexts.has(key)) {
      const result = { usesOuterFont: false };
      unit.contexts.set(key, result);
      new Follower(this, unit, context, result).run();
    }
    if (unit.contexts.get(key).usesOuterFont && state.choice) state.choice.isNeeded = true;
    // Some programs look further outside for such a name, others do not.
    for (const name of unit.missing)
      for (const outer of outers) this.problem(resourceIn(outer, 'Font', name), TWO_WAYS);
  }

  #numberOf(object) {
    if (!object) return 0;
    if (!this.#numbers.has(object)) this.#numbers.set(object, this.#numbers.size + 1);
    return this.#numbers.get(object);
  }

  problem(font, why) {
    if (font instanceof PDFDict && this.isWanted(font) && !this.problems.has(font))
      this.problems.set(font, why);
  }
}

const listIn = (resources, kind) => {
  const list = resources instanceof PDFDict ? resources.lookup(N(kind)) : null;
  return list instanceof PDFDict ? list : null;
};

const resourceIn = (resources, kind, name) =>
  typeof name === 'string' ? listIn(resources, kind)?.lookup(N(name.slice(1))) : undefined;

/** Follows one piece of drawing instructions. */
class Follower {
  constructor(use, unit, context, result) {
    const { state } = context;
    Object.assign(this, { use, unit, context, result });
    this.state = { ...state, isOuter: !!state.font };
    this.saved = [];
  }

  run() {
    const { bytes } = this.unit;
    if (!bytes) {
      const fonts = listIn(this.context.resources, 'Font');
      for (const key of fonts?.keys() ?? [])
        this.use.problem(fonts.lookup(key), 'a drawing is damaged');
      return;
    }
    for (const [operator, args, start, end] of scan(bytes))
      ACTIONS[operator]?.(this, args, { start, end });
  }

  resource = (kind, name) => resourceIn(this.context.resources, kind, name);

  chooseNamedFont(name, place) {
    const font = this.resource('Font', name);
    if (!font) this.unit.missing.add(name);
    this.chooseFont(font, place);
  }

  chooseFont(value, { start, end }) {
    const font = value instanceof PDFDict ? value : null;
    const { choices } = this.unit;
    const known = choices.get(start);
    if (known && known.font !== font) this.refuse(known.font, font);
    if (font && !known && (this.use.isWanted(font) || this.context.isBorrowed))
      choices.set(start, { start, end, font, isNeeded: false });
    Object.assign(this.state, { font, choice: choices.get(start), isOuter: false });
  }

  refuse(...fonts) {
    for (const font of fonts) this.use.problem(font, TWO_WAYS);
  }

  show(args, { start, end }) {
    const { font, choice, isSpaced, isOuter } = this.state;
    if (!font) return;
    const isBorrowed = this.context.isBorrowed || isOuter;
    const isDrawn = nameOf(font.lookup(N('Subtype'))) === 'Type3';
    if (!isBorrowed && !isDrawn && !this.use.isWanted(font)) return;
    const texts = strings(this.unit.bytes, start, end).filter(({ bytes }) => bytes.length);
    if (texts.length || args.some(value => typeof value === 'number')) {
      if (choice) choice.isNeeded = true;
      if (isOuter) this.result.usesOuterFont = true;
    }
    if (!texts.length) return;
    this.noteShow(start, { font, texts, isSpaced, isBorrowed });
    if (isDrawn) this.followLetters(font, texts);
  }

  noteShow(start, show) {
    const { shows } = this.unit;
    const known = shows.get(start);
    if (!known) shows.set(start, show);
    else if (known.font !== show.font) this.refuse(known.font, show.font);
    else {
      known.isSpaced ||= show.isSpaced;
      known.isBorrowed ||= show.isBorrowed;
    }
  }

  /** The letters of a Type 3 font are small drawings, and can show text themselves. */
  followLetters(font, texts) {
    const own = font.lookup(N('Resources'));
    const resources = own instanceof PDFDict ? own : this.context.resources;
    const state = { ...START, isSpaced: this.state.isSpaced };
    for (const code of new Set(texts.flatMap(({ bytes }) => Array.from(bytes)))) {
      const drawing = this.use.drawingOf(font, code);
      if (drawing) this.follow(drawing, state, resources);
    }
  }

  drawObject(name) {
    const object = this.resource('XObject', name);
    if (object instanceof PDFStream && nameOf(object.dict.lookup(N('Subtype'))) === 'Form')
      this.follow(object, this.state);
  }

  /** Settings can choose a font, and can hold a mask that is drawn like a form. */
  useSettings(name, place) {
    const settings = this.resource('ExtGState', name);
    if (!(settings instanceof PDFDict)) return;
    const font = settings.lookup(N('Font'));
    if (font instanceof PDFArray) {
      this.chooseFont(font.lookup(0), place);
      if (this.state.choice) this.state.choice.isNeeded = true; // the instruction does more than this
    }
    const mask = settings.lookup(N('SMask'));
    const form = mask instanceof PDFDict ? mask.lookup(N('G')) : null;
    if (form instanceof PDFStream) this.follow(form, this.state);
  }

  usePattern(name) {
    const pattern = this.resource('Pattern', name);
    if (pattern instanceof PDFStream) this.follow(pattern, START);
  }

  follow(stream, state, resources = this.context.resources) {
    const { page, outers, depth } = this.context;
    this.use.drawing(stream, { page, resources, outers, state, depth: depth + 1 });
  }
}

const lastOf = args => args[args.length - 1];
const show = (follower, args, place) => follower.show(args, place);
const usePattern = (follower, args) => follower.usePattern(lastOf(args));

const ACTIONS = {
  __proto__: null,
  q: follower => follower.saved.push({ ...follower.state }),
  Q(follower) {
    if (follower.saved.length) follower.state = follower.saved.pop();
  },
  gs: (follower, args, place) => follower.useSettings(lastOf(args), place),
  Tf: (follower, args, place) => follower.chooseNamedFont(args[args.length - 2], place),
  Tw: (follower, args) => (follower.state.isSpaced = !!lastOf(args)),
  Tj: show,
  TJ: show,
  "'": show,
  '"'(follower, args, place) {
    follower.state.isSpaced = !!args[args.length - 3];
    follower.show(args, place);
  },
  Do: (follower, args) => follower.drawObject(lastOf(args)),
  scn: usePattern,
  SCN: usePattern,
};
