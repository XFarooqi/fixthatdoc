// The jobs of this folder. See tests/run.mjs.

/** Runs a table of cases in the browser and judges the results with other programs. */
const table = name => [['../lib/cases.mjs', `cases/${name}.mjs`], [`checks/${name}.py`]];

export default () => ({
  makeSamples: [['samples/pictures.py'], ['samples/unusual.py']],
  jobs: {
    sizes: table('sizes'),
    marks: table('marks'),
    'smaller files': table('smaller'),
    formats: table('formats'),
    'unusual files': table('unusual'),
    'exact results': [['tools.mjs']],
    editors: [['editors.mjs']],
    stop: [['stop.mjs']],
    'failing workers': [['engine.mjs']],
    'black text': [['black-text.mjs']],
  },
});
