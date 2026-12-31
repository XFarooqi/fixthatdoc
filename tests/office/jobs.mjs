// The jobs of this folder. See tests/run.mjs.
const SAMPLES = [
  'word',
  'letters',
  'sheets',
  'slides',
  'texts',
  'scans',
  'refused',
  'unreadable_letters',
  'plain_pdfs',
];

/** Runs a table of cases in the browser and judges the results with other programs. */
const table = (name, words = '') => [
  ['../lib/cases.mjs', `cases/${name}.mjs:${words}`],
  [`checks/${name}.py`, words],
  ['checks/wording.py'],
];

export default ({ browser }) => ({
  makeSamples: SAMPLES.map(name => [`samples/${name}.py`]),
  jobs: {
    'Word files': table('word'),
    letters: table('letters'),
    'Excel files': table('sheets', 'Excel'),
    'old and open spreadsheets': table('sheets', 'old format'),
    'CSV and JSON': table('sheets', 'data'),
    presentations: table('slides'),
    'web pages and texts': table('texts'),
    'scans, straight and tilted': table('scans', 'scan'),
    'text in pictures': table('scans', 'picture'),
    'PDF to Office': table('from-pdf'),
    'locked, damaged and hostile files': table('refused'),
    'text recognition on the page': [['recognition.mjs']],
    'one file after another': [['order.mjs']],
    'text in a PDF': [['text.mjs']],
    // Only Chromium can print a page into a PDF here.
    ...(browser === 'chromium' && { 'Urdu and Arabic lines of a PDF': [['rtl.mjs']] }),
  },
});
