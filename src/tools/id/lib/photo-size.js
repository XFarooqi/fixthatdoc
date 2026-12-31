'use strict';
// The sizes of passport and visa photos.
const DC = window.DC;
const ID = (DC.id ||= {});

const LEAST = 10; // mm
const MOST = 200;
const isCustom = ({ preset }) => preset === 'custom';

/** The options that every tool for such photos has. */
ID.sizeOptions = [
  {
    id: 'preset',
    type: 'select',
    label: 'Photo size',
    def: '35x45',
    choices: [
      ['35x45', '35 x 45 mm: most passports, Schengen'],
      ['50.8x50.8', '2 x 2 inch: US passport and visa'],
      ['35x35', '35 x 35 mm: square ID'],
      ['25x30', '25 x 30 mm: stamp size'],
      ['33x48', '33 x 48 mm: China visa'],
      ['custom', 'Custom size'],
    ],
  },
  { id: 'w', type: 'number', label: 'Width in mm', def: 35, min: LEAST, max: MOST, show: isCustom },
  {
    id: 'h',
    type: 'number',
    label: 'Height in mm',
    def: 45,
    min: LEAST,
    max: MOST,
    show: isCustom,
  },
];

/** The chosen width and height in millimetres. */
ID.photoSize = options =>
  isCustom(options) ? [options.w, options.h] : options.preset.split('x').map(Number);

ID.isPossible = size => size.every(side => side >= LEAST && side <= MOST);

ID.checkSize = size => {
  if (!ID.isPossible(size))
    throw new DC.UserError(`Width and height must be between ${LEAST} and ${MOST} mm.`);
};
