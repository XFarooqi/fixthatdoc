// Pages and PDF files as pictures: PDF to image, Extract images and Compare PDF. The files are made by
// samples/documents.py, samples/colours.py and samples/picture_kinds.py.
import { newTable } from './table.mjs';

const { cases, adder } = newTable();
export default cases;

const pages = adder('pdf-to-image');
const pictures = adder('extract-images');
const compare = adder('compare-pdf');

const TWELVE = 'twelve.pdf';
const NEW = 'twelve-new.pdf';

pages('pages become JPG files', TWELVE, { dpi: 96, pages: '1, 4-6' }, { count: 4 });
pages('a page becomes a PNG file', 'colour.pdf', { format: 'png', dpi: 72 });
pages('a page becomes a WebP file', 'colour.pdf', { format: 'webp' });
pages('printing colours look the same in a picture', 'inks.pdf', { format: 'png', dpi: 72 });

pictures('every kind of picture comes out', 'pictures.pdf', { min: 1 }, { count: 30 });
pictures('the original JPG file comes out', 'colour.pdf', {}, { count: 4 });
pictures(
  'a file without pictures is explained',
  'annex.pdf',
  {},
  { error: /No pictures were found/ },
);

compare(
  'changed words and drawings are marked',
  [TWELVE, NEW],
  {},
  {
    count: 2,
    notes: [
      /Red marks words/,
      /^New page 2 has changed words, so pictures and layout were not compared/,
    ],
  },
);
compare('only words are compared', [TWELVE, NEW], { what: 'text' }, { count: 2 });
compare('only looks are compared', [TWELVE, NEW], { what: 'look', only: false }, { count: 2 });
compare('equal files have no differences', [TWELVE, TWELVE], {}, { notes: [/No differences/] });
