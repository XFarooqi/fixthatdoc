'use strict';
// Paper sizes, and lengths in millimetres.
const DC = window.DC;
const I = (DC.img ||= {});

const MM_PER_INCH = 25.4;

/** Width and height in millimetres, upright. */
I.PAPER = {
  a3: [297, 420],
  a4: [210, 297],
  a5: [148, 210],
  letter: [215.9, 279.4],
  legal: [215.9, 355.6],
};

const nameOf = size =>
  size.length < 3 ? size.toUpperCase() : size[0].toUpperCase() + size.slice(1);

/** The same paper, laid the other way. */
I.turned = ([width, height]) => [height, width];

/** Paper sizes as the choices of an option. */
I.paperChoices = sizes => sizes.map(size => [size, nameOf(size)]);

/** How many pixels a length has. Not rounded. */
I.pixelsPerMm = dpi => dpi / MM_PER_INCH;
I.mmToPixels = (length, dpi) => Math.round((length / MM_PER_INCH) * dpi);

/** "35 x 45". Tenths of a millimetre are shown when there are any. */
I.inMm = (...lengths) => lengths.map(length => Number(length.toFixed(1))).join(' x ');
