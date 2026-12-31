// PPTX -> one section of the document model for each slide, with boxes at fixed places.
import { FileError, all, at, kid, kids, mimeOf, openZip, parseXml, path, rels } from './xmlzip.js';
import { diagramLabel } from './diagram.js';
import {
  THIN_LINE,
  colorMapOf,
  fillOf,
  lineOf,
  onWhite,
  paintReader,
  schemeOf,
  themePaintOf,
} from './pptx-colors.js';
import {
  EMU,
  KNOWN_SHAPES,
  groupOf,
  numberOf,
  outlinesOf,
  placeOf,
  textAreaOf,
} from './pptx-geometry.js';
import { readTable, tableStyles } from './pptx-table.js';
import { hasText, readText, readableForm } from './pptx-text.js';
import { Warn } from './warn.js';

const TEXT_INSETS = { lIns: 91440, tIns: 45720, rIns: 91440, bIns: 45720 };
/** How far the lines of a text box are turned, in degrees. */
const TURNS = { vert: 90, vert270: 270, eaVert: 90, mongolianVert: 90 };
/** Pictures that no browser can show. */
const METAFILE = /\.(emf|wmf|emz|wmz)$/i;
/** What stands in the place of an object that cannot be drawn. */
const LABELS = { charts: '[chart]', objects: '[embedded object]' };

const isTrue = value => value === '1' || value === 'true';

/** The parts of the file, each read once: { xml, relations }. */
class Parts {
  #known = new Map();

  constructor(zip) {
    this.zip = zip;
  }

  open(target) {
    if (!this.#known.has(target)) {
      const xml = parseXml(this.zip.text(target));
      this.#known.set(target, { xml, relations: rels(this.zip, target) });
    }
    return this.#known.get(target);
  }

  /** The part of a kind that belongs to another one, for example the layout of a slide. */
  of(part, type) {
    const relation = Object.values(part.relations).find(candidate => candidate.type === type);
    return relation && this.open(relation.target);
  }
}

/** The element with the name and the settings of a shape. */
const headOf = shape => kids(shape).find(child => child.localName.startsWith('nv'));
const placeholderOf = shape => path(headOf(shape), 'nvPr', 'ph');
const isHidden = shape => isTrue(kid(headOf(shape), 'cNvPr')?.getAttribute('hidden'));

const kindOf = placeholder => placeholder.getAttribute('type') ?? 'body';
/** Titles, dates, footers and slide numbers have a model of their own in the master, everything else is body text. */
function masterKindOf(kind) {
  if (kind === 'title' || kind === 'ctrTitle') return 'title';
  return ['dt', 'ftr', 'sldNum'].includes(kind) ? kind : 'body';
}

/** The shapes of the layout and the master that a placeholder takes its place and its look from. */
function modelsOf(shape, { layout, master }) {
  const placeholder = placeholderOf(shape);
  if (!placeholder) return [];
  const candidates = part => all(part.xml, 'sp').filter(placeholderOf);
  const kind = masterKindOf(kindOf(placeholder));
  const isSameKind = candidate => masterKindOf(kindOf(placeholderOf(candidate))) === kind;
  const index = placeholder.getAttribute('idx');
  const hasSameIndex = candidate =>
    index !== null && placeholderOf(candidate).getAttribute('idx') === index;
  const inLayout = candidates(layout);
  return [
    inLayout.find(hasSameIndex) ?? inLayout.find(isSameKind),
    candidates(master).find(isSameKind),
  ].filter(Boolean);
}

/** The place of a shape, or of the placeholder that it follows. */
function placeFor(shape, models, group) {
  const own = kid(kid(shape, 'spPr'), 'xfrm') ?? kid(shape, 'xfrm');
  const inherited = models.map(model => placeOf(path(model, 'spPr', 'xfrm')));
  return placeOf(own, group) ?? inherited.find(Boolean);
}

