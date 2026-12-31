// The jobs of this folder. See tests/run.mjs.
const SAMPLES = [
  'colours',
  'damaged',
  'documents',
  'fonts',
  'forms',
  'hidden_places',
  'leaks',
  'odd_pages',
  'page_looks',
  'picture_kinds',
  'redaction',
  'urdu',
];

/** Runs a table of cases in the browser and judges the results with other programs. */
const table = name => [['../lib/cases.mjs', `cases/${name}.mjs`], [`checks/${name}.py`]];

export default () => ({
  makeSamples: SAMPLES.map(name => ['samples/' + name + '.py']),
  jobs: {
    redaction: table('redaction'),
    leaks: table('leaks'),
    'unusual pages': table('pages'),
    'damaged files': table('damaged'),
    'letters in fonts': table('fonts'),
    'order and size of pages': table('arrange'),
    'watermarks and numbers': table('marks'),
    'smaller and grey files': table('smaller'),
    'passwords, details and repairs': table('locks'),
    'pictures and comparison': table('pictures'),
    'answers in old forms': table('answers'),
    'redaction editor': [['redact-editor.mjs']],
    'leave and come back': [['back.mjs']],
    'faster than the app': [['timing.mjs']],
    'untrustworthy canvas': [['canvas.mjs']],
    'black text': [['black-text.mjs']],
    'every control': [['controls.mjs']],
    'pages by hand': [['views.mjs']],
    'messages in previews': [['previews.mjs']],
  },
});
