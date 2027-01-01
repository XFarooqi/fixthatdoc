// Convert image, GIF maker, split GIF, and removed photo details.
const cases = [];
export default cases;

const adder = tool => (name, files, options, expected) =>
  cases.push({ name, tool, files: [files].flat(), options, ...expected });
const convert = adder('convert-image');
const animate = adder('gif-maker');
const split = adder('split-gif');
const strip = (name, files, expected) => adder('strip-metadata')(name, files, {}, expected);

const GPS = { notes: [/GPS/] };

for (const from of ['heic', 'webp', 'avif', 'gif', 'bmp', 'ico', 'tif', 'svg'])
  for (const to of ['jpeg', 'png']) convert(`${from} to ${to}`, 'small.' + from, { to });
convert('png to jpeg', 'small.png', { to: 'jpeg' });
convert('16-bit png to jpeg', 'grey16.png', { to: 'jpeg' });
convert('printing colours to png', 'cmyk.jpg', { to: 'png' });
for (const to of ['webp', 'gif', 'bmp', 'tiff', 'ico']) {
  convert('photo to ' + to, 'photo.jpg', { to });
  convert('logo to ' + to, 'logo.png', { to }, to === 'gif' && { notes: [/half-transparent/] });
}
convert('webp without loss', 'small.png', { to: 'webp', lossless: true });
convert(
  'logo on yellow',
  'logo.png',
  { to: 'jpeg', bg: '#ffff00' },
  { notes: [/Transparent areas/] },
);
convert('already a JPG', 'photo.jpg', { to: 'jpeg' });
convert('moving gif to webp', 'clear.gif', { to: 'webp' });
convert('moving webp to gif', 'moving.webp', { to: 'gif' });
convert('moving gif to png', 'ball.gif', { to: 'png' }, { notes: [/first frame/] });
convert('every page of a TIFF', 'pages.tif', { to: 'jpeg' }, { count: 3 });
convert('one TIFF of three pictures', ['photo.jpg', 'small.png', 'gps.heic'], {
  to: 'tiff',
  one: true,
});
convert(
  'one TIFF without the broken file',
  ['small.png', 'broken.jpg', 'photo.jpg'],
  { to: 'tiff', one: true },
  { notes: [/Skipped: "broken.jpg"/] },
);
convert('place to png', 'gps.jpg', { to: 'png' }, GPS);
convert('place to jpeg', 'gps.heic', { to: 'jpeg' }, GPS);
convert('place in a JPG that stays', 'gps.jpg', { to: 'jpeg' }, GPS);
convert('place in a WebP that stays', 'gps.webp', { to: 'webp' }, GPS);
convert('place in a TIFF that stays', 'gps.tif', { to: 'tiff' }, GPS);
convert('wide drawing', 'small.svg', { to: 'png', svg: 3000 });

const FOUR = ['photo.jpg', 'portrait.jpg', 'small.png', 'gps.jpg'];
animate('four pictures', FOUR, {});
animate('four pictures as a WebP', FOUR, {
  ...{ format: 'webp', fit: 'cover' },
  ...{ side: 400, seconds: 0.25, loop: false },
});
animate('forwards and back', FOUR.slice(0, 3), { bounce: true, side: 200, loop: false });
animate('faster GIF', 'ball.gif', { seconds: 0.04, side: 240 });
animate('GIF keeps its times', 'ball.gif', { retime: false, side: 240 });
animate('pages of a TIFF', 'pages.tif', { side: 300 });
animate('only one picture', 'photo.jpg', {}, { error: /at least two/ });

split('frames of a GIF', 'ball.gif', {}, { count: 6 });
split('frames of a PNG', 'moving.png', {}, { count: 6 });
split('every second frame', 'clear.gif', { step: 2 }, { count: 3 });
split('two chosen frames', 'moving.webp', { frames: [1, 4] }, { count: 2 });
split('frames as JPG', 'clear.gif', { format: 'jpeg' }, { count: 6, notes: [/Transparent/] });
split('still picture', 'small.gif', {}, { error: /still picture/ });
split('no frame', 'ball.gif', { frames: [] }, { error: /at least one frame/ });

for (const kind of ['jpg', 'png', 'webp', 'heic', 'tif'])
  strip('details of a ' + kind, 'gps.' + kind);
strip('drawing with details', 'edited.svg');
for (const file of [
  'profile.jpg',
  'ball.gif',
  'moving.webp',
  'moving.png',
  'pages.tif',
  'grey16.png',
])
  strip('nothing lost in ' + file, file);
strip('broken file among photos', ['gps.jpg', 'broken.jpg', 'gps.png'], {
  count: 2,
  notes: [/Skipped: "broken.jpg"/],
});
