// Tools that arrange pages: merge, split, extract, remove, organise, rotate, crop, pages per sheet and resize.
// checks/pages.py compares the results with the samples, page by page.
const RENAMED = /Form fields with the same name were renamed so each keeps its own value/;

const run = (name, tool, files, options, more = {}) => ({
  name,
  tool,
  files: [files].flat().map(file => file + '.pdf'),
  options,
  ...more,
});

/** Pages for "Organise PDF": [file, page] by numbers from 0. */
const arranged = (...pages) => ({ pages: pages.map(([file, page]) => ({ file, page })) });

const unusualPages = [
  run(
    'numbers stand in their place on pages that end while they are turned or scaled',
    'page-numbers',
    'open-state',
    { style: 'of', pos: 'bottom', size: 10 },
    { silent: true },
  ),
  run(
    'a watermark stands in its place on pages that end while they are turned or scaled',
    'watermark-pdf',
    'open-state',
    { preset: 'custom', layout: 'place', pos: 'top-right', text: 'Copy', angle: 0, opacity: 100 },
  ),
  run(
    'pages that end while they are turned or scaled go to other paper as they look',
    'resize-pages',
    'open-state',
    { paper: 'a5' },
    { silent: true },
  ),
  run(
    'pages that end while they are turned or scaled go on a sheet as they look',
    'pages-per-sheet',
    'open-state',
    { per: '2' },
    { silent: true },
  ),
  run(
    'every page has the size of the new paper, also when it counts in larger units',
    'resize-pages',
    'larger-units',
    { paper: 'a4' },
    { silent: true },
  ),
  run(
    'numbers have the same size on pages that count in larger units',
    'page-numbers',
    'larger-units',
    { style: 'of', pos: 'bottom', size: 10 },
    { silent: true },
  ),
  run(
    'a blank page has the size of the page before it, also when that counts in larger units',
    'organize-pdf',
    'larger-units',
    { pages: [{ file: 0, page: 0 }, { blank: true }, { file: 0, page: 2 }] },
    { silent: true },
  ),
];

const layers = [
  run('hidden layers stay hidden in extracted pages', 'extract-pages', 'hidden-layers', {
    pages: '2-3',
  }),
  run('hidden layers stay hidden when pages are removed', 'remove-pages', 'hidden-layers', {
    pages: '1',
  }),
  run(
    'hidden layers stay hidden in merged files',
    'merge-pdf',
    ['open-state', 'hidden-layers'],
    {},
  ),
  run(
    'hidden layers stay hidden in split files',
    'split-pdf',
    'hidden-layers',
    { mode: 'each' },
    { count: 3 },
  ),
  run(
    'hidden layers stay hidden on sheets with several pages',
    'pages-per-sheet',
    'hidden-layers',
    { per: '2' },
  ),
];

const forms = [
  run(
    'a page that is used twice keeps its answers in both places',
    'organize-pdf',
    'answers',
    arranged([0, 0], [0, 1], [0, 0]),
    { notes: [RENAMED] },
  ),
  run(
    'a file that is merged with itself keeps all answers',
    'merge-pdf',
    ['answers', 'answers'],
    {},
    { notes: [RENAMED] },
  ),
  run('a page keeps its answers without the other page', 'extract-pages', 'answers', {
    pages: '2',
  }),
];

const bookmarks = [
  run('bookmarks in very many levels are carried over', 'extract-pages', 'deep-bookmarks', {
    pages: '2-3',
  }),
];

export default [...unusualPages, ...layers, ...forms, ...bookmarks];
