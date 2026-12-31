// Takes what lies under marked boxes out of the drawing instructions of a page: letters, pictures and drawings.
// The instructions are first written anew, so that all programs read them alike, and what does not have to go stays as it
// is then. Nothing is painted here; the black boxes are added afterwards.
import {
  N,
  PDFBool,
  PDFDict,
  PDFRawStream,
  PDFStream,
  nameOf,
  numbers,
  streamBytes,
} from './doc.js';
import { joined, mul, operands, replaceParts, scan, source } from './content.js';
import {
  apply,
  around,
  beside,
  common,
  corners,
  grown,
  inverse,
  isApart,
  over,
  placed,
  under,
} from './boxes.js';
import { componentsOf } from './blank.js';
import { CannotCut } from './fonts.js';
import { MarkCutter } from './cut-marks.js';
import { PathCutter } from './cut-path.js';
import { SETTINGS, START, applySettings, inheritedState, last } from './cut-state.js';
import { TextCutter } from './cut-text.js';
import { withoutIdleSettings } from './idle.js';
import { readInlinePicture } from './inline-picture.js';
import { rewrite } from './rewrite.js';

const IDENTITY = [1, 0, 0, 1, 0, 0];
const UNIT_SQUARE = [0, 0, 1, 1]; // a picture is drawn into this square, which the matrix then places
const MAX_DEPTH = 20; // forms inside forms
const STICKS_OUT = 0.5; // points. A pixel that reaches farther out of a mark can be seen beside it, so it stays
const TEXTURE = 36; // points. A pattern that repeats after less is a texture, and shows all of itself beside a mark

/**
 * Cuts the content of a page or form. Returns { bytes, resources, hasLost }, or null when a form can stay as it is.
 * hasLost: something was taken out, and the content was not only written anew.
 *
 * content: { bytes, resources, state, owner }. owner is the page or the form, state what holds at its beginning,
 * see cut-state.js.
 * area: what a page and all forms on it share:
 *   marks         boxes in the coordinates of the page
 *   fontOf(font)  see readFont
 *   inkAt(matrix) the box of the ink of the letter drawn with this matrix, or null when it is not known
 *   blank(picture, places) a copy of the picture without what is hidden there, or null, see PictureBlanker
 *   samplesOf(picture) the samples of a picture that stands between the instructions, see PictureBlanker
 *   tidied        gets the new version of forms that were only written anew, by form. All pages share it
 *   gone          gets the boxes of everything that was taken out as a whole, also where it reached out of a mark
 *   visible       the part of the page that is shown, when it was cropped. What lies outside goes as well
 *   used          gets the marks that hid something
 *   replaced      gets { from, to, hasLost } for every picture and form that is no longer drawn here as it was; `to` is
 *                 null when nothing is drawn instead
 *   silenced      gets [owner, number] for all marked content that lost something
 */
export function cutContent(context, content, area, depth = 0) {
  return new Cutter(context, content, area, depth).run();
}

class Cutter {
  constructor(context, { bytes, resources, state = {}, owner }, area, depth) {
    this.context = context;
    this.resources = resources instanceof PDFDict ? resources : context.obj({});
    const { bytes: written, isPlain } = rewrite(bytes, this.pictureReader(area));
    this.bytes = written;
    this.isPlain = isPlain;
    this.hasLost = false;
    this.owner = owner;
    this.area = area;
    this.depth = depth;
    this.state = { ...START, matrix: IDENTITY, ...state };
    this.base = this.state.matrix; // patterns are placed by it, whatever the matrix is when they are used
    this.saved = [];
    this.changes = []; // parts of the content to replace: { start, end, text }
    this.labels = new MarkCutter(this);
    this.added = { XObject: new Map(), ExtGState: new Map() }; // new names in the resources
    this.text = new TextCutter(this);
    this.path = new PathCutter(this);
  }

  run() {
    for (const [operator, args, start, end] of scan(this.bytes))
      ACTIONS[operator]?.(this, args, { start, end });
    this.labels.endAll();
    const isInPage = this.depth > 0;
    if (isInPage && this.isPlain && !this.changes.length) return null;
    const cut = this.changes.length ? replaceParts(this.bytes, this.changes) : this.bytes;
    return {
      bytes: withoutIdleSettings(cut),
      resources: this.newResources(),
      hasLost: this.hasLost,
    };
  }

