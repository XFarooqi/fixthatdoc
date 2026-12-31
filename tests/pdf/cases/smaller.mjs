// Compress PDF and Greyscale PDF. The files are made by samples/colours.py, samples/documents.py, samples/forms.py and
// samples/picture_kinds.py. What the engine does with single pictures is checked in tests/unit/pdf-compress.test.mjs
// and tests/unit/pdf-gray.test.mjs.
import { newTable } from './table.mjs';

const { cases, adder } = newTable();
export default cases;

const compress = adder('compress-pdf');
const grey = adder('grayscale-pdf');

const SAME_FILE = /you have the original back/;

compress('the recommended level looks like the original', 'colour.pdf', {}, { silent: true });
compress('the best looking level looks like the original', 'colour.pdf', { level: 'light' });
compress('the smallest level still looks like the original', 'colour.pdf', { level: 'strong' });
compress('without a loss everything looks exactly the same', 'colour.pdf', { level: 'lossless' });
compress('photos become smaller and small text stays sharp', 'photos.pdf');
compress('a scan becomes smaller and can still be read', 'scan.pdf');
compress('printing colours stay as they are', 'inks.pdf');
compress('every kind of picture looks as before', 'pictures.pdf');
compress(
  'forms and links still work in a smaller file',
  ['form.pdf', 'twelve.pdf'],
  {},
  { count: 2 },
);
compress('details can be removed on the way', 'extras.pdf', { level: 'lossless', strip: true });
compress(
  'a locked file is unlocked and made smaller',
  'lock-rc4-128.pdf',
  {},
  {
    passwords: ['open me'],
    notes: [/was protected/],
  },
);

const below = (target, unit) => ({ level: 'target', target, unit });
compress('photos get below a size in KB', 'photos.pdf', below(400, 'KB'), { silent: true });
compress('photos get below a size in MB', 'photos.pdf', below(1, 'MB'), { silent: true });
compress('a size that cannot be reached is not claimed', 'colour.pdf', below(6, 'KB'), {
  notes: [/^Could not get below 6 KB\. [\d.]+ KB is the smallest version that keeps the text/],
  skipForm: true,
});
compress('a file that is small enough is not touched', 'annex.pdf', below(1, 'MB'), {
  notes: [/already below 1 MB, so it was not changed/],
});
compress(
  'pages become grey pictures',
  'photos.pdf',
  { level: 'raster', dpi: 90, gray: true },
  { notes: [/now a picture/] },
);
compress(
  'pages do not become larger pictures',
  'twelve.pdf',
  { level: 'raster', dpi: 200 },
  {
    notes: [SAME_FILE],
  },
);

grey('all colours of a page become grey', 'colour.pdf', {}, { silent: true });
grey('printing colours become grey', 'inks.pdf', {}, { silent: true });
grey('grey stays grey', 'grey.pdf', {}, { silent: true });
grey('a page with links and turned pages become grey', 'twelve.pdf', {}, { silent: true });
grey('every kind of picture becomes grey', 'pictures.pdf');
grey('a form becomes grey and can still be filled in', 'old-looks.pdf', {}, { silent: true });
grey('comments and fields become grey', 'on-top.pdf', {}, { silent: true });
grey('a colour that a program calculates becomes grey', 'colour-program.pdf', {}, { silent: true });
