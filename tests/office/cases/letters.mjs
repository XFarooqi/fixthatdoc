// A long report, letters in Urdu and Arabic, and what cannot be converted. samples/letters.py makes them, and
// checks/letters.py opens the results with other programs.
const REPORT = ['letters/report.docx'];
const URDU = ['letters/urdu_and_arabic.docx'];

export default [
  { name: 'report as PDF', tool: 'word-to-pdf', files: REPORT, silent: true },
  { name: 'report as text', tool: 'word-to-text', files: REPORT, options: { format: 'txt' } },
  { name: 'report as Markdown', tool: 'word-to-text', files: REPORT, options: { format: 'md' } },
  { name: 'report as HTML', tool: 'word-to-text', files: REPORT, options: { format: 'html' } },
  { name: 'Urdu as PDF', tool: 'word-to-pdf', files: URDU, never: [/characters/] },
  {
    name: 'Urdu as PDF in Nastaliq',
    tool: 'word-to-pdf',
    files: URDU,
    options: { urdu: 'nastaliq' },
    never: [/characters/],
  },
  { name: 'Urdu as Markdown', tool: 'word-to-text', files: URDU, options: { format: 'md' } },
  { name: 'Urdu as HTML', tool: 'word-to-text', files: URDU, options: { format: 'html' } },
  {
    name: 'two letters, one with Chinese',
    tool: 'word-to-pdf',
    files: [...URDU, 'letters/other_scripts.docx'],
    count: 2,
    notes: [/^"other_scripts\.docx": No built-in font/],
  },
  {
    name: 'left_out as PDF',
    tool: 'word-to-pdf',
    files: ['letters/left_out.docx'],
    notes: [
      /Comments were left out/,
      /1 chart could not/,
      /watermark "DRAFT"/,
      /EMF or WMF/,
      /hidden in the document/,
      /several columns/,
      /border around the page/,
      /Cambria \(Tinos\)/,
    ],
  },
];
