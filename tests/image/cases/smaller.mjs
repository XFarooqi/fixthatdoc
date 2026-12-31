// Compress image and the photo for online forms: smaller files, and what must not get lost.
const cases = [];
export default cases;

const adder =
  (tool, always = {}) =>
  (name, files, options, expected) =>
    cases.push({
      name,
      tool,
      files: [files].flat(),
      options: { ...always, ...options },
      ...expected,
    });
const byQuality = adder('compress-image');
const lossless = adder('compress-image', { mode: 'lossless' });
const toSize = adder('compress-image', { mode: 'size' });
const forForm = adder('target-image');

const GPS = { notes: [/GPS/] };

byQuality('JPG by quality', 'photo.jpg', {}, { silent: true });
byQuality('place by quality', 'gps.jpg', { quality: 60 }, GPS);
byQuality('no details by quality', 'gps.jpg', { quality: 60, meta: false });
byQuality('screenshot by quality', 'screen.png', {});
byQuality('photo as a PNG', 'small.png', {}, { notes: [/is a photo in PNG format/] });
byQuality('WebP by quality', 'small.webp', { quality: 50 });
byQuality('BMP by quality', 'small.bmp', {}, { notes: [/BMP has no compression/] });
byQuality('HEIC by quality', 'gps.heic', { quality: 40 });
byQuality('AVIF by quality', 'small.avif', { quality: 40 });
byQuality('GIF by quality', 'ball.gif', {});
byQuality('GIF as a WebP', 'ball.gif', { format: 'webp' });
byQuality('moving PNG stays', 'moving.png', {}, { notes: [/animated PNG/] });
byQuality('moving PNG as a WebP', 'moving.png', { format: 'webp' });
byQuality('JPG as a WebP', 'photo.jpg', { format: 'webp' });
byQuality('smaller side', 'photo.jpg', { side: 800 });
byQuality('pages of a TIFF as JPG', 'pages.tif', { format: 'jpeg', quality: 60 }, { count: 3 });
byQuality(
  'broken file between two others',
  ['photo.jpg', 'broken.jpg', 'small.png'],
  { format: 'webp' },
  { count: 2, notes: [/Skipped: "broken.jpg"/] },
);
byQuality('no picture', 'text.jpg', {}, { error: /./ });

lossless('JPG without loss', 'photo.jpg', {}, { silent: true });
lossless('progressive JPG without loss', 'progressive.jpg');
lossless('printing colours without loss', 'cmyk.jpg');
lossless('place without loss', 'gps.jpg', {}, GPS);
lossless('no details without loss', 'gps.jpg', { meta: false });
lossless('PNG without loss', 'screen.png', {}, { silent: true });
lossless('16-bit PNG without loss', 'grey16.png');
lossless('PNG with a place', 'gps.png', {}, GPS);
lossless('WebP with a place', 'gps.webp', {}, GPS);
lossless('HEIC with a place', 'gps.heic', {}, GPS);
lossless('TIFF pages without loss', 'pages.tif');
lossless(
  'TIFF with more colours stays',
  'cmyk16.tif',
  {},
  { notes: [/left as it was/], never: [/16-bit/] },
);

toSize('JPG to 150 KB', 'photo.jpg', { kb: 150 });
toSize('JPG to 10 KB', 'photo.jpg', { kb: 10 });
toSize('place to 30 KB', 'gps.jpg', { kb: 30 });
toSize(
  'too small for all pixels',
  'photo.jpg',
  { kb: 10, shrink: false },
  { notes: [/could not be brought under 10 KB with all its pixels/] },
);
toSize('already small', 'screen.png', { kb: 500 }, { notes: [/already under 500 KB/] });
toSize('PNG to 100 KB', 'small.png', { kb: 100 });
toSize('WebP to 30 KB', 'photo.jpg', { kb: 30, format: 'webp' });
toSize('GIF to 3 KB', 'ball.gif', { kb: 3 });
toSize('moving WebP to 3 KB', 'moving.webp', { kb: 3 });
toSize('HEIC to 30 KB', 'gps.heic', { kb: 30 });
toSize('pages to a size', 'pages.tif', { kb: 100 }, { error: /3 pages/ });
toSize(
  'three files to 60 KB',
  ['photo.jpg', 'portrait.jpg', 'small.bmp'],
  { kb: 60 },
  { count: 3 },
);

forForm('photo for a visa', 'portrait.jpg', { w: 350, h: 450, max: 100 });
forForm('200 dpi', 'portrait.jpg', { w: 200, h: 230, max: 20, dpi: 200 });
forForm('from 120 to 240 KB', 'photo.jpg', { w: 600, h: 600, max: 240, min: 120 });
forForm('with a border', 'photo.jpg', { w: 600, h: 600, max: 200, fit: 'pad' });
forForm('chosen part', 'photo.jpg', {
  ...{ w: 300, h: 300, max: 60 },
  rects: [{ file: 0, x: 0, y: 0, w: 0.28125, h: 0.5 }],
});
forForm('signature as a PNG', 'signature.jpg', { w: 300, h: 100, max: 30, format: 'png' });
forForm('small logo filled up', 'logo.png', { w: 100, h: 100, max: 50, min: 20 });
forForm('form with a place', 'gps.jpg', { w: 400, h: 300, max: 60 });
forForm(
  'too many pixels',
  'photo.jpg',
  { w: 2000, h: 2000, max: 10 },
  { notes: [/cannot get under 10 KB/] },
);
forForm('enlarged', 'small.png', { w: 1200, h: 675, max: 500 }, { notes: [/it was enlarged/] });
forForm(
  'smallest above largest',
  'photo.jpg',
  { w: 300, h: 300, max: 50, min: 60 },
  { error: /below the largest/ },
);
