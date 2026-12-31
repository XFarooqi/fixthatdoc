'use strict';
// Draws the watermark of one page: a text or a picture, once, from corner to corner, or all over the page.
const DC = window.DC;
const { UserError } = DC;
const P = (DC.pdf ||= {});

const MARGIN = 24; // points between a mark and the edge of the page
const LINE = 1.2; // the distance of lines, as a part of the letter size
const LARGEST = 64; // points, of a text in one place at 100 %
const TO_THE_EDGE = 0.94; // of the page may be filled by a diagonal text

const radians = degrees => (degrees * Math.PI) / 180;

/** The middle of a turned box of w x h that stands in one of nine places of the page. */
function middleOf(position, page, w, h, angle) {
  const cos = Math.abs(Math.cos(radians(angle)));
  const sin = Math.abs(Math.sin(radians(angle)));
  const width = w * cos + h * sin;
  const height = w * sin + h * cos;
  const along = (isStart, isEnd, length, size) => {
    if (isStart) return MARGIN + size / 2;
    return isEnd ? length - MARGIN - size / 2 : length / 2;
  };
  return [
    along(/left/.test(position), /right/.test(position), page.width, width),
    along(/bottom/.test(position), /top/.test(position), page.height, height),
  ];
}

/* ---------- pictures ---------- */

async function drawPicture(overlay, sheet, page, options, picture) {
  const image = await overlay.image('mark', picture);
  const isTiled = options.layout === 'tile';
  const width = (page.width * (isTiled ? 0.22 : 0.5) * Number(options.scale)) / 100;
  const height = (width * picture.height) / picture.width;
  const degrees = Number(options.angle) || 0;
  const cos = Math.cos(radians(degrees));
  const sin = Math.sin(radians(degrees));
  const drawAt = ([x, y]) =>
    sheet.drawImage(image, {
      x: x - (width / 2) * cos + (height / 2) * sin,
      y: y - (width / 2) * sin - (height / 2) * cos,
      width,
      height,
      rotate: overlay.L.degrees(degrees),
    });
  if (isTiled) pictureTiles(page, width, height).forEach(drawAt);
  else drawAt(middleOf(options.pos, page, width, height, degrees));
}

/** Every second row is moved by half a tile, like bricks. */
function pictureTiles(page, width, height) {
  const stepX = width * 1.5;
  const stepY = Math.max(height, width * 0.4) * 1.6;
  const middles = [];
  for (let y = stepY / 2, row = 0; y < page.height + stepY / 2; y += stepY, row++)
    for (let x = row % 2 ? 0 : stepX / 2; x < page.width + stepX / 2; x += stepX)
      middles.push([x, y]);
  return middles;
}

/* ---------- text ---------- */

async function drawText(overlay, sheet, page, options) {
  const text = await overlay.text();
  const lines = linesOf(text, options.text);
  const bold = options.bold !== false;
  const widths = lines.map(line => text.measure(line, { size: 100, bold }).width);
  const widest = Math.max(...widths) / 100 || 1; // at a letter size of 1
  for (const { x, y, size, angle } of textPlaces(page, lines.length, widest, options)) {
    const turn = radians(angle);
    lines.forEach((line, i) => {
      const up = ((lines.length - 1) / 2 - i) * size * LINE - size * 0.3; // to the baseline
      text.draw(sheet, line, {
        size,
        bold,
        color: options.color,
        x: x - Math.sin(turn) * up,
        y: y + Math.cos(turn) * up,
        angle,
        align: 'center',
      });
    });
  }
}

/** The lines that can be seen. A file without a mark must never look like a finished one. */
function linesOf(text, words) {
  const lines = String(words || '')
    .split('\n')
    .map(line => line.trim())
    .filter(line => P.shows(text, line));
  if (lines.length) return lines;
  const lacking = P.lacking(text);
  throw new UserError(
    lacking
      ? `No built-in font has these characters: ${lacking}. The watermark would not show at all. Type other text, or use a picture as the watermark.`
      : 'Type the watermark text first.',
  );
}

/** Where the text stands: [{ x, y, size, angle }]. x, y: its middle. widest: its width at a letter size of 1. */
function textPlaces(page, lineCount, widest, options) {
  const { layout, pos } = options;
  if (layout === 'one' || layout === 'two') return diagonals(page, lineCount, widest, options);
  const angle = Number(options.angle) || 0;
  const scale = Number(options.scale) / 100;
  if (layout === 'tile') return textTiles(page, lineCount, widest, angle, scale);
  const size = Math.min((page.width * 0.5) / widest, LARGEST) * scale;
  const [x, y] = middleOf(pos, page, widest * size, size * LINE * lineCount, angle);
  return [{ x, y, size, angle }];
}

/** From corner to corner. "two" repeats the text above and below the middle. */
function diagonals({ width, height }, lineCount, widest, { layout, exact, scale }) {
  const turn = Math.atan2(height, width);
  const cos = Math.cos(turn);
  const sin = Math.sin(turn);
  const offset = layout === 'two' ? 0.18 * height : 0;
  const tall = lineCount * LINE;
  const fitting = Math.min(
    offset ? (offset * 1.7) / tall : Infinity,
    (TO_THE_EDGE * (width - 2 * sin * offset)) / (widest * cos + tall * sin),
    (TO_THE_EDGE * (height - 2 * cos * offset)) / (widest * sin + tall * cos),
  );
  // The ready-made style is as large as banks know it. The ends of its text run off the page.
  const size = exact
    ? Math.max(36, (0.85 * Math.hypot(width, height)) / widest)
    : (fitting * Number(scale)) / 100;
  return (offset ? [1, -1] : [0]).map(side => ({
    x: width / 2 - sin * offset * side,
    y: height / 2 + cos * offset * side,
    size,
    angle: (turn * 180) / Math.PI,
  }));
}

/** Rows of text over the whole page, turned as a whole. */
function textTiles({ width, height }, lineCount, widest, angle, scale) {
  const size = Math.max(6, (width / 26) * scale);
  const stepX = widest * size + size * 3;
  const stepY = Math.max(size * (lineCount + 3.4), 24);
  const cos = Math.cos(radians(angle));
  const sin = Math.sin(radians(angle));
  const diagonal = Math.hypot(width, height);
  const rows = Math.ceil(diagonal / stepY) + 1;
  const columns = Math.ceil(diagonal / stepX) + 1;
  const reach = stepX / 2;
  const places = [];
  for (let row = -rows; row <= rows; row++)
    for (let column = -columns; column <= columns; column++) {
      const along = column * stepX + (row % 2 ? stepX / 2 : 0);
      const up = row * stepY;
      const x = width / 2 + along * cos - up * sin;
      const y = height / 2 + along * sin + up * cos;
      if (x > -reach && x < width + reach && y > -reach && y < height + reach)
        places.push({ x, y, size, angle });
    }
  return places;
}

/**
 * Adds a page with the mark to an overlay. page: { width, height } in points. options: those of the tool Watermark PDF.
 * picture: { bytes, kind, width, height } when the mark is a picture. The mark is drawn solid. It is made see-through as a
 * whole, by the stamp step or the preview.
 */
P.drawWatermark = async (overlay, page, options, picture) => {
  const sheet = overlay.page(page.width, page.height);
  if (options.kind === 'image') await drawPicture(overlay, sheet, page, options, picture);
  else await drawText(overlay, sheet, page, options);
};