/** The picture that an a:blip stands for: { data, mime }. */
function pictureOf(blip, { zip, relations, warnings }) {
  const target = relations[at(blip, 'r:embed')]?.target;
  if (METAFILE.test(target ?? '')) warnings.add('metafiles');
  const data = target && zip.get(target);
  if (!data) warnings.add('images');
  return data ? { data, mime: mimeOf(target) } : undefined;
}

function readPicture(element, slide, group) {
  const isMedia = ['videoFile', 'audioFile'].some(name => all(element, name).length);
  if (isMedia) slide.warnings.add('media');
  const img = pictureOf(all(element, 'blip')[0], slide);
  const place = placeFor(element, modelsOf(element, slide), group);
  if (!img || !place) return [];
  const cut = all(element, 'srcRect')[0];
  const crop = ['l', 't', 'r', 'b'].map(side => (numberOf(cut, side) ?? 0) / 1e5);
  if (crop.some(share => share > 0)) img.crop = crop;
  return [{ ...place, img }];
}

/** The part of the file with the data of a diagram (SmartArt). */
function dataOfDiagram(element, { parts, relations }) {
  const target = relations[at(all(element, 'relIds')[0], 'r:dm')]?.target;
  return target && parts.open(target).xml;
}

/** A diagram is saved a second time as simple shapes. Some programs leave that out. */
function readDiagram(element, place, slide) {
  const { parts, relations, zip } = slide;
  const extension = all(dataOfDiagram(element, slide), 'dataModelExt')[0];
  const drawing = relations[extension?.getAttribute('relId')]?.target;
  if (!drawing || !zip.get(drawing)) return undefined;
  const source = parts.open(drawing);
  const group = { frame: place, left: 0, top: 0, scaleX: 1, scaleY: 1 };
  return readShapes(kid(source.xml, 'spTree'), { ...slide, relations: source.relations }, group);
}

/** A table, a chart, a diagram or an object of another program. */
function readFrame(element, slide, group) {
  const place = placeFor(element, modelsOf(element, slide), group);
  if (!place) return [];
  const table = all(element, 'tbl')[0];
  if (table) {
    const blocks = [readTable(table, { ...slide, textStyles: slide.stylesFor() }, slide)];
    return [{ ...place, blocks, inset: [0, 0, 0, 0], anchor: 't' }];
  }
  const uri = all(element, 'graphicData')[0]?.getAttribute('uri') ?? '';
  const kind = /diagram/.test(uri) ? 'smartart' : /ole/.test(uri) ? 'objects' : 'charts';
  const shapes = kind === 'smartart' && readDiagram(element, place, slide);
  if (shapes) return shapes;
  slide.warnings.add(kind);
  const preview = kind === 'objects' && all(element, 'blip')[0];
  const img = preview && pictureOf(preview, slide);
  if (img) return [{ ...place, img }];
  const text = LABELS[kind] ?? diagramLabel(dataOfDiagram(element, slide));
  const label = { x: text, size: 12, color: '808080' };
  return [
    {
      ...place,
      line: { color: 'BFBFBF', w: 1 },
      blocks: [{ t: 'p', runs: [label], align: 'center' }],
      anchor: 'ctr',
      inset: [4, 4, 4, 4],
    },
  ];
}

/** The fill of a shape: its own, that of its style, or that of the placeholder it follows. */
function fillFor(element, model, slide) {
  const properties = kid(element, 'spPr');
  const own = fillOf(properties, slide);
  if (own !== undefined || kid(properties, 'blipFill')) return own;
  const themeFill = themePaintOf(path(element, 'style', 'fillRef'), slide);
  return themeFill ?? fillOf(kid(model, 'spPr'), slide);
}

function lineFor(element, slide) {
  const settings = path(element, 'spPr', 'ln');
  const own = lineOf(settings, slide);
  if (own !== undefined) return own;
  const color = onWhite(themePaintOf(path(element, 'style', 'lnRef'), slide));
  return color ? { color, w: (numberOf(settings, 'w') ?? THIN_LINE) / EMU } : null;
}

