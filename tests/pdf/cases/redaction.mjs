// "Redact PDF". The samples come from samples/redaction.py, hidden_places.py, page_looks.py, picture_kinds.py and
// urdu.py. checks/redaction.py looks at the results: is the text gone, and is everything else as it was?
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { samples } from '../../lib/browser.mjs';

const boxesOf = (file, title) =>
  JSON.parse(readFileSync(join(samples, file + '.boxes.json'), 'utf8'))[title];
const NAME = 'Zubair Qamar';
const CARD = '42101-1234567-1';
const ACCOUNT = '9988776655';
const HIDDEN_TEXT = /hidden text that anyone can copy/;
const PROPERTIES = /title, author and other properties were removed as well\./;

const redact = (name, file, options, more = {}) => ({
  name,
  tool: 'redact-pdf',
  files: [file + '.pdf'],
  options,
  ...more,
});
/** The same with boxes from the samples. */
const cover = (name, file, boxes, more = {}, options = {}) =>
  redact(name, file, { ...options, rects: boxesOf(file, boxes) }, more);

const searching = [
  redact(
    'a search finds the words on turned, moved and cropped pages',
    'turned',
    { find: NAME },
    {
      notes: [
        /also removed from: bookmarks\./,
        PROPERTIES,
        /attached file \(list\.txt\)\. It was removed/,
        /Search finds text only/,
      ],
      never: [/form field/, /places you did not mark/],
    },
  ),
  redact('a search finds a number that is also written for reading aloud', 'spoken', {
    find: ACCOUNT,
  }),
  redact('a search finds a name in Urdu, also in a mixed line', 'urdu', { find: 'محمد احمد خان' }),
  redact('a search finds a number in an Urdu line', 'urdu', { find: CARD }),
  redact('a search finds a number in a mixed line', 'urdu', { find: '0300-1234567' }),
  redact('a search finds a word in Urdu', 'urdu', { find: 'پاکستان' }),
  redact('a search finds words with joined letters', 'urdu', { find: 'office file' }),
  redact('a search finds text however it is written', 'nested', { find: NAME }),
  redact('a search finds text in all parts of a page', 'parts', { find: NAME }),
  redact('a search finds text on layers that are switched off', 'layers', { find: NAME }),
  redact(
    'a search finds words in all hidden places',
    'hidden',
    { find: NAME },
    {
      notes: [
        /also removed from: bookmarks, hidden descriptions, link targets, layer names, scripts\./,
        PROPERTIES,
        /attached file \(draft\.txt\)/,
      ],
    },
  ),
  redact(
    'a search finds fields and notes',
    'fields',
    { find: 'Ahmed Raza Khan' },
    {
      notes: [
        /2 comments, links or fields under a box or with the words you searched for were removed/,
      ],
    },
  ),
  redact('a search finds a field on every page where it stands', 'fields', { find: CARD }),
  redact(
    'a search finds a comment that nobody sees',
    'comments',
    { find: 'COMMENTSECRET' },
    {
      notes: [
        /2 comments, links or fields under a box or with the words you searched for were removed/,
      ],
    },
  ),
  redact('a search finds the address of a link', 'comments', {
    find: 'linksecret@bank.example',
  }),
  redact(
    'a search says which pages it cannot read',
    'fonts',
    { find: NAME },
    {
      notes: [
        /Page 3 has text that cannot be searched/,
        /Page 4 has no text that can be searched/,
        /draw boxes where it is needed/,
      ],
    },
  ),
  redact('whole words only', 'tight-lines', { find: 'Speed', whole: true }),
  redact(
    'a part of a word is no match for whole words',
    'tight-lines',
    { find: 'count', whole: true },
    { error: /^No match for "count"\. Nothing was changed/ },
  ),
  redact(
    'other capitals are no match when capitals count',
    'tight-lines',
    { find: 'speed', matchCase: true },
    { error: /^No match for "speed"\. Nothing was changed/ },
  ),
  redact(
    'words that are not in the file',
    'turned',
    { find: 'not in here' },
    { error: /^No match for "not in here"/ },
  ),
  redact('older versions of a page do not stay in the file', 'older', { find: 'nobody' }),
];

const boxes = [
  cover('the rest of a page looks as before, whatever it is made of', 'looks', 'words'),
  cover('lines above and below a box stay', 'tight-lines', 'middle', { never: [HIDDEN_TEXT] }),
  cover('boxes hide text and pictures on turned, moved and cropped pages', 'turned', 'all', {
    notes: [/also removed from: bookmarks\./, PROPERTIES],
    never: [HIDDEN_TEXT],
  }),
  cover('pages without a box stay exactly as they were', 'turned', 'first', {
    notes: [/still in places you did not mark: "[^"]*Zubair Qamar[^"]*" on pages 2-7/],
  }),
  cover('comments and links under a box go, with their windows and answers', 'comments', 'line', {
    notes: [/3 comments, links or fields under a box were removed/],
  }),
  cover(
    'a field that also stands on another page stays there, and a note says so',
    'fields',
    'first number',
    { notes: [/still in places you did not mark: "42101-1234567-1" in a field on page 2/] },
  ),
  cover(
    'a picture that other pages use too stays there, and a note says so',
    'shared',
    'second picture',
    { notes: [/picture under a box on page 2 is also on pages 1, 3, where it was not changed/] },
  ),
  cover(
    'a letterhead that other pages use too stays there, and a note says so',
    'shared',
    'second telephone',
    { notes: [/still in places you did not mark: "[^"]*0300-1234567[^"]*" on pages 1, 3/] },
  ),
  cover('nothing is left in any kind of picture', 'pictures', 'secret lines', {
    notes: [
      /^A picture under a box on page 33 is also on page 34, where it was not changed\.$/,
      /^A picture under a box on page 34 is also in another place on that page, where it was not changed\.$/,
    ],
    never: [/turned into a picture/],
  }),
  cover('a letter that is a drawing goes', 'shapes', 'letter'),
  cover('lines of a table stay', 'shapes', 'row'),
  cover('a page that cannot be cut becomes a picture, and a note says so', 'fonts', 'vertical', {
    notes: [/Page 2 was turned into a picture, because the content could not be taken out/],
  }),
  cover(
    'marked pages become pictures when the user wants the safest way',
    'turned',
    'all',
    { notes: [/Marked pages are now pictures/] },
    { safest: true },
  ),
  cover('hidden text beside a box on a scan stays, and a note says so', 'read-scans', 'line', {
    notes: [
      /^Pages 1-2 still have hidden text that anyone can copy, .* turn on "Turn marked pages into pictures"/,
    ],
  }),
  cover(
    'hidden text of a scan goes when its page becomes a picture',
    'read-scans',
    'line',
    { notes: [/Marked pages are now pictures/], never: [HIDDEN_TEXT] },
    { safest: true },
  ),
  cover('a name under a box that is on most other pages is reported', 'frequent', 'first line', {
    notes: [/^This word from under a box is also in many other places: "Qamar"/],
  }),
  cover('a file whose list of pages belongs to one of them keeps all pages', 'circle', 'name'),
  redact('a box over an empty place changes nothing else', 'tight-lines', {
    rects: [{ page: 0, x: 0.02, y: 0.97, w: 0.1, h: 0.02 }],
  }),
  redact(
    'a box on a page that does not exist',
    'tight-lines',
    { rects: [{ page: 7, x: 0.1, y: 0.1, w: 0.1, h: 0.1 }] },
    { error: /^Page 8 does not exist/ },
  ),
  redact('nothing is marked', 'turned', {}, { error: /^Mark something first/ }),
];

export default [...searching, ...boxes];
