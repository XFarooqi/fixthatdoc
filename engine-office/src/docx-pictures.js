// Puts the pictures and text boxes of a drawing in a Word file into the text, and tells what cannot be shown.
import { diagramLabel } from './diagram.js';
import { partsOfDrawing } from './docx-drawings.js';
import { textRun } from './docx-looks.js';
import { all, at, kid, mimeOf } from './xmlzip.js';

const POINTS_PER_EMU = 1 / 12700;
const GREY = '808080';

/** The data of a picture: { data, mime }. blip: the element that names its file. */
function pictureFile(blip, { file, links }) {
  const { warnings, zip, pictures } = file;
  const link = links[at(blip, 'r:embed') ?? at(blip, 'r:id') ?? at(blip, 'r:link')];
  if (link?.ext) {
    warnings.add('remoteimages');
    return undefined;
  }
  const data = link && zip.get(link.target);
  if (!data) {
    warnings.add('images');
    return undefined;
  }
  if (/\.(emf|wmf|emz|wmz)$/i.test(link.target)) warnings.add('metafiles');
  if (!pictures.has(link.target)) pictures.set(link.target, { data, mime: mimeOf(link.target) });
  return pictures.get(link.target);
}

/** Which shares of a picture are cut off: [left, top, right, bottom]. */
function cropOf(element) {
  const [cut] = all(element, 'srcRect');
  const shares = ['l', 't', 'r', 'b'].map(side => Number(cut?.getAttribute(side)) / 1e5 || 0);
  return shares.some(share => share > 0) ? shares : undefined;
}

/** Where a drawing stands: { from: what the place counts from, offset in points, align }. */
function placeOf(anchor, direction) {
  const place = kid(anchor, direction);
  const offset = kid(place, 'posOffset');
  return {
    from: place?.getAttribute('relativeFrom'),
    offset: offset ? Number(offset.textContent) * POINTS_PER_EMU : undefined,
    align: kid(place, 'align')?.textContent,
  };
}

/** Puts a picture into the line or, when no text flows around it, at its place on the page. x, y: its place in the drawing. */
function placePicture(img, { x = 0, y = 0 }, drawing, line) {
  const anchor = kid(drawing, 'anchor');
  const isBehind = anchor?.getAttribute('behindDoc') === '1';
  if (!isBehind && !kid(anchor, 'wrapNone')) {
    line.out.push({ img });
    return;
  }
  const across = placeOf(anchor, 'positionH');
  const down = placeOf(anchor, 'positionV');
  line.floats.push({
    img,
    w: img.w,
    h: img.h,
    x: across.offset === undefined ? undefined : across.offset + x,
    y: down.offset === undefined ? undefined : down.offset + y,
    alignX: across.align === 'left' ? undefined : across.align,
    alignY: down.align === 'top' ? undefined : down.align,
    relX: across.from,
    relY: down.from,
    behind: isBehind,
  });
}

function addPicture(part, drawing, line) {
  const picture = pictureFile(part.blip, line.context);
  if (!picture) return;
  const about = kid(kid(drawing, 'anchor') ?? kid(drawing, 'inline'), 'docPr');
  const alt = about?.getAttribute('descr') || '';
  const img = { ...picture, w: part.w, h: part.h, alt };
  const crop = cropOf(part.element);
  if (crop) img.crop = crop;
  placePicture(img, part, drawing, line);
}

const addLabel = (text, look, line) =>
  line.out.push(textRun({ ...look, i: true, color: GREY }, text));

const PARTS = {
  picture: (part, drawing, look, line) => addPicture(part, drawing, line),
  textbox: ({ element, w, h }, drawing, look, { boxes, context }) => {
    context.file.warnings.add('textboxes');
    boxes.push({ blocks: context.file.blocksOf(element, context), w, h });
  },
  watermark: ({ text }, drawing, look, { context }) =>
    context.file.warnings.add('watermark', 1, text),
  chart: (part, drawing, look, line) => {
    line.context.file.warnings.add('charts');
    addLabel('[chart]', look, line);
  },
  diagram: ({ element }, drawing, look, line) => {
    const { file, links } = line.context;
    file.warnings.add('smartart');
    const data = links[at(element, 'r:dm')]?.target;
    addLabel(diagramLabel(data && file.xml(data)), look, line);
  },
  shape: (part, drawing, look, { context }) => context.file.warnings.add('shapes'),
};

/** drawing: w:drawing, w:pict or w:object. look: that of the text around it. line: see docx-text.js */
export function addDrawing(drawing, look, line) {
  for (const part of partsOfDrawing(drawing)) PARTS[part.kind](part, drawing, look, line);
}
