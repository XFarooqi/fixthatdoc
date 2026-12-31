'use strict';
// The page with both sides of an ID card: where they are, and the watermark. All lengths are millimetres.
const DC = window.DC;
const I = (DC.img ||= {});
const ID = (DC.id ||= {});

const CARD = [85.6, 53.98]; // ISO/IEC 7810 ID-1, the size of a CNIC or bank card
const LARGE = 1.5;
const MARGIN = 10;

/** The largest size for a card with this shape in its half of the page. */
function sizeIn([roomWide, roomHigh], [width, height], card) {
  const isWide = width >= height;
  const usual = isWide ? CARD : I.turned(CARD);
  const enlarged = card === 'large' ? LARGE : 1;
  const most =
    card === 'fit'
      ? [roomWide, roomHigh]
      : [Math.min(roomWide, usual[0] * enlarged), Math.min(roomHigh, usual[1] * enlarged)];
  const scale = Math.min(most[0] / width, most[1] / height);
  return { w: width * scale, h: height * scale };
}

/** Puts cards one after the other. at, across: names of the position, size and its other direction. */
function lineUp(cards, along, across, { room, card }) {
  const total = cards.reduce((sum, one) => sum + one[along.size], 0) + MARGIN * (cards.length - 1);
  let next = (along.length - total) / 2;
  return cards.map((one, index) => {
    const start =
      card === 'fit' ? MARGIN + index * (room + MARGIN) + (room - one[along.size]) / 2 : next;
    next += one[along.size] + MARGIN;
    return { ...one, [along.at]: start, [across.at]: (across.length - one[across.size]) / 2 };
  });
}

/** -> { width, height, cards: [{ x, y, w, h }] }. shapes: width and height of each picture, in any unit. */
ID.cardLayout = (shapes, { page, layout, card }) => {
  const [width, height] = I.PAPER[page];
  const isDown = layout === 'vertical';
  const half = side => (side - 3 * MARGIN) / 2;
  const room = [
    isDown ? width - 2 * MARGIN : half(width),
    isDown ? half(height) : height - 2 * MARGIN,
  ];
  const sizes = shapes.map(shape => sizeIn(room, shape, card));
  const x = { at: 'x', size: 'w', length: width };
  const y = { at: 'y', size: 'h', length: height };
  const cards = isDown
    ? lineUp(sizes, y, x, { room: room[1], card })
    : lineUp(sizes, x, y, { room: room[0], card });
  return { width, height, cards };
};

/** Middle of the watermark on a side of the page: at its start, its end or in the middle. half: half of its length. */
function middleOn(side, half, position, [start, end]) {
  if (position.includes(start)) return Math.min(half, side / 2);
  if (position.includes(end)) return Math.max(side - half, side / 2);
  return side / 2;
}

/**
 * Draws the watermark. The preview, the cards and the paper around them all use this, so that its parts fit together. The
 * pen has to be scaled to millimetres.
 */
ID.paintMark = (pen, { width, height }, options) => {
  const { text, size, color, opacity, angle, pattern, pos } = options;
  pen.save();
  pen.font = `bold ${size}px ${I.FONT}`;
  pen.fillStyle = color;
  pen.globalAlpha = opacity / 100;
  pen.textAlign = 'center';
  pen.textBaseline = 'middle';
  const turn = (angle * Math.PI) / 180;
  const long = pen.measureText(text).width;
  const put = (x, y) => {
    pen.save();
    pen.translate(x, y);
    pen.rotate(turn);
    pen.fillText(text, 0, 0);
    pen.restore();
  };
  if (pattern === 'tile') {
    const step = Math.max(long * 1.5, size * 3);
    for (let y = -height; y < height * 2; y += step)
      for (let x = -width; x < width * 2; x += step) put(x, y);
  } else {
    const GAP = 5;
    const [along, across] = [Math.abs(Math.cos(turn)), Math.abs(Math.sin(turn))];
    const halfWide = (long * along + size * across) / 2 + GAP;
    const halfHigh = (long * across + size * along) / 2 + GAP;
    put(
      middleOn(width, halfWide, pos, ['left', 'right']),
      middleOn(height, halfHigh, pos, ['top', 'bottom']),
    );
  }
  pen.restore();
};
