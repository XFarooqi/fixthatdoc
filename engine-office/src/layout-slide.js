// Slides: boxes with text, pictures and shapes at fixed places.
import { layOutBlocks } from './layout-flow.js';
import { drawStack, stackHeight } from './layout-stack.js';
import { shapeItems } from './shapes.js';

/** The space between the edge of a text box and its text: left, top, right, bottom. */
const INSET = [7.2, 3.6, 7.2, 3.6];
const DEFAULT_SIZE = 18;
/** Text that is too long for its box gets smaller in these steps. */
const SHRINK = { first: 0.95, step: 0.06, last: 0.4 };

function smaller(block, factor) {
  if (block.t !== 'p') return block;
  const { list } = block;
  const shrunk = style => ({ ...style, size: (style?.size || DEFAULT_SIZE) * factor });
  return {
    ...block,
    before: (block.before || 0) * factor,
    runs: block.runs.map(shrunk),
    list: list && { ...list, style: list.style?.size ? shrunk(list.style) : list.style },
  };
}

/** The text of a box, in letters so small that it fits when the box asks for that. */
async function textOf({ blocks, shrink }, width, height, context) {
  let pieces = await layOutBlocks(blocks, width, context);
  if (!shrink) return pieces;
  const { first, step, last } = SHRINK;
  for (let factor = first; stackHeight(pieces) > height + 1 && factor > last; factor -= step)
    pieces = await layOutBlocks(
      blocks.map(block => smaller(block, factor)),
      width,
      context,
    );
  return pieces;
}

async function drawText(display, shape, slideWidth, context) {
  const { x, y, w, h, nowrap, anchor } = shape;
  const [left, top, right, bottom] = shape.inset || INSET;
  const width = w - left - right;
  const inside = {
    ...context,
    isCell: true,
    overhang: { left: Infinity, right: Infinity },
    // Text that is not broken into lines leaves its box, on the side to which it runs. It never gets wider than the slide.
    spill: nowrap ? Math.max(0, slideWidth - width) : 0,
  };
  const pieces = await textOf(shape, width, h - top - bottom, inside);
  const height = stackHeight(pieces);
  let textY = y + top;
  if (anchor === 'ctr') textY = y + top + (h - top - bottom - height) / 2;
  if (anchor === 'b') textY = y + h - bottom - height;
  drawStack(pieces, display, x + left, textY);
}

/** The display list of a slide. */
export async function drawSlide({ shapes }, { w: slideWidth }, context) {
  const display = [];
  for (const shape of shapes) {
    const { x, y, w, h, fill, line, img, blocks } = shape;
    const angle = shape.rot ? shape.rot % 360 : 0;
    if (angle) display.push({ k: 'turn', angle, x: x + w / 2, y: y + h / 2 });
    if (fill || line) display.push(...shapeItems(shape));
    if (img) display.push({ k: 'img', x, y, w, h, img });
    if (blocks) await drawText(display, shape, slideWidth, context);
    if (angle) display.push({ k: 'end' });
  }
  return display;
}
