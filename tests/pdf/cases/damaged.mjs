// Files with faults. A tool either uses what can be read and says what is missing, or refuses with a plain sentence.
// Turning the pages stands for every tool that changes a file: they all open it in the same way.
// The samples come from samples/damaged.py. checks/damaged.py looks which pages the results have.
const turn = (name, file, more = {}) => ({
  name,
  tool: 'rotate-pdf',
  files: [file + '.pdf'],
  options: { by: 90 },
  ...more,
});
const repair = (name, file, more = {}) => ({
  name,
  tool: 'repair-pdf',
  files: [file + '.pdf'],
  options: {},
  ...more,
});

const missingPages = [
  turn('a page that is lost is reported', 'lost-page', {
    notes: [/^"lost-page\.pdf" is damaged\. 1 of its 4 pages cannot be read and is missing\.$/],
  }),
  turn('a broken download gives the pages that are there, and says how many are lost', 'cut-off', {
    notes: [
      /^"cut-off\.pdf" is damaged\. 3 of its 8 pages cannot be read and are missing\. More may be missing/,
    ],
  }),
  turn(
    'a broken download without its list of pages gives the pages that are there',
    'cut-off-list',
    {
      notes: [/^"cut-off-list\.pdf" is damaged\. Pages may be missing, so check the result\.$/],
    },
  ),
  {
    name: 'a lost page is reported when files are merged',
    tool: 'merge-pdf',
    files: ['lost-page.pdf', 'no-index.pdf'],
    options: {},
    notes: [/^"lost-page\.pdf" is damaged\. 1 of its 4 pages/],
    never: [/no-index/],
  },
  turn('a page whose drawing is lost is reported', 'lost-parts', {
    notes: [/^"lost-parts\.pdf" is damaged\. Page 2 cannot be read and is empty\.$/],
  }),
];

const nothingLost = [
  turn('a list of pages that leads back into itself has every page once', 'endless-list', {
    silent: true,
  }),
  turn('pages that nobody counted are kept', 'wrong-count', { silent: true }),
  turn('pages that do not say that they are pages are kept', 'unnamed-pages', { silent: true }),
  turn('a file without its index is read', 'no-index', { silent: true }),
  turn('a file with wrong lengths is read', 'wrong-lengths', { silent: true }),
  turn('a file with a senseless part is read', 'deep-nesting', { silent: true }),
  turn('pages with a senseless rotation can be turned', 'odd-rotation', { silent: true }),
  turn('a word in a text does not make a file count as protected', 'word-for-lock', {
    silent: true,
  }),
  {
    name: 'pages that nobody counted can be cropped',
    tool: 'crop-pdf',
    files: ['wrong-count.pdf'],
    options: { mode: 'auto' },
    notes: [/hidden, not deleted/],
  },
];

const protect = file => ({
  name: `a damaged file can be protected (${file})`,
  tool: 'protect-pdf',
  files: [file + '.pdf'],
  options: { password: 'secret', again: 'secret' },
  notes: [/Keep the password safe/],
});

const refused = [
  ...['rotate-pdf', 'organize-pdf', 'pages-per-sheet', 'repair-pdf'].map(tool => ({
    name: `a file without pages is refused (${tool})`,
    tool,
    files: ['no-pages.pdf'],
    options: {},
    error: /^"no-pages\.pdf" has no pages\.$/,
  })),
  ...['rotate-pdf', 'repair-pdf', 'unlock-pdf'].map(tool => ({
    name: `a file that needs a certificate is refused (${tool})`,
    tool,
    files: ['certificate.pdf'],
    options: {},
    error: /^"certificate\.pdf" is not locked with a password, but in another way/,
  })),
  {
    name: 'a page that cannot be checked is not redacted',
    tool: 'redact-pdf',
    files: ['endless-drawing.pdf'],
    options: { rects: [{ page: 0, x: 0.1, y: 0.1, w: 0.5, h: 0.1 }] },
    error: /^This PDF is damaged or too complex to check/,
  },
  {
    name: 'the next file can be redacted after one that could not be checked',
    tool: 'redact-pdf',
    files: ['word-for-lock.pdf'],
    options: { find: 'page 3' },
    notes: [/Search finds text only/],
  },
];

const repaired = [
  repair('a repaired file has the pages that could be found', 'cut-off', {
    notes: [/3 of its 8 pages cannot be read and are missing\./, /Check that no page is missing/],
  }),
  repair('a repair says which parts are lost', 'lost-parts', {
    notes: [/Pages 1-2 cannot be read and are empty\. Pictures are missing on page 3\./],
  }),
  repair('a repair puts small faults right', 'wrong-lengths', {
    notes: [/The file had faults, which were put right\. Nothing seems to be missing\./],
  }),
];

export default [
  ...missingPages,
  ...nothingLost,
  ...['no-index', 'wrong-lengths', 'cut-off', 'deep-nesting'].map(protect),
  ...refused,
  ...repaired,
];
