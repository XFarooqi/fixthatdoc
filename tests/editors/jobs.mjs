// The jobs of this folder. See tests/run.mjs.

/** Runs a table of cases in the browser and judges the results with other programs. */
const table = name => [['../lib/cases.mjs', `cases/${name}.mjs`], [`checks/${name}.py`]];

/** Works with an editor like a person. pages: what the editor showed and saved, to be compared: name and pages. */
const compared = (script, ...pages) => [[script], ['checks/screen.py', ...pages]];

export default () => ({
  makeSamples: [['samples/pages.py'], ['../pdf/samples/documents.py'], ['../pdf/samples/forms.py']],
  jobs: {
    'marks on pages': table('marks'),
    signatures: table('signatures'),
    'filled forms': table('forms'),
    'screen and file': compared('drawing.mjs', 'items:6', 'lines:1', 'above:2', 'dark:1'),
    'signature maker': compared('signature.mjs', 'signed:1'),
    'form on the page': compared('answers.mjs', 'form:3'),
    'moving items': [['items.mjs']],
    fingers: [['fingers.mjs']],
    'names of controls': [['names.mjs']],
  },
});
