// Form fields whose stored looks show something else than their values. Browsers and Acrobat draw such fields anew, but
// a tool that only copies the looks would print the old answers. Made by samples/forms.py.
import { newTable } from './table.mjs';

const { cases, adder } = newTable();
export default cases;

const OLD = 'old-looks.pdf';
const URDU = 'old-looks-urdu.pdf';

adder('fill-form')('flat answers are the values', OLD, { flatten: true });
adder('fill-form')('flat answers are the values, also in Urdu', URDU, { flatten: true });
adder('fill-form')('one new answer brings all looks up to date', OLD, {
  values: { emptied: 'now full' },
});
adder('fill-form')('one new answer brings all looks up to date, also in Urdu', URDU, {
  values: { emptied: 'now full' },
});
adder('pages-per-sheet')('a sheet shows the values', OLD, { per: '2' });
adder('pdf-to-image')('a picture shows the values', OLD, { format: 'png', dpi: 96 });

adder('compress-pdf')('fields keep their values when a file gets smaller', OLD);
adder('rotate-pdf')('fields keep their values on turned pages', OLD, { by: 90 });
adder('page-numbers')('fields keep their values next to page numbers', OLD);
adder('watermark-pdf')('fields keep their values under a watermark', OLD, { text: 'COPY' });
adder('resize-pages')('fields keep their values on another paper', OLD, { paper: 'a5' });
adder('grayscale-pdf')('fields keep their values in grey', OLD);
adder('protect-pdf')('fields keep their values in a protected file', OLD, {
  limits: true,
  owner: 'boss',
});
adder('redact-pdf')('fields keep their values outside a black box', OLD, {
  rects: [{ page: 0, x: 0.05, y: 0.9, w: 0.1, h: 0.03 }],
});