const hasArrow = (element, end) =>
  (path(element, 'spPr', 'ln', end)?.getAttribute('type') ?? 'none') !== 'none';

/** The outline of a shape: its form, fill and line. */
function readOutline(element, model, slide) {
  const properties = kid(element, 'spPr');
  const freeForm = kid(properties, 'custGeom');
  const ownPreset = kid(properties, 'prstGeom');
  const preset = freeForm ? undefined : (ownPreset ?? path(model, 'spPr', 'prstGeom'));
  const name = preset?.getAttribute('prst') ?? 'rect';
  const isConnector = element.localName === 'cxnSp';
  const isStraight = isConnector && !/^(bent|curved)/.test(name);
  const fill = fillFor(element, model, slide);
  const line = lineFor(element, slide);
  const outline = {
    geom: isStraight ? 'line' : name,
    fill: onWhite(fill),
    line,
    isGlass: fill?.opacity < 1,
  };
  if (freeForm) outline.paths = outlinesOf(freeForm);
  const adjustment = kid(kid(preset, 'avLst'), 'gd')?.getAttribute('fmla');
  const [, value] = /^val (-?\d+)$/.exec(adjustment ?? '') ?? [];
  if (value) outline.adj = Number(value) / 1e5;
  if (line && (isConnector || name === 'line')) {
    outline.head = hasArrow(element, 'headEnd');
    outline.tail = hasArrow(element, 'tailEnd');
  }
  const isUnknown = !freeForm && !KNOWN_SHAPES.has(outline.geom);
  if (isUnknown && (fill || line)) slide.warnings.add('presets', 1, name);
  const picture = path(properties, 'blipFill', 'blip');
  const img = picture && pictureOf(picture, slide);
  return img ? { ...outline, img } : outline;
}

/** The text of a shape and how it stands in it. */
function readShapeText(element, models, slide) {
  const body = kid(element, 'txBody');
  if (!hasText(body)) return {};
  const settings = [element, ...models].map(shape => path(shape, 'txBody', 'bodyPr'));
  const settingOf = (name, standard) =>
    settings.map(setting => setting?.getAttribute(name)).find(value => value != null) ?? standard;
  const fit = kid(settings[0], 'normAutofit');
  const placeholder = placeholderOf(element);
  const styles = slide.stylesFor(placeholder && masterKindOf(kindOf(placeholder)));
  const fromModels = [...models].reverse().map(model => path(model, 'txBody', 'lstStyle'));
  return {
    blocks: readText(
      body,
      {
        styles: [...styles, ...fromModels],
        color: slide.color(path(element, 'style', 'fontRef')),
        scale: (numberOf(fit, 'fontScale') ?? 1e5) / 1e5,
        lineCut: (numberOf(fit, 'lnSpcReduction') ?? 0) / 1e5,
      },
      slide,
    ),
    anchor: settingOf('anchor', 't'),
    inset: Object.entries(TEXT_INSETS).map(([side, width]) => settingOf(side, width) / EMU),
    shrink: Boolean(fit ?? placeholder),
    nowrap: settingOf('wrap', 'square') === 'none',
  };
}

/** How far a text is turned against its shape. In a shape that was flipped over, it stands on its head. */
function turnOf(element, place) {
  const settings = path(element, 'txBody', 'bodyPr');
  const ownTurn = (numberOf(settings, 'rot') ?? 0) / 60000;
  const turn = (TURNS[settings?.getAttribute('vert')] ?? 0) + ownTurn + (place.flipV ? 180 : 0);
  return ((turn % 360) + 360) % 360;
}

/** A box of its own for a turned text: the box of the shape, turned around its centre. */
function turnedText({ x, y, w, h, rot }, text, turn) {
  const [left, top, right, bottom] = text.inset;
  const insets = {
    90: [top, right, bottom, left],
    180: [right, bottom, left, top],
    270: [bottom, left, top, right],
  };
  const isUpright = turn % 180 !== 90;
  return {
    ...text,
    x: isUpright ? x : x + (w - h) / 2,
    y: isUpright ? y : y + (h - w) / 2,
    w: isUpright ? w : h,
    h: isUpright ? h : w,
    rot: (rot + turn) % 360,
    inset: insets[turn] ?? text.inset,
  };
}

