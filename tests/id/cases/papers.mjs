// Pages and photos with exact sizes. The files are made by samples/cards.py.
const cases = [];
export default cases;

const adder = tool => (name, files, options, expected) =>
  cases.push({ name, tool, files: [files].flat(), options, ...expected });
const imagesToPdf = adder('image-to-pdf');
const idCard = adder('id-card-merge');
const passport = adder('passport-photo');
const sheet = adder('photo-sheet');
const signature = adder('signature-cleaner');

const BOTH = ['front.jpg', 'back.jpg'];

imagesToPdf('pictures of all kinds in one PDF', [
  'front.jpg',
  'sideways.jpg',
  'fading.png',
  'pages.tif',
]);
imagesToPdf('pages turn with their pictures', ['front.jpg', 'upright.png'], { size: 'a4' });
imagesToPdf('a picture that fills the page', 'front.jpg', {
  size: 'a4',
  fit: 'fill',
  orient: 'portrait',
  margin: 0,
});
imagesToPdf(
  'a PDF for each picture',
  ['front.heic', 'front.webp', 'cmyk.jpg', 'grey.jpg'],
  { out: 'each', size: 'letter', orient: 'landscape' },
  { count: 4 },
);

const MARK = { mark: true, text: 'COPY', size: 48, opacity: 30, angle: -45, color: '#ff0000' };
const MIDDLE = { x: 0.25, y: 0.25, w: 0.5, h: 0.5 };
idCard('both sides of a card', BOTH);
idCard('a card in its real size', ['sideways.jpg', 'back.jpg'], {
  card: 'real',
  layout: 'horizontal',
});
idCard('a card with a mark', BOTH, MARK);
idCard('a card with many marks', ['front.png', 'back.jpg'], {
  ...MARK,
  pattern: 'tile',
  size: 14,
  page: 'legal',
});
idCard('a card with an Urdu mark', BOTH, {
  ...MARK,
  text: 'صرف بینک کے لیے',
  angle: 0,
  pos: 'top',
});
idCard('the middle of a card', ['front.jpg', 'front.png'], { crops: [MIDDLE, MIDDLE] });
idCard('a card as JPG', BOTH, { ...MARK, format: 'jpeg', card: 'real' });
idCard('a mark without text', BOTH, { ...MARK, text: '  ' }, { error: /./, skipForm: true });
idCard('only one side', 'front.jpg', {}, { error: /./ });

passport('35 x 45 mm', 'portrait.jpg', { rect: { x: 0.2, y: 0.1, w: 0.6, h: 0.6 } });
passport('2 x 2 inch in front of white', 'portrait.jpg', { preset: '50.8x50.8', white: true });
passport('a photo below 30 KB', 'portrait.jpg', { kb: 30 });
passport('a photo that is too small', 'tiny.jpg', {}, { notes: [/enlarged/] });
passport('a photo of any size', 'sideways.jpg', { preset: 'custom', w: 40, h: 25 });
passport(
  'an impossible size',
  'portrait.jpg',
  { preset: 'custom', w: 5, h: 25 },
  { error: /./, skipForm: true },
);

sheet('eight photos on a print', 'portrait.jpg');
sheet('forty photos on A4 pages', 'portrait.jpg', { format: 'pdf', sheet: 'a4', copies: 40 });
sheet(
  'a photo larger than the sheet',
  'portrait.jpg',
  { preset: 'custom', w: 200, h: 200 },
  { error: /./, skipForm: true },
);

signature('a signature without its paper', 'signature.jpg');
signature('a black signature', 'signature.jpg', { ink: 'black', trim: false });
signature('paper without a signature', 'blank.jpg', {}, { error: /./ });
