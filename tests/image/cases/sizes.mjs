// Resize, enlarge, crop, rotate and collage. The files are made by samples/pictures.py.
const cases = [];
export default cases;

const adder = tool => (name, files, options, expected) =>
  cases.push({ name, tool, files: [files].flat(), options, ...expected });
const resize = adder('resize-image');
const enlarge = adder('upscale-image');
const crop = adder('crop-image');
const rotate = adder('rotate-image');
const collage = adder('collage');

const SQUARE = { w: 600, h: 600 };
const BOX = { x: 0.25, y: 0.2, w: 0.5, h: 0.4 };

resize('to a width', 'photo.jpg', { w: 800 }, { silent: true });
resize('photo with a place', 'gps.jpg', { w: 400 }, { notes: [/GPS location was removed/] });
resize('photo with a date', 'dated.jpg', { w: 400 }, { silent: true });
resize('cut to a square', 'photo.jpg', { ...SQUARE, fit: 'cover', format: 'png' });
resize('square with a border', 'photo.jpg', {
  ...SQUARE,
  fit: 'pad',
  bg: '#00ff00',
  format: 'png',
});
resize('inside of a square', 'photo.jpg', SQUARE);
resize('half of a logo', 'logo.png', { mode: 'percent', percent: 50 }, { silent: true });
resize('print resolution of a JPG', 'gps.jpg', { mode: 'dpi', dpi: 300 }, { notes: [/GPS/] });
resize('print resolution of a PNG', 'small.png', { mode: 'dpi', dpi: 300 });
resize(
  'print resolution of a WebP',
  'small.webp',
  { mode: 'dpi', dpi: 300 },
  { error: /cannot store a print resolution/ },
);
const DOUBLE = { mode: 'percent', percent: 200 };
resize('larger GIF', 'ball.gif', DOUBLE, { notes: [/adds pixels, not detail/] });
resize('smaller moving WebP', 'moving.webp', { mode: 'percent', percent: 50 });
resize('all pages of a TIFF', 'pages.tif', { mode: 'percent', percent: 50 });
resize('HEIC becomes a JPG', 'small.heic', { w: 400 }, { notes: [/HEIC cannot be saved again/] });
resize('SVG becomes a PNG', 'small.svg', { w: 1600 }, { notes: [/SVG cannot be saved again/] });
resize('no size', 'photo.jpg', { w: null, h: null }, { error: /width, a height/ });
resize(
  'one of three files is broken',
  ['photo.jpg', 'broken.jpg', 'small.bmp'],
  { w: 300 },
  { count: 2, notes: [/Skipped: "broken.jpg"/] },
);
resize('broken file', 'broken.jpg', { w: 300 }, { error: /damaged/ });
resize('half of a photo', 'cut.jpg', { w: 300 }, { notes: [/is incomplete/] });

enlarge('twice as large', 'small.png', { factor: 2 }, { notes: [/no added detail/] });
enlarge('hard pixels', 'logo.png', { factor: 3, art: true });
enlarge('too large', 'megapixels48.jpg', { factor: 4 }, { error: /too large/ });

crop('without loss', 'photo.jpg', { rect: BOX }, { silent: true });
crop('without loss from a turned photo', 'gps.jpg', { rect: BOX }, { notes: [/GPS/] });
crop('to the pixel', 'odd.jpg', {
  rect: { x: 0.101, y: 0.203, w: 0.333, h: 0.4 },
  lossless: false,
});
crop('square from the middle', 'photo.jpg', { aspect: '1:1' });
crop(
  'another part of each file',
  ['small.png', 'small.bmp'],
  {
    rects: [
      { file: 0, ...BOX },
      { file: 1, x: 0, y: 0, w: 0.5, h: 0.5 },
    ],
  },
  { count: 2 },
);
crop('part of a GIF', 'ball.gif', { rect: BOX });
crop('part of all pages', 'pages.tif', { rect: BOX });
crop('printing colours stay', 'cmyk.jpg', { rect: BOX });
crop('no part', 'photo.jpg', {}, { error: /Draw the part/ });

for (const [name, turn, flip] of [
  ['right', 90, 'none'],
  ['half', 180, 'none'],
  ['left', 270, 'none'],
  ['mirrored', 0, 'fliph'],
  ['right and mirrored', 90, 'fliph'],
]) {
  rotate('photo ' + name, 'photo.jpg', { turn, flip });
  rotate('turned photo ' + name, 'gps.jpg', { turn, flip }, { notes: [/GPS/] });
}
rotate('edge that does not fit', 'odd.jpg', { turn: 90 }, { notes: [/pixels? at one edge/] });
rotate('every pixel stays', 'odd.jpg', { turn: 90, edge: 'save' });
rotate('logo turned', 'logo.png', { turn: 90 });
rotate('straightened', 'photo.jpg', { turn: 0, angle: 7 });
const FILLED = { turn: 0, angle: -7, corners: 'fill', bg: '#ff00ff' };
rotate('straightened with corners', 'photo.jpg', FILLED);
rotate('GIF turned', 'ball.gif', { turn: 90 });
rotate('nothing to turn', 'photo.jpg', { turn: 0 }, { error: /Choose a turn/ });

const FIVE = ['photo.jpg', 'portrait.jpg', 'gps.jpg', 'logo.png', 'small.webp'];
for (const layout of ['grid', 'rows', 'column', 'row'])
  collage('collage, ' + layout, FIVE, { layout, width: 1500, format: 'png' });