function readShape(element, slide, group) {
  const models = modelsOf(element, slide);
  const place = placeFor(element, models, group);
  if (!place) return [];
  const outline = { ...place, ...readOutline(element, models[0], slide) };
  const text = readShapeText(element, models, slide);
  if (!text.blocks) return [outline];
  // In diagrams, the text can have a place of its own.
  const ownPlace = placeOf(kid(element, 'txXfrm'), group);
  if (ownPlace) return [outline, { ...ownPlace, ...text }];
  const area = textAreaOf(outline);
  text.inset = text.inset.map((inset, side) => inset + area[side]);
  const turn = turnOf(element, place);
  return turn ? [outline, turnedText(place, text, turn)] : [{ ...outline, ...text }];
}

function readAlternate(element, slide, group) {
  const hasPicture = form =>
    all(form, 'blip').some(blip => slide.zip.get(slide.relations[at(blip, 'r:embed')]?.target));
  return readShapes(readableForm(element, hasPicture), slide, group);
}

const READERS = {
  grpSp: (element, slide, group) =>
    readShapes(element, slide, groupOf(path(element, 'grpSpPr', 'xfrm'), group)),
  AlternateContent: readAlternate,
  pic: readPicture,
  graphicFrame: readFrame,
  sp: readShape,
  cxnSp: readShape,
};

/** The shapes inside an element, in the order in which they are drawn. */
function readShapes(parent, slide, group) {
  return kids(parent).flatMap(element => {
    if (isHidden(element)) {
      if (all(element, 't').some(text => text.textContent.trim())) slide.warnings.add('hiddentext');
      return [];
    }
    // Placeholders of the layout and the master are only models: "Click to add title".
    const isModel = !slide.showsPlaceholders && placeholderOf(element);
    return isModel ? [] : (READERS[element.localName]?.(element, slide, group) ?? []);
  });
}

/** The background: { img } or { color }, or nothing when the part has none. */
function backgroundOf(part, slide) {
  const element = path(part.xml, 'cSld', 'bg');
  if (!element) return undefined;
  const source = { ...slide, relations: part.relations };
  const blip = all(element, 'blip')[0];
  const img = blip && pictureOf(blip, source);
  if (img) return { img };
  const settings = kid(element, 'bgPr');
  const color = settings ? onWhite(fillOf(settings, source)) : slide.color(kid(element, 'bgRef'));
  return color ? { color } : undefined;
}

function fontsOf(theme) {
  const read = name => {
    const element = path(theme, 'themeElements', 'fontScheme', name);
    const nameOf = script => kid(element, script)?.getAttribute('typeface') || undefined;
    return { lt: nameOf('latin'), ea: nameOf('ea'), cs: nameOf('cs') };
  };
  return { mj: read('majorFont'), mn: read('minorFont') };
}

/** What the readers have to know about a slide. */
function openSlide(own, number, deck) {
  const { parts } = deck;
  const layout = parts.of(own, 'slideLayout');
  const master = parts.of(layout, 'slideMaster');
  const theme = parts.of(master, 'theme').xml;
  const scheme = schemeOf(theme);
  const colorMap = colorMapOf(own.xml, layout.xml, master.xml);
  const masterStyles = kid(master.xml, 'txStyles');
  const paint = paintReader(scheme, colorMap);
  return {
    ...deck,
    own,
    layout,
    master,
    number,
    scheme,
    paint,
    /** The colour inside an element as it looks on white paper. */
    color: element => onWhite(paint(element)),
    textColor: scheme[colorMap?.getAttribute('tx1') || 'dk1'],
    fonts: fontsOf(theme),
    /** The most general styles for the text of a kind of placeholder, or for any other text. */
    stylesFor: kind => {
      const names = { title: 'titleStyle', body: 'bodyStyle' };
      return [deck.textStyle, kid(masterStyles, names[kind] ?? 'otherStyle')].filter(Boolean);
    },
  };
}

