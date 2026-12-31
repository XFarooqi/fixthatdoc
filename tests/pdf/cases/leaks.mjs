// The ways in which something from under a box, or from a page that was taken away, could stay in a file. The samples
// come from samples/leaks.py, and checks/leaks.py searches the results with other programs.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { samples } from '../../lib/browser.mjs';

const boxesOf = file =>
  Object.values(JSON.parse(readFileSync(join(samples, file + '.boxes.json'), 'utf8')))[0];

/** Every note but the one that always comes after a redaction with boxes. */
const ANYTHING_ELSE = [/^(?!The same words may still be elsewhere in the file)/];

const cover = (name, file, more = {}, options = {}) => ({
  name,
  tool: 'redact-pdf',
  files: [file + '.pdf'],
  options: { rects: boxesOf(file), ...options },
  ...more,
});

const underBoxes = [
  cover('a pattern goes with the area that it fills', 'leak-pattern', { never: ANYTHING_ELSE }),
  cover('a drawing that cannot be cut becomes a picture', 'leak-mesh', {
    notes: [/^Page 1 was turned into a picture, because the content could not be taken out/],
  }),
  cover('a drawing ends at the edge of a box', 'leak-drawing', { never: ANYTHING_ELSE }),
  cover('a font that only the hidden text uses goes with it', 'leak-tree', {
    never: ANYTHING_ELSE,
  }),
  cover('three boxes hide together what each hides only in part', 'leak-three-boxes', {
    never: ANYTHING_ELSE,
  }),
  cover('marks and remarks do not say what a box hides', 'leak-marks', { never: ANYTHING_ELSE }),
  cover('broken instructions do not hold what a box hides', 'leak-broken', {
    never: ANYTHING_ELSE,
  }),
  cover('a box stands in its place when groups stay open or close too often', 'leak-unbalanced', {
    never: ANYTHING_ELSE,
  }),
  cover('the value of a group goes with the chosen button', 'leak-radio', {
    notes: [/^1 comment, link or field under a box was removed\.$/],
  }),
  cover('a signature goes with its certificates and keeps its look', 'leak-signature', {
    notes: [/^The digital signatures were removed, because they are no longer valid/],
  }),
  cover('what a cropped page does not show goes as well', 'leak-cropped', {
    notes: [/^Page 1 was cropped\. What lay outside of the visible part is removed, too\.$/],
    never: [/still in places/],
  }),
  cover('a note tells about a second stamp with the same drawing', 'leak-stamps', {
    notes: [/^The same text is still in places you did not mark: .*"Zubair Qamar"/],
  }),
  {
    name: 'a search finds words in the drawings of stamps and signatures',
    tool: 'redact-pdf',
    files: ['leak-stamps.pdf'],
    options: { find: 'zubair qamar' },
    notes: [/^2 comments, links or fields under a box/, /^The digital signatures were removed/],
    never: [/still in places/],
  },
  cover('a note names the other places of a single word', 'letter-to-qamar', {
    notes: [
      /^The word "Qamar" from under a box is also in: a bookmark, page 2\.$/,
      /^The name of the file still contains "qamar"\.$/i,
      /^The document's title, author and other properties were removed as well\.$/,
    ],
  }),
];

const pictures = [
  cover('the viewer stops before the end of a page', 'leak-gives-up', { never: ANYTHING_ELSE }),
  cover(
    'a page is black under a box in the picture, even if the viewer stops before its end',
    'leak-gives-up',
    {},
    { safest: true },
  ),
];

const lost = (name, tool, options, more = {}) => ({
  name: 'a page that is no longer in the document does not come back: ' + name,
  tool,
  files: ['leak-lost-page.pdf'],
  options,
  ...more,
});
const lostPages = [
  lost('extracted pages', 'extract-pages', { pages: '1' }),
  lost('removed pages', 'remove-pages', { pages: '2' }),
  lost('split', 'split-pdf', { mode: 'each' }, { count: 3 }),
  lost('new order', 'organize-pdf', {
    pages: [2, 0].map(page => ({ file: 0, page })),
  }),
  lost('merged', 'merge-pdf', {}, { files: ['leak-lost-page.pdf', 'leak-lost-page.pdf'] }),
  lost('redacted', 'redact-pdf', { rects: boxesOf('leak-lost-page') }),
];

export default [...underBoxes, ...pictures, ...lostPages];