  /** How rewrite() reads pictures that stand between the instructions. */
  pictureReader(area) {
    const spaces = this.listed('ColorSpace');
    return {
      componentsOf: name => componentsOf(spaces?.lookup(N(String(name).slice(1)))),
      unpack: (settings, data) => {
        const start = new TextEncoder().encode(
          'BI ' + [...settings].flat().map(source).join(' ') + ' ID ',
        );
        const instruction = joined([start, data, new TextEncoder().encode(' EI')]);
        const samples = area.samplesOf(
          readInlinePicture(this.context, instruction, this.resources),
        );
        if (!samples) return null;
        settings.set('/W', samples.width);
        settings.set('/H', samples.height);
        if (settings.get('/IM') !== true) settings.set('/BPC', samples.bits);
        return samples.data;
      },
    };
  }

  replace({ start, end }, text) {
    const change = { start, end, text };
    this.changes.push(change);
    return change;
  }

  insertBefore({ start }, text) {
    this.changes.push({ start, end: start, text });
  }

  /** Something was taken out because of some marks. box: where it stood, when it may have reached out of them. */
  noteGone(box, marks) {
    this.hasLost = true;
    if (box) this.area.gone.push(box);
    for (const mark of marks) this.area.used.add(mark);
    this.labels.lose();
  }

  /** The number of a mark whose properties stand in the resources under a name. */
  numberOfMark(name) {
    const properties = typeof name === 'string' ? this.resource('Properties', name) : null;
    return properties instanceof PDFDict ? properties.lookup(N('MCID'))?.asNumber?.() : null;
  }

  /** Is this completely outside of what a cropped page shows? Then it goes, but nothing is painted over it. */
  isOutside(box) {
    const { visible } = this.area;
    if (!visible || !isApart(box, visible)) return false;
    this.area.hasLostOutside = true;
    this.noteGone(null, []);
    return true;
  }

  /** The copy of a picture without what is under some marks and outside of what a cropped page shows, or null. */
  hidePartOf(ref, box, marks) {
    const { visible } = this.area;
    const outside = visible ? over(box, beside(grown(visible, STICKS_OUT))) : [];
    const to = this.blankPicture(ref, [...marks, ...outside]);
    if (to && outside.length) this.area.hasLostOutside = true;
    return to;
  }

  save() {
    this.saved.push(this.state);
    this.state = { ...this.state };
  }

  restore() {
    if (this.saved.length) this.state = this.saved.pop(); // viewers ignore a Q without its q
  }

  setFont(font, size) {
    this.state.font = font instanceof PDFDict ? this.area.fontOf(font) : null;
    this.state.size = size;
  }

  /* ---------- resources ---------- */

  listed(kind) {
    const list = this.resources.lookup(N(kind));
    return list instanceof PDFDict ? list : null;
  }

  resource(kind, name) {
    return this.listed(kind)?.lookup(N(String(name).slice(1)));
  }

  /** A changed copy gets a name of its own, because the original may be drawn elsewhere too. */
  addResource(kind, ref) {
    let number = 0;
    while (this.listed(kind)?.get(N('Cut' + number)) || this.added[kind].has('Cut' + number))
      number++;
    this.added[kind].set('Cut' + number, ref);
    return '/Cut' + number;
  }

  /** With the new names. What the content does not name any more is taken out at the end, see prune.js. */
  newResources() {
    const resources = this.resources.clone(this.context);
    for (const [kind, added] of Object.entries(this.added)) {
      if (!added.size) continue;
      const list = this.listed(kind)?.clone(this.context) || this.context.obj({});
      for (const [name, ref] of added) list.set(N(name), ref);
      resources.set(N(kind), list);
    }
    return resources;
  }

  /* ---------- colours ---------- */

  /** Does what is painted now let something through? Then painting it in two steps would look different. */
  get isSeeThrough() {
    const { fillAlpha, lineAlpha, isBlended, isMasked } = this.state;
    return fillAlpha < 1 || lineAlpha < 1 || isBlended || isMasked;
  }

  /** Instructions that make the colour of lines the colour of shapes. */
  lineColorForShapes() {
    const { lineColor, lineAlpha, fillAlpha } = this.state;
    if (!lineColor) throw new CannotCut('the colour of a line is not known');
    const text = [lineColor.space, lineColor.color];
    if (lineAlpha !== fillAlpha) {
      const settings = this.context.obj({ Type: 'ExtGState', ca: lineAlpha });
      text.push(this.addResource('ExtGState', this.context.register(settings)), 'gs');
    }
    return text.join(' ');
  }

