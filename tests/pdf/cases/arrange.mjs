// The daily work with pages: merge, split, extract, remove, organise, rotate, crop, pages per sheet, resize.
// Unusual pages have a table of their own, pages.mjs. The files are made by samples/documents.py and samples/forms.py.
import { newTable } from './table.mjs';

const { cases, adder } = newTable();
export default cases;

const merge = adder('merge-pdf');
const split = adder('split-pdf');
const extract = adder('extract-pages');
const remove = adder('remove-pages');
const organise = adder('organize-pdf');
const rotate = adder('rotate-pdf');
const crop = adder('crop-pdf');
const sheets = adder('pages-per-sheet');
const resize = adder('resize-pages');

const TWELVE = 'twelve.pdf';
const ANNEX = 'annex.pdf';
const LINKS = /link.* cannot be clicked any more/;

merge('merged files keep their bookmarks and links', [TWELVE, ANNEX, 'photo.jpg'], {
  ranges: ['1-3, 7', '', ''],
});
merge(
  'merged forms keep all their fields',
  ['form.pdf', 'filled.pdf'],
  {},
  {
    notes: [/renamed/],
  },
);
merge(
  'merged fields stay in their groups',
  ['groups.pdf', 'groups.pdf'],
  {},
  { notes: [/renamed/] },
);
merge('every merged file starts on the front of a sheet', [ANNEX, 'extras.pdf'], {
  even: true,
  marks: false,
});
merge('one file cannot be merged', TWELVE, {}, { error: /at least two/ });
merge(
  'a page that does not exist is named with its file',
  [TWELVE, ANNEX],
  { ranges: ['', '9'] },
  { error: /"annex\.pdf": Page 9 does not exist/ },
);

split(
  'a file is split into ranges, also backwards',
  TWELVE,
  { mode: 'ranges', ranges: '1-3, 5, 12-10' },
  { count: 3, notes: [/link/] },
);
split('a file is split after every five pages', TWELVE, { mode: 'every', every: 5 }, { count: 3 });
split('every page becomes a file', TWELVE, { mode: 'each' }, { count: 12 });
split('parts stay below a size', 'long.pdf', { mode: 'size', max: 0.02 }, { count: 3 });
split(
  'splitting needs ranges',
  TWELVE,
  { mode: 'ranges', ranges: '' },
  { error: /Enter the page ranges/ },
);

extract('pages are extracted in the order that was typed', TWELVE, { pages: '8, 1-2' });
extract(
  'every extracted page gets a file',
  TWELVE,
  { pages: '4, 6', each: true },
  {
    count: 2,
  },
);
remove('pages are removed with their bookmarks', TWELVE, { pages: 'even' });
remove('not every page can be removed', TWELVE, { pages: 'all' }, { error: /every page/ });

organise('pages of several files are put in order and turned', [TWELVE, ANNEX, 'signature.png'], {
  pages: [
    { file: 1, page: 2 },
    { file: 0, page: 4, rotate: 90 },
    { blank: true },
    { file: 0, page: 0 },
    { file: 0, page: 0, rotate: 180 },
    { file: 2, page: 0 },
  ],
});
organise('without a plan all pages stay in their order', [ANNEX, TWELVE]);

rotate('all pages are turned', [TWELVE, ANNEX], { by: 90 }, { count: 2 });
rotate('only pages that stand upright are turned', TWELVE, {
  by: 270,
  which: 'portrait',
  extra: { 3: 180 },
});
rotate(
  'a choice without a page is explained',
  ANNEX,
  { by: 90, which: 'landscape' },
  { error: /No page matches/ },
);

crop(
  'a frame cuts all pages alike',
  TWELVE,
  { box: { x: 0.1, y: 0.2, w: 0.5, h: 0.4 } },
  { notes: [/hidden, not deleted/] },
);
crop('pages are cropped to what is on them', TWELVE, { mode: 'auto', margin: 5 });
crop(
  'a frame around everything crops nothing',
  TWELVE,
  { box: { x: 0, y: 0, w: 1, h: 1 } },
  { error: /nothing to crop/ },
);

sheets(
  'four pages go on a sheet',
  TWELVE,
  { per: '4', border: true },
  {
    notes: [LINKS],
  },
);
sheets(
  'the values of a form are printed on the sheets',
  'form.pdf',
  { per: '2' },
  {
    notes: [/Form fields look as before/],
  },
);
sheets('sheets are filled from the right and downwards', TWELVE, {
  per: '6',
  rtl: true,
  order: 'down',
  paper: 'letter',
});
sheets('a booklet can be folded', ANNEX, { per: 'booklet' });
sheets(
  'a value that no font can draw is named',
  'old-looks-urdu.pdf',
  { per: '2' },
  { notes: [/this form field could not be drawn, so check it on the sheets: urdu/] },
);

resize('pages go to other paper with their links', TWELVE, { paper: 'letter', margin: 10 });
resize('forms go to smaller paper', 'form.pdf', { paper: 'a5' });
resize('patterns and gradients go to larger paper', 'colour.pdf', {
  paper: 'custom',
  w: 420,
  h: 700,
});
resize(
  'pages that are not scaled are cut off',
  TWELVE,
  { paper: 'a5', scale: 'none' },
  { notes: [/cut off/] },
);
