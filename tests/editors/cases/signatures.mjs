// What Sign PDF puts on pages. The files are made by samples/pages.py and ../pdf/samples/documents.py.
import { newTable } from '../../pdf/cases/table.mjs';

const { cases, adder } = newTable();
export default cases;

const sign = adder('sign-pdf');

const NO_CERTIFICATE = /not a certificate-based/;
const INK = {
  type: 'pen',
  strokes: [
    [
      [0.02, 0.8],
      [0.2, 0.1],
      [0.4, 0.9],
      [0.6, 0.2],
      [0.98, 0.5],
    ],
  ],
  thick: 0.02,
  color: '#1b2a6b',
};
const PICTURE = { type: 'image', x: 0.5, y: 0.8, w: 0.3, h: 0.085, image: { $file: 0 } };

sign(
  'a drawn signature is on all pages, the date on some',
  'every-page.pdf',
  {
    items: [
      { ...INK, page: 0, pages: 'all', x: 0.6, y: 0.85, w: 0.3, h: 0.06 },
      {
        type: 'text',
        fit: true,
        page: 0,
        pages: '2-4',
        x: 0.1,
        y: 0.9,
        w: 0.3,
        h: 0.03,
        text: '23 December 2026',
        color: '#a00000',
      },
    ],
  },
  { notes: [NO_CERTIFICATE] },
);
sign(
  'a picture of a signature',
  'plain.pdf',
  { items: [PICTURE] },
  {
    extraFiles: ['signature.png'],
    notes: [NO_CERTIFICATE],
  },
);
sign(
  'a file with a digital signature is signed with a warning',
  'signed.pdf',
  { items: [{ ...INK, page: 0, x: 0.6, y: 0.85, w: 0.3, h: 0.06 }] },
  { notes: [/digital signature. Any change/] },
);
sign(
  'a picture on 300 pages is stored once',
  'long.pdf',
  { items: [{ ...PICTURE, pages: 'all' }] },
  { extraFiles: ['signature.png'] },
);
sign(
  'nothing to sign with',
  'plain.pdf',
  {},
  {
    error: /Put your signature on a page first/,
    skipForm: true,
  },
);