/** Warnings about what belongs to a slide, but is not drawn on it. */
function warnOfExtras({ own, parts, warnings }) {
  const notes = parts.of(own, 'notesSlide');
  const isNote = shape =>
    placeholderOf(shape)?.getAttribute('type') === 'body' &&
    all(shape, 't').some(text => text.textContent.trim());
  if (notes && all(notes.xml, 'sp').some(isNote)) warnings.add('notes');
  if (parts.of(own, 'comments')) warnings.add('comments');
  const isAnimation = node => node.getAttribute('presetClass');
  if (all(own.xml, 'cTn').some(isAnimation)) warnings.add('animations');
}

const doOverlap = (a, b) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * Nothing can shine through a shape in the result. One that marks a text like a highlighter pen loses its fill, so that the text
 * can still be read.
 */
function keepTextsVisible(shapes) {
  return shapes.map((shape, place) => {
    const { isGlass, ...rest } = shape;
    const isOverText = shapes
      .slice(0, place)
      .some(below => below.blocks && doOverlap(below, shape));
    return isGlass && isOverText ? { ...rest, fill: undefined } : rest;
  });
}

function readSlide(slide, page) {
  warnOfExtras(slide);
  const { own, layout, master } = slide;
  const background = [own, layout, master]
    .map(part => () => backgroundOf(part, slide))
    .reduce((found, read) => found ?? read(), undefined);
  const drawn = (part, showsPlaceholders) =>
    readShapes(
      path(part.xml, 'cSld', 'spTree'),
      { ...slide, relations: part.relations, showsPlaceholders },
      undefined,
    );
  const showsMaster = part => part.xml.getAttribute('showMasterSp') !== '0';
  const shapes = [];
  if (background?.img) shapes.push({ x: 0, y: 0, ...page, img: background.img });
  if (showsMaster(own) && showsMaster(layout)) shapes.push(...drawn(master, false));
  if (showsMaster(own)) shapes.push(...drawn(layout, false));
  shapes.push(...drawn(own, true));
  const { color: bg } = background ?? {};
  return { slide: true, page, bg, shapes: keepTextsVisible(shapes), blocks: [] };
}

export function readPptx(bytes, { hidden = false } = {}) {
  const zip = openZip(bytes);
  const parts = new Parts(zip);
  const warnings = new Warn();
  const start = Object.values(rels(zip, '')).find(({ type }) => type === 'officeDocument');
  const presentation = parts.open(start?.target || 'ppt/presentation.xml');
  if (presentation.xml?.localName !== 'presentation')
    throw new FileError('damaged', 'no presentation part');
  const size = kid(presentation.xml, 'sldSz');
  const page = { w: numberOf(size, 'cx') / EMU, h: numberOf(size, 'cy') / EMU };
  const deck = {
    zip,
    parts,
    warnings,
    styleOfTable: tableStyles(zip),
    textStyle: kid(presentation.xml, 'defaultTextStyle'),
  };
  const firstNumber = numberOf(presentation.xml, 'firstSlideNum') ?? 1;
  const sections = [];
  for (const [place, entry] of kids(kid(presentation.xml, 'sldIdLst'), 'sldId').entries()) {
    const own = parts.open(presentation.relations[at(entry, 'r:id')].target);
    if (own.xml.getAttribute('show') === '0' && !hidden) warnings.add('hiddenslides');
    else sections.push(readSlide(openSlide(own, firstNumber + place, deck), page));
  }
  const core = parseXml(zip.text('docProps/core.xml'));
  return {
    meta: {
      title: kid(core, 'title')?.textContent || '',
      author: kid(core, 'creator')?.textContent || '',
    },
    sections,
    warnings: warnings.list(),
  };
}
