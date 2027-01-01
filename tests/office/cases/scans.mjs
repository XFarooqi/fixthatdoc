// Text recognition. samples/scans.py draws the pages as a scanner or a phone sees them, and checks/scans.py knows which words
// stand where.
const searchable = (name, file, expected) => ({
  name: `scan ${name}`,
  tool: 'ocr-pdf',
  files: ['scans/' + file],
  ...expected,
});
const text = (name, file, options, expected) => ({
  name: `picture ${name}`,
  tool: 'image-to-text',
  files: ['scans/' + file],
  options,
  ...expected,
});

const MISSING_WORDS = /could not be read and are missing/;
const UNSURE = /may have been read wrongly/;
const LYING = /lying on the side or upside down/;

const readWell = { never: [MISSING_WORDS, LYING] };
const readAndTurned = { notes: [LYING], never: [MISSING_WORDS] };
const readInPart = { notes: [UNSURE], never: [LYING] };
const isIncomplete = { notes: [/is incomplete/] };
const isUnreadable = { error: /could not be read\. The file may be damaged/ };

export default [
  searchable('level', 'level.jpg', readWell),
  searchable('tilted+2', 'tilted+2.jpg', readWell),
  searchable('tilted-5', 'tilted-5.jpg', readWell),
  searchable('tilted+10', 'tilted+10.jpg', readWell),
  searchable('photo', 'photo.jpg', readWell),
  searchable('pale', 'pale.jpg', readWell),
  searchable('shadow', 'shadow.jpg', readWell),
  searchable('clockwise', 'clockwise.pdf', readAndTurned),
  searchable('upside-down', 'upside-down.pdf', readAndTurned),
  searchable('counterclockwise', 'counterclockwise.pdf', readAndTurned),
  searchable('invoice', 'invoice.jpg', readWell), // white letters on a dark bar
  searchable('form', 'form.jpg', { ...readInPart, count: 2 }), // one digit in each box, and a list of numbers to check
  searchable('stamp', 'stamp.jpg', readInPart), // a stamp covers some words
  searchable('fax', 'fax.tif', readWell), // its dots are not square
  searchable('cut', 'cut.jpg', isIncomplete),
  searchable('unreadable', 'unreadable.jpg', isUnreadable),
  {
    ...searchable('clockwise with a text file', 'clockwise.pdf', readAndTurned),
    options: { txt: true },
    count: 2,
  },
  searchable('with text already', 'with_text.pdf', { error: /already has text/ }),

  text('form', 'form.jpg', {}, { notes: [/marked with \[\?\]/], count: 2 }),
  text('cut', 'cut.jpg', {}, isIncomplete),
  text('unreadable', 'unreadable.jpg', {}, isUnreadable),
  text('blank', 'blank.png', {}, { error: /No text was found/ }),
  text('two pages, one upside down', 'two_pages.tif', {}, { notes: [/upside down/] }),
  text('small', 'small.png'),
  text('fax', 'fax.tif'),
  text('Arabic', 'arabic.jpg', { lang: 'ara' }),
  text('Urdu', 'urdu.jpg', { lang: 'urd' }, { notes: [/Nastaliq/] }),
  text('as Word file', 'level.jpg', { format: 'docx' }),
];
