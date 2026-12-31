// Watermarks and page numbers. The files are made by samples/documents.py and samples/forms.py.
import { newTable } from './table.mjs';

const { cases, adder } = newTable();
export default cases;

const watermark = adder('watermark-pdf');
const numbers = adder('page-numbers');

const TWELVE = 'twelve.pdf';
const ANNEX = 'annex.pdf';
const LAYER = /separate layer/;
const custom = options => ({ preset: 'custom', ...options });
const picture = options => custom({ kind: 'image', image: { $file: 0 }, ...options });

watermark('the usual mark is on every page', TWELVE, {}, { notes: [LAYER] });
watermark(
  'marked pages can become pictures',
  TWELVE,
  { hard: true, pages: '1, 4-6' },
  { notes: [/burned in/] },
);
watermark('a form that became a picture has no fields left', 'form.pdf', { hard: true, dpi: 100 });
watermark('a long text fits on the page', TWELVE, {
  ...custom({ layout: 'two', opacity: 100 }),
  text: 'A rather long watermark text to fit',
});
watermark('several files get the same mark', [ANNEX, 'extras.pdf'], { text: 'COPY' }, { count: 2 });
watermark('some pages are covered with marks', TWELVE, {
  ...custom({ layout: 'tile', angle: 30, opacity: 30, color: '#0044cc' }),
  text: 'Draft\nsecond line',
  pages: '1-2, 5',
});
watermark('a mark can lie under the words', TWELVE, {
  ...custom({ layout: 'one', layer: 'under', opacity: 100, color: '#ffcc00' }),
  text: 'UNDER',
});
watermark('a mark stands in a corner', TWELVE, {
  ...custom({ layout: 'place', pos: 'top-right', opacity: 100, bold: false }),
  text: 'Corner',
});
watermark(
  'a picture is the mark',
  TWELVE,
  picture({ layout: 'place', pos: 'bottom-left', angle: 45, opacity: 60 }),
  { extraFiles: ['signature.png'] },
);
watermark('a picture covers the pages', ANNEX, picture({ layout: 'tile', opacity: 20 }), {
  extraFiles: ['photo.jpg'],
});
watermark('an Urdu mark is written in joined letters', TWELVE, {
  text: 'صرف بینک کے استعمال کے لیے',
});
watermark('a mark can mix Urdu and English', TWELVE, {
  ...custom({ layout: 'one', opacity: 60 }),
  text: 'Copy نقل 2026',
});

// A file without its mark must never come out.
const NOTHING_SHOWS = /would not show at all/;
const NO_TEXT = /^Type the watermark text first\.$/;
watermark('a mark needs a text', ANNEX, { text: '  ' }, { error: NO_TEXT });
watermark(
  'characters that nobody sees are no text',
  TWELVE,
  { text: '\u200b \u00a0\u3000\u200f\n\u2060\u00ad' },
  { error: NO_TEXT },
);
watermark(
  'letters that look like a space are no text',
  TWELVE,
  { text: '\u3164\u2800\ufe0f' },
  { error: NO_TEXT },
);
watermark('a mark needs its picture', ANNEX, custom({ kind: 'image' }), {
  error: /Choose a picture/,
  skipForm: true,
});
watermark(
  'a text that no font can draw is refused',
  TWELVE,
  { text: '机密' },
  { error: /No built-in font has these characters: 机 密\. The watermark would not show at all/ },
);
watermark(
  'also when it would cover the page',
  TWELVE,
  { ...custom({ layout: 'tile', angle: 30 }), text: '机密\n \n密' },
  { error: NOTHING_SHOWS },
);
watermark(
  'also when the pages would become pictures',
  [ANNEX, TWELVE],
  { text: '机 密', hard: true },
  { error: NOTHING_SHOWS },
);
watermark(
  'the letters that can be drawn are drawn, and the others named',
  TWELVE,
  { text: 'COPY 机密' },
  { notes: [/left out: 机 密/, LAYER] },
);
watermark(
  'the lines that can be drawn are drawn, and the others named',
  TWELVE,
  { ...custom({ layout: 'one', opacity: 100 }), text: '机密\nCOPY' },
  { notes: [/left out: 机 密/] },
);

numbers('every page has its number at the bottom', TWELVE);
numbers('the cover has no number, and the others change sides', TWELVE, {
  style: 'page',
  pages: '2-last',
  start: 1,
  pos: 'bottom-right',
  facing: true,
});
numbers(
  'case numbers go on in the next file',
  [ANNEX, TWELVE],
  { style: 'bates', prefix: 'ABC', digits: 6, start: 98, pos: 'top-right' },
  { count: 2 },
);
numbers('a number can stand in a sentence', ANNEX, {
  style: 'custom',
  template: '{file} {n:3} of {total}',
  box: true,
  size: 14,
  pos: 'top',
});
numbers('a number can stand in an Urdu sentence', ANNEX, {
  style: 'custom',
  template: 'صفحہ {n} از {total}',
  size: 14,
});
numbers(
  'a sentence needs a place for the number',
  ANNEX,
  { style: 'custom', template: 'no number' },
  { error: /needs \{n\}/ },
);
numbers(
  'the number stays when a letter next to it cannot be drawn',
  ANNEX,
  { style: 'custom', template: '机密 {n} / {total}' },
  { notes: [/left out: 机 密/] },
);
numbers(
  'a case number stays without a letter that cannot be drawn',
  ANNEX,
  { style: 'bates', prefix: '密', digits: 6, start: 7 },
  { notes: [/left out: 密/] },
);
