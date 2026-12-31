'use strict';
// Draws what the photo editor puts on a picture: texts, frames, circles, lines and arrows.
const DC = window.DC;
const I = (DC.img ||= {});

const WHOLE_TURN = 2 * Math.PI;
const HALF_A_HEAD = 0.45; // radians, how far each side of an arrow head stands away from its line

function drawText(pen, item, { x, y, w, h }) {
  const { text, bold, color, back } = item;
  if (back) {
    pen.fillStyle = back;
    pen.fillRect(x, y, w, h);
    pen.fillStyle = color;
  }
  const font = size => `${bold === false ? '' : 'bold '}${size}px ${I.FONT}`;
  const { size, lines, lineHeight } = I.fitText(pen, text, { width: w * 0.96, height: h, font });
  pen.font = font(size);
  I.alignToMiddle(pen);
  for (const [index, line] of lines.entries())
    I.writeLine(pen, line, x + w / 2, y + h / 2 + (index - (lines.length - 1) / 2) * lineHeight);
}

function drawRectangle(pen, { fill }, { x, y, w, h }, thickness) {
  if (fill) pen.fillRect(x, y, w, h);
  else {
    // The line stays inside the box.
    const [wide, high] = [w, h].map(side => Math.max(0, side - thickness));
    pen.strokeRect(x + thickness / 2, y + thickness / 2, wide, high);
  }
}

function drawEllipse(pen, { fill }, { x, y, w, h }, thickness) {
  const [across, down] = [w, h].map(side => Math.max(0.5, (fill ? side : side - thickness) / 2));
  pen.beginPath();
  pen.ellipse(x + w / 2, y + h / 2, across, down, 0, 0, WHOLE_TURN);
  if (fill) pen.fill();
  else pen.stroke();
}

/** A line goes from one corner of its box to the opposite one: { start: [x, y], end: [x, y] }. */
function endsOf({ dir, isReversed }, { x, y, w, h }) {
  const [left, right] = isReversed ? [x + w, x] : [x, x + w];
  const [top, bottom] = dir === 'up' ? [y + h, y] : [y, y + h];
  return { start: [left, top], end: [right, bottom] };
}

function drawLine(pen, item, box) {
  const { start, end } = endsOf(item, box);
  pen.beginPath();
  pen.moveTo(...start);
  pen.lineTo(...end);
  pen.stroke();
}

function drawArrow(pen, item, box, thickness) {
  const { start, end } = endsOf(item, box);
  const [x, y] = end;
  const angle = Math.atan2(y - start[1], x - start[0]);
  const head = Math.min(Math.hypot(box.w, box.h) * 0.4, thickness * 5);
  const behind = (distance, turn = 0) => [
    x - Math.cos(angle + turn) * distance,
    y - Math.sin(angle + turn) * distance,
  ];
  pen.beginPath();
  pen.moveTo(...start);
  pen.lineTo(...behind(head * 0.8)); // the thick line would stand out of the point
  pen.stroke();
  pen.beginPath();
  pen.moveTo(...end);
  pen.lineTo(...behind(head, -HALF_A_HEAD));
  pen.lineTo(...behind(head, HALF_A_HEAD));
  pen.closePath();
  pen.fill();
}

const DRAWERS = {
  text: drawText,
  rect: drawRectangle,
  ellipse: drawEllipse,
  line: drawLine,
  arrow: drawArrow,
};

/**
 * items: [{ type, x, y, w, h, color, ... }] with fractions of the picture. type: text (text, bold, back: a colour behind
 * it), rect and ellipse (fill), line and arrow (dir "up", isReversed). thick: percent of the shorter side.
 */
I.paintObjects = (pen, width, height, items) => {
  for (const item of items) {
    const box = { x: item.x * width, y: item.y * height, w: item.w * width, h: item.h * height };
    const thickness = Math.max(1, ((item.thick || 1) / 100) * Math.min(width, height));
    pen.save();
    pen.strokeStyle = pen.fillStyle = item.color;
    pen.lineWidth = thickness;
    pen.lineJoin = pen.lineCap = 'round';
    DRAWERS[item.type](pen, item, box, thickness);
    pen.restore();
  }
};
