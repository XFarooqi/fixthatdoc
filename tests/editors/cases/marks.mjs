// What the PDF editor puts on pages. Places are fractions of the page as it is shown. The files are made by
// samples/pages.py and by ../pdf/samples.
import { newTable } from '../../pdf/cases/table.mjs';

const { cases, adder } = newTable();
export default cases;

const edit = adder('edit-pdf');

const PLAIN = 'plain.pdf';
const KINDS_OF_PAGES = 7;

/** One item of every kind, each in a colour of its own, so that a program can find it on the page. */
const EVERY_KIND = [
  { type: 'rect', x: 0.1, y: 0.08, w: 0.2, h: 0.1, color: '#d00000', width: 4 },
  { type: 'ellipse', x: 0.6, y: 0.08, w: 0.2, h: 0.1, color: null, fill: '#00a000' },
  { type: 'arrow', from: 'bl', x: 0.08, y: 0.22, w: 0.3, h: 0.08, color: '#0000e0', width: 3 },
  { type: 'line', x: 0.1, y: 0.2, w: 0.8, h: 0, color: '#e000e0', width: 3 },
  {
    type: 'pen',
    x: 0.6,
    y: 0.23,
    w: 0.3,
    h: 0.06,
    color: '#00b0b0',
    width: 3,
    strokes: [
      [
        [0, 0],
        [0.5, 1],
        [1, 0],
      ],
      [
        [0, 1],
        [1, 1],
      ],
    ],
  },
  { type: 'text', x: 0.5, y: 0.72, w: 0.4, text: 'HXH', size: 30, color: '#ff8000' },
  {
    type: 'cover',
    x: 0.08,
    y: 0.78,
    w: 0.3,
    h: 0.06,
    fill: '#ffff00',
    text: 'Retyped 7',
    size: 14,
  },
  { type: 'image', x: 0.55, y: 0.82, w: 0.2, h: 0.08, image: { $file: 0 } },
];

const pages = Array.from({ length: KINDS_OF_PAGES }, (_, page) => page);
edit(
  'every kind of item is where it was put, on every kind of page',
  'every-page.pdf',
  { items: pages.flatMap(page => EVERY_KIND.map(item => ({ ...item, page }))) },
  { extraFiles: ['photo.jpg'], notes: [/hidden, not removed/] },
);

const block = { type: 'text', x: 0.5, w: 0.3 };
edit(
  'text is covered, marked, wrapped and aligned',
  'letter.pdf',
  {
    items: [
      { type: 'cover', x: 0.11, y: 0.1, w: 0.3, h: 0.03, text: 'Name: Other Person', size: 14 },
      { type: 'highlight', x: 0.11, y: 0.138, w: 0.25, h: 0.02 },
      {
        ...block,
        y: 0.5,
        text: 'left words that wrap in this rather narrow little box\n\nafter an empty line',
        align: 'left',
        size: 11,
      },
      { ...block, y: 0.7, text: 'to the right', align: 'right', bold: true },
      { ...block, y: 0.8, text: 'centred', align: 'center', italic: true },
    ],
  },
  { notes: [/still inside the file/] },
);
edit(
  'half transparent items have one shade',
  PLAIN,
  {
    items: [
      {
        type: 'rect',
        x: 0.1,
        y: 0.2,
        w: 0.3,
        h: 0.1,
        color: '#ff0000',
        width: 10,
        fill: '#ff0000',
        opacity: 0.5,
      },
      { type: 'arrow', x: 0.5, y: 0.2, w: 0.3, h: 0.1, color: '#0000ff', width: 8, opacity: 0.5 },
      { type: 'image', x: 0.1, y: 0.5, w: 0.3, h: 0.085, image: { $file: 0 }, opacity: 0.5 },
    ],
  },
  { extraFiles: ['signature.png'], silent: true },
);
edit(
  'a later item lies on top',
  PLAIN,
  {
    items: [
      { type: 'rect', x: 0.2, y: 0.2, w: 0.4, h: 0.2, color: null, fill: '#ff0000' },
      { type: 'rect', x: 0.3, y: 0.25, w: 0.4, h: 0.2, color: null, fill: '#0000ff' },
    ],
  },
  { silent: true },
);
edit(
  'fields stay on top of a box, and a note says so',
  'form.pdf',
  { items: [{ type: 'rect', x: 0.2, y: 0.3, w: 0.4, h: 0.05, color: null, fill: '#ff0000' }] },
  { notes: [/Fields and comments always show on top/] },
);
edit(
  'text that leaves the page is reported',
  PLAIN,
  { items: [{ type: 'text', x: 0.1, y: 0.97, w: 0.3, text: 'one\ntwo\nthree' }] },
  { notes: [/runs over the edge of page 1/] },
);
edit(
  'Arabic and Urdu are joined and read from the right',
  PLAIN,
  {
    items: [
      { type: 'text', x: 0.1, y: 0.1, w: 0.8, size: 20, text: 'مرحبا بالعالم' },
      { type: 'text', x: 0.1, y: 0.3, w: 0.8, size: 20, text: 'یہ اردو ہے' },
    ],
  },
  { silent: true },
);

const MORE = { items: [{ type: 'text', x: 0.1, y: 0.3, w: 0.3, text: 'more' }] };
edit('a signed file is changed with a warning', 'signed.pdf', MORE, {
  notes: [/digital signature/],
});
edit('a locked file is unlocked and changed', 'lock-aes-256.pdf', MORE, {
  passwords: ['open me'],
  notes: [/was protected/],
});

// ---------- refused

const box = { type: 'rect', x: 0.1, y: 0.1, w: 0.3, h: 0.1 };
const words = text => ({ type: 'text', x: 0.1, y: 0.1, w: 0.3, text });
for (const [name, item, error] of [
  ['a page without anything new', null, /Add something/],
  ['a text of spaces', words('  '), /Add something/],
  ['a text of signs that nobody sees', words('\u200b\u200e \u2060'), /Add something/],
  ['letters without a font', words('COPY 机密'), /No built-in font has these characters: 机 密/],
  ['a letter that only one font knows', words('ok \ue123'), /No built-in font has this character/],
  ['an unknown kind of item', { ...box, type: 'blob' }, /Item 1 has an unknown type/],
  ['a page that does not exist', { ...box, page: 9 }, /page 10, but the file has 1 page/],
  ['a place that is no number', { ...box, x: 'a' }, /no usable value for x/],
  ['a place outside the page', { ...box, x: 1.2 }, /outside the page/],
  ['a colour that is none', { ...box, color: 'red' }, /not a colour/],
  ['a picture that is missing', { ...box, type: 'image' }, /has no picture/],
])
  edit(`refused: ${name}`, PLAIN, { items: item ? [item] : [] }, { error, skipForm: true });
