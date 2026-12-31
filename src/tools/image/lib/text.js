'use strict';
// Writing on pictures: breaking a text into lines and finding the largest size that fits. The browser draws the
// letters, so every script works for which the device has a font.
const DC = window.DC;
const I = (DC.img ||= {});

I.FONT =
  '"Helvetica Neue", Helvetica, Arial, "Noto Sans", "Noto Naskh Arabic", "Geeza Pro", sans-serif';

const LINE_HEIGHT = 1.16; // of the font size
const SIZE_STEPS = 18;
const CLOSE_ENOUGH = 0.4; // pixels

const RIGHT_TO_LEFT =
  /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u;

/** The first letter decides, as in a text field with dir="auto". */
const directionOf = line => {
  const [letter] = /\p{L}/u.exec(line) || [''];
  return RIGHT_TO_LEFT.test(letter) ? 'rtl' : 'ltr';
};

/** Writes one line. Without the direction, the full stop of an Arabic sentence would stand on its right. */
I.writeLine = (pen, line, x, y, { outlined = false } = {}) => {
  pen.direction = directionOf(line);
  if (outlined) pen.strokeText(line, x, y);
  else pen.fillText(line, x, y);
};

/** From now on, a place for text is where its middle comes to be. */
I.alignToMiddle = pen => {
  pen.textAlign = 'center';
  pen.textBaseline = 'middle';
};

/** The lines of a text in the current font of the pen. Only a single word can be wider than `width`. */
I.wrapText = (pen, text, width) => {
  const lines = [];
  for (const paragraph of String(text || '').split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/)) {
      const longer = line ? line + ' ' + word : word;
      if (line && pen.measureText(longer).width > width) {
        lines.push(line);
        line = word;
      } else line = longer;
    }
    lines.push(line);
  }
  return lines;
};

/**
 * The largest size at which a text fits into a box: { size, lines, lineHeight }. font(size) is a font as CSS has it.
 * most: a size that it must not exceed.
 */
I.fitText = (pen, text, { width, height, font, most = Infinity }) => {
  const at = size => {
    pen.font = font(size);
    const lines = I.wrapText(pen, text, width);
    return { size, lines, lineHeight: size * LINE_HEIGHT };
  };
  const isFitting = ({ size, lines }) =>
    lines.length * size * LINE_HEIGHT <= height &&
    lines.every(line => pen.measureText(line).width <= width);
  let best = at(1);
  let low = 1;
  let high = Math.min(most, height);
  for (let step = 0; step < SIZE_STEPS && high - low > CLOSE_ENOUGH; step++) {
    const tried = at((low + high) / 2);
    if (isFitting(tried)) {
      best = tried;
      low = tried.size;
    } else high = tried.size;
  }
  return best;
};