  /** The pattern that an instruction names. Instructions may also give plain numbers. */
  patternOf(args) {
    const name = args[args.length - 1];
    return typeof name === 'string' ? this.resource('Pattern', name) : null;
  }

  setLineColor(args) {
    const { state } = this;
    state.linePattern = this.patternOf(args);
    if (state.lineColor)
      state.lineColor = { ...state.lineColor, color: args.map(source).join(' ') + ' scn' };
  }

  /**
   * What a pattern paints cannot be taken out at one place. That does not matter for smooth colours and small
   * textures, but larger ones can hold a photo: some programs print every picture this way.
   */
  checkPattern(pattern) {
    if (pattern instanceof PDFDict && isMesh(pattern.lookup(N('Shading'))))
      throw new CannotCut('a drawing made of coloured patches runs under a box');
    if (!(pattern instanceof PDFStream)) return;
    const own = numbers(pattern.dict.lookup(N('Matrix')));
    const [a, b, c, d] = own.length === 6 ? mul(own, this.base) : this.base;
    const step = key => Math.abs(pattern.dict.lookup(N(key))?.asNumber?.() || 0);
    const bytes = streamBytes(pattern) || new Uint8Array();
    if (!rewrite(bytes).isPlain) throw new CannotCut('a pattern can be read in more than one way');
    const size = [step('XStep') * Math.hypot(a, b), step('YStep') * Math.hypot(c, d)];
    const isTexture = Math.max(...size) <= TEXTURE;
    const holdsMore = [...scan(bytes)].some(([operator]) =>
      /^(Do|BI|sh|Tj|TJ|'|")$/.test(operator),
    );
    if (holdsMore || !isTexture) throw new CannotCut('a pattern with a drawing runs under a box');
  }

  /** A path became a clip. boxes: around its parts, on the page. */
  narrowClip(boxes) {
    const corners = boxes.flatMap(([left, bottom, right, top]) => [
      [left, bottom],
      [right, top],
    ]);
    this.state.clip = common(this.state.clip, around(corners));
  }

  /**
   * Paints a mixture of colours into the clip. Smooth ones tell nothing about a single place. Those made of triangles
   * and patches are drawings.
   */
  paintShading(name, place) {
    const shading = this.resource('Shading', name);
    if (!isMesh(shading)) return;
    const [left, right, bottom, top] = numbers(shading.dict.lookup(N('Decode')));
    const isKnown = Number.isFinite(left + right + bottom + top);
    const whole = isKnown ? placed(this.state.matrix, [left, bottom, right, top]) : START.clip;
    const box = common(this.state.clip, whole);
    const marks = over(box, this.area.marks);
    if (!marks.length) return;
    if (!under(box, marks))
      throw new CannotCut('a drawing made of coloured patches runs under a box');
    this.replace(place, '');
    this.noteGone(null, marks);
  }

  /* ---------- pictures and forms ---------- */

  drawObject(name, place) {
    const object = this.resource('XObject', name);
    if (!(object instanceof PDFStream)) return;
    const box = this.boxOf(object);
    const marks = over(box, this.area.marks);
    const from = this.listed('XObject').get(N(name.slice(1)));
    const isHidden = under(box, marks);
    if (isHidden || this.isOutside(box)) {
      this.replace(place, '');
      this.noteGone(box, marks);
      this.area.replaced.push({ from, to: null, hasLost: isHidden });
      return;
    }
    if (isForm(object)) {
      const form = this.cutForm(object, this.state);
      if (form) this.drawInstead(place, from, form);
      return;
    }
    const to = this.hidePartOf(from, box, marks);
    if (!to) return;
    this.drawInstead(place, from, { to, hasLost: marks.length > 0 });
    this.noteGone(null, marks);
  }

  drawInstead(place, from, { to, hasLost }) {
    this.replace(place, this.addResource('XObject', to) + ' Do');
    if (hasLost) this.noteGone(null, []); // in a form, the marks of every part were noted by itself
    this.area.replaced.push({ from, to, hasLost });
  }

  boxOf(object) {
    const { matrix } = this.state;
    if (!isForm(object)) return placed(matrix, UNIT_SQUARE);
    const limits = numbers(object.dict.lookup(N('BBox')));
    if (limits.length !== 4) throw new CannotCut('a drawing on the page has no size');
    return placed(mul(formMatrix(object), matrix), limits);
  }

  /** The reference of a copy without what is under the marks, or null when they hide no pixel. */
  blankPicture(ref, marks) {
    if (!marks.length) return null;
    const { dict } = this.context.lookup(ref);
    if (dict.lookup(N('ImageMask')) === PDFBool.True) this.checkPattern(this.state.pattern);
    const toPicture = inverse(this.state.matrix);
    if (!toPicture.every(Number.isFinite)) throw new CannotCut('a picture has no size');
    const outline = box => corners(box).map(point => apply(toPicture, point));
    return this.area.blank(
      ref,
      marks.map(mark => ({ mark: outline(mark), reach: outline(grown(mark, STICKS_OUT)) })),
    );
  }

  /** { to, hasLost }, the reference of the new version, or null when it stays as it is. state: where it is drawn. */
  cutForm(form, state) {
    if (this.depth > MAX_DEPTH) throw new CannotCut('drawings are nested too deeply');
    const bytes = streamBytes(form);
    if (!bytes) throw new CannotCut('a drawing on the page could not be read');
    const matrix = mul(formMatrix(form), state.matrix);
    const inner = inheritedState(state, matrix, form.dict.lookup(N('Group')) instanceof PDFDict);
    const limits = numbers(form.dict.lookup(N('BBox')));
    if (limits.length === 4) inner.clip = common(state.clip, placed(matrix, limits));
    const content = {
      bytes,
      resources: form.dict.lookup(N('Resources')) || this.resources,
      state: inner,
      owner: form,
    };
    const cut = cutContent(this.context, content, this.area, this.depth + 1);
    if (!cut) return null;
    const known = cut.hasLost ? null : this.area.tidied.get(form);
    if (known) return { to: known, hasLost: false };
    const copy = form.dict.clone(this.context);
    for (const key of ['Filter', 'DecodeParms', 'Length', 'PieceInfo', 'Metadata', 'LastModified'])
      copy.delete(N(key));
    copy.set(N('Resources'), cut.resources);
    const to = this.context.register(PDFRawStream.of(copy, cut.bytes));
    if (!cut.hasLost) this.area.tidied.set(form, to);
    return { to, hasLost: cut.hasLost };
  }

  /** Small pictures can stand in the content itself. One that is only partly covered becomes an object like others. */
  drawInlinePicture(place) {
    const box = placed(this.state.matrix, UNIT_SQUARE);
    const marks = over(box, this.area.marks);
    if (under(box, marks) || this.isOutside(box)) {
      this.replace(place, '');
      this.noteGone(box, marks);
      return;
    }
    const instruction = this.bytes.subarray(place.start, place.end);
    const picture = readInlinePicture(this.context, instruction, this.resources);
    picture.dict.set(N('Type'), N('XObject'));
    picture.dict.set(N('Subtype'), N('Image'));
    const copy = this.hidePartOf(this.context.register(picture), box, marks);
    if (!copy) return;
    this.replace(place, this.addResource('XObject', copy) + ' Do');
    this.noteGone(null, marks);
  }

  /** Settings can hold a mask that is drawn like a form, for example the outline of a signature. */
  useSettings(name, place) {
    const settings = this.resource('ExtGState', name);
    if (!(settings instanceof PDFDict)) return;
    applySettings(this.state, settings);
    const font = settings.lookup(N('Font'));
    if (font?.lookup) this.setFont(font.lookup(0), font.lookup(1).asNumber());
    const mask = settings.lookup(N('SMask'));
    const form = mask instanceof PDFDict ? mask.lookup(N('G')) : null;
    const { matrix, clip } = this.state;
    const copy = form instanceof PDFStream ? this.cutForm(form, { ...START, matrix, clip }) : null;
    if (!copy) return;
    const newMask = mask.clone(this.context);
    newMask.set(N('G'), copy.to);
    const newSettings = settings.clone(this.context);
    newSettings.set(N('SMask'), newMask);
    this.replace(place, this.addResource('ExtGState', this.context.register(newSettings)) + ' gs');
    if (copy.hasLost) this.noteGone(null, []);
    this.area.replaced.push({ from: mask.get(N('G')), ...copy });
  }
}

const isForm = object => nameOf(object.dict.lookup(N('Subtype'))) === 'Form';

/** A mixture of colours that is made of triangles or patches, each with its own place. */
const isMesh = shading =>
  shading instanceof PDFStream && shading.dict.lookup(N('ShadingType'))?.asNumber?.() >= 4;

const formMatrix = form => {
  const matrix = numbers(form.dict.lookup(N('Matrix')));
  return matrix.length === 6 ? matrix : IDENTITY;
};

/* ---------- what each instruction does ---------- */

const points = (args, count) => {
  const values = last(args, count * 2);
  return Array.from({ length: count }, (_, i) => [values[i * 2], values[i * 2 + 1]]);
};

/** Instructions that are not listed make no difference here. */
const ACTIONS = {
  __proto__: null,

  q: cutter => cutter.save(),
  Q: cutter => cutter.restore(),
  cm: (cutter, args) => (cutter.state.matrix = mul(last(args, 6), cutter.state.matrix)),
  gs: (cutter, args, place) => cutter.useSettings(args[args.length - 1], place),
  scn: (cutter, args) => (cutter.state.pattern = cutter.patternOf(args)),
  SCN: (cutter, args) => cutter.setLineColor(args),
  sh: (cutter, args, place) => cutter.paintShading(String(args[args.length - 1]), place),

  BT: cutter => cutter.text.start(),
  ET: (cutter, args, place) => cutter.text.end(place),
  Tf: (cutter, args) =>
    cutter.setFont(cutter.resource('Font', args[args.length - 2]), ...last(args, 1)),
  Td: (cutter, args, place) => cutter.text.moveBy(...last(args, 2), place),
  TD(cutter, args, place) {
    const [x, y] = last(args, 2);
    cutter.state.leading = -y;
    cutter.text.moveBy(x, y, place, source(-y) + ' TL');
  },
  Tm: (cutter, args, place) => cutter.text.moveTo(last(args, 6), place),
  'T*': (cutter, args, place) => cutter.text.moveBy(0, -cutter.state.leading, place),
  Tj: (cutter, args, place) => cutter.text.show(valuesAt(cutter, place), place),
  TJ: (cutter, args, place) => cutter.text.show(valuesAt(cutter, place).flat(), place),
  "'"(cutter, args, place) {
    cutter.text.moveBy(0, -cutter.state.leading);
    cutter.text.show(valuesAt(cutter, place), place, { startsLine: true });
  },
  '"'(cutter, args, place) {
    const [wordSpace, charSpace] = last(args.slice(0, -1), 2);
    Object.assign(cutter.state, { wordSpace, charSpace });
    cutter.text.moveBy(0, -cutter.state.leading);
    const spacing = source(wordSpace) + ' Tw ' + source(charSpace) + ' Tc';
    cutter.text.show(valuesAt(cutter, place).slice(-1), place, { spacing, startsLine: true });
  },

  MP: (cutter, args, place) => cutter.labels.point(place),
  DP: (cutter, args, place) => cutter.labels.point(place),
  BMC: (cutter, args, place) => cutter.labels.begin(place),
  BDC: (cutter, args, place) => cutter.labels.begin(place),
  EMC: cutter => cutter.labels.end(),

  Do: (cutter, args, place) => cutter.drawObject(String(args[args.length - 1]), place),
  BI: (cutter, args, place) => cutter.drawInlinePicture(place),

  m: (cutter, args, place) => cutter.path.moveTo(place, ...points(args, 1)),
  l: (cutter, args, place) => cutter.path.lineTo(place, ...points(args, 1)),
  c: (cutter, args, place) => cutter.path.curveTo(place, ...points(args, 3)),
  v(cutter, args, place) {
    const [second, to] = points(args, 2);
    cutter.path.curveTo(place, null, second, to);
  },
  y(cutter, args, place) {
    const [first, to] = points(args, 2);
    cutter.path.curveTo(place, first, null, to);
  },
  h: (cutter, args, place) => cutter.path.closeFigure(place),
  re: (cutter, args, place) => cutter.path.addRectangle(place, ...last(args, 4)),
  W: (cutter, args, place) => (cutter.path.clip = { place, isEvenOdd: false }),
  'W*': (cutter, args, place) => (cutter.path.clip = { place, isEvenOdd: true }),
};
for (const [operator, change] of Object.entries(SETTINGS))
  ACTIONS[operator] = (cutter, args) => change(cutter.state, args);
for (const operator of ['S', 's', 'f', 'F', 'f*', 'B', 'B*', 'b', 'b*', 'n'])
  ACTIONS[operator] = (cutter, args, place) => cutter.path.paint(operator, place);

const valuesAt = (cutter, { start, end }) => operands(cutter.bytes, start, end);
